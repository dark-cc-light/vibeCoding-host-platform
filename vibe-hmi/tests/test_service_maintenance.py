"""
系统设置页用到的后台方法测试：历史库概况和清理、保留天数、目录占用、清理串口日志、打包诊断信息、启动后自动清理。
（src/service/maintenance.py，以及 api.py 里对应的几个方法）

这一组用的是真的 Store，配置文件、历史库、数据目录都指到临时目录：不碰真实的 config/ save/ history/。

运行：
    cd vibe-hmi
    .venv/Scripts/python.exe -m pytest tests/test_service_maintenance.py -v
"""
import json
import os
import platform as platform_module
import threading
import time
import zipfile
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest

from src import history_db, paths
from src import store as store_module
from src.service import api, maintenance, rpc


class Sink:
    """协议输出的替身：把写出去的每一行记下来（推给界面的事件也在里面）"""

    def __init__(self):
        self.lines = []
        self._lock = threading.Lock()

    def write(self, text):
        with self._lock:
            self.lines.append(text)
        return len(text)

    def flush(self):
        pass

    def events(self, name):
        with self._lock:
            messages = [json.loads(line) for line in list(self.lines)]
        return [message["params"] for message in messages if message.get("event") == name]


def stamp(days_ago):
    """"days_ago" 天前的一个时刻，格式和库里存的一样"""
    moment = datetime.now() - timedelta(days=days_ago)
    return moment.strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]


def make_log(history_dir, days_ago, size=100, name=None):
    """"days_ago" 天前保存的一个串口日志文件，返回文件名"""
    moment = datetime.now() - timedelta(days=days_ago)
    filename = name or f"serial_log_{moment:%Y-%m-%d_%H%M%S}.txt"
    (history_dir / filename).write_bytes(b"0" * size)
    return filename


@pytest.fixture
def env(monkeypatch, tmp_path):
    """一套指向临时目录的环境：真的 Store + 临时历史库 + 数据目录（config/ save/ history/）+ 后台方法表"""
    root = tmp_path / "root"
    files = root / "config"
    files.mkdir(parents=True)
    (root / "save").mkdir()
    (root / "history").mkdir()
    for name, filename in (("DEVICES_FILE", "devices.json"), ("PARAMS_FILE", "params.json"),
                           ("POLICY_FILE", "policy.json"), ("HISTORY_FILE", "send_history.json"),
                           ("MODEL_CONFIG_FILE", "model_config.json")):
        monkeypatch.setattr(store_module, name, str(files / filename))
    monkeypatch.setattr(history_db, "_DB_DIR", str(root / "save"))
    monkeypatch.setattr(history_db, "DB_PATH", str(root / "save" / "history.db"))
    monkeypatch.setattr(paths, "app_root", lambda: str(root))
    monkeypatch.setattr(api, "store", store_module.Store())
    sink = Sink()
    server = rpc.RpcServer(out=sink)
    state = SimpleNamespace(
        root=root, files=files, sink=sink, methods=api.build_methods(server), shutdown=server.on_shutdown,
        read=lambda filename: json.loads((files / filename).read_text(encoding="utf-8")),
        reopen=lambda: store_module.Store(),
    )
    # 规矩：碰库之前核对库文件确实在临时目录里
    assert os.path.normcase(str(tmp_path)) in os.path.normcase(history_db.DB_PATH)
    yield state
    state.shutdown()


def _call(env, method, /, **params):
    return env.methods[method](params)


def _error(env, method, /, **params):
    """调用并返回抛出的错误（方法名之后的参数原样作为方法的参数，所以方法名只能按位置传）"""
    with pytest.raises(rpc.RpcError) as caught:
        _call(env, method, **params)
    return caught.value


class TestStorage:
    def test_dir_usage_counts_nested_files_and_tolerates_a_missing_dir(self, tmp_path):
        (tmp_path / "a" / "b").mkdir(parents=True)
        (tmp_path / "a" / "one.txt").write_bytes(b"x" * 10)
        (tmp_path / "a" / "b" / "two.txt").write_bytes(b"y" * 5)
        assert maintenance.dir_usage(str(tmp_path / "a")) == {"bytes": 15, "files": 2}
        assert maintenance.dir_usage(str(tmp_path / "nope")) == {"bytes": 0, "files": 0}

    def test_storage_reports_the_three_dirs(self, tmp_path):
        (tmp_path / "history").mkdir()
        make_log(tmp_path / "history", 1)
        (tmp_path / "save" / "db").mkdir(parents=True)
        (tmp_path / "save" / "db" / "history.db").write_bytes(b"0" * 40)
        result = maintenance.storage(str(tmp_path))
        assert result["root"] == str(tmp_path)
        assert result["dirs"] == {"config": {"bytes": 0, "files": 0},
                                  "save": {"bytes": 40, "files": 1},
                                  "history": {"bytes": 100, "files": 1}}


