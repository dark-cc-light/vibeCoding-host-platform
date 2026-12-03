"""
通信层测试：JSON-RPC 的请求 / 响应 / 事件、错误码、耗时任务、收尾。

用内存流代替标准输入输出；真实进程级的通话见 tests/test_backend_process.py。

运行：
    cd vibe-hmi
    .venv/Scripts/python.exe -m pytest tests/test_service_rpc.py -v
"""
import io
import json
import queue
import threading
import time

import pytest

from src.service import rpc


class _Lines:
    """当标准输入用：put() 进来的行会被服务器读到，close() 之后表示输入结束"""

    def __init__(self):
        self._queue = queue.Queue()

    def put(self, line):
        self._queue.put(line)

    def close(self):
        self._queue.put(None)

    def __iter__(self):
        return self

    def __next__(self):
        item = self._queue.get()
        if item is None:
            raise StopIteration
        return item


class _Capture(io.StringIO):
    """当标准输出用：写进来的每一行都解析成消息，放进 lines 供测试读取"""

    def __init__(self):
        super().__init__()
        self.lines = []
        self.lock = threading.Lock()

    def write(self, text):
        for line in text.split("\n"):
            if line:
                with self.lock:
                    self.lines.append(json.loads(line))
        return len(text)


@pytest.fixture
def harness():
    """起一个服务器跑在独立线程上；yield (调用函数, 收到的消息, 输入流)"""
    reader, out = _Lines(), _Capture()
    server = rpc.RpcServer(out=out)
    thread = threading.Thread(target=server.serve, args=(reader,), daemon=True)
    thread.start()

    def call(method, params=None, request_id=1, wait=2.0):
        reader.put(json.dumps({"id": request_id, "method": method, "params": params or {}}))
        return _wait_for(out, lambda m: m.get("id") == request_id, wait)

    yield server, call, out, reader
    reader.close()
    thread.join(3)


def _wait_for(out, predicate, timeout=2.0):
    """等到 out.lines 里出现满足条件的消息；超时返回 None"""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        with out.lock:
            for message in out.lines:
                if predicate(message):
                    return message
        time.sleep(0.005)
    return None


class TestRequestResponse:
    def test_result_is_returned_verbatim(self, harness):
        server, call, out, reader = harness
        server.set_methods({"echo": lambda params: {"got": params}})
        assert call("echo", {"a": 1, "b": [True, None, "x"]}) == {
            "id": 1, "result": {"got": {"a": 1, "b": [True, None, "x"]}}}

    def test_unknown_method_and_bad_params(self, harness):
        server, call, out, reader = harness
        server.set_methods({"ok": lambda params: {}})
        unknown = call("nope", request_id=2)
        assert unknown["id"] == 2 and unknown["error"]["code"] == rpc.METHOD_NOT_FOUND
        bad = call("ok", params=[1, 2], request_id=3)
        assert bad["error"]["code"] == rpc.INVALID_PARAMS
        assert call("ok", request_id=4) == {"id": 4, "result": {}}

    @pytest.mark.parametrize("line", ["not json at all", "[1, 2, 3]", '"a string"'])
    def test_unparseable_lines_get_an_error_and_server_keeps_going(self, harness, line):
        server, call, out, reader = harness
        server.set_methods({"ok": lambda params: {}})
        reader.put(line)
        error = _wait_for(out, lambda m: m.get("id") is None and "error" in m)
        assert error["error"]["code"] == rpc.PARSE_ERROR
        assert call("ok", request_id=5) == {"id": 5, "result": {}}

    def test_notification_runs_method_but_gets_no_response(self, harness):
        server, call, out, reader = harness
        seen = []
        server.set_methods({"note": lambda params: seen.append(params) or None})
        reader.put(json.dumps({"method": "note", "params": {"x": 1}}))
        assert call("note", request_id=6) == {"id": 6, "result": None}
        assert seen == [{"x": 1}, {}]
        with out.lock:
            assert [m for m in out.lines if "id" in m] == [{"id": 6, "result": None}]

    def test_method_errors_carry_code_and_message(self, harness, capsys):
        server, call, out, reader = harness

        def bad_params(_params):
            raise rpc.invalid_params("port 必须是非空的字符串")

        def crash(_params):
            raise ValueError("boom")

        server.set_methods({"bad": bad_params, "crash": crash})
        reply = call("bad", request_id=7)
        assert reply["error"]["code"] == rpc.INVALID_PARAMS
        assert reply["error"]["message"] == "port 必须是非空的字符串"
        reply = call("crash", request_id=8)
        assert reply["error"]["code"] == rpc.INTERNAL_ERROR and "boom" in reply["error"]["message"]
        assert "ValueError: boom" in capsys.readouterr().err, "意外异常要把堆栈打到 stderr"

    def test_requests_are_handled_in_order_on_one_thread(self, harness):
        server, call, out, reader = harness
        threads = []

        def slow(_params):
            threads.append(threading.get_ident())
            time.sleep(0.05)
            return {}

        server.set_methods({"slow": slow})
        for request_id in (1, 2, 3):
            reader.put(json.dumps({"id": request_id, "method": "slow"}))
        assert _wait_for(out, lambda m: m.get("id") == 3), "最后一个请求没有响应"
        assert threads == [threads[0]] * 3, "请求应该都在同一个（分发）线程上按顺序处理"
        assert threads[0] != threading.main_thread().ident


