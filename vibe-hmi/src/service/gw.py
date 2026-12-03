"""
国网协议参数的读写（国网配置页用）。

帧怎么拼、回包怎么解析在 protocol/modbus_protocol.py（build_gw_* / parse_gw_*）；
这里管的是"一次操作由几步组成、每一步等设备回包再走下一步、失败了停在哪一步、报文流水怎么留"。
这部分原来写在 PySide6 的国网配置页里，页面迁到 Electron 之后搬到后台，界面只负责填表和显示结果。

一次读写就是一次或几次串口收发，在调用它的线程上同步完成（后台里是 rpc 的分发线程）。
串口不在这里拿，而是由 transact 传进来（后台里是 serial_manager.transact，测试里是替身）：
发一帧、等回包，没响应返回 None。

结果统一成两种（都能直接转成 JSON）：
    成功  {"ok": True, ...解析出来的字段, "log": [{"label", "request", "response"}, ...]}
    失败  抛 GwError：reason 是给用户看的一句话，lines 是明细（哪一步、请求、回包）
要写进去的值不合法（地址越界、日期不存在之类）抛 ValueError，由后台的方法表转成"参数错误"。

写入的步骤顺序和旧界面一致，不要调：
    表计通信标识  波特率 → 奇偶校验位 → 日期时间 → 通信地址
                  通信地址必须最后写：前三步用旧地址发，地址改了之后设备就只认新地址了。
                  波特率写完要马上把上位机这一端的波特率也换过去，否则后面的步骤设备听不见。
    设备基本信息  表计 ID → 设备型号
    阈值          报警节点 → 闭锁 1 → 闭锁 2 → 超压节点
"""
import struct
import time
from typing import Callable

from ..protocol import modbus_protocol as mp

Transact = Callable[[bytes], bytes | None]

# 波特率代码 → 实际波特率
BAUD_RATE_OF = {0: 2400, 1: 4800, 2: 9600, 3: 19200}
PARITY_CODES = (0, 1, 2)
# 日期时间：年、月、日、时、分、秒
DATETIME_LEN = 6

# 设备基本信息：版本标签是小写字母 a～z（编码成 1～26），版本号 01～10，产品序列号的范围
VERSION_LABELS = [chr(code) for code in range(ord("a"), ord("z") + 1)]
VERSION_NUMBERS = [f"{number:02d}" for number in range(1, 11)]
SERIAL_MIN = 300001
SERIAL_MAX = 999999

# 阈值的四个字段：名字 → DI。写入按这个顺序
THRESHOLD_DIS = {
    "alarm": mp.GW_THRESHOLD_DI_ALARM,
    "lock1": mp.GW_THRESHOLD_DI_LOCK1,
    "lock2": mp.GW_THRESHOLD_DI_LOCK2,
    "overpress": mp.GW_THRESHOLD_DI_OVERPRESS,
}
THRESHOLD_LABELS = {
    "alarm": "报警节点阈值",
    "lock1": "闭锁1阈值",
    "lock2": "闭锁2阈值",
    "overpress": "超压节点阈值",
}

# 实时数据的四项：名字 → DI
REALTIME_DIS = {
    "density": mp.GW_REALTIME_DI_DENSITY,
    "temp": mp.GW_REALTIME_DI_TEMP,
    "pressure": mp.GW_REALTIME_DI_PRESSURE,
    "water": mp.GW_REALTIME_DI_WATER,
}

# 两步之间的间隔（给设备一点处理时间；旧界面是 50 毫秒后发下一步）
STEP_PAUSE_S = 0.05


class GwError(Exception):
    """和设备打交道失败：reason 给用户看，lines 是明细"""

    def __init__(self, reason: str, lines: list[str] | None = None):
        super().__init__(reason)
        self.reason = reason
        self.lines = lines or []


# ===== 发一帧、等回包 =====

def hex_of(data) -> str:
    """字节 → "01 66 …"（给人看的报文）"""
    return " ".join(f"{byte:02X}" for byte in data)


def _exchange(transact: Transact, frame: list[int]) -> list[int]:
    """发一帧、等回包。没响应、串口异常都抛 GwError"""
    try:
        response = transact(bytes(frame))
    except Exception as e:
        raise GwError(f"串口异常：{e}") from None
    if not response:
        raise GwError("设备无响应（超时）")
    return list(response)


