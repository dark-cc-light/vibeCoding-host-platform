"""
AI 助手的后台测试（src/service/assistant.py 和 api.py 里的 assistant.*）。

模型一律用替身：converse 的 chat 参数、或者整个 converse 换掉。不联网，不碰真实的 config/model_config.json
（用的是真的 Store，模型配置文件指到临时目录，里面是测试用的假密钥）。

运行：
    cd vibe-hmi
    .venv/Scripts/python.exe -m pytest tests/test_service_assistant.py -v
"""
import json
import os
import threading
import time
from types import SimpleNamespace

import pytest

from src import store as store_module
from src.ai import ai_tools
from src.service import api, assistant, rpc

CONFIG = {"id": "mc-001", "provider": "DeepSeek", "base_url": "https://example.invalid/v1",
          "api_key": "sk-TEST-KEY-0000", "model": "deepseek-chat", "enabled": True}
FAKE_KEY = "sk-TEST-KEY-0000"


def tool_call(*functions):
    """模型要求调用工具的应答。functions 是 (名字, 参数的 JSON 文本)"""
    return {"choices": [{"message": {"role": "assistant", "content": "", "tool_calls": [
        {"id": f"call_{index}", "type": "function", "function": {"name": name, "arguments": arguments}}
        for index, (name, arguments) in enumerate(functions)]}}]}


def text_reply(content):
    return {"choices": [{"message": {"role": "assistant", "content": content}}]}


class Recorder:
    """记下模型被调用了几次、每次发了什么；按顺序返回准备好的应答"""

    def __init__(self, *replies):
        self.replies = list(replies)
        self.calls = []

    def __call__(self, messages, tools=None):
        self.calls.append({"messages": messages, "tools": tools})
        return self.replies.pop(0)


class ToolSpy:
    """替身工具：记下调用，按顺序返回准备好的结果"""

    def __init__(self, *results):
        self.results = list(results)
        self.calls = []

    def __call__(self, name, args):
        self.calls.append((name, args))
        return self.results.pop(0)


def wait_job(env, timeout=3.0):
    deadline = time.time() + timeout
    while time.time() < deadline and not env.sink.events("job.done"):
        time.sleep(0.01)
    return env.sink.events("job.done")


