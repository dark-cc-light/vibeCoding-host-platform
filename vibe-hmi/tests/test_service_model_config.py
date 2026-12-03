"""
模型配置的后台方法测试（src/service/model_config.py 和 api.py 里的 model.*）。

重点看三件事：密钥不出后台（返回给界面的结果里只有打码后的）、修改时留空的密钥不被清掉、测试连接走工作线程。
用的是真的 Store，模型配置文件指到临时目录（里面放的全是测试用的假密钥）：不碰真实的 config/model_config.json。

运行：
    cd vibe-hmi
    .venv/Scripts/python.exe -m pytest tests/test_service_model_config.py -v
"""
import json
import os
import threading
import time
from types import SimpleNamespace

import pytest

from src import store as store_module
from src.service import api, model_config, rpc

FAKE_KEY = "sk-TEST-1234567890abcdef"
OTHER_KEY = "sk-OTHER-9876543210"


class Sink:
    """协议输出的替身：把写出去的每一行记下来（事件也在里面）"""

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


@pytest.fixture
def env(monkeypatch, tmp_path):
    """真的 Store + 指到临时目录的模型配置文件 + 后台方法表"""
    files = tmp_path / "config"
    files.mkdir()
    for name, filename in (("DEVICES_FILE", "devices.json"), ("PARAMS_FILE", "params.json"),
                           ("POLICY_FILE", "policy.json"), ("HISTORY_FILE", "send_history.json"),
                           ("MODEL_CONFIG_FILE", "model_config.json")):
        monkeypatch.setattr(store_module, name, str(files / filename))
    monkeypatch.setattr(api, "store", store_module.Store())
    sink = Sink()
    server = rpc.RpcServer(out=sink)
    state = SimpleNamespace(
        files=files, sink=sink, methods=api.build_methods(server), shutdown=server.on_shutdown,
        file=lambda: json.loads((files / "model_config.json").read_text(encoding="utf-8")),
        reopen=lambda: store_module.Store(),
    )
    # 规矩：碰配置之前核对模型配置文件确实指向临时目录（真实的那份里有用户的 API Key）
    assert os.path.normcase(str(tmp_path)) in os.path.normcase(store_module.MODEL_CONFIG_FILE)
    yield state
    state.shutdown()


def _call(env, method, /, **params):
    return env.methods[method](params)


def _error(env, method, /, **params):
    with pytest.raises(rpc.RpcError) as caught:
        _call(env, method, **params)
    return caught.value


def _new(**overrides):
    fields = {"provider": "DeepSeek", "base_url": "https://api.deepseek.com/v1", "api_key": FAKE_KEY,
              "model": "deepseek-chat", "enabled": False}
    return dict(fields, **overrides)


class TestHelpers:
    def test_mask_key_shows_only_the_last_four(self):
        assert model_config.mask_key(FAKE_KEY) == "••••" + FAKE_KEY[-4:]
        assert model_config.mask_key("abcd") == "••••"
        assert model_config.mask_key("") == "••••"

    def test_public_strips_the_key(self):
        item = model_config.public({"id": "mc-001", "provider": "OpenAI", "api_key": FAKE_KEY, "model": "gpt"})
        assert item == {"id": "mc-001", "provider": "OpenAI", "model": "gpt",
                        "api_key_masked": "••••" + FAKE_KEY[-4:], "has_key": True}
        assert FAKE_KEY not in json.dumps(item)

    @pytest.mark.parametrize("base_url, model, has_key, message", [
        ("api.openai.com/v1", "gpt", True, "Base URL 必须以 http:// 或 https:// 开头"),
        ("ftp://example.com", "gpt", True, "Base URL 必须以 http:// 或 https:// 开头"),
        ("", "gpt", True, "Base URL 必须以 http:// 或 https:// 开头"),
        ("https://example.com", "gpt", False, "请填写服务商提供的 API Key"),
        ("https://example.com", "  ", True, "请填写要使用的模型名称"),
    ])
    def test_check_rejects_bad_values_with_readable_messages(self, base_url, model, has_key, message):
        with pytest.raises(ValueError, match=message):
            model_config.check(base_url, model, has_key)

    def test_check_accepts_uppercase_scheme(self):
        model_config.check("HTTPS://example.com/v1", "gpt", True)

    def test_test_connection_returns_the_reply(self):
        chat = lambda messages: {"choices": [{"message": {"content": "你好！有什么可以帮你？"}}]}  # noqa: E731
        assert model_config.test_connection("https://example.com", "k", "m", chat) == {"ok": True, "reply": "你好！有什么可以帮你？"}

    def test_test_connection_turns_http_errors_into_text(self):
        class HttpError(Exception):
            response = SimpleNamespace(status_code=401, text='{"error": "invalid api key"}')

        def chat(_messages):
            raise HttpError("401 Client Error")

        result = model_config.test_connection("https://example.com", "k", "m", chat)
        assert result == {"ok": False, "error": 'HTTP 401\n{"error": "invalid api key"}'}

    def test_test_connection_truncates_long_errors(self):
        def chat(_messages):
            raise RuntimeError("x" * 2000)

        result = model_config.test_connection("https://example.com", "k", "m", chat)
        assert result["ok"] is False and len(result["error"]) == 500 and result["error"] == "x" * 500


