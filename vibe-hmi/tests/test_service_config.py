"""
配置类方法测试（src/service/api.py 里的状态策略、设备、参数、报警）。

这一组用的是真的 Store，配置文件和历史库都指到临时目录：除了看返回值，还要确认真的写进了文件、
重新打开后还在。不碰真实的 config/ 和 save/。

运行：
    cd vibe-hmi
    .venv/Scripts/python.exe -m pytest tests/test_service_config.py -v
"""
import json
from types import SimpleNamespace

import pytest

from src import history_db, store as store_module
from src.service import api, rpc


class Sink:
    """协议输出的替身：什么都不做"""

    def write(self, text):
        return len(text)

    def flush(self):
        pass


@pytest.fixture
def config(monkeypatch, tmp_path):
    """一套指向临时目录的配置：真的 Store + 空的历史库 + 后台方法表"""
    files = tmp_path / "config"
    files.mkdir()
    for name, filename in (("DEVICES_FILE", "devices.json"), ("PARAMS_FILE", "params.json"),
                           ("POLICY_FILE", "policy.json"), ("HISTORY_FILE", "send_history.json"),
                           ("MODEL_CONFIG_FILE", "model_config.json")):
        monkeypatch.setattr(store_module, name, str(files / filename))
    monkeypatch.setattr(history_db, "_DB_DIR", str(tmp_path))
    monkeypatch.setattr(history_db, "DB_PATH", str(tmp_path / "history.db"))
    monkeypatch.setattr(api, "store", store_module.Store())
    server = rpc.RpcServer(out=Sink())
    state = SimpleNamespace(
        methods=api.build_methods(server),
        shutdown=server.on_shutdown,
        # 重新读一遍文件：模拟"关掉程序再打开"
        reopen=lambda: store_module.Store(),
        read=lambda filename: json.loads((files / filename).read_text(encoding="utf-8")),
    )
    yield state
    state.shutdown()


def _call(config, method, /, **params):
    return config.methods[method](params)


def _error(config, method, /, **params):
    """调用并返回抛出的 RpcError（方法名之后的参数原样作为方法的参数，所以方法名只能按位置传）"""
    with pytest.raises(rpc.RpcError) as caught:
        _call(config, method, **params)
    return caught.value


PARAM = {"name": "humidity", "display": "湿度", "address": "0x0020", "category": "采样参数",
         "type": "float32", "access": "只读", "curve": "是", "unit": "%RH",
         "decimals": "1", "min": "0", "max": "100", "desc": " 相对湿度 "}


class TestPolicy:
    def test_get_includes_defaults(self, config):
        result = _call(config, "policy.get")
        assert result["policy"]["timeout"] == 10 and result["policy"]["enable"] is True
        assert result["defaults"] == store_module.DEFAULT_POLICY

    def test_update_is_saved_and_keeps_other_items(self, config):
        api.store.policy["history_retention_days"] = 30

        result = _call(config, "policy.update", enable=False, timeout=30, unit="秒", scope="仅采样设备")

        assert result["policy"]["timeout"] == 30 and result["policy"]["unit"] == "秒"
        assert result["policy"]["enable"] is False
        # 保存状态策略不能把历史数据保留天数冲掉（旧界面这里有这个问题）
        assert result["policy"]["history_retention_days"] == 30
        assert config.reopen().policy == {"enable": False, "timeout": 30, "unit": "秒", "scope": "仅采样设备",
                                          "history_retention_days": 30}

    @pytest.mark.parametrize("params, code", [
        ({"enable": "yes", "timeout": 5, "unit": "秒", "scope": "全部设备"}, rpc.INVALID_PARAMS),
        ({"enable": True, "timeout": 0, "unit": "秒", "scope": "全部设备"}, rpc.INTERNAL_ERROR),
        ({"enable": True, "timeout": 1.5, "unit": "秒", "scope": "全部设备"}, rpc.INVALID_PARAMS),
        ({"enable": True, "timeout": 5, "unit": "小时", "scope": "全部设备"}, rpc.INVALID_PARAMS),
        ({"enable": True, "timeout": 5, "unit": "秒", "scope": "某些设备"}, rpc.INVALID_PARAMS),
    ])
    def test_bad_values_are_rejected_and_nothing_is_written(self, config, params, code):
        assert _error(config, "policy.update", **params).code == code
        assert api.store.policy["timeout"] == 10


