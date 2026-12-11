"""
后台对界面暴露的方法（JSON-RPC），按页面分组。

每个方法收一个 params 字典、返回能转成 JSON 的结果：
参数不对抛 invalid_params，业务上做不了抛 RpcError（消息会原样显示给用户）。
界面迁移到哪一页，就补哪一组方法。目前有：应用信息、串口、设备、参数、状态策略、报警、历史数据、国网配置、轮询、
系统设置、模型配置、AI 助手。

所有方法都在 rpc 的分发线程上被顺序调用（见 rpc.py 的线程模型）；要联网、可能很慢的（测试模型连接、AI 对话）用 start_job 放到工作线程。
"""
import os
import platform as platform_module
import re
import sys
import threading
import time
import traceback
from datetime import datetime
from typing import Any, Callable

from .. import history_db, paths
from ..store import DEFAULT_POLICY, store
from ..serial.serial_manager import serial_manager
from . import assistant, gw, maintenance, model_config, rpc
from .poller import Poller

APP_NAME = "multi-protocol-hmi"
APP_VERSION = "0.1.0"
# 后台进程启动的时刻（Unix 时间戳，秒）
_STARTED_AT = time.time()

# 轮询间隔的下限：再快也没有意义（一次串口请求本身就要几十毫秒），还会挤占串口
_MIN_INTERVAL = 0.2

# pyserial 认的校验位设置
_PARITIES = ("N", "E", "O", "M", "S")

# 状态策略的取值范围
_POLICY_UNITS = ("分钟", "秒")
_POLICY_SCOPES = ("全部设备", "仅采样设备", "自定义设备")
# 参数定义里两个字段的取值范围（其余字段的校验在 store.validate_param 里）
_PARAM_CATEGORIES = ("采样参数", "配置参数")
_PARAM_CURVES = ("是", "否")

# 历史数据保留天数：0 是永久保留
_MAX_RETENTION_DAYS = 99999


def _int(params: dict, key: str, default: int) -> int:
    """取一个整数参数；给了但不是整数就报参数错误"""
    value = params.get(key)
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, int):
        raise rpc.invalid_params(f"{key} 必须是整数")
    return value


def _float(params: dict, key: str, default: float) -> float:
    value = params.get(key)
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise rpc.invalid_params(f"{key} 必须是数字")
    return float(value)


def _text(params: dict, key: str) -> str:
    """取一个字符串参数，去掉首尾空白；没给或不是字符串都算空"""
    value = params.get(key)
    return value.strip() if isinstance(value, str) else ""


def _number_or_text(value: Any) -> Any:
    """参数范围的最小值、最大值：能当成数字的就存成数字（和默认参数表一致），否则原样存；空串表示没填"""
    if value is None:
        return ""
    if isinstance(value, (bool, int, float)):
        return value
    text = str(value).strip()
    if not text:
        return ""
    try:
        number = float(text)
    except ValueError:
        return text
    return int(number) if number.is_integer() else number


def _required_id(params: dict, key: str = "device_id") -> str:
    """取一个必填的设备 id，并确认这台设备存在"""
    device_id = _text(params, key)
    if not device_id or not store.get_device(device_id):
        raise rpc.RpcError("设备不存在，可能已经被删除")
    return device_id


def _id_list(params: dict, key: str = "ids") -> list[int]:
    """取一个非空的整数列表（报警记录的 id）"""
    value = params.get(key)
    if not isinstance(value, list) or not value or any(isinstance(i, bool) or not isinstance(i, int) for i in value):
        raise rpc.invalid_params(f"{key} 必须是非空的整数列表")
    return value


def _hex_to_bytes(text: Any) -> bytes:
    """"01 03 00 00" → b"\\x01\\x03\\x00\\x00"（空格和逗号可有可无）"""
    if not isinstance(text, str):
        raise rpc.invalid_params("hex 必须是字符串")
    cleaned = text.replace(" ", "").replace(",", "")
    try:
        return bytes.fromhex(cleaned)
    except ValueError:
        raise rpc.invalid_params("HEX 格式非法，请输入如 01 03 00 00") from None


def _file_size(path: str) -> int:
    """文件占了多少字节；不存在或者读不到算 0"""
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


class _Ticker(threading.Thread):
    """每隔一段时间调用一次 emit。用来在连接期间定期把串口状态推给界面"""
    INTERVAL = 1.0

    def __init__(self, emit):
        super().__init__(daemon=True, name="serial-stats")
        self._emit = emit
        self._stop = threading.Event()

    def run(self):
        while not self._stop.wait(self.INTERVAL):
            self._emit()

    def stop(self):
        self._stop.set()


class _StartupPurge(threading.Thread):
    """启动一会儿之后，按保留天数清理一次过期的历史数据和报警。

    和旧界面一样延后执行（VACUUM 会重写整个库文件，不能拖慢启动），而且放在单独的线程里，
    不挡着界面这时候发来的调用。只在真的删了东西时才通知界面。
    """

    def __init__(self, delay: float, purge: Callable[[int], dict], emit: Callable[[dict], None]):
        super().__init__(daemon=True, name="startup-purge")
        self._delay = delay
        self._purge = purge
        self._emit = emit
        self._stop = threading.Event()

    def run(self):
        if self._stop.wait(self._delay):
            return  # 还没到时间后台就要退出了
        try:
            result = self._purge(retention_days())
            if result["samples"] or result["alarms"]:
                self._emit(result)
        except Exception:
            traceback.print_exc()  # 清理失败不影响后台运行

    def stop(self):
        self._stop.set()


