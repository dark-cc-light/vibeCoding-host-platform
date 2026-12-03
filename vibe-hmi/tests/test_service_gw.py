"""
国网协议参数读写的测试（src/service/gw.py，以及 api.py 里的 gw.* 方法）。

设备用一个按协议回包的替身，串口收发由 transact 传进去：全程不碰串口，也不碰真实的 config/ 和 save/。
替身可以指定"第几步写入不回包""哪一次回包 CRC 错"，用来验证分步写入在失败时停在哪一步、怎么报告。

运行：
    cd vibe-hmi
    .venv/Scripts/python.exe -m pytest tests/test_service_gw.py -v
"""
import struct
from types import SimpleNamespace

import pytest

from src.protocol import modbus_protocol as mp
from src.serial import serial_manager as sm_module
from src.service import api, gw, rpc


class FakeDevice:
    """国网设备的替身。记下收到的每一帧，按协议回包"""

    def __init__(self, addr=7, baud_code=2, parity_code=0, when=(2026, 11, 30, 9, 30, 15),
                 model="RDM-1", meter_id="C1C4192927C1", sensor_type_code=1, sensor_word=0x0005,
                 realtime=None, thresholds=None, fail_at=None, corrupt_at=None, raise_at=None):
        self.addr, self.baud_code, self.parity_code, self.when = addr, baud_code, parity_code, when
        self.model, self.meter_id, self.sensor_type_code = model, meter_id, sensor_type_code
        self.sensor_word = sensor_word
        # 实时数据 / 阈值：DI → 值（None 表示回全 FF）
        self.realtime = realtime if realtime is not None else {
            mp.GW_REALTIME_DI_DENSITY: 0.5, mp.GW_REALTIME_DI_TEMP: 20.25,
            mp.GW_REALTIME_DI_PRESSURE: None, mp.GW_REALTIME_DI_WATER: 12.5}
        self.thresholds = thresholds if thresholds is not None else {
            mp.GW_THRESHOLD_DI_ALARM: 0.6, mp.GW_THRESHOLD_DI_LOCK1: 0.7,
            mp.GW_THRESHOLD_DI_LOCK2: None, mp.GW_THRESHOLD_DI_OVERPRESS: 0.9}
        self.received: list[list[int]] = []
        # 失败注入（从 1 数）：正数是第几帧（读和写都算），负数是第几次写入
        self.fail_at = fail_at          # 不回包
        self.corrupt_at = corrupt_at    # 回包 CRC 错
        self.raise_at = raise_at        # 串口抛异常

    @property
    def writes(self):
        return [frame for frame in self.received if not self._is_read(frame)]

    @staticmethod
    def _is_read(frame):
        return frame[1] == 0x66 and frame[3] == 0x01

    def _answer(self, frame) -> list[int]:
        slave = frame[0]
        if frame[1] == 0x10:                                   # 写设备基本信息：回显
            return list(frame)
        if frame[1] != 0x66:
            raise AssertionError(f"意料之外的功能码：{frame}")
        if frame[3] != 0x01:                                   # 0x66 的写命令：回显
            return list(frame)
        di = (frame[4] << 8) | frame[5]
        if di == 0x2000:                                       # 读表计通信标识
            year, month, day, hour, minute, second = self.when
            return mp.append_crc([slave, 0x66, 0x0F, 0x81, 0x20, 0x00, 0x41, 0x0A,
                                  self.addr, self.baud_code, self.parity_code,
                                  year & 0xFF, (year >> 8) & 0xFF, month, day, hour, minute, second])
        if di == 0x2201:                                       # 读传感器状态
            return mp.append_crc([slave, 0x66, 0x07, 0x81, 0x22, 0x01, 0x04, 0x02,
                                  self.sensor_word & 0xFF, (self.sensor_word >> 8) & 0xFF])
        if di == 0x2101:                                       # 读设备基本信息（三个 TLV）
            model = self.model.encode("ascii")[:16]
            payload = [0x81]
            payload += [0x21, 0x01, 0x05, 0x10] + list(model) + [0] * (16 - len(model))
            payload += [0x21, 0x02, 0x04, 0x06] + list(bytes.fromhex(self.meter_id))
            payload += [0x21, 0x03, 0x20, 0x01, self.sensor_type_code]
            return mp.append_crc([slave, 0x66, len(payload)] + payload)
        table = {0x2202: self.realtime, 0x2206: self.thresholds}[di]
        payload = [0x81]
        for item_di, value in table.items():
            data = [0xFF, 0xFF, 0xFF, 0xFF] if value is None else list(struct.pack("<f", value))
            payload += [(item_di >> 8) & 0xFF, item_di & 0xFF, 0x26, 0x04] + data
        return mp.append_crc([slave, 0x66, len(payload)] + payload)

    def transact(self, data: bytes) -> bytes | None:
        frame = list(data)
        assert mp.verify_crc(frame), "发出来的帧 CRC 不对"
        self.received.append(frame)
        write = not self._is_read(frame)
        ordinal = len([item for item in self.received if not self._is_read(item)]) if write else 0

        def hit(setting):
            """setting 是正数：第几帧（读和写都算）；负数：第几次写入"""
            return setting is not None and (setting == len(self.received) or (setting < 0 and write and -setting == ordinal))

        if hit(self.raise_at):
            raise OSError("串口被拔掉了")
        if hit(self.fail_at):
            return None
        response = self._answer(frame)
        if hit(self.corrupt_at):
            response[-1] ^= 0xFF
        return bytes(response)


