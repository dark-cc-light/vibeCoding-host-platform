"""
界面对后台的调用方法测试（src/service/api.py）

串口用替身，配置用一个内存里的假 store，历史库指到临时目录：不碰真实的 config/ 和 save/。
真实进程级的通话（标准输入输出、--root、退出）见 tests/test_backend_process.py。

运行：
    cd vibe-hmi
    .venv/Scripts/python.exe -m pytest tests/test_service_api.py -v
"""
import json
import struct
import threading
import time
from types import SimpleNamespace

import pytest

from src import history_db
from src.protocol import modbus_protocol as mp
from src.serial import serial_manager as sm_module
from src.service import api, rpc
from src.service.poller import Poller


class FakeSerial:
    """替身串口：能打开，永远不回数据"""

    created = []  # 每次构造记下参数，用来断言"参数不对时根本没去开串口"

    def __init__(self, **kwargs):
        FakeSerial.created.append(kwargs)
        self.portstr = kwargs.get("port")
        self.is_open = True
        self.rx = bytearray()

    @property
    def in_waiting(self):
        return len(self.rx)

    def read(self, n):
        data = bytes(self.rx[:n])
        del self.rx[:n]
        return data

    def write(self, data):
        return len(data)

    def flush(self):
        pass

    def close(self):
        self.is_open = False


class EchoSerial(FakeSerial):
    """替身串口：对 Modbus 读请求回一帧合法响应（float32 = 12.5），过几毫秒才到，模拟设备延时"""

    VALUE = 12.5

    def write(self, data):
        threading.Timer(0.005, self._respond, args=(bytes(data),)).start()
        return len(data)

    def _respond(self, request):
        if len(request) >= 8 and request[0] == 1 and request[1] == 0x03:
            payload = list(struct.pack(">f", self.VALUE))
            self.rx += bytes(mp.append_crc([request[0], 0x03, len(payload)] + payload))


class NanSerial(EchoSerial):
    """替身串口：读请求回的是 float32 的 NaN（传感器没启动的设备就这样回）"""

    VALUE = float("nan")


class BrokenSerial:
    """替身串口：一打开就失败（端口不存在）"""

    def __init__(self, **kwargs):
        raise sm_module.serial.SerialException("could not open port 'COM_NONE'")


class FakeStore:
    """一台设备、一个采样参数的内存配置（接口和 store.Store 保持一致）"""

    def __init__(self):
        self.devices = [{"id": "dev-1", "name": "测试设备", "slave_id": 1, "desc": "", "location": ""}]
        self.current_device_id = "dev-1"
        self.params = {"dev-1": [
            {"name": "temperature", "address": "1000", "type": "float32",
             "decimals": 4, "unit": "℃", "category": "采样参数"},
        ]}
        self.connection_state = "disconnected"
        self.current_port = ""
        self.policy = {"enable": True, "timeout": 10, "unit": "分钟", "scope": "全部设备"}
        self.alarms = [{"device_id": "dev-1", "acknowledged": False}, {"device_id": "dev-1", "acknowledged": True}]

    def get_device(self, device_id=None):
        did = device_id or self.current_device_id
        return next((d for d in self.devices if d["id"] == did), None)

    def get_slave_id(self, device_id=None):
        return self.get_device(device_id)["slave_id"]

    def param_count(self, device_id=None):
        return len(self._cur_params(device_id))

    def _cur_params(self, device_id=None):
        return self.params[device_id or self.current_device_id]

    def sample_params(self, device_id=None):
        return [p for p in self._cur_params(device_id) if p.get("category") == "采样参数"]

    def unack_count(self, existing_only=False):
        ids = {d["id"] for d in self.devices} if existing_only else None
        return sum(1 for alarm in self.alarms
                   if not alarm.get("acknowledged") and (ids is None or alarm.get("device_id") in ids))


class Capture:
    """收集后台推给界面的协议消息"""

    def __init__(self):
        self.messages = []
        self.lock = threading.Lock()

    def write(self, text):
        for line in text.split("\n"):
            if line:
                with self.lock:
                    self.messages.append(json.loads(line))
        return len(text)

    def flush(self):
        pass

    def count(self, predicate):
        with self.lock:
            return sum(1 for message in self.messages if predicate(message))

    def wait_for(self, predicate, timeout=2.0):
        """等到出现满足条件的消息；超时返回 None"""
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            with self.lock:
                for message in self.messages:
                    if predicate(message):
                        return message
            time.sleep(0.005)
        return None


