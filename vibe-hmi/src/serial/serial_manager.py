"""
串口管理器

封装 pyserial 的连接/断开/读写，提供统一的串口通信接口。
- 真实串口：pyserial 打开 COM 口，后台线程持续读取
- 模拟模式：无设备时自动回退，发送/接收走模拟逻辑（和监控页协议层模拟一致）

全局单例 serial_manager，供工具栏连接操作、串口页终端、协议层 transport 共用。

本模块不依赖 Qt（旧版 PySide6 界面和 Electron 版的 Python 后台共用它）。
事件用 _Emitter 通知：回调在触发它的线程里执行（串口读线程，或调用 connect / disconnect 的线程）。
需要切到别的线程的调用方自己负责，例如旧界面的 qt_bridge 转成 Qt 信号。
"""
import time
import random
import threading

import serial
import serial.tools.list_ports

from ..protocol.modbus_protocol import (
    build_read_frame, build_write_frame, simulate_read_response,
    type_to_reg_count, verify_crc, CONFIG, GW_FC,
)


class _Emitter:
    """极简的事件通知：维护一个回调列表，emit 时逐个调用。

    接口故意做成和 Qt 信号一样（connect / disconnect / emit），方便旧界面平移。
    """

    def __init__(self):
        self._callbacks: list = []

    def connect(self, callback):
        if callback not in self._callbacks:
            self._callbacks.append(callback)

    def disconnect(self, callback=None):
        if callback is None:
            self._callbacks.clear()
        elif callback in self._callbacks:
            self._callbacks.remove(callback)

    def emit(self, *args):
        for callback in list(self._callbacks):
            callback(*args)


class ReadThread(threading.Thread):
    """串口后台读线程：持续读取串口数据，收到就回调 on_data。

    与 transact() 用同一把 lock 互斥访问串口，防止两个线程同时
    read() 同一个串口 buffer 导致响应帧被后台线程抢先读走、transact 永远等不到。
    """

    def __init__(self, ser: serial.Serial, lock: threading.Lock, on_data):
        super().__init__(daemon=True)  # 守护线程：不阻止进程退出
        self._serial = ser
        self._lock = lock
        self._on_data = on_data
        self._running = True

    def run(self):
        while self._running and self._serial and self._serial.is_open:
            # 短暂占锁读 buffer，读完立刻释放 → transact 期间会被阻挡
            try:
                data = None
                with self._lock:
                    n = self._serial.in_waiting
                    if n > 0:
                        data = self._serial.read(n)
                if data:
                    self._on_data(data)  # 离开锁再回调，避免回调里的事拖住串口
            except Exception:
                break
            time.sleep(0.02)  # 无数据时休眠，降低 CPU

    def stop(self):
        """请求停止并等待线程退出（最多 2 秒）"""
        self._running = False
        if self.is_alive() and self is not threading.current_thread():
            self.join(2.0)