def _is_write(frame):
    return not (frame[1] == 0x66 and frame[3] == 0x01)


class Recorder:
    """替身串口：转给 FakeDevice，并记下上位机这一端切换波特率的顺序"""

    def __init__(self, device, switch_ok=True):
        self.device = device
        self.switch_ok = switch_ok
        self.events: list[str] = []

    def transact(self, data):
        self.events.append("send " + gw.hex_of(list(data))[:23])
        return self.device.transact(data)

    def set_baudrate(self, rate):
        self.events.append(f"baud {rate}")
        return self.switch_ok


# ===== 表计通信标识 =====

class TestComm:
    def test_read(self):
        device = FakeDevice()
        result = gw.read_comm(device.transact, 7)
        assert result == {"ok": True, "addr": 7, "baud_code": 2, "parity_code": 0,
                          "datetime": [2026, 11, 30, 9, 30, 15],
                          "log": [{"label": "读取", "request": gw.hex_of(device.received[0]),
                                   "response": gw.hex_of(list(device._answer(device.received[0])))}]}
        assert device.received[0] == mp.build_gw_read_frame(7)

    def test_write_goes_in_order_and_switches_baudrate_right_after_the_first_step(self):
        recorder = Recorder(FakeDevice())
        result = gw.write_comm(recorder.transact, 7, 20, 3, 1, [2026, 12, 1, 8, 5, 9], recorder.set_baudrate)
        assert result["ok"] is True and result["addr"] == 20 and result["datetime"] == [2026, 12, 1, 8, 5, 9]
        frames = recorder.device.received
        # 波特率 → 奇偶校验位 → 日期时间 → 通信地址：帧里的从机地址都是设备现在的地址 7
        assert [item["label"] for item in result["log"]] == ["波特率", "奇偶校验位", "日期时间", "通信地址"]
        assert [frame[5] for frame in frames] == [0x02, 0x03, 0x04, 0x01]
        assert all(frame[0] == 7 for frame in frames)
        assert frames[2][8:15] == [2026 & 0xFF, 2026 >> 8, 12, 1, 8, 5, 9]   # 数据从第 9 个字节起，年份小端
        assert frames[3][8] == 20
        # 写完波特率立刻把上位机的波特率换成 19200，后面的步骤才发得出去
        assert recorder.events[1] == "baud 19200" and recorder.events.index("baud 19200") == 1
        assert len(recorder.events) == 5

    def test_write_without_a_baudrate_switcher_still_works(self):
        device = FakeDevice()
        assert gw.write_comm(device.transact, 1, 1, 0, 0, [2026, 1, 1, 0, 0, 0])["ok"] is True

    @pytest.mark.parametrize("how, reason", [
        ({"fail_at": -2}, "第 2 步「奇偶校验位」失败：设备无响应（超时）"),
        ({"fail_at": -4}, "第 4 步「通信地址」失败：设备无响应（超时）"),
        ({"corrupt_at": -3}, "第 3 步「日期时间」失败：回包校验失败（FC/CRC 不通过）"),
        ({"raise_at": -1}, "第 1 步「波特率」失败：串口异常：串口被拔掉了"),
    ])
    def test_write_stops_at_the_failed_step(self, how, reason):
        device = FakeDevice(**how)
        with pytest.raises(gw.GwError) as caught:
            gw.write_comm(device.transact, 7, 20, 3, 1, [2026, 12, 1, 8, 5, 9], Recorder(FakeDevice()).set_baudrate)
        assert caught.value.reason == reason
        failed_step = -list(how.values())[0]
        assert len(device.received) == failed_step, "失败之后不再发后面的步骤"
        assert any(line.startswith(f"已完成 {failed_step - 1} / 4 步") for line in caught.value.lines)
        assert any(line.startswith("请求：") for line in caught.value.lines)

    def test_baudrate_switch_failure_stops_the_write(self):
        recorder = Recorder(FakeDevice(), switch_ok=False)
        with pytest.raises(gw.GwError, match="第 1 步「波特率」失败：切换串口波特率到 4800 失败"):
            gw.write_comm(recorder.transact, 7, 20, 1, 1, [2026, 12, 1, 8, 5, 9], recorder.set_baudrate)
        assert len(recorder.device.received) == 1

    @pytest.mark.parametrize("params", [
        dict(addr=0, baud_code=2, parity_code=0, when=[2026, 1, 1, 0, 0, 0]),
        dict(addr=248, baud_code=2, parity_code=0, when=[2026, 1, 1, 0, 0, 0]),
        dict(addr=1, baud_code=4, parity_code=0, when=[2026, 1, 1, 0, 0, 0]),
        dict(addr=1, baud_code=2, parity_code=3, when=[2026, 1, 1, 0, 0, 0]),
        dict(addr=1, baud_code=2, parity_code=0, when=[1999, 1, 1, 0, 0, 0]),   # 年份超出协议范围
        dict(addr=1, baud_code=2, parity_code=0, when=[2026, 13, 1, 0, 0, 0]),
        dict(addr=1, baud_code=2, parity_code=0, when=[2026, 1, 1, 0, 0]),
    ])
    def test_invalid_values_are_rejected_before_anything_is_sent(self, params):
        device = FakeDevice()
        with pytest.raises(ValueError):
            gw.write_comm(device.transact, 7, params["addr"], params["baud_code"], params["parity_code"], params["when"])
        assert device.received == []

    def test_read_failures(self):
        silent = FakeDevice(fail_at=1)     # 第一帧就不回包
        with pytest.raises(gw.GwError) as caught:
            gw.read_comm(silent.transact, 7)
        assert caught.value.reason == "设备无响应（超时）。请检查串口连接和从机地址。"
        assert caught.value.lines == [f"请求  {gw.hex_of(mp.build_gw_read_frame(7))}"]

        corrupt = FakeDevice(corrupt_at=1)
        with pytest.raises(gw.GwError) as caught:
            gw.read_comm(corrupt.transact, 7)
        assert caught.value.reason == "响应帧解析失败。"
        assert caught.value.lines[0].startswith("请求  ") and caught.value.lines[1].startswith("响应  ")
        assert "FC=0x66" in caught.value.lines[2]