@pytest.fixture
def backend(monkeypatch, tmp_path):
    """一套隔离的后台：替身串口 + 假配置 + 临时历史库 + 快速超时"""
    monkeypatch.setattr(sm_module.serial, "Serial", FakeSerial)
    monkeypatch.setattr(FakeSerial, "created", [])
    monkeypatch.setattr(api, "store", FakeStore())
    monkeypatch.setattr(history_db, "_DB_DIR", str(tmp_path))
    monkeypatch.setattr(history_db, "DB_PATH", str(tmp_path / "history.db"))
    # 无响应时快速超时，测试不用干等。但也不能太短：替身串口用 threading.Timer(0.005) 延后回包，
    # Windows 上定时器的粒度有十几毫秒，机器一忙 20 毫秒的超时就等不到回包了（2026-11-27 这个用例因此偶发失败）
    monkeypatch.setitem(mp.CONFIG, "timeout_ms", 80)
    monkeypatch.setitem(mp.CONFIG, "max_retries", 0)
    out = Capture()
    server = rpc.RpcServer(out=out)
    state = SimpleNamespace(methods=api.build_methods(server), out=out, shutdown=server.on_shutdown)
    yield state
    state.shutdown()  # 停轮询、断串口


def wait_until(condition, timeout=2.0):
    """等到 condition 为真；超时返回 False"""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if condition():
            return True
        time.sleep(0.005)
    return False


def _error_code(backend, name, params):
    with pytest.raises(rpc.RpcError) as caught:
        backend.methods[name](params)
    return caught.value.code


class TestApp:
    def test_ping_and_info(self, backend):
        methods = backend.methods
        assert methods["app.ping"]({}) == {"pong": True}
        info = methods["app.info"]({})
        assert info["version"] == api.APP_VERSION and info["root"] and info["python"]


class TestSerial:
    def test_connect_emits_state_and_reports_port(self, backend):
        methods, out = backend.methods, backend.out
        assert methods["serial.connect"]({"port": "COM_FAKE"}) == {"ok": True, "error": ""}
        event = out.wait_for(lambda m: m.get("event") == "serial.state")
        assert event["params"]["connected"] is True and event["params"]["port"] == "COM_FAKE"
        assert methods["serial.get_state"]({})["port"] == "COM_FAKE"
        assert api.store.connection_state == "connected" and api.store.current_port == "COM_FAKE"

    def test_connect_passes_serial_settings_through(self, backend):
        backend.methods["serial.connect"]({"port": "COM_FAKE", "baudrate": 9600, "parity": "e", "stopbits": 2})
        assert FakeSerial.created == [{
            "port": "COM_FAKE", "baudrate": 9600, "bytesize": 8, "parity": "E", "stopbits": 2.0,
            "timeout": 0.1,
        }]

    def test_connect_failure_returns_friendly_error(self, backend, monkeypatch):
        methods, out = backend.methods, backend.out
        monkeypatch.setattr(sm_module.serial, "Serial", BrokenSerial)
        result = methods["serial.connect"]({"port": "COM_NONE"})
        assert result["ok"] is False and "COM_NONE" in result["error"]
        assert out.count(lambda m: m.get("event") == "serial.state") == 0, "连接失败不该报成已连接"

    def test_bad_params_are_rejected_before_touching_serial(self, backend):
        methods = backend.methods
        for params in ({"port": "COM_FAKE", "baudrate": "fast"}, {"port": ""}, {"port": 3},
                       {"port": "COM_FAKE", "parity": "X"}, {"port": "COM_FAKE", "stopbits": 3},
                       {"port": "COM_FAKE", "bytesize": True}):
            assert _error_code(backend, "serial.connect", params) == rpc.INVALID_PARAMS, params
        assert FakeSerial.created == [], "参数不对就不该去开串口"
        assert methods["serial.get_state"]({})["connected"] is False

    def test_send_converts_hex_and_refuses_when_disconnected(self, backend):
        methods = backend.methods
        with pytest.raises(rpc.RpcError, match="串口未连接"):
            methods["serial.send"]({"hex": "01 03"})
        assert methods["serial.connect"]({"port": "COM_FAKE"})["ok"]
        assert methods["serial.send"]({"hex": "01 03 00 00"}) == {"ok": True}
        stats = methods["serial.get_state"]({})["stats"]
        assert (stats["tx_bytes"], stats["tx_frames"]) == (4, 1)
        assert _error_code(backend, "serial.send", {"hex": "ZZ"}) == rpc.INVALID_PARAMS

    def test_received_bytes_are_pushed_as_hex_events(self, backend):
        methods, out = backend.methods, backend.out
        methods["serial.connect"]({"port": "COM_FAKE"})
        sm_module.serial_manager._on_data_received(b"\x01\x03\xab")  # 读线程收到数据时就是这样调的
        event = out.wait_for(lambda m: m.get("event") == "serial.data")
        assert event["params"] == {"hex": "0103AB"}

    def test_shutdown_unsubscribes_and_closes_serial(self, backend):
        methods, out = backend.methods, backend.out
        methods["serial.connect"]({"port": "COM_FAKE"})
        backend.shutdown()
        assert methods["serial.get_state"]({})["connected"] is False
        assert out.count(lambda m: m.get("event") == "serial.state") == 1, "收尾时断开串口不再通知界面"
        sm_module.serial_manager._on_data_received(b"\x01")  # 已退订：不会再往界面推
        assert out.count(lambda m: m.get("event") == "serial.data") == 0