class TestLogs:
    def test_only_our_files_count_sorted_by_time(self, tmp_path):
        old = make_log(tmp_path, 30)
        new = make_log(tmp_path, 1)
        for name in ("notes.txt", "serial_log_2026-13-40_999999.txt", "serial_log_2026-11-25_165036.log",
                     "serial_log_2026-11-25_165036.txt.bak", "serial_log.txt"):
            (tmp_path / name).write_bytes(b"0" * 10)
        names = [os.path.basename(item[0]) for item in maintenance.log_files(str(tmp_path))]
        assert names == [old, new]

    def test_scan_and_clean_split_at_days(self, tmp_path):
        make_log(tmp_path, 30, 300)
        make_log(tmp_path, 7.5, 80)
        make_log(tmp_path, 6, 60)
        make_log(tmp_path, 0.5, 70)
        (tmp_path / "keep.txt").write_bytes(b"0" * 999)
        now = datetime.now()
        assert maintenance.scan_logs(str(tmp_path), 7, now) == {
            "days": 7, "dir": str(tmp_path), "files": 2, "bytes": 380, "kept": 2}
        assert maintenance.clean_logs(str(tmp_path), 7, now) == {"deleted": 2, "bytes": 380}
        assert sorted(item[2] for item in maintenance.log_files(str(tmp_path))) == [60, 70]
        assert (tmp_path / "keep.txt").exists()
        assert maintenance.clean_logs(str(tmp_path), 7, now) == {"deleted": 0, "bytes": 0}

    def test_missing_dir_is_nothing_to_do(self, tmp_path):
        assert maintenance.scan_logs(str(tmp_path / "nope"), 7)["files"] == 0
        assert maintenance.clean_logs(str(tmp_path / "nope"), 7) == {"deleted": 0, "bytes": 0}


class TestDiagnostics:
    def test_bundle_has_facts_and_safe_configs_only(self, tmp_path):
        files = tmp_path / "config"
        files.mkdir()
        (files / "policy.json").write_text('{"enable": true}', encoding="utf-8")
        (files / "devices.json").write_text("[]", encoding="utf-8")
        (files / "model_config.json").write_text('[{"api_key": "sk-TEST-SECRET"}]', encoding="utf-8")
        (files / "send_history.json").write_text('["01 03 00 00"]', encoding="utf-8")
        facts = {"应用版本": "0.1.0", "串口": {"tx_frames": 3, "ports": ["COM47"]}, "说明": "测试"}

        result = maintenance.export_diagnostics(str(tmp_path), facts, datetime(2026, 11, 30, 9, 30, 0))

        path = tmp_path / "save" / "diagnostics" / "diag_20261130_093000.zip"
        assert result["path"] == str(path) and result["files"] == 3 and result["bytes"] > 0
        with zipfile.ZipFile(path) as archive:
            names = sorted(archive.namelist())
            blob = b"".join(archive.read(name) for name in names)
            text = archive.read("info.txt").decode("utf-8")
        assert names == ["config/devices.json", "config/policy.json", "info.txt"]  # params.json 不存在，跳过
        assert "应用版本：0.1.0" in text and "说明：测试" in text
        assert '"tx_frames": 3' in text and '"COM47"' in text
        assert b"sk-TEST-SECRET" not in blob and b"01 03 00 00" not in blob

    def test_exporting_twice_in_the_same_second_keeps_both(self, tmp_path):
        (tmp_path / "config").mkdir()
        first = maintenance.export_diagnostics(str(tmp_path), {}, datetime(2026, 11, 30, 9, 30, 0))
        second = maintenance.export_diagnostics(str(tmp_path), {}, datetime(2026, 11, 30, 9, 30, 0))
        assert first["path"].endswith("diag_20261130_093000.zip") and os.path.exists(first["path"])
        assert second["path"].endswith("diag_20261130_093000_2.zip") and os.path.exists(second["path"])


class TestAppInfo:
    def test_info_has_name_platform_and_start_time(self, env):
        info = _call(env, "app.info")
        assert info["name"] == "multi-protocol-hmi" and info["version"] == "0.1.0"
        assert info["root"] == str(env.root) and info["python"]
        assert info["platform"].startswith(platform_module.system())
        assert abs(time.time() * 1000 - info["started_at"]) < 60_000