# ===== 设备基本信息 =====

class TestDevice:
    def test_meter_id_encodes_and_decodes(self):
        meter = gw.encode_meter_id("C1C4", "c", "09", 600001)
        assert meter == {"meter_id_h": "C1C4192927C1", "meter_id_d": "49604-c-09-0600001"}
        decoded = gw.decode_meter_id(bytes.fromhex(meter["meter_id_h"]))
        assert decoded == {"vendor_hex": "C1C4", "ver_label": "c", "ver_num": "09",
                           "serial": 600001, "meter_id_d": "49604-c-09-0600001"}   # 解码回来和编码前一致

    def test_meter_id_edges(self):
        assert gw.encode_meter_id("0000", "a", "01", 300001)["meter_id_h"] == "0000082493E1"
        assert gw.encode_meter_id("FFFF", "z", "10", 999999)["meter_id_h"] == "FFFFD14F423F"
        for bad in (("", "a", "01", 1), ("GG", "a", "01", 1), ("C1C4", "A", "01", 1),
                    ("C1C4", "a", "1", 1), ("C1C4", "a", "11", 1), ("C1C4", "a", "01", 1)):
            with pytest.raises(ValueError):
                gw.encode_meter_id(*bad)

    def test_decode_clamps_serial_into_the_allowed_range(self):
        decoded = gw.decode_meter_id([0xC1, 0xC4, 0x08, 0x00, 0x00, 0x00])
        assert decoded["serial"] == gw.SERIAL_MIN and decoded["ver_label"] == "a" and decoded["ver_num"] == "01"

    def test_read(self):
        device = FakeDevice()
        result = gw.read_device(device.transact, 7)
        assert result["ok"] and result["model"] == "RDM-1" and result["meter_id_h"] == "C1C4192927C1"
        assert result["vendor_hex"] == "C1C4" and result["ver_label"] == "c" and result["ver_num"] == "09"
        assert result["serial"] == 600001 and result["sensor_type"] in mp.GW_SENSOR_TYPE_MAP.values()

    def test_write_goes_meter_id_then_model(self):
        device = FakeDevice()
        result = gw.write_device(device.transact, 7, "C1C4192927C1", "RDM-2")
        assert result["ok"] and [item["label"] for item in result["log"]] == ["表计ID", "设备型号"]
        frames = device.received
        assert frames[0][:7] == [7, 0x10, 0x07, 0xD0, 0x00, 0x03, 0x06] and bytes(frames[0][7:13]) == bytes.fromhex("C1C4192927C1")
        assert frames[1][:7] == [7, 0x10, 0x07, 0xDC, 0x00, 0x08, 0x10]
        assert bytes(frames[1][7:23]) == b"RDM-2" + b"\x00" * 11    # 不足 16 字节补 0

    def test_write_rejects_bad_values_before_sending(self):
        device = FakeDevice()
        with pytest.raises(ValueError):
            gw.write_device(device.transact, 7, "C1C4192927C1", "   ")
        with pytest.raises(ValueError):
            gw.write_device(device.transact, 7, "XYZ", "RDM")
        assert device.received == []

    def test_write_stops_when_the_first_step_gets_no_response(self):
        device = FakeDevice(fail_at=-1)
        with pytest.raises(gw.GwError) as caught:
            gw.write_device(device.transact, 7, "C1C4192927C1", "RDM-2")
        assert caught.value.reason == "第 1 步「表计ID」失败：设备无响应（超时）"
        assert len(device.received) == 1