def _request(transact: Transact, slave: int, build, parse, what: str, expect: str) -> tuple[dict, dict]:
    """读一类参数：发请求帧，校验并解析回包。返回 (解析结果, 这一次收发的记录)"""
    frame = build(slave)
    try:
        response = _exchange(transact, frame)
    except GwError as e:
        raise GwError(f"{e.reason}。请检查串口连接和从机地址。",
                      [f"请求  {hex_of(frame)}"]) from None
    parsed = parse(response)
    if parsed is None:
        raise GwError("响应帧解析失败。", [f"请求  {hex_of(frame)}", f"响应  {hex_of(response)}", f"（期望：{expect}）"])
    return parsed, {"label": what, "request": hex_of(frame), "response": hex_of(response)}


def _run_steps(transact: Transact, steps: list[tuple]) -> list[dict]:
    """分几步写入：每一步"拼帧 → 等回包 → 校验 → 这一步成功后要做的事"，全部做完返回报文流水。

    steps 里每一项是 (这一步的名字, 拼帧的函数, 校验回包的函数, 成功后的收尾)。
    前三个失败就停：没做的步骤不再发，报出停在第几步、为什么。
    """
    log: list[dict] = []
    for index, (label, build, check, after) in enumerate(steps):
        where = f"第 {index + 1} 步「{label}」失败"

        def failed(why: str, frame=None, response=None) -> GwError:
            lines = [f"{where}：{why}"]
            if frame is not None:
                lines.append("请求：" + hex_of(frame))
            if response is not None:
                lines.append("回包：" + hex_of(response))
            lines.append(f"已完成 {len(log)} / {len(steps)} 步，后续步骤未执行。")
            if log:
                lines.append("报文流水")
                lines.extend(f"  [{item['label']}] 请求 {item['request']} / 响应 {item['response']}" for item in log)
            return GwError(f"{where}：{why}", lines)

        try:
            frame = build()
        except ValueError as e:
            raise failed(f"参数非法：{e}") from None
        try:
            response = _exchange(transact, frame)
        except GwError as e:
            raise failed(e.reason, frame) from None
        if check(response, frame) is None:
            raise failed("回包校验失败（FC/CRC 不通过）", frame, response)
        try:
            after(frame, response)
        except GwError as e:
            raise failed(e.reason, frame, response) from None
        log.append({"label": label, "request": hex_of(frame), "response": hex_of(response)})
        if index < len(steps) - 1:
            time.sleep(STEP_PAUSE_S)
    return log


def _nothing(_frame, _response):
    """这一步成功之后没有别的事要做"""


def _check_write(response: list[int], frame: list[int]) -> dict:
    """国网写命令的回包校验（回包要和请求对得上）"""
    return mp.parse_gw_write_response(response, frame)


def _check_device_write(response: list[int], _frame: list[int]) -> dict:
    """设备基本信息写命令的回包校验（只看回包自己）"""
    if response[1] == 0x10 and len(response) == 8:
        return mp.parse_gw_write_meter_id_response(response)
    return mp.parse_gw_write_device_model_response(response)


# ===== 表计通信标识 =====

def read_comm(transact: Transact, slave: int) -> dict:
    """读通信地址、波特率、奇偶校验位、日期时间"""
    parsed, item = _request(transact, slave, mp.build_gw_read_frame, mp.parse_gw_read_response,
                            "读取", f"FC=0x{mp.GW_FC:02X} + 至少 20 字节 + CRC 通过")
    return {
        "ok": True,
        "addr": parsed["addr"],
        "baud_code": parsed["baud_code"],
        "parity_code": parsed["parity_code"],
        "datetime": [parsed["year"], parsed["month"], parsed["day"],
                     parsed["hour"], parsed["minute"], parsed["second"]],
        "log": [item],
    }


