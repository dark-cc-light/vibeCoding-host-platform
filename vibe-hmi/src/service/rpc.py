"""
后台与界面之间的通信层：JSON-RPC，走标准输入输出，一行一条 JSON。

Electron 主进程往后台的 stdin 写请求，后台往 stdout 写响应和事件。
stdout 只属于协议：日志、异常堆栈、业务代码里偶然的 print 一律走 stderr（见 backend_main）。

消息格式：
    请求  {"id": 1, "method": "serial.connect", "params": {...}}    没有 id 的是通知，不回响应
    响应  {"id": 1, "result": {...}}
          {"id": 1, "error": {"code": -32000, "message": "..."}}
    事件  {"event": "serial.data", "params": {...}}                  后台主动推送

线程模型：
- 读 stdin 在一条守护线程上，只负责把请求放进队列，所以慢请求不会堵住输入
- 请求在分发线程上按先后顺序逐个处理。原来 Qt 界面也是在主线程上逐个调用这些代码，
  所以 store 这类不加锁的代码不会遇到并发
- 耗时长的操作用 start_job 放到工作线程，完成后以 job.done 事件通知。
  工作线程里只做不改内存状态的事（读写文件、数据库、串口收发）；要改配置的操作留在分发线程上同步做
- emit 可以从任何线程调用（内部有写锁）
"""
import json
import math
import queue
import sys
import threading
import traceback
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, TextIO

PARSE_ERROR = -32700
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
INTERNAL_ERROR = -32000

# 读线程在请求对象上打的标记：这一行没能解析成合法的请求
_PARSE_ERROR = "__parse_error__"


class RpcError(Exception):
    """方法里主动抛出的错误：消息原样交给界面，不打印堆栈"""

    def __init__(self, message: str, code: int = INTERNAL_ERROR):
        super().__init__(message)
        self.code = code


def invalid_params(message: str) -> RpcError:
    """参数不对时抛这个"""
    return RpcError(message, INVALID_PARAMS)


def jsonable(value: Any) -> Any:
    """把结果转成一定能变成合法 JSON 的形式。

    界面那边的 JSON.parse 不认 NaN / Infinity（Python 的 json 默认会输出），
    所以非有限浮点数转成 None；字节串转成大写 HEX 串。
    采样读数里的 NaN 不在这里变 None：发出去之前已经在 poller._for_ui 里换成了文字 "NaN"（那也是设备给的数）。
    """
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, (bytes, bytearray)):
        return value.hex().upper()
    if isinstance(value, dict):
        return {str(key): jsonable(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [jsonable(item) for item in value]
    return value


class RpcServer:
    """按行读请求、调用对应的方法、把响应和事件写出去"""

    def __init__(self, out: TextIO, methods: dict[str, Callable[[dict], Any]] | None = None,
                 job_workers: int = 2):
        self._methods = methods or {}
        self._out = out
        self._write_lock = threading.Lock()
        self._queue: queue.Queue = queue.Queue()
        self._jobs = ThreadPoolExecutor(max_workers=job_workers, thread_name_prefix="job")
        self._job_seq = 0
        # 输入关闭后调用一次：在这里停线程、断开串口
        self.on_shutdown: Callable[[], None] = lambda: None

    def set_methods(self, methods: dict[str, Callable[[dict], Any]]):
        """登记"方法名 → 函数"。方法表通常要用到这个服务器本身（发事件、起任务），所以单独一步"""
        self._methods = methods

    # ===== 输出 =====

    def emit(self, event: str, params: dict):
        """推送一个事件给界面；任何线程都可以调"""
        self._write({"event": event, "params": params})

    def _write(self, message: dict):
        line = json.dumps(jsonable(message), ensure_ascii=False, separators=(",", ":"), default=str)
        with self._write_lock:
            self._out.write(line + "\n")
            self._out.flush()

    # ===== 耗时操作 =====

    def start_job(self, func: Callable[[], Any], tag: str = "") -> int:
        """把耗时操作放到工作线程。返回 job_id，完成后发 job.done 事件：
        {"job_id", "ok", "result" 或 "error", "tag"}
        """
        self._job_seq += 1
        job_id = self._job_seq

        def run():
            try:
                self.emit("job.done", {"job_id": job_id, "ok": True, "result": func(), "tag": tag})
            except Exception as e:
                traceback.print_exc(file=sys.stderr)
                self.emit("job.done", {"job_id": job_id, "ok": False, "error": str(e), "tag": tag})

        self._jobs.submit(run)
        return job_id

    # ===== 主循环 =====

    def serve(self, reader: TextIO):
        """处理来自 reader 的请求，直到输入关闭，然后收尾。阻塞当前线程（它就是分发线程）。"""
        threading.Thread(target=self._read_requests, args=(reader,), daemon=True, name="rpc-reader").start()
        while True:
            request = self._queue.get()
            if request is None:  # 输入关闭
                break
            self._handle(request)
        self.on_shutdown()
        self._jobs.shutdown(wait=False, cancel_futures=True)

    def _read_requests(self, reader: TextIO):
        """读线程：一行一条地解析请求放进队列；只做解析，不调用任何方法"""
        try:
            for line in reader:
                line = line.strip()
                if not line:
                    continue
                try:
                    request = json.loads(line)
                except ValueError:
                    request = {"id": None, _PARSE_ERROR: "请求不是合法的 JSON"}
                if isinstance(request, dict) and _PARSE_ERROR in request or not isinstance(request, dict):
                    # 不是对象、或带着读线程的解析错误标记：交给分发线程回一个错误
                    self._queue.put(request if isinstance(request, dict)
                                    else {"id": None, _PARSE_ERROR: "请求必须是一个 JSON 对象"})
                else:
                    self._queue.put(request)
        except Exception:
            traceback.print_exc(file=sys.stderr)
        finally:
            self._queue.put(None)

    def _handle(self, request):
        # 解析失败的请求一律要回一个错误（id 为 null）；解析成功的请求没有 id 才是通知，不回
        reply = _PARSE_ERROR in request or "id" in request
        request_id = request.get("id")
        failure = result = None
        if _PARSE_ERROR in request:
            failure = {"code": PARSE_ERROR, "message": request[_PARSE_ERROR]}
        else:
            name = request.get("method")
            method = self._methods.get(name) if isinstance(name, str) else None
            params = request.get("params")
            if params is None:
                params = {}
            if method is None:
                failure = {"code": METHOD_NOT_FOUND, "message": f"未知方法：{name}"}
            elif not isinstance(params, dict):
                failure = {"code": INVALID_PARAMS, "message": "params 必须是一个 JSON 对象"}
            else:
                try:
                    result = method(params)
                except RpcError as e:
                    failure = {"code": e.code, "message": str(e)}
                except Exception as e:
                    traceback.print_exc(file=sys.stderr)
                    failure = {"code": INTERNAL_ERROR, "message": str(e)}
        if not reply:
            return
        if failure is not None:
            self._write({"id": request_id, "error": failure})
        else:
            self._write({"id": request_id, "result": result})