# ===== 传感器状态、实时数据、阈值 =====

class TestStatusAndValues:
    def test_sensor_bits(self):
        result = gw.read_sensor(FakeDevice(sensor_word=0x0005).transact, 1)   # Bit0、Bit2 为 1
        assert result["sensor_status"] is True and result["liquefaction_alarm"] is True
        assert result["leak_alarm"] is False and result["overpressure_alarm"] is False
        clean = gw.read_sensor(FakeDevice(sensor_word=0).transact, 1)
        assert not any(value for key, value in clean.items() if key != "ok" and isinstance(value, bool))
        every = gw.read_sensor(FakeDevice(sensor_word=0x03FF).transact, 1)
        assert all(every[key] for key in ("leak_alarm", "lock2_wiring_fault", "alarm_action", "overpressure_alarm"))

    def test_realtime_keeps_invalid_items_as_none(self):
        result = gw.read_realtime(FakeDevice().transact, 1)
        assert (result["density"], result["temp"], result["pressure"], result["water"]) == pytest.approx((0.5, 20.25, None, 12.5), nan_ok=True)

    def test_thresholds_read_missing_items_as_none(self):
        result = gw.read_thresholds(FakeDevice().transact, 1)
        assert (result["alarm"], result["lock1"], result["lock2"], result["overpress"]) == pytest.approx((0.6, 0.7, None, 0.9), nan_ok=True)

    def test_write_thresholds_in_order_with_float32_little_endian(self):
        device = FakeDevice()
        result = gw.write_thresholds(device.transact, 1, {"alarm": 0.6, "lock1": 0, "lock2": None, "overpress": -1.25})
        assert result["ok"] and [item["label"] for item in result["log"]] == ["报警节点阈值", "闭锁1阈值", "闭锁2阈值", "超压节点阈值"]
        frames = device.received
        assert [(frame[4] << 8) | frame[5] for frame in frames] == [0x2206, 0x2207, 0x2208, 0x2209]
        assert frames[0][8:12] == list(struct.pack("<f", 0.6)) == [0x9A, 0x99, 0x19, 0x3F]
        assert frames[1][8:12] == [0, 0, 0, 0]
        assert frames[2][8:12] == [0xFF, 0xFF, 0xFF, 0xFF]       # None 保持"无效 / 未配置"
        assert frames[3][8:12] == list(struct.pack("<f", -1.25))

    def test_write_thresholds_validates_before_sending(self):
        device = FakeDevice()
        for values in ({"alarm": 1}, {"alarm": 1, "lock1": 1, "lock2": 1, "overpress": "x"},
                       {"alarm": 1, "lock1": 1, "lock2": True, "overpress": 1}):
            with pytest.raises(ValueError):
                gw.write_thresholds(device.transact, 1, values)
        assert device.received == []

    def test_write_thresholds_stops_at_the_failed_step(self):
        device = FakeDevice(corrupt_at=-3)
        with pytest.raises(gw.GwError) as caught:
            gw.write_thresholds(device.transact, 1, {"alarm": 1, "lock1": 1, "lock2": 1, "overpress": 1})
        assert caught.value.reason == "第 3 步「闭锁2阈值」失败：回包校验失败（FC/CRC 不通过）"
        assert len(device.received) == 3 and any("已完成 2 / 4 步" in line for line in caught.value.lines)