class TestConverse:
    def test_plain_reply_and_the_question_is_sent_exactly_once(self):
        chat = Recorder(text_reply("你好！有什么可以帮你？"))
        history = [{"role": "user", "content": "你是谁"}]

        result = assistant.converse("你是谁", CONFIG, history, chat=chat)

        assert result == {"content": "你好！有什么可以帮你？"}
        assert len(chat.calls) == 1
        sent = chat.calls[0]["messages"]
        # 旧界面把用户的话拼了两遍（页面存进历史一次，工作线程又追加一次）；这里只能有一遍
        assert [m["content"] for m in sent].count("你是谁") == 1
        assert sent[0]["role"] == "system" and "你是DeepSeek deepseek-chat" in sent[0]["content"]
        assert "禁止使用 LaTeX" in sent[0]["content"]
        assert chat.calls[0]["tools"] == ai_tools.TOOLS

    def test_only_the_most_recent_history_is_sent(self):
        chat = Recorder(text_reply("好"))
        history = [{"role": "user", "content": f"第 {index} 句"} for index in range(60)] + [{"role": "user", "content": "最新一句"}]

        assistant.converse("最新一句", CONFIG, history, chat=chat)

        sent = chat.calls[0]["messages"]
        assert len(sent) == 1 + assistant.HISTORY_LIMIT
        assert sent[1]["content"] == f"第 {len(history) - assistant.HISTORY_LIMIT} 句" and sent[-1]["content"] == "最新一句"
        # 传进来的历史本身没有被改动
        assert len(history) == 61

    def test_tool_call_then_summary(self, monkeypatch):
        chat = Recorder(tool_call(("read_sensor", '{"point": "温度"}')), text_reply("温度是 25.0 ℃。"))
        tools = ToolSpy({"ok": True, "data": {"value": 25.0}, "summary": "温度 = 25.0 ℃"})
        monkeypatch.setattr(ai_tools, "call", tools)
        events = []

        result = assistant.converse("现在温度多少？", CONFIG, [{"role": "user", "content": "现在温度多少？"}],
                                    on_tool=lambda *event: events.append(event), chat=chat)

        assert result == {"content": "温度是 25.0 ℃。"}
        assert tools.calls == [("read_sensor", {"point": "温度"})]
        assert events == [("read_sensor", {"point": "温度"}, "running"),
                          ("read_sensor", {"point": "温度"}, "done", "温度 = 25.0 ℃")]
        # 第二次调用是总结：不带工具，只给系统提示和"问题 + 工具数据"
        summary_call = chat.calls[1]
        assert summary_call["tools"] is None
        assert summary_call["messages"][0]["content"] == assistant.SUMMARIZE_SYSTEM
        prompt = summary_call["messages"][1]["content"]
        assert prompt.startswith("用户的问题：现在温度多少？")
        assert "工具 read_sensor 返回的数据：\n温度 = 25.0 ℃" in prompt

    def test_a_failed_tool_is_reported_as_error_and_still_summarized(self, monkeypatch):
        chat = Recorder(tool_call(("read_sensor", '{"point": "不存在"}')), text_reply("没找到这个点位。"))
        monkeypatch.setattr(ai_tools, "call", ToolSpy({"ok": False, "error": "未找到采样点", "summary": "未找到采样点 '不存在'"}))
        events = []

        result = assistant.converse("读一下不存在的点位", CONFIG, [], on_tool=lambda *event: events.append(event), chat=chat)

        assert result["content"] == "没找到这个点位。"
        assert events[-1] == ("read_sensor", {"point": "不存在"}, "error", "未找到采样点 '不存在'")

    def test_every_tool_call_in_one_message_is_executed(self, monkeypatch):
        chat = Recorder(tool_call(("read_sensor", '{"point": "温度"}'), ("get_alarms", "{}")), text_reply("两样都查到了。"))
        tools = ToolSpy({"ok": True, "summary": "温度 = 25.0 ℃"}, {"ok": True, "summary": "共 2 条报警"})
        monkeypatch.setattr(ai_tools, "call", tools)

        result = assistant.converse("温度和报警", CONFIG, [], chat=chat)

        assert result["content"] == "两样都查到了。"
        assert [name for name, _ in tools.calls] == ["read_sensor", "get_alarms"]
        prompt = chat.calls[1]["messages"][1]["content"]
        assert "工具 read_sensor 返回的数据：\n温度 = 25.0 ℃" in prompt and "工具 get_alarms 返回的数据：\n共 2 条报警" in prompt

    @pytest.mark.parametrize("arguments", ["不是 JSON", "[1, 2]", "", "null"])
    def test_bad_arguments_are_treated_as_none(self, monkeypatch, arguments):
        chat = Recorder(tool_call(("get_alarms", arguments)), text_reply("好"))
        tools = ToolSpy({"ok": True, "summary": "没有报警"})
        monkeypatch.setattr(ai_tools, "call", tools)

        assistant.converse("有报警吗", CONFIG, [], chat=chat)

        assert tools.calls == [("get_alarms", {})]

    def test_rounds_of_tool_calls_are_limited(self, monkeypatch):
        chat = Recorder(*[tool_call(("get_alarms", "{}")) for _ in range(assistant.MAX_TOOL_ROUNDS)], text_reply("总结"))
        monkeypatch.setattr(ai_tools, "call", ToolSpy(*[{"ok": True, "summary": "没有报警"}] * assistant.MAX_TOOL_ROUNDS))

        result = assistant.converse("有报警吗", CONFIG, [], chat=chat)

        assert result == {"content": "总结"}
        assert len(chat.calls) == assistant.MAX_TOOL_ROUNDS + 1
        assert chat.calls[-1]["tools"] is None  # 到了上限，最后一次不带工具

    def test_an_unknown_tool_is_an_error_not_a_crash(self):
        chat = Recorder(tool_call(("no_such_tool", "{}")), text_reply("我做不到。"))
        events = []

        result = assistant.converse("帮我关阀门", CONFIG, [], on_tool=lambda *event: events.append(event), chat=chat)

        assert result["content"] == "我做不到。"
        assert events[-1][2] == "error" and "未知工具" in events[-1][3]

    def test_without_a_model_it_is_an_error(self):
        with pytest.raises(RuntimeError, match="尚未配置 AI 模型"):
            assistant.converse("你好", None, [], chat=Recorder())

    def test_the_model_caller_can_fail_and_it_propagates(self):
        def broken(messages, tools=None):
            raise RuntimeError("HTTP 500: upstream")

        with pytest.raises(RuntimeError, match="HTTP 500"):
            assistant.converse("你好", CONFIG, [], chat=broken)


# ===== 后台方法表（assistant.*） =====