class TestRetention:
    def test_set_retention_is_saved_and_keeps_the_rest(self, env):
        _call(env, "policy.update", enable=False, timeout=30, unit="秒", scope="仅采样设备")

        result = _call(env, "policy.set_retention", days=30)

        assert result["policy"] == {"enable": False, "timeout": 30, "unit": "秒", "scope": "仅采样设备",
                                    "history_retention_days": 30}
        assert env.read("policy.json") == result["policy"]
        assert env.reopen().policy["history_retention_days"] == 30

    def test_zero_means_keep_forever(self, env):
        _call(env, "policy.set_retention", days=30)
        assert _call(env, "policy.set_retention", days=0)["policy"]["history_retention_days"] == 0
        assert env.read("policy.json")["history_retention_days"] == 0

    @pytest.mark.parametrize("days, code", [
        (None, rpc.INVALID_PARAMS), (True, rpc.INVALID_PARAMS), ("30", rpc.INVALID_PARAMS),
        (1.5, rpc.INVALID_PARAMS), (-1, rpc.INTERNAL_ERROR), (100_000, rpc.INTERNAL_ERROR),
    ])
    def test_bad_values_are_rejected_and_nothing_is_written(self, env, days, code):
        assert _error(env, "policy.set_retention", days=days).code == code
        assert api.store.policy["history_retention_days"] == 90
        assert not (env.files / "policy.json").exists()


class TestHistory:
    def test_summary_of_an_empty_database(self, env):
        result = _call(env, "history.summary")
        assert (result["samples"], result["alarms"], result["unacked"]) == (0, 0, 0)
        assert result["oldest"] is None and result["newest"] is None
        assert result["db_bytes"] > 0  # 查概况的时候库建出来了

    def test_summary_counts_and_time_span(self, env):
        history_db.insert_sample("dev-1", "temperature", 1.0, stamp(10))
        history_db.insert_sample("dev-1", "temperature", 2.0, stamp(2))
        old_alarm = history_db.insert_alarm("dev-1", "超压", "高", stamp(5))
        history_db.insert_alarm("dev-1", "泄漏", "高", stamp(1))
        history_db.acknowledge_alarms([old_alarm])

        result = _call(env, "history.summary")

        assert (result["samples"], result["alarms"], result["unacked"]) == (2, 2, 1)
        assert result["oldest"][:10] == stamp(10)[:10]
        assert result["newest"][:10] == stamp(1)[:10]
        assert result["db_bytes"] > 0

    def test_expired_count_then_purge(self, env):
        history_db.insert_sample("dev-1", "temperature", 1.0, stamp(100))
        history_db.insert_sample("dev-1", "temperature", 2.0, stamp(10))
        history_db.insert_alarm("dev-1", "超压", "高", stamp(100))
        new_alarm = history_db.insert_alarm("dev-1", "泄漏", "高", stamp(10))
        api.store.reload_alarms()
        assert api.store.unack_count() == 2

        assert _call(env, "history.expired_count", days=0) == {"samples": 0, "alarms": 0}
        assert _call(env, "history.expired_count", days=90) == {"samples": 1, "alarms": 1}

        result = _call(env, "history.purge_expired", days=90)

        assert (result["days"], result["samples"], result["alarms"]) == (90, 1, 1)
        assert result["unack_count"] == 1  # 内存里的报警重新读过了
        assert (result["summary"]["samples"], result["summary"]["alarms"]) == (1, 1)
        assert [row["id"] for row in history_db.query_alarms()] == [new_alarm]
        assert history_db.get_record_count() == 1

    def test_purge_with_keep_forever_deletes_nothing(self, env):
        history_db.insert_sample("dev-1", "temperature", 1.0, stamp(1000))
        result = _call(env, "history.purge_expired", days=0)
        assert (result["samples"], result["alarms"]) == (0, 0)
        assert history_db.get_record_count() == 1

    @pytest.mark.parametrize("method", ("history.expired_count", "history.purge_expired"))
    @pytest.mark.parametrize("days, code", [
        (None, rpc.INVALID_PARAMS), (True, rpc.INVALID_PARAMS), ("7", rpc.INVALID_PARAMS),
        (-5, rpc.INTERNAL_ERROR), (100_000, rpc.INTERNAL_ERROR),
    ])
    def test_bad_days(self, env, method, days, code):
        history_db.insert_sample("dev-1", "temperature", 1.0, stamp(1000))
        assert _error(env, method, days=days).code == code
        assert history_db.get_record_count() == 1