class TestDevices:
    def test_add_then_update_then_delete(self, config):
        first = api.store.devices[0]["id"]
        added = _call(config, "device.add", name="  2 号变压器 ", slave_id=2, desc="副变", location="二楼")
        assert added["device"] == {"id": "dev-002", "name": "2 号变压器", "slave_id": 2, "desc": "副变",
                                   "location": "二楼", "param_count": 0}
        assert [d["id"] for d in config.read("devices.json")] == [first, "dev-002"]

        changed = _call(config, "device.update", device_id="dev-002", name="2 号主变", slave_id=3, desc="", location="")
        assert changed["device"]["name"] == "2 号主变" and changed["device"]["slave_id"] == 3
        assert config.reopen().devices[1]["name"] == "2 号主变"

        result = _call(config, "device.delete", ids=["dev-002"])
        assert result == {"deleted": 1, "device_id": first}
        assert [d["id"] for d in api.store.devices] == [first]
        assert [d["id"] for d in config.reopen().devices] == [first]

    def test_delete_removes_params_and_switches_current(self, config):
        api.store.current_device_id = "dev-001"
        assert len(api.store.params["dev-001"]) > 0
        _call(config, "device.add", name="新设备", slave_id=5)

        result = _call(config, "device.delete", ids=["dev-001"])

        assert result == {"deleted": 1, "device_id": "dev-002"}
        assert "dev-001" not in api.store.params
        assert "dev-001" not in config.read("params.json")

    def test_validation(self, config):
        assert "设备名称不能为空" in str(_error(config, "device.add", name="  ", slave_id=1))
        assert "从站地址" in str(_error(config, "device.add", name="a", slave_id=0))
        assert "从站地址" in str(_error(config, "device.add", name="a", slave_id=248))
        assert _error(config, "device.add", name="a", slave_id="1").code == rpc.INVALID_PARAMS
        assert "设备不存在" in str(_error(config, "device.update", device_id="nope", name="a", slave_id=1))
        assert "设备不存在" in str(_error(config, "device.delete", ids=["nope"]))
        assert _error(config, "device.delete", ids=[]).code == rpc.INVALID_PARAMS
        assert len(api.store.devices) == 1