# ===== 后台方法表（gw.*） =====

@pytest.fixture
def gateway(monkeypatch):
    """后台的 gw.* 方法：串口换成替身，设备列表换成一个会记事的替身"""
    device = FakeDevice(addr=7)
    recorder = Recorder(device)
    store = SimpleNamespace(current_device_id="dev-1", slave_ids={"dev-1": 7, "dev-2": 3}, saved=0)
    def get_device(device_id=None):
        device_id = device_id or "dev-1"
        return {"id": device_id, "slave_id": store.slave_ids[device_id]} if device_id in store.slave_ids else None

    store.get_device = get_device
    store.set_slave_id = lambda slave_id, device_id=None: (store.slave_ids.__setitem__(device_id or "dev-1", slave_id), setattr(store, "saved", store.saved + 1))
    monkeypatch.setattr(api, "store", store)
    monkeypatch.setattr(sm_module.serial_manager, "_is_connected", True)
    monkeypatch.setattr(sm_module.serial_manager, "transact", recorder.transact)
    monkeypatch.setattr(sm_module.serial_manager, "set_baudrate", recorder.set_baudrate)
    return SimpleNamespace(methods=api.build_methods(rpc.RpcServer(out=SimpleNamespace(write=lambda text: len(text), flush=lambda: None))),
                           device=device, recorder=recorder, store=store)