class TestListAndSave:
    def test_empty_list(self, env):
        assert _call(env, "model.list") == {"models": [], "active": None}

    def test_save_new_then_list_never_leaks_the_key(self, env):
        result = _call(env, "model.save", **_new())

        assert result["saved"] == {"id": "mc-001", "provider": "DeepSeek", "base_url": "https://api.deepseek.com/v1",
                                   "model": "deepseek-chat", "enabled": False,
                                   "api_key_masked": "••••" + FAKE_KEY[-4:], "has_key": True}
        assert result["models"] == [result["saved"]] and result["active"] is None
        assert FAKE_KEY not in json.dumps(result, ensure_ascii=False)
        # 完整的密钥只在这一个地方：数据目录里的模型配置文件
        assert env.file() == [{"id": "mc-001", "provider": "DeepSeek", "base_url": "https://api.deepseek.com/v1",
                               "api_key": FAKE_KEY, "model": "deepseek-chat", "enabled": False}]
        assert _call(env, "model.list")["models"][0]["api_key_masked"] == "••••" + FAKE_KEY[-4:]

    def test_enabling_one_disables_the_others(self, env):
        first = _call(env, "model.save", **_new(enabled=True))["saved"]["id"]
        second = _call(env, "model.save", **_new(model="deepseek-reasoner", api_key=OTHER_KEY, enabled=True))["saved"]["id"]

        result = _call(env, "model.list")
        assert [item["enabled"] for item in result["models"]] == [False, True]
        assert result["active"]["id"] == second
        assert env.reopen().active_model_config()["id"] == second
        # 再把第一个启用，第二个就取消
        result = _call(env, "model.save", id=first, provider="DeepSeek", base_url="https://api.deepseek.com/v1",
                       api_key="", model="deepseek-chat", enabled=True)
        assert result["active"]["id"] == first and [item["enabled"] for item in result["models"]] == [True, False]

    def test_ids_do_not_collide_after_a_delete(self, env):
        first = _call(env, "model.save", **_new())["saved"]["id"]
        _call(env, "model.save", **_new(model="b"))
        _call(env, "model.delete", ids=[first])
        third = _call(env, "model.save", **_new(model="c"))["saved"]["id"]
        assert (first, third) == ("mc-001", "mc-003")
        assert [item["id"] for item in env.file()] == ["mc-002", "mc-003"]

    def test_update_with_an_empty_key_keeps_the_old_one(self, env):
        saved = _call(env, "model.save", **_new())["saved"]

        result = _call(env, "model.save", id=saved["id"], provider="自定义", base_url="https://example.com/v2",
                       api_key="", model="another-model", enabled=True)

        assert result["saved"]["model"] == "another-model" and result["saved"]["provider"] == "自定义"
        assert result["saved"]["api_key_masked"] == "••••" + FAKE_KEY[-4:]
        assert env.file()[0]["api_key"] == FAKE_KEY and env.file()[0]["enabled"] is True

    def test_update_with_a_new_key_replaces_it(self, env):
        saved = _call(env, "model.save", **_new())["saved"]
        result = _call(env, "model.save", id=saved["id"], provider="DeepSeek", base_url="https://api.deepseek.com/v1",
                       api_key=OTHER_KEY, model="deepseek-chat", enabled=False)
        assert result["saved"]["api_key_masked"] == "••••" + OTHER_KEY[-4:]
        assert env.file()[0]["api_key"] == OTHER_KEY

    def test_missing_provider_becomes_custom(self, env):
        result = _call(env, "model.save", base_url="https://example.com", api_key=FAKE_KEY, model="m")
        assert result["saved"]["provider"] == "自定义"

    def test_update_of_a_missing_config_is_an_error(self, env):
        assert _error(env, "model.save", id="mc-404", base_url="https://example.com", api_key=FAKE_KEY, model="m").code == rpc.INTERNAL_ERROR
        assert env.methods["model.list"]({})["models"] == []

    @pytest.mark.parametrize("overrides, message", [
        ({"base_url": "api.deepseek.com"}, "Base URL 必须以"),
        ({"api_key": ""}, "API Key"),
        ({"model": "  "}, "模型名称"),
    ])
    def test_bad_values_are_rejected_and_nothing_is_written(self, env, overrides, message):
        caught = _error(env, "model.save", **_new(**overrides))
        assert message in str(caught) and caught.code == rpc.INTERNAL_ERROR
        assert not (env.files / "model_config.json").exists()

    def test_enabled_must_be_a_boolean(self, env):
        assert _error(env, "model.save", **_new(enabled="yes")).code == rpc.INVALID_PARAMS

    def test_saving_clears_the_ai_conversation(self, env):
        api.store.ai_messages.append({"role": "user", "content": "你好"})
        _call(env, "model.save", **_new())
        assert api.store.ai_messages == []