class TestPoll:
    def test_start_requires_connection_and_params(self, backend, monkeypatch):
        methods = backend.methods
        with pytest.raises(rpc.RpcError, match="串口未连接"):
            methods["poll.start"]({})
        methods["serial.connect"]({"port": "COM_FAKE"})
        monkeypatch.setattr(api.store, "params", {"dev-1": []})
        with pytest.raises(rpc.RpcError, match="没有采样参数"):
            methods["poll.start"]({})

    def test_read_values_reach_ui_and_history(self, backend, monkeypatch):
        """设备正常回包：读数推给界面，并写进历史库"""
        monkeypatch.setattr(sm_module.serial, "Serial", EchoSerial)
        methods, out = backend.methods, backend.out
        methods["serial.connect"]({"port": "COM_FAKE"})
        state = methods["poll.start"]({"interval_s": 0.2})
        assert state == {"running": True, "device_id": "dev-1", "interval_s": 0.2, "param_count": 1}
        tick = out.wait_for(lambda m: m.get("event") == "poll.tick")
        assert tick["params"]["device_id"] == "dev-1"
        assert tick["params"]["values"] == {
            "temperature": {"ok": True, "value": EchoSerial.VALUE, "error": ""}}
        # at 是这一轮读完的时刻（毫秒时间戳）：实时监控页按它画曲线上的点
        assert isinstance(tick["params"]["at"], int) and abs(tick["params"]["at"] - time.time() * 1000) < 60_000
        # 轮询的收发帧作为日志行推给界面
        assert out.wait_for(lambda m: m.get("event") == "log.line" and m["params"]["label"] == "TX")
        assert out.wait_for(lambda m: m.get("event") == "log.line" and m["params"]["label"] == "RX")
        methods["poll.stop"]({})
        assert history_db.get_record_count() >= 1, "读成功的数据应该写进历史库"

    def test_timeout_is_reported_as_failure_not_zero(self, backend):
        """替身串口不回数据：每一轮都是"超时"，不能出现模拟出来的假读数，也不能画成 0"""
        methods, out = backend.methods, backend.out
        methods["serial.connect"]({"port": "COM_FAKE"})
        methods["poll.start"]({"interval_s": 0.2})
        tick = out.wait_for(lambda m: m.get("event") == "poll.tick")
        assert tick["params"]["values"] == {
            "temperature": {"ok": False, "value": None, "error": "超时"}}
        methods["poll.stop"]({})
        assert history_db.get_record_count() == 0, "读失败的数据不该写进历史库"

    def test_nan_reading_is_data_not_failure(self, backend, monkeypatch):
        """传感器没启动时设备回的是 NaN：算读到了，不是读取失败——推给界面的 value 是文字 "NaN"，历史库里留着这一行（值是 NULL）"""
        monkeypatch.setattr(sm_module.serial, "Serial", NanSerial)
        methods, out = backend.methods, backend.out
        methods["serial.connect"]({"port": "COM_FAKE"})
        methods["poll.start"]({"interval_s": 0.2})
        tick = out.wait_for(lambda m: m.get("event") == "poll.tick")
        assert tick["params"]["values"] == {"temperature": {"ok": True, "value": "NaN", "error": ""}}
        methods["poll.stop"]({})
        rows = history_db.query("dev-1")
        assert rows, "NaN 也是采到的数据：历史库里要留着这一行"
        assert all(row["value"] is None for row in rows), rows

    def test_nonfinite_values_are_written_as_text(self):
        """推给界面的读数：读到了但不是有限数的写成文字（JSON 里放不了 NaN），读失败的照旧是 None，其它原样"""
        values = {
            "ppm": {"ok": True, "value": float("nan"), "error": ""},
            "top": {"ok": True, "value": float("inf"), "error": ""},
            "bottom": {"ok": True, "value": float("-inf"), "error": ""},
            "temp": {"ok": True, "value": 23.6, "error": ""},
            "count": {"ok": True, "value": 3, "error": ""},
            "lost": {"ok": False, "value": 0.0, "error": "超时"},
        }
        assert Poller._for_ui(values) == {
            "ppm": {"ok": True, "value": "NaN", "error": ""},
            "top": {"ok": True, "value": "Infinity", "error": ""},
            "bottom": {"ok": True, "value": "-Infinity", "error": ""},
            "temp": {"ok": True, "value": 23.6, "error": ""},
            "count": {"ok": True, "value": 3, "error": ""},
            "lost": {"ok": False, "value": None, "error": "超时"},
        }

    def test_state_is_pushed_every_second_while_connected(self, backend, monkeypatch):
        """连接期间收发统计一直在变，却没有事件可跟：后台每秒推一次状态，断开后不再推"""
        monkeypatch.setattr(api._Ticker, "INTERVAL", 0.02)
        methods, out = backend.methods, backend.out
        methods["serial.connect"]({"port": "COM_FAKE"})
        wait_until(lambda: out.count(lambda m: m.get("event") == "serial.state") >= 3)
        assert out.count(lambda m: m.get("event") == "serial.state") >= 3
        methods["serial.disconnect"]({})
        time.sleep(0.1)
        settled = out.count(lambda m: m.get("event") == "serial.state")
        time.sleep(0.1)
        assert out.count(lambda m: m.get("event") == "serial.state") == settled, "断开后不该再推"

    def test_polling_stops_when_serial_closes(self, backend):
        methods, out = backend.methods, backend.out
        methods["serial.connect"]({"port": "COM_FAKE"})
        assert methods["poll.start"]({"interval_s": 0.2})["running"] is True
        methods["serial.disconnect"]({})
        assert methods["poll.get_state"]({})["running"] is False
        # 界面靠这个事件知道采样停了（串口刚好在一轮收发的中间被关掉时，轮询线程也不能带着异常死掉）
        stopped = out.wait_for(lambda m: m.get("event") == "poll.stopped")
        assert stopped is not None and "断开" in stopped["params"]["reason"]

    def test_interval_has_a_floor(self, backend):
        methods = backend.methods
        methods["serial.connect"]({"port": "COM_FAKE"})
        assert _error_code(backend, "poll.configure", {"interval_s": 0.01}) == rpc.INVALID_PARAMS
        assert _error_code(backend, "poll.configure", {"interval_s": "1"}) == rpc.INVALID_PARAMS


