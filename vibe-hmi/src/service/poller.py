"""
后台轮询：按固定间隔读取设备的采样参数，并把结果交给回调。

原来这部分在监控页里：PollWorker（Qt 线程）发 tick 信号，页面在主线程里更新曲线并写历史库。
改成 Python 后台之后放在这里：轮询线程只负责读，写历史库也在这里做（同一线程，顺序确定），
界面只接收 poll.tick 事件。

串口断开时轮询自己停下来并通知调用方——串口没连上时协议层会走纯模拟回包，
轮询不能在这种情况下继续跑，否则界面上会出现假数据。
"""
import math
import sys
import threading
import time
import traceback

from ..history_db import insert_batch
from ..protocol.modbus_protocol import ModbusProtocol
from ..serial.serial_manager import serial_manager

# 一轮结束后按这个粒度切片等待，既降低 CPU，又能及时响应停止和间隔调整
_WAIT_SLICE = 0.1


def nonfinite_text(value: float) -> str:
    """读到了、但不是有限数的读数写成的文字（和界面 JavaScript 的写法一样）：NaN / Infinity / -Infinity"""
    if math.isnan(value):
        return "NaN"
    return "Infinity" if value > 0 else "-Infinity"


class Poller:
    """按固定间隔轮询一组采样参数"""

    def __init__(self, on_tick, on_log, on_stopped=None):
        """
        on_tick(result)：每轮结束调用一次，result = {"device_id", "at", "values"}，在轮询线程里执行。
            at 是这一轮读完的时刻（毫秒时间戳）；values = {参数名: {"ok", "value", "error"}}，读失败的 value 是 None，
            读到了但不是有限数（NaN 这类）的 value 是文字（见 _for_ui）
        on_log(direction, label, content)：协议层产生的日志行（TX / RX / 超时等）
        on_stopped(reason)：轮询自己停下时调用（串口断开，或者某一轮读取时出了异常）
        """
        self._on_tick = on_tick
        self._on_log = on_log
        self._on_stopped = on_stopped or (lambda reason: None)
        # 下面几个配置会被别的线程改，统一用这把锁保护
        self._lock = threading.Lock()
        self._params: list[dict] = []
        self._slave_id = 1
        self._device_id = ""
        self._interval = 1.0
        self._running = False
        self._thread: threading.Thread | None = None

    # ===== 配置 =====

    def configure(self, params: list[dict], slave_id: int, device_id: str, interval_s: float):
        """设置轮询目标；下次生效（正在进行的这一轮不受影响）"""
        with self._lock:
            self._params = list(params)
            self._slave_id = slave_id
            self._device_id = device_id
            self._interval = max(_WAIT_SLICE, float(interval_s))

    def is_running(self) -> bool:
        thread = self._thread
        return bool(thread and thread.is_alive())

    def snapshot(self) -> dict:
        """当前轮询状态：是否在跑、轮询哪个设备、间隔多少"""
        with self._lock:
            return {
                "running": self.is_running(),
                "device_id": self._device_id,
                "interval_s": self._interval,
                "param_count": len(self._params),
            }

    # ===== 启停 =====

    def start(self) -> bool:
        """启动轮询线程；已经在跑就返回 False"""
        with self._lock:
            if self.is_running():
                return False
            self._running = True
            self._thread = threading.Thread(target=self._run, daemon=True, name="poller")
            self._thread.start()
            return True

    def stop(self):
        """请求停止并等线程退出（最多 3 秒；串口请求一轮可能要等超时）"""
        with self._lock:
            self._running = False
            thread = self._thread
        if thread and thread is not threading.current_thread():
            thread.join(3.0)

    # ===== 轮询循环 =====

    def _run(self):
        protocol: ModbusProtocol | None = None
        while True:
            with self._lock:
                if not self._running:
                    return
                params, slave_id, device_id, interval = (
                    self._params, self._slave_id, self._device_id, self._interval)
            if not serial_manager.is_connected:
                self._on_stopped("串口已断开")
                return
            # 从机地址变了要换一个协议实例（组帧时用它）
            if protocol is None or protocol.slave_id != slave_id:
                protocol = ModbusProtocol(slave_id=slave_id, connection_state="connected")
                protocol.set_serial_transport(serial_manager)
                protocol.set_log_callback(self._on_log)

            try:
                values = protocol.read_params_batch(params)
            except Exception as e:
                # 串口恰好在这一轮收发的中间被关掉时会走到这里（也可能是一轮都还没开始）。
                # 不能让轮询线程带着异常死掉：那样界面收不到 poll.stopped，会一直以为还在采样
                traceback.print_exc(file=sys.stderr)
                reason = "串口已断开" if not serial_manager.is_connected else f"读取时出错：{e}"
                self._on_stopped(reason)
                return
            self._record(device_id, values)
            # at 是这一轮读完的时刻：界面上的曲线按它画点、写"最近更新时间"（事件送到界面还会再晚几十毫秒）
            self._on_tick({"device_id": device_id, "at": int(time.time() * 1000),
                           "values": self._for_ui(values)})

            deadline = time.monotonic() + interval
            while time.monotonic() < deadline:
                with self._lock:
                    if not self._running:
                        return
                time.sleep(_WAIT_SLICE)

    @staticmethod
    def _for_ui(values: dict) -> dict:
        """推给界面的读数：读失败的值统一成 None；读到了、但不是有限数的写成文字（"NaN" 这样的）。
        协议层失败时给的是 0.0，界面漏判 ok 就会把一次超时画成 0。
        传感器没启动时设备回的是 NaN：这是设备给的数，算读到了，不算读取失败（旧界面在卡片上照实写 nan）。
        但 JSON 里放不了 NaN（rpc.jsonable 会把它换成 None，界面就当成没读到），所以在这里换成文字。"""
        def value_of(info: dict):
            if not info["ok"]:
                return None
            value = info["value"]
            if isinstance(value, float) and not math.isfinite(value):
                return nonfinite_text(value)
            return value

        return {name: {"ok": info["ok"], "value": value_of(info), "error": info.get("error", "")}
                for name, info in values.items()}

    @staticmethod
    def _record(device_id: str, values: dict):
        """把这一轮读成功的数据写入历史库（无效值不写）"""
        if not device_id:
            return
        sample = {name: info["value"] for name, info in values.items()
                  if info.get("ok") and info.get("value") is not None}
        if sample:
            insert_batch(device_id, sample)