class TestDelete:
    def test_deletes_and_clears_the_conversation(self, env):
        first = _call(env, "model.save", **_new(enabled=True))["saved"]["id"]
        second = _call(env, "model.save", **_new(model="b"))["saved"]["id"]
        api.store.ai_messages.append({"role": "user", "content": "你好"})

        result = _call(env, "model.delete", ids=[first])

        assert result["deleted"] == 1 and [item["id"] for item in result["models"]] == [second]
        assert result["active"] is None and api.store.ai_messages == []
        assert env.file() == [{"id": second, "provider": "DeepSeek", "base_url": "https://api.deepseek.com/v1",
                               "api_key": FAKE_KEY, "model": "b", "enabled": False}]

    def test_a_missing_id_deletes_nothing(self, env):
        saved = _call(env, "model.save", **_new())["saved"]
        assert "不存在" in str(_error(env, "model.delete", ids=[saved["id"], "mc-404"]))
        assert len(env.file()) == 1

    @pytest.mark.parametrize("ids", [None, [], "mc-001", [1]])
    def test_bad_ids(self, env, ids):
        assert _error(env, "model.delete", ids=ids).code == rpc.INVALID_PARAMS


class TestConnectionTest:
    """测试连接：真正的联网放在工作线程里，这里把发请求的那一步换成替身"""

    @pytest.fixture
    def sent(self, monkeypatch):
        calls = []

        def fake(base_url, api_key, model, chat=None):
            calls.append((base_url, api_key, model))
            return {"ok": True, "reply": f"我是 {model}"}

        monkeypatch.setattr(model_config, "test_connection", fake)
        return calls

    def test_runs_in_a_worker_and_reports_through_job_done(self, env, sent):
        result = _call(env, "model.test", base_url="https://example.com/v1", api_key=FAKE_KEY, model="m-1")

        assert result["job_id"] == 1  # 拿到的是任务号，结果另外送来
        deadline = time.time() + 3
        while time.time() < deadline and not env.sink.events("job.done"):
            time.sleep(0.01)
        assert env.sink.events("job.done") == [{"job_id": 1, "ok": True, "result": {"ok": True, "reply": "我是 m-1"}, "tag": "model.test"}]
        assert sent == [("https://example.com/v1", FAKE_KEY, "m-1")]

    def test_the_call_returns_before_the_network_does(self, env, monkeypatch):
        gate = threading.Event()

        def slow(base_url, api_key, model, chat=None):
            gate.wait(3)
            return {"ok": True, "reply": "来晚了"}

        monkeypatch.setattr(model_config, "test_connection", slow)
        started = time.time()
        result = _call(env, "model.test", base_url="https://example.com", api_key=FAKE_KEY, model="m")
        returned = time.time() - started

        assert result["job_id"] == 1 and returned < 1 and env.sink.events("job.done") == []
        gate.set()
        deadline = time.time() + 3
        while time.time() < deadline and not env.sink.events("job.done"):
            time.sleep(0.01)
        assert env.sink.events("job.done")[0]["result"] == {"ok": True, "reply": "来晚了"}

    def test_an_empty_key_field_means_the_saved_one(self, env, sent):
        saved = _call(env, "model.save", **_new())["saved"]

        # 编辑的时候密钥框是空的（界面拿不到完整的密钥），后台用存着的那一把
        _call(env, "model.test", id=saved["id"], base_url="https://api.deepseek.com/v1", api_key="", model="deepseek-chat")

        deadline = time.time() + 3
        while time.time() < deadline and not env.sink.events("job.done"):
            time.sleep(0.01)
        assert sent == [("https://api.deepseek.com/v1", FAKE_KEY, "deepseek-chat")]

    def test_a_typed_key_wins_over_the_saved_one(self, env, sent):
        saved = _call(env, "model.save", **_new())["saved"]
        _call(env, "model.test", id=saved["id"], base_url="https://example.com", api_key=OTHER_KEY, model="m")
        deadline = time.time() + 3
        while time.time() < deadline and not env.sink.events("job.done"):
            time.sleep(0.01)
        assert sent == [("https://example.com", OTHER_KEY, "m")]

    def test_incomplete_form_is_rejected_before_any_job_starts(self, env, sent):
        for params in ({"base_url": "https://example.com", "api_key": "", "model": "m"},
                       {"base_url": "", "api_key": FAKE_KEY, "model": "m"},
                       {"base_url": "https://example.com", "api_key": FAKE_KEY, "model": ""}):
            assert "请先填写" in str(_error(env, "model.test", **params))
        assert sent == [] and env.sink.events("job.done") == []

    def test_a_failure_inside_the_job_is_reported_not_raised(self, env, monkeypatch):
        def boom(base_url, api_key, model, chat=None):
            raise RuntimeError("socket closed")

        monkeypatch.setattr(model_config, "test_connection", boom)
        _call(env, "model.test", base_url="https://example.com", api_key=FAKE_KEY, model="m")
        deadline = time.time() + 3
        while time.time() < deadline and not env.sink.events("job.done"):
            time.sleep(0.01)
        event = env.sink.events("job.done")[0]
        assert event["ok"] is False and event["error"] == "socket closed" and event["tag"] == "model.test"