class TestDevicesAndParams:
    def test_list_and_switch_current_device(self, backend):
        methods = backend.methods
        assert methods["device.list"]({})["devices"] == [
            {"id": "dev-1", "name": "测试设备", "slave_id": 1, "desc": "", "location": "", "param_count": 1}]
        assert methods["device.get_current"]({}) == {"device_id": "dev-1"}
        assert methods["device.set_current"]({"device_id": "dev-1"}) == {"device_id": "dev-1"}
        with pytest.raises(rpc.RpcError, match="设备不存在"):
            methods["device.set_current"]({"device_id": "nope"})

    def test_param_list_filters_by_category(self, backend, monkeypatch):
        methods = backend.methods
        monkeypatch.setattr(api.store, "params", {"dev-1": [
            {"name": "temperature", "category": "采样参数"},
            {"name": "alarm_limit", "category": "配置参数"},
        ]})

        def names(category):
            return [p["name"] for p in methods["param.list"]({"category": category})["params"]]

        assert names("采样参数") == ["temperature"]
        assert names("配置参数") == ["alarm_limit"]
        assert names("all") == ["temperature", "alarm_limit"]

    def test_policy_and_unacknowledged_alarms(self, backend):
        """设备总览页要显示的数字：离线阈值、未确认报警"""
        methods = backend.methods
        result = methods["policy.get"]({})
        assert result["policy"] == {"enable": True, "timeout": 10, "unit": "分钟", "scope": "全部设备"}
        assert result["defaults"] == api.DEFAULT_POLICY
        assert methods["alarms.unack_count"]({}) == {"count": 1}