class TestApi:
    def test_not_connected(self, gateway, monkeypatch):
        monkeypatch.setattr(sm_module.serial_manager, "_is_connected", False)
        with pytest.raises(rpc.RpcError, match="串口未连接"):
            gateway.methods["gw.read_comm"]({})
        assert gateway.device.received == []

    def test_unknown_device(self, gateway):
        with pytest.raises(rpc.RpcError, match="设备不存在"):
            gateway.methods["gw.read_comm"]({"device_id": "nope"})

    def test_read_comm_syncs_the_device_address(self, gateway):
        result = gateway.methods["gw.read_comm"]({})
        assert result["ok"] and result["addr"] == 7
        assert gateway.store.slave_ids["dev-1"] == 7 and gateway.store.saved == 1
        # 指定另一台设备：帧里的从机地址是它的地址
        gateway.methods["gw.read_comm"]({"device_id": "dev-2"})
        assert gateway.device.received[-1][0] == 3

    def test_read_comm_with_a_different_address_updates_the_list(self, gateway):
        gateway.device.addr = 9
        assert gateway.methods["gw.read_comm"]({})["addr"] == 9
        assert gateway.store.slave_ids["dev-1"] == 9

    def test_write_comm_updates_the_address_only_after_success(self, gateway):
        result = gateway.methods["gw.write_comm"]({"addr": 20, "baud_code": 2, "parity_code": 0, "datetime": [2026, 12, 1, 8, 5, 9]})
        assert result["ok"] and gateway.store.slave_ids["dev-1"] == 20
        gateway.device.fail_at = -(len(gateway.device.received) + 4)   # 下一次写入的第 4 步不回包
        failed = gateway.methods["gw.write_comm"]({"addr": 30, "baud_code": 2, "parity_code": 0, "datetime": [2026, 12, 1, 8, 5, 9]})
        assert failed == {"ok": False, "reason": "第 4 步「通信地址」失败：设备无响应（超时）", "lines": failed["lines"]}
        assert any("已完成 3 / 4 步" in line for line in failed["lines"])
        assert gateway.store.slave_ids["dev-1"] == 20, "没写成功就不能把地址改掉"

    def test_bad_params(self, gateway):
        for params in ({"addr": "20", "baud_code": 2, "parity_code": 0, "datetime": [2026, 1, 1, 0, 0, 0]},
                       {"addr": 20, "baud_code": 2, "parity_code": 0, "datetime": "2026-01-01"},
                       {"addr": 20, "baud_code": 2, "parity_code": 0, "datetime": [2026, 1, 1, 0, 0]},
                       {"addr": 0, "baud_code": 2, "parity_code": 0, "datetime": [2026, 1, 1, 0, 0, 0]}):
            with pytest.raises(rpc.RpcError) as caught:
                gateway.methods["gw.write_comm"](params)
            assert caught.value.code == rpc.INVALID_PARAMS, params
        with pytest.raises(rpc.RpcError) as caught:
            gateway.methods["gw.write_thresholds"]({"values": [1, 2, 3, 4]})
        assert caught.value.code == rpc.INVALID_PARAMS
        assert gateway.device.received == []

    def test_write_device_computes_the_meter_id_from_the_fields(self, gateway):
        result = gateway.methods["gw.write_device"]({"model": " RDM-9 ", "vendor": "C1C4", "ver_label": "c", "ver_num": "09", "serial": 600001})
        assert result["ok"] and result["meter_id_h"] == "C1C4192927C1" and result["model"] == "RDM-9"
        assert bytes(gateway.device.received[0][7:13]) == bytes.fromhex("C1C4192927C1")
        with pytest.raises(rpc.RpcError) as caught:
            gateway.methods["gw.write_device"]({"model": "RDM", "vendor": "C1C4", "ver_label": "c", "ver_num": "09", "serial": "600001"})
        assert caught.value.code == rpc.INVALID_PARAMS

    def test_reads(self, gateway):
        assert gateway.methods["gw.read_sensor"]({})["sensor_status"] is True
        realtime = gateway.methods["gw.read_realtime"]({})
        assert realtime["temp"] == pytest.approx(20.25) and realtime["pressure"] is None
        assert gateway.methods["gw.read_thresholds"]({})["lock2"] is None
        assert gateway.methods["gw.write_thresholds"]({"values": {"alarm": 1, "lock1": 2, "lock2": None, "overpress": 3}})["ok"]