class TestParams:
    def test_save_new_param_fills_defaults_and_saves_numbers(self, config):
        result = _call(config, "param.save", device_id="dev-001",
                       param=dict(PARAM, curve=None, min="", desc="  相对湿度  "))

        assert result["ok"] is True
        assert result["param"] == {"name": "humidity", "display": "湿度", "address": "0x0020",
                                   "category": "采样参数", "type": "float32", "access": "只读", "curve": "否",
                                   "unit": "%RH", "decimals": 1, "min": "", "max": 100, "desc": "相对湿度"}
        assert config.reopen().params["dev-001"][-1]["name"] == "humidity"

    def test_validation_errors_come_back_per_field(self, config):
        existing = api.store.params["dev-001"][0]
        result = _call(config, "param.save", device_id="dev-001",
                       param=dict(PARAM, name=existing["name"], address=existing["address"]))

        assert result["ok"] is False
        assert "已存在" in result["errors"]["name"]
        assert "已被" in result["errors"]["address"]
        assert len(api.store.params["dev-001"]) == len(config.reopen().params["dev-001"])

    def test_update_replaces_and_can_rename(self, config):
        _call(config, "param.save", device_id="dev-001", param=PARAM)
        edited = dict(PARAM, name="rh", min=5, max=95.5)

        result = _call(config, "param.save", device_id="dev-001", original_name="humidity", param=edited)

        assert result["param"]["name"] == "rh" and result["param"]["max"] == 95.5
        names = [p["name"] for p in config.reopen().params["dev-001"]]
        assert names.count("rh") == 1 and "humidity" not in names

    def test_update_missing_param_is_an_error(self, config):
        assert "不存在" in str(_error(config, "param.save", device_id="dev-001", original_name="nope", param=PARAM))

    def test_bad_category_and_unknown_device(self, config):
        assert _error(config, "param.save", device_id="dev-001", param=dict(PARAM, category="别的")).code == rpc.INVALID_PARAMS
        assert "设备不存在" in str(_error(config, "param.save", device_id="nope", param=PARAM))
        assert _error(config, "param.save", device_id="dev-001", param="x").code == rpc.INVALID_PARAMS

    def test_delete(self, config):
        _call(config, "param.save", device_id="dev-001", param=PARAM)
        names = [p["name"] for p in api.store.params["dev-001"]]
        assert len(names) == 5

        result = _call(config, "param.delete", device_id="dev-001", names=["humidity", names[0], "nope"])

        assert result == {"removed": 2}
        assert [p["name"] for p in config.reopen().params["dev-001"]] == names[1:4]

    def test_move_up_and_down_in_the_whole_list(self, config):
        for name in ("a", "b", "c"):
            _call(config, "param.save", device_id="dev-001",
                  param=dict(PARAM, name=name, address=f"0x{100 + ord(name):04x}"))
        names = lambda: [p["name"] for p in _call(config, "param.list", device_id="dev-001")["params"]]
        # 默认参数表是 temperature、pressure、sample_period、device_addr，新加的 a、b、c 排在后面
        assert names()[3:] == ["device_addr", "a", "b", "c"]

        assert _call(config, "param.move", device_id="dev-001", name="b", direction="up") == {"moved": True}
        assert names()[4:] == ["b", "a", "c"]
        # 再往上一位就越过了默认参数表的最后一项
        assert _call(config, "param.move", device_id="dev-001", name="b", direction="up") == {"moved": True}
        assert names()[3:] == ["b", "device_addr", "a", "c"]
        # 已经在末尾，再往下移不算移动
        assert _call(config, "param.move", device_id="dev-001", name="c", direction="down") == {"moved": False}
        assert _call(config, "param.move", device_id="dev-001", name="b", direction="down") == {"moved": True}
        assert names()[3:] == ["device_addr", "b", "a", "c"]
        assert [p["name"] for p in config.reopen().params["dev-001"]][3:] == ["device_addr", "b", "a", "c"]

    def test_move_within_filtered_list_skips_other_category(self, config):
        # 默认参数表：temperature(采样) pressure(采样) sample_period(配置) device_addr(配置)
        names = lambda: [p["name"] for p in _call(config, "param.list", device_id="dev-001")["params"]]

        result = _call(config, "param.move", device_id="dev-001", name="device_addr", direction="up",
                       category="配置参数")

        assert result == {"moved": True}
        assert names() == ["temperature", "pressure", "device_addr", "sample_period"]

    def test_move_errors(self, config):
        assert _error(config, "param.move", device_id="dev-001", name="nope", direction="up").code == rpc.INTERNAL_ERROR
        assert _error(config, "param.move", device_id="dev-001", name="temperature", direction="left").code == rpc.INVALID_PARAMS


def _seed_alarms():
    old = history_db.insert_alarm("dev-001", "压力接近上限", "预警", "2026-07-17 10:23:45.000")
    new = history_db.insert_alarm("dev-001", "备用终端离线", "提示", "2026-07-17 11:00:00.000")
    other = history_db.insert_alarm("dev-999", "CRC 异常帧已丢弃", "一般", "2026-07-17 09:15:12.000")
    return old, new, other