class Sink:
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
    state = SimpleNamespace(methods=api.build_methods(server), sink=sink, shutdown=server.on_shutdown)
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


def _enable_model(env):
    _call(env, "model.save", provider="DeepSeek", base_url="https://example.invalid/v1", api_key=FAKE_KEY,
          model="deepseek-chat", enabled=True)


class TestApi:
    def test_initial_state(self, env):
        assert _call(env, "assistant.state") == {"messages": [], "busy": False, "active": None}

    def test_sending_needs_a_model(self, env):
        caught = _error(env, "assistant.send", text="你好")
        assert "尚未配置 AI 模型" in str(caught) and caught.code == rpc.INTERNAL_ERROR
        assert api.store.ai_messages == []

    def test_empty_text_is_rejected(self, env):
        _enable_model(env)
        assert _error(env, "assistant.send", text="   ").code == rpc.INVALID_PARAMS

    def test_a_turn_runs_as_a_job_and_reports_tool_use(self, env, monkeypatch):
        _enable_model(env)
        seen = []

        def converse(text, config, history, on_tool=None, chat=None):
            seen.append((text, config["id"], [item["content"] for item in history]))
            on_tool("get_alarms", {}, "running")
            on_tool("get_alarms", {}, "done", "共 2 条报警")
            return {"content": "有 2 条报警。"}

        monkeypatch.setattr(assistant, "converse", converse)

        result = _call(env, "assistant.send", text="有哪些报警？")

        assert result["job_id"] == 1
        done = wait_job(env)
        assert done == [{"job_id": 1, "ok": True, "result": {"content": "有 2 条报警。"}, "tag": "assistant.send"}]
        assert env.sink.events("ai.tool") == [
            {"name": "get_alarms", "args": {}, "status": "running", "summary": ""},
            {"name": "get_alarms", "args": {}, "status": "done", "summary": "共 2 条报警"},
        ]
        # 回答之前用户的话已经在历史里了
        assert seen == [("有哪些报警？", "mc-001", ["有哪些报警？"])]
        state = _call(env, "assistant.state")
        assert state["messages"] == [{"role": "user", "content": "有哪些报警？"}, {"role": "assistant", "content": "有 2 条报警。"}]
        assert state["busy"] is False and state["active"]["id"] == "mc-001"
        assert FAKE_KEY not in json.dumps(state)  # 交给界面的模型配置里没有密钥

    def test_only_one_turn_at_a_time(self, env, monkeypatch):
        _enable_model(env)
        gate = threading.Event()

        def slow(text, config, history, on_tool=None, chat=None):
            gate.wait(3)
            return {"content": "说完了"}

        monkeypatch.setattr(assistant, "converse", slow)
        _call(env, "assistant.send", text="第一句")
        time.sleep(0.1)
        assert _call(env, "assistant.state")["busy"] is True
        assert "请稍候" in str(_error(env, "assistant.send", text="第二句"))
        assert "等它说完" in str(_error(env, "assistant.clear"))
        assert len(api.store.ai_messages) == 1

        gate.set()
        assert wait_job(env)[0]["ok"] is True
        assert _call(env, "assistant.state")["busy"] is False
        _call(env, "assistant.send", text="第二句")  # 现在可以了
        assert wait_job(env, timeout=1.0)[-1]["ok"] is True or env.sink.events("job.done")[-1]["ok"] is True

    def test_a_failure_leaves_the_question_in_the_history_and_frees_the_turn(self, env, monkeypatch):
        _enable_model(env)

        def broken(text, config, history, on_tool=None, chat=None):
            raise RuntimeError("HTTP 500: upstream")

        monkeypatch.setattr(assistant, "converse", broken)
        _call(env, "assistant.send", text="你好")

        done = wait_job(env)
        assert done[0]["ok"] is False and done[0]["error"] == "HTTP 500: upstream" and done[0]["tag"] == "assistant.send"
        state = _call(env, "assistant.state")
        assert state["busy"] is False and state["messages"] == [{"role": "user", "content": "你好"}]

    def test_clear(self, env, monkeypatch):
        _enable_model(env)
        monkeypatch.setattr(assistant, "converse", lambda text, config, history, on_tool=None, chat=None: {"content": "好"})
        _call(env, "assistant.send", text="你好")
        wait_job(env)
        assert len(_call(env, "assistant.state")["messages"]) == 2

        assert _call(env, "assistant.clear") == {"messages": []}
        assert _call(env, "assistant.state")["messages"] == []