def write_comm(transact: Transact, slave: int, addr: int, baud_code: int, parity_code: int,
               when: list[int], set_baudrate: Callable[[int], bool] | None = None) -> dict:
    """分四步写入：波特率 → 奇偶校验位 → 日期时间 → 通信地址。

    帧里的从机地址是设备现在的地址（slave），写进去的通信地址是想要它变成的地址（addr）。
    set_baudrate：波特率那一步成功后，把上位机这一端的波特率也换过去（返回是否成功）。
    """
    if not isinstance(addr, int) or isinstance(addr, bool) or not 1 <= addr <= 247:
        raise ValueError("通信地址必须是 1 到 247 之间的整数")
    if baud_code not in BAUD_RATE_OF:
        raise ValueError("波特率代码必须是 0 / 1 / 2 / 3")
    if parity_code not in PARITY_CODES:
        raise ValueError("奇偶校验位代码必须是 0 / 1 / 2")
    if not isinstance(when, (list, tuple)) or len(when) != DATETIME_LEN:
        raise ValueError("日期时间要有年、月、日、时、分、秒六个数")
    year, month, day, hour, minute, second = when
    # 先把四帧都拼一遍：值不合法的话一步都不发
    mp.build_gw_write_datetime_frame(slave, year, month, day, hour, minute, second)
    mp.build_gw_write_addr_frame(slave, addr)

    def switch_baudrate(frame, response):
        if set_baudrate is None:
            return
        rate = BAUD_RATE_OF[baud_code]
        if not set_baudrate(rate):
            raise GwError(f"切换串口波特率到 {rate} 失败")

    log = _run_steps(transact, [
        ("波特率", lambda: mp.build_gw_write_baud_frame(slave, baud_code), _check_write, switch_baudrate),
        ("奇偶校验位", lambda: mp.build_gw_write_parity_frame(slave, parity_code), _check_write, _nothing),
        ("日期时间", lambda: mp.build_gw_write_datetime_frame(slave, *when), _check_write, _nothing),
        ("通信地址", lambda: mp.build_gw_write_addr_frame(slave, addr), _check_write, _nothing),
    ])
    return {"ok": True, "slave": slave, "addr": addr, "baud_code": baud_code,
            "parity_code": parity_code, "datetime": list(when), "log": log}


# ===== 设备基本信息标识 =====

def encode_meter_id(vendor_hex: str, ver_label: str, ver_num: str, serial: int) -> dict:
    """按厂商代码、版本标签、版本号、产品序列号算出表计 ID。

    6 个字节 = [厂商代码 2 字节] [版本标签 5 位 + 版本号高 3 位] [版本号低 3 位 + 序列号高 5 位] [序列号中 8 位] [序列号低 8 位]
    表计 ID（H）是 12 个十六进制字符，表计 ID（D）是"厂商-标签-版本-序列号"的十进制写法。
    """
    vendor_text = vendor_hex.strip()
    try:
        vendor_code = int(vendor_text, 16)
    except ValueError:
        raise ValueError("厂商代码要是十六进制，如 C1C4") from None
    if not 0 <= vendor_code <= 0xFFFF:
        raise ValueError("厂商代码要在 0000 到 FFFF 之间")
    if ver_label not in VERSION_LABELS:
        raise ValueError("版本标签要是小写字母 a 到 z")
    label_value = VERSION_LABELS.index(ver_label) + 1  # a=1 … z=26
    if ver_num not in VERSION_NUMBERS:
        raise ValueError("版本号要是 01 到 10")
    number = int(ver_num)
    if not SERIAL_MIN <= serial <= SERIAL_MAX:
        raise ValueError(f"产品序列号要在 {SERIAL_MIN} 到 {SERIAL_MAX} 之间")
    data = [
        (vendor_code >> 8) & 0xFF,
        vendor_code & 0xFF,
        ((label_value << 3) & 0xF8) | ((number >> 3) & 0x07),
        ((number << 5) & 0xE0) | ((serial >> 16) & 0x1F),
        (serial >> 8) & 0xFF,
        serial & 0xFF,
    ]
    return {"meter_id_h": "".join(f"{byte:02X}" for byte in data),
            "meter_id_d": f"{vendor_code:05d}-{ver_label}-{number:02d}-{serial:07d}"}


def decode_meter_id(data: list[int]) -> dict:
    """表计 ID 的 6 个字节 → 厂商代码、版本标签、版本号、产品序列号"""
    vendor_code = (data[0] << 8) | data[1]
    label_value = data[2] >> 3  # 1～26
    number = ((data[2] & 0x07) << 3) | (data[3] >> 5)
    serial = ((data[3] & 0x1F) << 16) | (data[4] << 8) | data[5]
    return {
        "vendor_hex": f"{data[0]:02X}{data[1]:02X}",
        "ver_label": chr(label_value + 96) if 1 <= label_value <= 26 else "a",
        "ver_num": f"{number:02d}" if number in range(1, 11) else "01",
        "serial": max(SERIAL_MIN, min(SERIAL_MAX, serial)),
        "meter_id_d": f"{vendor_code:05d}-{chr(label_value + 96)}-{number:02d}-{serial:07d}",
    }