class TestAlarms:
    def test_list_newest_first_with_device_names(self, config):
        old, new, other = _seed_alarms()
        api.store.reload_alarms()

        result = _call(config, "alarms.list")

        assert [a["id"] for a in result["alarms"]] == [new, old, other]
        assert [a["device_name"] for a in result["alarms"]] == ["设备1", "设备1", "dev-999"]
        assert result["unack_count"] == 3
        assert all(a["acknowledged"] is False for a in result["alarms"])

    def test_filters(self, config):
        old, new, other = _seed_alarms()
        api.store.reload_alarms()

        levels = [a["id"] for a in _call(config, "alarms.list", level="预警")["alarms"]]
        devices = [a["id"] for a in _call(config, "alarms.list", device_id="dev-999")["alarms"]]
        timed = [a["id"] for a in _call(config, "alarms.list", start_time="2026-07-17 10:00:00")["alarms"]]
        assert levels == [old] and devices == [other] and timed == [new, old]

        assert _error(config, "alarms.list", unacknowledged="yes").code == rpc.INVALID_PARAMS

    def test_acknowledge_is_idempotent_and_reports_count(self, config):
        old, new, other = _seed_alarms()
        api.store.reload_alarms()

        result = _call(config, "alarms.acknowledge", ids=[old, old, 999999], user="张工")

        assert result == {"updated": 1, "unack_count": 2}
        row = next(a for a in _call(config, "alarms.list", unacknowledged=False)["alarms"] if a["id"] == old)
        assert row["acknowledged"] is True and row["ack_user"] == "张工" and row["ack_time"]
        assert _call(config, "alarms.acknowledge", ids=[old]) == {"updated": 0, "unack_count": 2}

    def test_delete(self, config):
        old, new, other = _seed_alarms()
        api.store.reload_alarms()

        result = _call(config, "alarms.delete", ids=[new, 999999])

        assert result == {"deleted": 1, "unack_count": 2}
        assert [a["id"] for a in _call(config, "alarms.list")["alarms"]] == [old, other]

    def test_unack_count_only_counts_existing_devices(self, config):
        """设备总览和侧栏的数字只算现在还有的设备的报警；报警记录页照旧列出、照旧计数（2026-12-03 用户决定）"""
        old, new, other = _seed_alarms()
        api.store.reload_alarms()

        assert _call(config, "alarms.unack_count") == {"count": 2}  # dev-999 不是现有的设备，不算
        assert _call(config, "alarms.list")["unack_count"] == 3

        api.store.delete_device("dev-001")
        assert _call(config, "alarms.unack_count") == {"count": 0}
        assert [a["id"] for a in _call(config, "alarms.list")["alarms"]] == [new, old, other]

    def test_bad_ids(self, config):
        for params in ({"ids": []}, {"ids": "1"}, {"ids": [1.5]}, {"ids": [True]}):
            assert _error(config, "alarms.delete", **params).code == rpc.INVALID_PARAMS


def _seed_history():
    """dev-001（现存设备）和 dev-gone（库里还有数据、配置里已经没有的设备）各放几条采样"""
    for device_id, base in (("dev-001", 20.0), ("dev-gone", 1.0)):
        for minute in range(3):
            history_db.insert_batch(device_id, {"temperature": base + minute, "pressure": None if minute == 1 else 0.5},
                                    f"2026-11-27 10:0{minute}:00.000")
    history_db.insert_alarm("dev-001", "压力接近上限", "预警", "2026-11-27 10:01:00.000")
    history_db.insert_alarm("dev-gone", "旧设备的报警", "一般", "2026-11-27 09:00:00.000")
    api.store.reload_alarms()