class SerialManager:
    """串口管理器：连接/断开/读写/枚举端口

    真实串口模式：pyserial 打开端口，ReadThread 持续读取。
    模拟模式（无设备）：connect 时打开失败自动回退，send 时生成模拟回包。
    """

    def __init__(self):
        # 事件（每个实例各自一份）
        self.data_received = _Emitter()        # 收到串口数据（真实模式），参数 bytes
        self.connection_changed = _Emitter()   # 连接状态变化，参数 bool = 是否连接
        self._serial: serial.Serial | None = None
        self._reader: ReadThread | None = None
        self._is_mock = False
        self._is_connected = False
        self.last_error: str = ""  # 最近一次连接失败的错误信息（供 UI 显示）
        # 串口访问互斥锁：ReadThread 后台读 与 transact() 请求-响应 必须互斥
        # 否则 ReadThread 会抢在 transact 之前把响应帧从 buffer 里读走
        self._serial_lock = threading.Lock()
        # 统计（每次新建连接时清零，按连接会话统计）
        self.tx_bytes = 0
        self.rx_bytes = 0
        self.tx_frames = 0       # 本次连接发送帧数（= 请求次数）
        self.rx_frames = 0       # 本次连接接收帧数
        self.crc_errors = 0      # 本次连接 CRC 错误数
        self.tx_failures = 0     # 本次连接请求失败次数（timeout + crc_error + 无响应），用于稳定的丢包率

    # ===== 连接管理 =====

    @property
    def is_connected(self) -> bool:
        return self._is_connected

    @property
    def is_mock(self) -> bool:
        return self._is_mock

    @property
    def port(self) -> str:
        """当前打开的串口名；没有连接时是空字符串"""
        return getattr(self._serial, "portstr", "") if self._serial is not None else ""

    def connect(self, port: str, baudrate: int = 115200, bytesize: int = 8,
                parity: str = "N", stopbits: float = 1, timeout: float = 0.1) -> bool:
        """打开串口。失败时返回 False 并记录错误信息（last_error），不回退模拟模式。

        严格模式：串口被占用/不存在/参数错误时，连接失败，由调用方提示用户。
        模拟模式仅供无设备的演示场景，不再在连接失败时静默启用，避免误导。
        """
        # 先断开旧连接
        self.disconnect()
        self.last_error = ""

        try:
            self._serial = serial.Serial(
                port=port,
                baudrate=baudrate,
                bytesize=bytesize,
                parity=parity,
                stopbits=stopbits,
                timeout=timeout,
            )
            self._is_mock = False
            self._is_connected = True
            # 新连接 = 新统计会话：丢包率等计数清零，不跨连接累计
            # （放在成功路径：连接失败时保留上次会话数据供查看）
            self.reset_stats()
            self.connection_changed.emit(True)
            # 启动后台读线程（与 transact 用同一把锁互斥访问串口）
            self._reader = ReadThread(self._serial, self._serial_lock, self._on_data_received)
            self._reader.start()
            return True
        except Exception as e:
            # 严格模式：打开失败不回退模拟，记录错误原因供 UI 显示
            self._serial = None
            self._is_mock = False
            self._is_connected = False
            self.last_error = self._format_connect_error(port, e)
            # 不发 connection_changed(True)，连接确实失败
            return False

    @staticmethod
    def _format_connect_error(port: str, e: Exception) -> str:
        """把底层异常翻译成用户友好的错误提示。"""
        msg = str(e).lower()
        if "access is denied" in msg or "拒绝访问" in msg or "permission" in msg:
            return f"{port} 已被其他程序占用，请先关闭占用该串口的工具"
        if "could not open port" in msg or "找不到" in msg or "not exist" in msg:
            return f"{port} 不存在或无法访问，请检查串口名"
        return f"连接 {port} 失败：{e}"

    def disconnect(self):
        """断开连接"""
        if self._reader:
            self._reader.stop()
            self._reader = None
        if self._serial and self._serial.is_open:
            try:
                self._serial.close()
            except Exception:
                pass
        self._serial = None
        was_connected = self._is_connected
        self._is_mock = False
        self._is_connected = False
        if was_connected:
            self.connection_changed.emit(False)

    def set_baudrate(self, baudrate: int) -> bool:
        """动态修改已连接串口的波特率（不重连）。

        用于写入流程中设备波特率改变后，上位机同步切换波特率以继续通信。
        返回是否成功。
        """
        if not self._is_connected or self._is_mock or not self._serial:
            return False
        try:
            self._serial.baudrate = baudrate
            # 切换波特率后清空收发缓冲区，避免残留数据干扰
            self._serial.reset_input_buffer()
            self._serial.reset_output_buffer()
            return True
        except Exception as e:
            self.last_error = f"切换波特率失败：{e}"
            return False

    def refresh_ports(self) -> list[str]:
        """枚举可用串口列表"""
        ports = serial.tools.list_ports.comports()
        return [p.device for p in sorted(ports, key=lambda x: x.device)]

    # ===== 收发 =====

    def send(self, data: bytes) -> bool:
        """发送数据。返回是否成功。

        真实模式：写入串口并 flush（确保数据立即离开 OS 缓冲区）。
        模拟模式：不写串口，回包在 read_response 中生成。
        """
        if not self._is_connected:
            return False
        self.tx_bytes += len(data)
        self.tx_frames += 1
        if self._is_mock:
            return True
        try:
            self._serial.write(data)
            self._serial.flush()  # 关键：不让数据卡在 OS 缓冲区
            return True
        except Exception:
            return False

    def transact(self, request: bytes) -> bytes | None:
        """完整收发：发送请求帧 → 等待响应帧 → 返回响应字节。

        真实模式：用 _serial_lock 独占串口，避免 ReadThread 抢读响应。
        模拟模式：解析请求帧生成模拟响应（含延迟）。
        超时返回 None。
        """
        if not self._is_connected:
            return None

        if self._is_mock:
            # 模拟模式：直接发 + 模拟回包（锁不影响 mock）
            self.send(request)
            return self._mock_response(request)

        # 真实模式：用锁独占串口，ReadThread 此时被挡在外面
        with self._serial_lock:
            # 发送请求
            self.send(request)

            timeout_ms = CONFIG["timeout_ms"]
            deadline = time.time() + timeout_ms / 1000 * (CONFIG["max_retries"] + 1)
            buf = b""
            # 先清空接收缓冲区残留
            if self._serial.in_waiting:
                self._serial.read(self._serial.in_waiting)

            while time.time() < deadline:
                n = self._serial.in_waiting
                if n > 0:
                    buf += self._serial.read(n)
                    # 根据功能码判断完整帧长度
                    expected = self._expected_resp_len(buf, request)
                    if expected and len(buf) >= expected:
                        break
                time.sleep(0.005)  # 5ms 轮询，避免太频繁
            if buf:
                self.rx_bytes += len(buf)
                self.rx_frames += 1
            return buf if buf else None

    def _expected_resp_len(self, buf: bytes, request: bytes) -> int | None:
        """根据请求帧和已收到的响应头计算完整响应帧长度。

        返回 None 表示还无法判断（数据不足）。
        """
        if len(buf) < 3:
            return None
        fc = buf[1]
        # 异常响应：1(slave) + 1(FC|0x80) + 1(exception) + 2(CRC) = 5 字节
        if fc & 0x80:
            return 5
        # 正常响应按功能码判断
        if fc in (0x03, 0x04):  # 读保持/输入寄存器
            byte_count = buf[2]  # 第 3 字节是数据字节数
            return 1 + 1 + 1 + byte_count + 2  # slave + FC + byteCount + data + CRC
        if fc == 0x06:  # 写单寄存器 = echo
            return len(request)
        if fc == 0x10:  # 写多寄存器 = 1+1+2+2+2 = 8
            return 8
        if fc == GW_FC:
            # 国网协议：slave(1) + FC(1) + byteCount(1) + data(byteCount) + CRC(2)
            byte_count = buf[2]
            return 5 + byte_count
        # 未知功能码：收到至少 5 字节就算完整
        return 5 if len(buf) >= 5 else None

    def _mock_response(self, request: bytes) -> bytes | None:
        """模拟模式：根据请求帧生成 Modbus 响应帧"""
        req = list(request)
        if len(req) < 4:
            return None

        # 模拟延迟
        time.sleep(0.05 + random.random() * 0.05)

        slave_id = req[0]
        fc = req[1] if len(req) > 1 else 0x03

        # 标记：响应是否需要重新计算 CRC（echo 路径 false，请求已含 CRC）
        is_echo = False

        if fc == 0x03:
            # 读保持寄存器：从请求取地址 + 寄存器数
            addr = (req[2] << 8) | req[3]
            reg_count = (req[4] << 8) | req[5] if len(req) >= 6 else 1
            byte_count = reg_count * 2
            # 生成随机数据
            data_bytes = []
            for _ in range(byte_count):
                data_bytes.append(random.randint(0, 255))
            resp = [slave_id, fc, byte_count] + data_bytes
        elif fc == GW_FC:
            # 国网协议：第 3 字节（byteCount）是读写路由的依据
            #   byteCount == 0x03 + payload 01 20 00 → 读表计通信标识
            #   byteCount == 0x03 + payload 01 22 01 → 读传感器状态
            #   byteCount == 0x09 → 读阈值/实时数据（payload = 01 + 4×DI，2 字节/DI）
            #   byteCount == 0x06 → 单字节写（payload = 5 头 + 1 数据）
            #   byteCount == 0x0C → 日期时间写（payload = 5 头 + 7 数据）
            byte_count = req[2] if len(req) > 2 else 0
            if byte_count == 0x03:
                # 区分读表计通信标识 vs 读传感器状态（按 payload 第 2~3 字节）
                payload_sig = req[4:6] if len(req) >= 6 else []
                if payload_sig == [0x22, 0x01]:
                    # 传感器状态读取响应（12 字节）：
                    #   <slave> 66 07 81 22 01 04 02 <status_LO> <status_HI> <CRC×2>
                    # 模拟：随机生成 10 个状态位（约 20% 概率异常）
                    status_val = 0
                    for bit_idx in range(10):
                        if random.random() < 0.2:
                            status_val |= (1 << bit_idx)
                    # 按协议：小端 uint16 存储，解析时会做 bit reversal
                    # 为让 UI 显示符合预期，直接存原始值（解析器会反转）
                    status_lo = status_val & 0xFF
                    status_hi = (status_val >> 8) & 0xFF
                    header = [0x81, 0x22, 0x01, 0x04, 0x02]
                    payload = header + [status_lo, status_hi]
                    resp = [slave_id, fc, len(payload)] + payload
                else:
                    # 读表计通信标识响应（20 字节）
                    now = time.localtime()
                    year_lo = (now.tm_year) & 0xFF
                    year_hi = (now.tm_year >> 8) & 0xFF
                    # 5 字节头（协议固定，0x81 0x20 0x00 0x41 0x0A）
                    header = [0x81, 0x20, 0x00, 0x41, 0x0A]
                    payload = [
                        slave_id,           # 通讯地址 = 当前从机
                        2,                  # 波特率代码：9600
                        0,                  # 校验位代码：无校验
                        year_lo, year_hi,   # 年（小端）
                        now.tm_mon, now.tm_mday,
                        now.tm_hour, now.tm_min, now.tm_sec,
                    ]
                    resp = [slave_id, fc, len(header) + len(payload)] + header + payload
            elif byte_count == 0x07:
                # 设备基本信息标识读取响应（TLV 格式）：
                #   <slave> 66 <byteCount> 81 <TLV×3> <CRC×2>
                # TLV 格式：<type=0x21> <id> <sub> <data_len> <data×data_len>
                prefix = [0x81]
                # 21 01：设备型号 "RDM" + 13 字节 0x00 填充（共 16 字节）
                model_data = list(b"RDM") + [0x00] * 13
                tlv_model = [0x21, 0x01, 0x05, len(model_data)] + model_data
                # 21 02：表计 ID（H）示例 "C1C408200000"（6 字节）
                mid_h_data = [0xC1, 0xC4, 0x08, 0x20, 0x00, 0x00]
                tlv_mid_h = [0x21, 0x02, 0x04, len(mid_h_data)] + mid_h_data
                # 21 03：传感器类型 0x01 = SF6数字化密度表（1 字节）
                tlv_sensor = [0x21, 0x03, 0x20, 0x01, 0x01]
                payload = prefix + tlv_model + tlv_mid_h + tlv_sensor
                resp = [slave_id, fc, len(payload)] + payload
            elif byte_count == 0x09:
                # 阈值读取响应（38 字节）：
                #   <slave> 66 21 81 [DI×2 fmt×2 float32_LE×4]×4 <CRC×2>
                # 模拟：4 组阈值用 4 个不同演示值
                from ..protocol.modbus_protocol import (
                    GW_THRESHOLD_DI_ALARM, GW_THRESHOLD_DI_LOCK1,
                    GW_THRESHOLD_DI_LOCK2, GW_THRESHOLD_DI_OVERPRESS,
                    float32_to_bytes_le,
                )
                mock_values = {
                    GW_THRESHOLD_DI_ALARM:     0.45,  # 报警节点阈值
                    GW_THRESHOLD_DI_LOCK1:     0.35,  # 闭锁1阈值
                    GW_THRESHOLD_DI_LOCK2:     0.30,  # 闭锁2阈值
                    GW_THRESHOLD_DI_OVERPRESS: 0.55,  # 超压节点阈值
                }
                groups = []
                for di in (GW_THRESHOLD_DI_ALARM, GW_THRESHOLD_DI_LOCK1,
                           GW_THRESHOLD_DI_LOCK2, GW_THRESHOLD_DI_OVERPRESS):
                    di_bytes = [(di >> 8) & 0xFF, di & 0xFF]
                    fmt_bytes = [0x26, 0x04]  # 协议固定：4 字节 float32
                    data_bytes = float32_to_bytes_le(mock_values[di])
                    groups.extend(di_bytes + fmt_bytes + data_bytes)
                prefix = [0x81]
                payload = prefix + groups
                resp = [slave_id, fc, len(payload)] + payload
            else:
                # 国网协议写命令：按"回显请求"约定返回。
                # 请求已包含 CRC → 直接回传，不再追加 CRC。
                resp = list(req)
                is_echo = True
        elif fc == 0x06:
            # 写单寄存器：echo 请求（请求已含 CRC，直接回传）
            resp = list(req)
            is_echo = True
        else:
            # 其他功能码：默认 echo
            resp = list(req)
            is_echo = True

        if not is_echo:
            # 读响应：需要计算并追加 CRC
            from ..protocol.modbus_protocol import append_crc
            resp = append_crc(resp)
        # echo 路径：resp 已是完整请求帧（含 CRC），直接返回

        resp_bytes = bytes(resp)
        self.rx_bytes += len(resp_bytes)
        self.rx_frames += 1
        return resp_bytes

    def _on_data_received(self, data: bytes):
        """读线程收到数据的回调（真实模式）"""
        self.rx_bytes += len(data)
        self.rx_frames += 1
        self.data_received.emit(data)

    # ===== 统计 =====

    def get_stats(self) -> dict:
        """获取通信统计"""
        return {
            "tx_bytes": self.tx_bytes,
            "rx_bytes": self.rx_bytes,
            "tx_frames": self.tx_frames,
            "rx_frames": self.rx_frames,
            "crc_errors": self.crc_errors,
            "tx_failures": self.tx_failures,
        }

    def reset_stats(self):
        """重置统计（connect 成功时自动调用，开始新的统计会话）"""
        self.tx_bytes = 0
        self.rx_bytes = 0
        self.tx_frames = 0
        self.rx_frames = 0
        self.crc_errors = 0
        self.tx_failures = 0


# 全局单例
serial_manager = SerialManager()