def read_device(transact: Transact, slave: int) -> dict:
    """读设备型号、表计 ID、传感器类型标识"""
    parsed, item = _request(transact, slave, mp.build_gw_dev_info_read_frame, mp.parse_gw_dev_info_response,
                            "读取", f"FC=0x{mp.GW_FC:02X} + TLV 数据 + CRC 通过")
    meter_id = [int(parsed["meter_id_h"][i:i + 2], 16) for i in range(0, 12, 2)]
    decoded = decode_meter_id(meter_id)
    return {
        "ok": True,
        "model": parsed["model"],
        "meter_id_h": parsed["meter_id_h"],
        "sensor_type": parsed["sensor_type"],
        "log": [item],
        **decoded,
    }


def write_device(transact: Transact, slave: int, meter_id_h: str, model: str) -> dict:
    """分两步写入：表计 ID → 设备型号"""
    if not model.strip():
        raise ValueError("设备型号不能为空")
    meter_id_h = meter_id_h.strip().upper()
    # 先把两帧都拼一遍：值不合法的话一步都不发
    mp.build_gw_write_meter_id_frame(slave, meter_id_h)
    mp.build_gw_write_device_model_frame(slave, model)
    log = _run_steps(transact, [
        ("表计ID", lambda: mp.build_gw_write_meter_id_frame(slave, meter_id_h),
         _check_device_write, _nothing),
        ("设备型号", lambda: mp.build_gw_write_device_model_frame(slave, model),
         _check_device_write, _nothing),
    ])
    return {"ok": True, "model": model, "meter_id_h": meter_id_h, "log": log}


# ===== 传感器状态 =====

def read_sensor(transact: Transact, slave: int) -> dict:
    """读传感器的十个状态位（整体状态和九项报警 / 动作）"""
    parsed, item = _request(transact, slave, mp.build_gw_sensor_status_read_frame,
                            mp.parse_gw_sensor_status_response, "读取",
                            f"FC=0x{mp.GW_FC:02X} + 12 字节 + CRC 通过")
    return {"ok": True, **parsed, "log": [item]}


# ===== 温度压力密度数据 =====

def read_realtime(transact: Transact, slave: int) -> dict:
    """读密度、温度、相对压力、微水。设备返回全 FF（无效）或者响应里没有这一项时，值是 None"""
    parsed, item = _request(transact, slave, mp.build_gw_realtime_read_frame,
                            mp.parse_gw_realtime_read_response, "读取",
                            f"FC=0x{mp.GW_FC:02X} + 38 字节 + CRC 通过")
    values = {name: parsed.get(di) for name, di in REALTIME_DIS.items()}
    return {"ok": True, **values, "log": [item]}


# ===== 阈值 =====

def read_thresholds(transact: Transact, slave: int) -> dict:
    """读四个阈值。设备返回全 FF（没配置 / 无效）的项不在回包里，值是 None"""
    parsed, item = _request(transact, slave, mp.build_gw_threshold_read_frame,
                            mp.parse_gw_threshold_read_response, "读取",
                            f"FC=0x{mp.GW_FC:02X} + 38 字节 + CRC 通过")
    values = {name: parsed.get(di) for name, di in THRESHOLD_DIS.items()}
    return {"ok": True, **values, "log": [item]}


def write_thresholds(transact: Transact, slave: int, values: dict) -> dict:
    """分四步写入：报警节点 → 闭锁 1 → 闭锁 2 → 超压节点。

    值是 None（或者写不进 float32 的数）的那一项写全 FF，保持设备原来"无效 / 未配置"的标记。
    数值按 float32 小端写入（和读取时解析的格式一致）。
    """
    data_of: dict[str, list[int]] = {}
    for name, label in THRESHOLD_LABELS.items():
        if name not in values:
            raise ValueError(f"缺少{label}")
        value = values[name]
        if value is None:
            data_of[name] = [0xFF, 0xFF, 0xFF, 0xFF]
        elif isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"{label}要填一个数字")
        else:
            data_of[name] = list(struct.pack("<f", float(value)))
    log = _run_steps(transact, [
        (THRESHOLD_LABELS[name],
         (lambda n=name: mp.build_gw_threshold_write_frame(slave, THRESHOLD_DIS[n], data_of[n])),
         mp.parse_gw_threshold_write_response, _nothing)
        for name in THRESHOLD_LABELS
    ])
    return {"ok": True, **{name: values[name] for name in THRESHOLD_LABELS}, "log": log}