class TestHistory:
    def test_devices_lists_orphans_after_existing_ones(self, config):
        _seed_history()
        result = _call(config, "history.devices")
        assert result["devices"] == [
            {"id": "dev-001", "name": "设备1", "deleted": False},
            {"id": "dev-gone", "name": "dev-gone（已删除）", "deleted": True},
        ]

    def test_params_come_from_config_or_from_the_database(self, config):
        _seed_history()
        assert _call(config, "history.params", device_id="dev-001")["params"] == [
            {"name": "temperature", "display": "温度", "unit": "℃"},
            {"name": "pressure", "display": "压力", "unit": "MPa"},
        ]
        assert _call(config, "history.params", device_id="dev-gone")["params"] == [
            {"name": "pressure", "display": "pressure", "unit": ""},
            {"name": "temperature", "display": "temperature", "unit": ""},
        ]
        assert _error(config, "history.params").code == rpc.INVALID_PARAMS

    def test_query_is_ordered_and_keeps_null_values(self, config):
        _seed_history()

        result = _call(config, "history.query", device_id="dev-001", param_names=["temperature", "pressure"],
                       start_time="2026-11-27 00:00:00", end_time="2026-11-27 23:59:59")

        assert result["count"] == 6
        # 只按时间排序：同一时刻的两条谁先谁后没有规定，按时刻归组再比
        by_time = {}
        for row in result["rows"]:
            by_time.setdefault(row["timestamp"][11:19], {})[row["param_name"]] = row["value"]
        assert by_time == {
            "10:00:00": {"temperature": 20.0, "pressure": 0.5},
            "10:01:00": {"temperature": 21.0, "pressure": None},  # 采到了但读失败：值是 None
            "10:02:00": {"temperature": 22.0, "pressure": 0.5},
        }
        assert [r["timestamp"] for r in result["rows"]] == sorted(r["timestamp"] for r in result["rows"])
        only_old = _call(config, "history.query", device_id="dev-gone", param_names=["temperature"],
                         start_time="2026-11-27 00:00:00", end_time="2026-11-27 23:59:59")
        assert [r["value"] for r in only_old["rows"]] == [1.0, 2.0, 3.0]
        narrowed = _call(config, "history.query", device_id="dev-001", param_names=["temperature"],
                         start_time="2026-11-27 10:01:30", end_time="2026-11-27 23:59:59")
        assert [r["value"] for r in narrowed["rows"]] == [22.0]

    def test_query_validation(self, config):
        good = {"device_id": "dev-001", "param_names": ["temperature"],
                "start_time": "2026-11-27 10:00:00", "end_time": "2026-11-27 11:00:00"}
        assert _error(config, "history.query").code == rpc.INVALID_PARAMS
        assert _error(config, "history.query", **dict(good, device_id="")).code == rpc.INVALID_PARAMS
        assert _error(config, "history.query", **dict(good, param_names=[])).code == rpc.INVALID_PARAMS
        assert _error(config, "history.query", **dict(good, param_names="temperature")).code == rpc.INVALID_PARAMS
        assert _error(config, "history.query", **dict(good, end_time="2026-11-27")).code == rpc.INVALID_PARAMS
        assert _error(config, "history.query", **dict(good, end_time="")).code == rpc.INVALID_PARAMS
        assert "早于" in str(_error(config, "history.query", **dict(good, end_time="2026-11-27 10:00:00")))
        # 没选的设备也可以查（配置里没有、库里有数据的设备）；没有数据就是空
        assert _call(config, "history.query", **dict(good, device_id="dev-gone")) == {"rows": [], "count": 0}

    def test_count_and_delete_with_time_range(self, config):
        _seed_history()
        assert api.store.unack_count() == 2

        preview = _call(config, "history.count", device_id="dev-001",
                        start_time="2026-11-27 10:00:30", end_time="2026-11-27 23:59:59")
        assert preview == {"samples": 4, "alarms": 1, "unacked": 1}
        everything = _call(config, "history.count", device_id="dev-001")
        assert everything == {"samples": 6, "alarms": 1, "unacked": 1}

        result = _call(config, "history.delete", device_id="dev-001",
                       start_time="2026-11-27 10:00:30", end_time="2026-11-27 23:59:59")

        assert result == {"samples": 4, "alarms": 1, "unack_count": 1}
        # 报警被删了之后，内存里的未确认数要跟着变（设备总览的数字用的是它）
        assert api.store.unack_count() == 1
        left = _call(config, "history.query", device_id="dev-001", param_names=["temperature"],
                     start_time="2026-11-27 00:00:00", end_time="2026-11-27 23:59:59")
        assert [r["value"] for r in left["rows"]] == [20.0]
        # 另一台设备的数据不受影响
        assert _call(config, "history.count", device_id="dev-gone") == {"samples": 6, "alarms": 1, "unacked": 1}

    def test_delete_everything_of_a_device(self, config):
        _seed_history()
        assert _call(config, "history.delete", device_id="dev-gone") == {"samples": 6, "alarms": 1, "unack_count": 1}
        assert api.store.unack_count() == 1
        assert [d["id"] for d in _call(config, "history.devices")["devices"]] == ["dev-001"]

    def test_count_and_delete_validation(self, config):
        assert _error(config, "history.count").code == rpc.INVALID_PARAMS
        assert _error(config, "history.delete").code == rpc.INVALID_PARAMS
        assert _error(config, "history.count", device_id="dev-001", start_time="昨天").code == rpc.INVALID_PARAMS
        assert _call(config, "history.count", device_id="dev-001", start_time="2026-11-27 10:00:00") == {
            "samples": 0, "alarms": 0, "unacked": 0}

    def test_count_and_delete_range_all_devices(self, config):
        """系统设置页的"按时间段清理"：所有设备的采样和报警一起删，范围外的不动"""
        _seed_history()
        assert api.store.unack_count() == 2
        window = {"start_time": "2026-11-27 10:00:00", "end_time": "2026-11-27 10:59:59"}

        assert _call(config, "history.count_range", **window) == {"samples": 12, "alarms": 1, "unacked": 1}
        assert _call(config, "history.delete_range", **window) == {"samples": 12, "alarms": 1, "unack_count": 1}
        # 只剩 09:00 那条旧设备的报警；内存里的未确认数跟着变
        summary = _call(config, "history.summary")
        assert (summary["samples"], summary["alarms"]) == (0, 1)
        assert api.store.unack_count() == 1

    def test_range_validation(self, config):
        """按时间段清理必须给全起止时间，开始要早于结束；不合法的调用什么都不删"""
        _seed_history()
        for method in ("history.count_range", "history.delete_range"):
            assert _error(config, method).code == rpc.INVALID_PARAMS
            assert _error(config, method, start_time="2026-11-27 10:00:00").code == rpc.INVALID_PARAMS
            assert "早于" in str(_error(config, method, start_time="2026-11-27 10:00:00", end_time="2026-11-27 10:00:00"))
        assert _call(config, "history.summary")["samples"] == 12

    def test_end_time_without_milliseconds_covers_that_second(self, config):
        """结束时间只写到秒时算到那一秒的最后一毫秒：带毫秒的记录不会漏在范围外（查询、预览、删除都一样）"""
        history_db.insert_batch("dev-001", {"temperature": 1.0, "pressure": 2.0}, "2026-11-27 10:30:00.500")
        history_db.insert_alarm("dev-001", "这一秒里的报警", "预警", "2026-11-27 10:30:00.999")
        history_db.insert_batch("dev-001", {"temperature": 3.0}, "2026-11-27 10:30:01.000")
        window = {"device_id": "dev-001", "start_time": "2026-11-27 10:00:00", "end_time": "2026-11-27 10:30:00"}

        assert _call(config, "history.query", param_names=["temperature"], **window)["count"] == 1
        assert _call(config, "history.count", **window) == {"samples": 2, "alarms": 1, "unacked": 1}
        assert _call(config, "history.count_range",
                     start_time=window["start_time"], end_time=window["end_time"]) == {"samples": 2, "alarms": 1, "unacked": 1}
        assert _call(config, "history.delete", **window) == {"samples": 2, "alarms": 1, "unack_count": 0}
        # 已经带了毫秒的结束时间原样使用
        history_db.insert_batch("dev-001", {"temperature": 4.0}, "2026-11-27 11:00:00.500")
        narrowed = _call(config, "history.query", device_id="dev-001", param_names=["temperature"],
                         start_time="2026-11-27 11:00:00", end_time="2026-11-27 11:00:00.400")
        assert narrowed["count"] == 0