def retention_days() -> int:
    """策略里的历史数据保留天数（0 是永久保留）"""
    return int(store.policy.get("history_retention_days", DEFAULT_POLICY["history_retention_days"]))


def platform_name() -> str:
    """"Windows 10 (10.0.19045)" 这样的运行平台"""
    return f"{platform_module.system()} {platform_module.release()} ({platform_module.version()})"


def build_methods(server: rpc.RpcServer, purge_on_start: float | None = None) -> dict[str, Callable[[dict], Any]]:
    """把方法表和后台里的线程、串口事件接到 rpc 服务器上，返回"方法名 → 函数"的表。

    purge_on_start 给一个秒数，启动这么久之后自动清理一次过期的历史数据（后台进程入口用）；
    不给就不清理，测试里调用方法表时不会碰任何库。
    """
    # ===== 轮询线程 =====
    poller = Poller(
        on_tick=lambda result: server.emit("poll.tick", result),
        on_log=lambda direction, label, content: server.emit(
            "log.line", {"direction": direction, "label": label, "content": content}),
        on_stopped=lambda reason: server.emit("poll.stopped", {"reason": reason}),
    )

    # ===== 串口事件 → 推送给界面 =====
    def serial_state() -> dict:
        return {
            "connected": serial_manager.is_connected,
            "port": serial_manager.port,
            "stats": serial_manager.get_stats(),
        }

    def on_connection_changed(connected: bool):
        nonlocal ticker
        if not connected:
            was_running = poller.is_running()
            poller.stop()  # 串口断开后轮询读不到真数据，停下来
            # 用户主动断开时轮询是被叫停的，它自己来不及发这个事件；界面靠这个事件知道采样停了
            if was_running:
                server.emit("poll.stopped", {"reason": "串口已断开"})
        store.connection_state = "connected" if connected else "disconnected"
        store.current_port = serial_manager.port
        server.emit("serial.state", serial_state())
        # 连接期间每秒推一次状态：收发字节数、丢包率一直在变，却没有事件可跟。
        # 界面的串口状态只认这个事件（事件有先后顺序），不用再轮询
        if ticker:
            ticker.stop()
            ticker = None
        if connected:
            ticker = _Ticker(lambda: server.emit("serial.state", serial_state()))
            ticker.start()

    def on_data_received(data: bytes):
        server.emit("serial.data", {"hex": data.hex().upper()})

    ticker: _Ticker | None = None
    serial_manager.connection_changed.connect(on_connection_changed)
    serial_manager.data_received.connect(on_data_received)

    # ===== 应用 =====
    def app_ping(_params: dict) -> dict:
        return {"pong": True}

    def app_info(_params: dict) -> dict:
        """软件信息和后台进程的情况。started_at 是后台进程启动的时刻（Unix 时间戳，毫秒）"""
        return {"name": APP_NAME, "version": APP_VERSION, "root": paths.app_root(),
                "python": sys.version.split()[0], "pid": os.getpid(),
                "platform": platform_name(), "started_at": int(_STARTED_AT * 1000)}

    # ===== 串口 =====
    def serial_list_ports(_params: dict) -> dict:
        return {"ports": serial_manager.refresh_ports()}

    def serial_connect(params: dict) -> dict:
        """参数一律先验完再碰串口：不对就报参数错误，不悄悄换成默认值去连"""
        port = params.get("port")
        if not isinstance(port, str) or not port.strip():
            raise rpc.invalid_params("port 必须是非空的字符串")
        parity = params.get("parity", "N")
        if not isinstance(parity, str) or parity.upper() not in _PARITIES:
            raise rpc.invalid_params("parity 必须是 N / E / O / M / S 之一")
        stopbits = _float(params, "stopbits", 1)
        if stopbits not in (1, 1.5, 2):
            raise rpc.invalid_params("stopbits 必须是 1 / 1.5 / 2")
        ok = serial_manager.connect(
            port.strip(),
            baudrate=_int(params, "baudrate", 115200),
            bytesize=_int(params, "bytesize", 8),
            parity=parity.upper(),
            stopbits=stopbits,
        )
        return {"ok": ok, "error": "" if ok else serial_manager.last_error}

    def serial_disconnect(_params: dict) -> dict:
        serial_manager.disconnect()
        return {"ok": True}

    def serial_get_state(_params: dict) -> dict:
        return serial_state()

    def serial_send(params: dict) -> dict:
        """手动发送一帧（串口页）。设备主动上报的数据走 serial.data 事件。"""
        if not serial_manager.is_connected:
            raise rpc.RpcError("串口未连接")
        return {"ok": serial_manager.send(_hex_to_bytes(params.get("hex")))}

    # ===== 状态策略 =====
    def policy_get(_params: dict) -> dict:
        """离线判定策略（离线阈值等）和默认值"""
        return {"policy": dict(store.policy), "defaults": dict(DEFAULT_POLICY)}

    def policy_update(params: dict) -> dict:
        """保存离线判定策略。只改这四项，策略里的其它项（如历史数据保留天数）不动"""
        enable = params.get("enable")
        if not isinstance(enable, bool):
            raise rpc.invalid_params("enable 必须是 true 或 false")
        timeout = _int(params, "timeout", 0)
        if timeout <= 0:
            raise rpc.RpcError("超时时间必须是大于 0 的整数")
        unit = params.get("unit")
        if unit not in _POLICY_UNITS:
            raise rpc.invalid_params("unit 必须是 " + " / ".join(_POLICY_UNITS) + " 之一")
        scope = params.get("scope")
        if scope not in _POLICY_SCOPES:
            raise rpc.invalid_params("scope 必须是 " + " / ".join(_POLICY_SCOPES) + " 之一")
        store.update_policy(enable=enable, timeout=timeout, unit=unit, scope=scope)
        return {"policy": dict(store.policy)}

    def policy_set_retention(params: dict) -> dict:
        """只改历史数据保留天数（系统设置页），策略里的其它项不动"""
        days = _retention_days(params)
        store.policy["history_retention_days"] = days
        store.save_policy()
        return {"policy": dict(store.policy)}

    # ===== 报警（设备总览页要显示未确认的条数；报警记录页用下面的方法） =====
    def alarms_unack_count(_params: dict) -> dict:
        """还没确认的报警条数：只算现在还有的设备的（设备删了以后它的报警留在库里，但不再往总览和侧栏的数字里算；2026-12-03 用户决定）"""
        return {"count": store.unack_count(existing_only=True)}

    def alarms_list(params: dict) -> dict:
        """报警记录，最新的在前。可以按设备、级别、是否未确认、时间范围过滤"""
        device_id = _text(params, "device_id") or None
        level = _text(params, "level") or None
        unacknowledged = params.get("unacknowledged")
        if unacknowledged is not None and not isinstance(unacknowledged, bool):
            raise rpc.invalid_params("unacknowledged 必须是 true 或 false")
        rows = history_db.query_alarms(
            device_id=device_id, level=level, unacknowledged=unacknowledged,
            start_time=_text(params, "start_time") or None, end_time=_text(params, "end_time") or None,
        )
        # 报警里记的是设备 id；界面要显示设备名，设备已经删了的就还显示 id
        names = {d["id"]: d["name"] for d in store.devices}
        for row in rows:
            row["device_name"] = names.get(row["device_id"], row["device_id"])
        return {"alarms": rows, "unack_count": store.unack_count()}

    def alarms_acknowledge(params: dict) -> dict:
        """确认报警（不可逆）。已经确认过的再确认一次不算数"""
        updated = store.acknowledge(_id_list(params), _text(params, "user") or "工程师")
        return {"updated": updated, "unack_count": store.unack_count()}

    def alarms_delete(params: dict) -> dict:
        ids = _id_list(params)
        deleted = sum(1 for alarm_id in ids if store.delete_alarm(alarm_id))
        return {"deleted": deleted, "unack_count": store.unack_count()}

    # ===== 设备 =====
    def _device_fields(params: dict) -> tuple[str, int, str, str]:
        """新增、修改设备共用的四个字段：名称必填，从站地址 1～247"""
        name = _text(params, "name")
        if not name:
            raise rpc.RpcError("设备名称不能为空")
        slave_id = _int(params, "slave_id", 0)
        if not (1 <= slave_id <= 247):
            raise rpc.RpcError("从站地址应在 1 到 247 之间")
        return name, slave_id, _text(params, "desc"), _text(params, "location")

    def device_list(_params: dict) -> dict:
        return {"devices": [dict(d, param_count=store.param_count(d["id"])) for d in store.devices]}

    def device_get_current(_params: dict) -> dict:
        return {"device_id": store.current_device_id}

    def device_set_current(params: dict) -> dict:
        """切换当前设备（监控、参数配置等页面共用的那个全局选择）"""
        device_id = params.get("device_id") or ""
        if device_id and not store.get_device(device_id):
            raise rpc.RpcError("设备不存在")
        store.current_device_id = device_id or (store.devices[0]["id"] if store.devices else "")
        return {"device_id": store.current_device_id}

    def device_add(params: dict) -> dict:
        name, slave_id, desc, location = _device_fields(params)
        device_id = store.add_device(name, slave_id, desc, location)
        return {"device": dict(store.get_device(device_id), param_count=0)}

    def device_update(params: dict) -> dict:
        device_id = _required_id(params)
        name, slave_id, desc, location = _device_fields(params)
        store.update_device(device_id, name, slave_id, desc, location)
        return {"device": dict(store.get_device(device_id), param_count=store.param_count(device_id))}

    def device_delete(params: dict) -> dict:
        """删除设备，连同它的参数定义。历史采样和报警记录留在库里"""
        value = params.get("ids")
        if not isinstance(value, list) or not value or any(not isinstance(i, str) for i in value):
            raise rpc.invalid_params("ids 必须是非空的字符串列表")
        missing = [device_id for device_id in value if not store.get_device(device_id)]
        if missing:
            raise rpc.RpcError("设备不存在，可能已经被删除")
        for device_id in value:
            store.delete_device(device_id)
        # 正在轮询的设备被删了：停下来，下一轮就找不到它的参数了
        if poller.snapshot()["device_id"] in value:
            poller.stop()
        return {"deleted": len(value), "device_id": store.current_device_id}

    # ===== 参数 =====
    def param_list(params: dict) -> dict:
        """某设备的参数表；category 给 "采样参数" / "配置参数" 就只返回那一类"""
        device_id = params.get("device_id") or None
        category = params.get("category")
        if category == "采样参数":
            items = store.sample_params(device_id)
        elif category in (None, "", "all"):
            items = list(store._cur_params(device_id))
        else:
            items = [p for p in store._cur_params(device_id) if p.get("category") == category]
        return {"params": items}

    def _clean_param(data: dict) -> dict:
        """把界面交上来的参数定义整理成存进 params.json 的样子：字段齐全，数字是数字"""
        if data.get("category") not in _PARAM_CATEGORIES:
            raise rpc.invalid_params("参数分类必须是 " + " / ".join(_PARAM_CATEGORIES) + " 之一")
        curve = data.get("curve") or "否"  # 没给（空值）按"否"存，和参数表的默认值一致
        if curve not in _PARAM_CURVES:
            raise rpc.invalid_params("曲线展示必须是 是 / 否")
        return {
            "name": _text(data, "name"),
            "display": _text(data, "display"),
            "address": _text(data, "address"),
            "category": data["category"],
            "type": data.get("type"),
            "access": data.get("access"),
            "curve": curve,
            "unit": _text(data, "unit"),
            "decimals": int(data.get("decimals") or 0),
            "min": _number_or_text(data.get("min")),
            "max": _number_or_text(data.get("max")),
            "desc": _text(data, "desc"),
        }

    def param_save(params: dict) -> dict:
        """新增或修改一条参数定义。给了 original_name 就是修改那一条（可以顺便改名）。
        校验不过不抛异常，返回 ok: False 和每个字段的原因，界面好标在表单上"""
        device_id = _required_id(params)
        data = params.get("param")
        if not isinstance(data, dict):
            raise rpc.invalid_params("param 必须是一个对象")
        original = _text(params, "original_name") or None
        current = store._cur_params(device_id)
        index = None
        if original:
            index = next((i for i, p in enumerate(current) if p["name"] == original), None)
            if index is None:
                raise rpc.RpcError("要修改的参数不存在，可能已经被删除")
        checked = store.validate_param(data, device_id=device_id, exclude_name=original)
        if not checked["ok"]:
            return {"ok": False, "errors": checked["errors"]}
        cleaned = _clean_param(data)
        if index is None:
            current.append(cleaned)
        else:
            current[index] = cleaned
        store.save_params()
        return {"ok": True, "param": cleaned}

    def param_delete(params: dict) -> dict:
        device_id = _required_id(params)
        names = params.get("names")
        if not isinstance(names, list) or not names or any(not isinstance(n, str) for n in names):
            raise rpc.invalid_params("names 必须是非空的字符串列表")
        current = store._cur_params(device_id)
        kept = [p for p in current if p["name"] not in names]
        removed = len(current) - len(kept)
        if removed:
            current[:] = kept
            store.save_params()
        return {"removed": removed}

    def param_move(params: dict) -> dict:
        """把一条参数上移或下移一位。给了 category 就是在筛选后的列表里移：和相邻的同类参数换位置"""
        device_id = _required_id(params)
        name = _text(params, "name")
        direction = params.get("direction")
        if direction not in ("up", "down"):
            raise rpc.invalid_params("direction 必须是 up 或 down")
        category = _text(params, "category")
        current = store._cur_params(device_id)
        visible = [p for p in current if not category or category == "all" or p.get("category") == category]
        position = next((i for i, p in enumerate(visible) if p["name"] == name), None)
        if position is None:
            raise rpc.RpcError("要移动的参数不存在，可能已经被删除")
        target = position - 1 if direction == "up" else position + 1
        if not (0 <= target < len(visible)):
            return {"moved": False}
        # 参数定义是字典，相等的字典分不出谁是谁，所以按"是不是同一个对象"找它在完整列表里的位置
        first = next(i for i, p in enumerate(current) if p is visible[position])
        second = next(i for i, p in enumerate(current) if p is visible[target])
        current[first], current[second] = current[second], current[first]
        store.save_params()
        return {"moved": True}

    # ===== 历史数据 =====
    def _time_range(params: dict, required: bool) -> tuple[str | None, str | None]:
        """取起止时间（YYYY-MM-DD HH:MM:SS，本地时间）。required 为真时两个都必须给。

        结束时间只写到秒时算到那一秒的最后一毫秒（含）：库里的时刻带着毫秒，不补的话这一秒里带毫秒的记录会漏在范围外
        """
        start = _text(params, "start_time")
        end = _text(params, "end_time")
        for value in (start, end):
            if value and not re.match(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}", value):
                raise rpc.invalid_params("时间的格式应是 YYYY-MM-DD HH:MM:SS")
        if required and not (start and end):
            raise rpc.invalid_params("start_time 和 end_time 都要给")
        if start and end and start >= end:
            raise rpc.RpcError("开始时间必须早于结束时间")
        # 先比先后、再补毫秒：补了之后"开始和结束是同一秒"也比不出相等
        if end and re.fullmatch(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}", end):
            end += ".999"
        return start or None, end or None

    def history_devices(_params: dict) -> dict:
        """能查历史数据的设备：现存设备在前，已经删了但库里还有数据的在后"""
        items = [{"id": d["id"], "name": d.get("name") or d["id"], "deleted": False} for d in store.devices]
        known = {item["id"] for item in items}
        items += [{"id": did, "name": f"{did}（已删除）", "deleted": True}
                  for did in history_db.get_devices() if did not in known]
        return {"devices": items}

    def history_params(params: dict) -> dict:
        """某设备能画的采样参数：现存设备取参数定义；设备删了之后定义也没了，用库里存过的参数名"""
        device_id = _text(params, "device_id")
        if not device_id:
            raise rpc.invalid_params("device_id 不能为空")
        if store.get_device(device_id):
            items = [{"name": p["name"], "display": p.get("display") or p["name"], "unit": p.get("unit") or ""}
                     for p in store.sample_params(device_id)]
        else:
            items = [{"name": name, "display": name, "unit": ""} for name in history_db.get_param_names(device_id)]
        return {"params": items}

    def history_query(params: dict) -> dict:
        """查询一段时间的采样数据，按时间排好序。value 为 None 表示设备回的不是有限数（NaN；库里存的是 NULL）——读失败的采样不进历史库"""
        device_id = _text(params, "device_id")
        names = params.get("param_names")
        if not device_id:
            raise rpc.invalid_params("device_id 不能为空")
        if not isinstance(names, list) or not names or any(not isinstance(n, str) for n in names):
            raise rpc.invalid_params("param_names 必须是非空的字符串列表")
        start, end = _time_range(params, required=True)
        rows = history_db.query(device_id=device_id, param_names=names, start_time=start, end_time=end)
        return {"rows": rows, "count": len(rows)}

    def history_count(params: dict) -> dict:
        """删除前预览：某设备（在某段时间内）有多少条采样、报警，其中未确认的报警几条"""
        device_id = _text(params, "device_id")
        if not device_id:
            raise rpc.invalid_params("device_id 不能为空")
        start, end = _time_range(params, required=False)
        return history_db.count_device_data(device_id, start, end)

    def history_delete(params: dict) -> dict:
        """删除某设备（在某段时间内）的采样和报警，同一个事务。删完重新读一遍报警，界面上的未确认数才对"""
        device_id = _text(params, "device_id")
        if not device_id:
            raise rpc.invalid_params("device_id 不能为空")
        start, end = _time_range(params, required=False)
        result = history_db.delete_device_data(device_id, start, end)
        store.reload_alarms()
        return dict(result, unack_count=store.unack_count())

    def history_summary(_params: dict) -> dict:
        """历史库的概况（系统设置页显示当前数据量）"""
        return dict(history_db.summary(), db_bytes=_file_size(history_db.DB_PATH))

    def history_count_range(params: dict) -> dict:
        """系统设置页"按时间段清理"的预览：这段时间内所有设备有多少条采样、报警，其中未确认的报警几条"""
        start, end = _time_range(params, required=True)
        return history_db.count_range_data(start, end)

    def history_delete_range(params: dict) -> dict:
        """删除这段时间内所有设备的采样和报警，同一个事务。不可恢复。删完重新读一遍报警，界面上的未确认数才对"""
        start, end = _time_range(params, required=True)
        result = history_db.delete_range_data(start, end)
        store.reload_alarms()
        return dict(result, unack_count=store.unack_count())

    def history_expired_count(params: dict) -> dict:
        """按保留天数算，已经过期的采样、报警各有多少条（清理之前先看一眼）"""
        return history_db.expired_counts(_retention_days(params))

    def purge_expired(days: int) -> dict:
        """删掉过期的采样和报警（启动时自动做一次；系统设置页的"立即清理"也是它）。
        删完重新读一遍报警，界面上的未确认数才对"""
        result = {"days": days, "samples": history_db.purge_expired(days),
                  "alarms": history_db.purge_expired_alarms(days)}
        if result["alarms"]:
            store.reload_alarms()
        return result

    def history_purge_expired(params: dict) -> dict:
        """立即清理过期的采样和报警。不可恢复"""
        return dict(purge_expired(_retention_days(params)), unack_count=store.unack_count(),
                    summary=history_summary({}))

    def _retention_days(params: dict) -> int:
        days = params.get("days")
        if isinstance(days, bool) or not isinstance(days, int):
            raise rpc.invalid_params("days 必须是整数")
        if not (0 <= days <= _MAX_RETENTION_DAYS):
            raise rpc.RpcError(f"保留天数应在 0 到 {_MAX_RETENTION_DAYS} 之间")
        return days

    # ===== 国网配置 =====
    def _gw_target(params: dict) -> tuple[str, int]:
        """国网配置的操作对象：要读写的设备（默认是当前设备）和它现在的从机地址"""
        device_id = _text(params, "device_id") or store.current_device_id
        device = store.get_device(device_id) if device_id else None
        if not device:
            raise rpc.RpcError("设备不存在，可能已经被删除")
        return device_id, int(device.get("slave_id", 1))

    def _gw(run) -> dict:
        """和设备收发一次：没连接、设备没应答、要写的值不合法，各自变成界面上能显示的结果"""
        if not serial_manager.is_connected:
            raise rpc.RpcError("串口未连接")
        try:
            return run(serial_manager.transact)
        except gw.GwError as e:
            return {"ok": False, "reason": e.reason, "lines": e.lines}
        except ValueError as e:
            raise rpc.invalid_params(str(e)) from None

    def _gw_int(params: dict, key: str) -> int:
        value = params.get(key)
        if isinstance(value, bool) or not isinstance(value, int):
            raise rpc.invalid_params(f"{key} 必须是整数")
        return value

    def gw_read_comm(params: dict) -> dict:
        device_id, slave = _gw_target(params)
        result = _gw(lambda transact: gw.read_comm(transact, slave))
        # 读回来的通信地址就是设备现在的地址：记到设备列表里，以后发帧都用它
        if result["ok"]:
            store.set_slave_id(result["addr"], device_id)
        return result

    def gw_write_comm(params: dict) -> dict:
        device_id, slave = _gw_target(params)
        when = params.get("datetime")
        if not isinstance(when, list) or any(isinstance(part, bool) or not isinstance(part, int) for part in when):
            raise rpc.invalid_params("datetime 必须是整数列表（年、月、日、时、分、秒）")
        addr, baud_code, parity_code = (_gw_int(params, key) for key in ("addr", "baud_code", "parity_code"))
        result = _gw(lambda transact: gw.write_comm(transact, slave, addr, baud_code, parity_code, when,
                                                    serial_manager.set_baudrate))
        # 改址成功后设备只认新地址
        if result["ok"] and addr != slave:
            store.set_slave_id(addr, device_id)
        return result

    def gw_read_device(params: dict) -> dict:
        _, slave = _gw_target(params)
        return _gw(lambda transact: gw.read_device(transact, slave))

    def gw_write_device(params: dict) -> dict:
        """写设备基本信息。表计 ID 由厂商代码、版本标签、版本号、产品序列号在这里算出来，和界面显示的是同一套规则"""
        _, slave = _gw_target(params)
        meter = gw.encode_meter_id(_text(params, "vendor"), _text(params, "ver_label"),
                                   _text(params, "ver_num"), _gw_int(params, "serial"))
        model = params.get("model")
        if not isinstance(model, str):
            raise rpc.invalid_params("model 必须是字符串")
        return _gw(lambda transact: gw.write_device(transact, slave, meter["meter_id_h"], model.strip()))

    def gw_read_sensor(params: dict) -> dict:
        _, slave = _gw_target(params)
        return _gw(lambda transact: gw.read_sensor(transact, slave))

    def gw_read_realtime(params: dict) -> dict:
        _, slave = _gw_target(params)
        return _gw(lambda transact: gw.read_realtime(transact, slave))

    def gw_read_thresholds(params: dict) -> dict:
        _, slave = _gw_target(params)
        return _gw(lambda transact: gw.read_thresholds(transact, slave))

    def gw_write_thresholds(params: dict) -> dict:
        _, slave = _gw_target(params)
        values = params.get("values")
        if not isinstance(values, dict):
            raise rpc.invalid_params("values 必须是一个对象")
        return _gw(lambda transact: gw.write_thresholds(transact, slave, values))

    # ===== 轮询（实时监控页的数据来源）=====
    def poll_configure(params: dict) -> dict:
        """设置轮询的设备和间隔；运行中的话下一轮生效"""
        device_id = params.get("device_id") or store.current_device_id
        if not device_id:
            raise rpc.RpcError("还没有设备，请先在设备管理里添加")
        interval = _float(params, "interval_s", poller.snapshot()["interval_s"])
        if interval < _MIN_INTERVAL:
            raise rpc.invalid_params(f"interval_s 不能小于 {_MIN_INTERVAL}")
        poller.configure(store.sample_params(device_id), store.get_slave_id(device_id),
                         device_id, interval)
        return poller.snapshot()

    def poll_start(params: dict) -> dict:
        if not serial_manager.is_connected:
            raise rpc.RpcError("串口未连接")
        result = poll_configure(params)
        if not result["param_count"]:
            raise rpc.RpcError("当前设备没有采样参数")
        poller.start()
        return poller.snapshot()

    def poll_stop(_params: dict) -> dict:
        poller.stop()
        return poller.snapshot()

    def poll_get_state(_params: dict) -> dict:
        return poller.snapshot()

    # ===== 系统设置 =====
    def maintenance_storage(_params: dict) -> dict:
        """数据目录下 config/ save/ history/ 各自占了多少空间"""
        return maintenance.storage(paths.app_root())

    def _log_days(params: dict) -> int:
        """清理日志时保留最近几天（默认 7 天）"""
        days = _int(params, "days", maintenance.DEFAULT_LOG_DAYS)
        if not (1 <= days <= maintenance.MAX_LOG_DAYS):
            raise rpc.RpcError(f"保留天数应在 1 到 {maintenance.MAX_LOG_DAYS} 之间")
        return days

    def maintenance_scan_logs(params: dict) -> dict:
        """清理串口日志之前先看一眼：会删掉几个文件、多少字节"""
        return maintenance.scan_logs(os.path.join(paths.app_root(), "history"), _log_days(params))

    def maintenance_clean_logs(params: dict) -> dict:
        """删掉 days 天之前保存的串口日志（只动 history/ 下我们自己命名的那些文件）"""
        return maintenance.clean_logs(os.path.join(paths.app_root(), "history"), _log_days(params))

    def maintenance_export_diagnostics(_params: dict) -> dict:
        """把诊断信息打成一个 zip（软件信息、串口统计、历史库概况、三份不含密钥的配置文件），放在 save/diagnostics/ 下"""
        facts = {
            "导出时间": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "软件名称": APP_NAME,
            "应用版本": APP_VERSION,
            "运行平台": platform_name(),
            "Python": sys.version.split()[0],
            "后台进程": os.getpid(),
            "后台启动于": datetime.fromtimestamp(_STARTED_AT).strftime("%Y-%m-%d %H:%M:%S"),
            "数据目录": paths.app_root(),
            "历史数据保留天数": retention_days(),
            "历史库": history_summary({}),
            "串口": serial_state(),
            "说明": "config/model_config.json 里有 API Key，没有打包进来。",
        }
        return maintenance.export_diagnostics(paths.app_root(), facts)

    # ===== 模型配置 =====
    def _find_model(config_id: str) -> dict | None:
        return next((cfg for cfg in store.model_config if cfg.get("id") == config_id), None)

    def _models_state() -> dict:
        """提供商列表（密钥是打码的）和当前启用的那一个"""
        active = store.active_model_config()
        return {"models": [model_config.public(cfg) for cfg in store.model_config],
                "active": model_config.public(active) if active else None}

    def model_list(_params: dict) -> dict:
        return _models_state()

    def model_save(params: dict) -> dict:
        """新增或者修改一个提供商配置，给了 id 就是修改那一条。

        密钥留空表示不改（界面从来拿不到完整的密钥）；启用一个会把其它的都取消启用（AI 助手用的是启用的那一个）
        """
        config_id = _text(params, "id") or None
        existing = _find_model(config_id) if config_id else None
        if config_id and existing is None:
            raise rpc.RpcError("要修改的提供商配置不存在，可能已经被删除")
        provider = _text(params, "provider") or "自定义"
        base_url = _text(params, "base_url")
        api_key = _text(params, "api_key")
        model = _text(params, "model")
        enabled = params.get("enabled", False)
        if not isinstance(enabled, bool):
            raise rpc.invalid_params("enabled 必须是 true 或 false")
        kept_key = (existing or {}).get("api_key") or ""
        try:
            model_config.check(base_url, model, has_key=bool(api_key or kept_key))
        except ValueError as e:
            raise rpc.RpcError(str(e)) from None
        if enabled:
            for cfg in store.model_config:
                cfg["enabled"] = False
        if existing:
            store.update_model_config(config_id, provider, base_url, api_key or kept_key, model, enabled)
        else:
            config_id = store.add_model_config(provider, base_url, api_key, model, enabled)
        # 模型换了，旧的对话会误导新模型（比如接着自称上一个模型的名字）
        store.ai_messages.clear()
        return dict(_models_state(), saved=model_config.public(_find_model(config_id)))

    def model_delete(params: dict) -> dict:
        """删除提供商配置（连同密钥）"""
        ids = params.get("ids")
        if not isinstance(ids, list) or not ids or any(not isinstance(i, str) or not i for i in ids):
            raise rpc.invalid_params("ids 必须是非空的字符串列表")
        missing = [config_id for config_id in ids if _find_model(config_id) is None]
        if missing:
            raise rpc.RpcError("要删除的提供商配置不存在，可能已经被删除")
        for config_id in ids:
            store.delete_model_config(config_id)
        store.ai_messages.clear()
        return dict(_models_state(), deleted=len(ids))

    def model_test(params: dict) -> dict:
        """测试连接。要联网，放到工作线程里做：这里只登记任务，结果走 job.done（tag 是 "model.test"）"""
        base_url = _text(params, "base_url")
        api_key = _text(params, "api_key")
        model = _text(params, "model")
        config_id = _text(params, "id") or None
        if not api_key and config_id:
            existing = _find_model(config_id)
            if existing:
                api_key = existing.get("api_key") or ""
        if not (base_url and api_key and model):
            raise rpc.RpcError("请先填写 Base URL、API Key 和模型，再测试连接")
        job_id = server.start_job(lambda: model_config.test_connection(base_url, api_key, model), tag="model.test")
        return {"job_id": job_id}

    # ===== AI 助手 =====
    assistant_lock = threading.Lock()
    assistant_busy = False  # 有一轮对话正在进行（同一时间只谈一轮）

    def _active_model() -> dict | None:
        active = store.active_model_config()
        return model_config.public(active) if active else None

    def assistant_state(_params: dict) -> dict:
        """对话历史（只有用户和助手的文字）、现在是不是正在回答、用的是哪个模型"""
        with assistant_lock:
            busy = assistant_busy
        return {"messages": [dict(item) for item in store.ai_messages], "busy": busy, "active": _active_model()}

    def assistant_send(params: dict) -> dict:
        """用户说了一句。登记一个任务（tag 是 assistant.send）：任务的结果是助手最终说的话，
        中间调用了哪些工具走 ai.tool 事件"""
        nonlocal assistant_busy
        text = _text(params, "text")
        if not text:
            raise rpc.invalid_params("text 不能是空")
        if not store.active_model_config():
            raise rpc.RpcError("尚未配置 AI 模型，请先在「模型配置」页添加并启用一个")
        with assistant_lock:
            if assistant_busy:
                raise rpc.RpcError("AI 正在回答上一个问题，请稍候")
            assistant_busy = True
        # 先记下用户的话，再开始回答；助手的话等回答完了再记
        store.ai_messages.append({"role": "user", "content": text})

        def on_tool(name, args, status, summary=""):
            server.emit("ai.tool", {"name": name, "args": args, "status": status, "summary": summary})

        def run() -> dict:
            nonlocal assistant_busy
            try:
                answer = assistant.converse(text, store.active_model_config(), store.ai_messages, on_tool)
                store.ai_messages.append({"role": "assistant", "content": answer["content"]})
                return answer
            finally:
                with assistant_lock:
                    assistant_busy = False

        return {"job_id": server.start_job(run, tag="assistant.send")}

    def assistant_clear(_params: dict) -> dict:
        """清空对话历史"""
        with assistant_lock:
            if assistant_busy:
                raise rpc.RpcError("AI 正在回答，等它说完再清空")
            store.ai_messages.clear()
        return {"messages": []}

    # ===== 启动后自动清理过期的历史数据（旧界面也是启动 3 秒后做一次） =====
    startup_purge = None
    if purge_on_start is not None:
        startup_purge = _StartupPurge(purge_on_start, purge_expired,
                                      lambda result: server.emit("history.purged", result))
        startup_purge.start()

    # ===== 收尾 =====
    def shutdown():
        poller.stop()
        if ticker:
            ticker.stop()
        if startup_purge:
            startup_purge.stop()
        # 先退订再断串口：收尾时不往已经在关闭的界面推状态
        serial_manager.connection_changed.disconnect(on_connection_changed)
        serial_manager.data_received.disconnect(on_data_received)
        serial_manager.disconnect()

    server.on_shutdown = shutdown

    return {
        "app.ping": app_ping,
        "app.info": app_info,
        "serial.list_ports": serial_list_ports,
        "serial.connect": serial_connect,
        "serial.disconnect": serial_disconnect,
        "serial.get_state": serial_get_state,
        "serial.send": serial_send,
        "device.list": device_list,
        "device.get_current": device_get_current,
        "device.set_current": device_set_current,
        "device.add": device_add,
        "device.update": device_update,
        "device.delete": device_delete,
        "param.list": param_list,
        "param.save": param_save,
        "param.delete": param_delete,
        "param.move": param_move,
        "policy.get": policy_get,
        "policy.update": policy_update,
        "policy.set_retention": policy_set_retention,
        "alarms.unack_count": alarms_unack_count,
        "alarms.list": alarms_list,
        "alarms.acknowledge": alarms_acknowledge,
        "alarms.delete": alarms_delete,
        "history.devices": history_devices,
        "history.params": history_params,
        "history.query": history_query,
        "history.count": history_count,
        "history.delete": history_delete,
        "history.summary": history_summary,
        "history.count_range": history_count_range,
        "history.delete_range": history_delete_range,
        "history.expired_count": history_expired_count,
        "history.purge_expired": history_purge_expired,
        "gw.read_comm": gw_read_comm,
        "gw.write_comm": gw_write_comm,
        "gw.read_device": gw_read_device,
        "gw.write_device": gw_write_device,
        "gw.read_sensor": gw_read_sensor,
        "gw.read_realtime": gw_read_realtime,
        "gw.read_thresholds": gw_read_thresholds,
        "gw.write_thresholds": gw_write_thresholds,
        "poll.configure": poll_configure,
        "poll.start": poll_start,
        "poll.stop": poll_stop,
        "poll.get_state": poll_get_state,
        "maintenance.storage": maintenance_storage,
        "maintenance.scan_logs": maintenance_scan_logs,
        "maintenance.clean_logs": maintenance_clean_logs,
        "maintenance.export_diagnostics": maintenance_export_diagnostics,
        "model.list": model_list,
        "model.save": model_save,
        "model.delete": model_delete,
        "model.test": model_test,
        "assistant.state": assistant_state,
        "assistant.send": assistant_send,
        "assistant.clear": assistant_clear,
    }