class TestOutputIsAlwaysValidJson:
    def test_nan_bytes_and_nested_values_are_converted(self, harness):
        server, call, out, reader = harness
        value = {"nan": float("nan"), "inf": float("inf"), "raw": b"\x01\xab",
                 "nested": [(float("-inf"), b"\xff")], "ok": 1.5}
        server.set_methods({"echo": lambda _params: value})
        reader.put(json.dumps({"id": 1, "method": "echo"}))
        reply = _wait_for(out, lambda m: m.get("id") == 1)
        assert reply["result"] == {"nan": None, "inf": None, "raw": "01AB",
                                   "nested": [[None, "FF"]], "ok": 1.5}
        with out.lock:
            raw_lines = out.getvalue().splitlines()
        assert all("NaN" not in line and "Infinity" not in line for line in raw_lines)


class TestEventsAndJobs:
    def test_emit_from_other_thread(self, harness):
        server, call, out, reader = harness
        server.set_methods({"ok": lambda _params: {}})
        threading.Thread(target=lambda: server.emit("serial.data", {"hex": "01 03"}), daemon=True).start()
        event = _wait_for(out, lambda m: m.get("event") == "serial.data")
        assert event == {"event": "serial.data", "params": {"hex": "01 03"}}

    def test_job_reports_success_and_failure(self, harness, capsys):
        server, call, out, reader = harness
        server.set_methods({
            "work": lambda _params: {"job_id": server.start_job(lambda: {"n": 42}, tag="t1")},
            "fail": lambda _params: {"job_id": server.start_job(lambda: (_ for _ in ()).throw(RuntimeError("x")))},
        })
        started = call("work", request_id=1)["result"]
        done = _wait_for(out, lambda m: m.get("event") == "job.done")
        assert done["params"] == {"job_id": started["job_id"], "ok": True, "result": {"n": 42}, "tag": "t1"}

        started = call("fail", request_id=2)["result"]
        done = _wait_for(out, lambda m: m.get("event") == "job.done" and not m["params"]["ok"])
        assert done["params"]["job_id"] == started["job_id"] and "x" in done["params"]["error"]
        assert "RuntimeError: x" in capsys.readouterr().err


class TestShutdown:
    def test_closing_input_runs_shutdown_hook_and_returns(self):
        reader, out = _Lines(), _Capture()
        server = rpc.RpcServer(out=out)
        hooked = threading.Event()
        server.on_shutdown = hooked.set
        thread = threading.Thread(target=server.serve, args=(reader,), daemon=True)
        thread.start()
        reader.close()
        thread.join(3)
        assert not thread.is_alive() and hooked.is_set()