class TestMaintenanceMethods:
    def test_storage_reports_dirs_under_the_data_dir(self, env):
        make_log(env.root / "history", 1, 50)
        (env.files / "devices.json").write_bytes(b"[]" * 4)

        result = _call(env, "maintenance.storage")

        assert result["root"] == str(env.root)
        assert result["dirs"]["config"] == {"bytes": 8, "files": 1}
        assert result["dirs"]["history"] == {"bytes": 50, "files": 1}
        assert set(result["dirs"]) == {"config", "save", "history"}

    def test_logs_go_through_scan_then_clean(self, env):
        recent = make_log(env.root / "history", 0.5, 60)
        make_log(env.root / "history", 30, 300)
        (env.root / "history" / "keep.txt").write_bytes(b"x")

        scan = _call(env, "maintenance.scan_logs")
        assert scan == {"days": 7, "dir": str(env.root / "history"), "files": 1, "bytes": 300, "kept": 1}
        assert _call(env, "maintenance.clean_logs") == {"deleted": 1, "bytes": 300}
        assert sorted(path.name for path in (env.root / "history").iterdir()) == ["keep.txt", recent]
        assert _call(env, "maintenance.clean_logs") == {"deleted": 0, "bytes": 0}

    def test_log_days_are_checked(self, env):
        assert _error(env, "maintenance.clean_logs", days=0).code == rpc.INTERNAL_ERROR
        assert _error(env, "maintenance.clean_logs", days=366).code == rpc.INTERNAL_ERROR
        assert _error(env, "maintenance.scan_logs", days="7").code == rpc.INVALID_PARAMS
        assert _call(env, "maintenance.scan_logs", days=30)["days"] == 30

    def test_export_through_the_api_excludes_model_config(self, env):
        for name, text in (("policy.json", '{"enable": true}'), ("devices.json", "[]"), ("params.json", "{}"),
                           ("send_history.json", "[]"), ("model_config.json", '[{"api_key": "sk-TEST-SECRET"}]')):
            (env.files / name).write_text(text, encoding="utf-8")

        result = _call(env, "maintenance.export_diagnostics")

        folder = env.root / "save" / "diagnostics"
        assert os.path.dirname(result["path"]) == str(folder) and result["files"] == 4 and result["bytes"] > 0
        with zipfile.ZipFile(result["path"]) as archive:
            names = sorted(archive.namelist())
            blob = b"".join(archive.read(name) for name in names)
            text = archive.read("info.txt").decode("utf-8")
        assert names == ["config/devices.json", "config/params.json", "config/policy.json", "info.txt"]
        assert b"sk-TEST-SECRET" not in blob
        for line in (f"应用版本：0.1.0", f"数据目录：{env.root}", "历史数据保留天数：90", "运行平台：", "串口："):
            assert line in text


class TestStartupPurge:
    """启动后自动清理：只有后台进程入口传了 purge_on_start 才会做，别的地方调用方法表不会碰任何库"""

    @staticmethod
    def fill():
        history_db.insert_sample("dev-1", "temperature", 1.0, stamp(200))
        history_db.insert_sample("dev-1", "temperature", 2.0, stamp(1))
        history_db.insert_alarm("dev-1", "超压", "高", stamp(200))

    def test_purges_shortly_after_start_and_tells_the_ui(self, env):
        self.fill()
        server = rpc.RpcServer(out=env.sink)
        methods = api.build_methods(server, purge_on_start=0.05)
        try:
            deadline = time.time() + 3
            while time.time() < deadline and not env.sink.events("history.purged"):
                time.sleep(0.01)
            assert env.sink.events("history.purged") == [{"days": 90, "samples": 1, "alarms": 1}]
            assert methods["history.summary"]({})["samples"] == 1
        finally:
            server.on_shutdown()

    def test_keep_forever_means_no_purge_and_no_event(self, env):
        self.fill()
        api.store.policy["history_retention_days"] = 0
        server = rpc.RpcServer(out=env.sink)
        api.build_methods(server, purge_on_start=0.05)
        try:
            time.sleep(0.4)
            assert env.sink.events("history.purged") == []
            assert history_db.get_record_count() == 2
        finally:
            server.on_shutdown()

    def test_without_the_option_nothing_ever_runs(self, env):
        self.fill()
        time.sleep(0.3)
        assert env.sink.events("history.purged") == []
        assert history_db.get_record_count() == 2
