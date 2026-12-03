"""
后台进程的端到端测试：真的起一个 python -m src.backend_main，通过标准输入输出和它通话。

这里验的是 Electron 主进程依赖的几件事：真实管道上的中文、stdout 只输出协议消息、
--root 把数据目录和真实配置隔开、标准输入关闭后进程自己退出。

运行：
    cd vibe-hmi
    .venv/Scripts/python.exe -m pytest tests/test_backend_process.py -v
"""
import json
import os
import subprocess
import sys
from pathlib import Path

from src.service import rpc

PROJECT_DIR = Path(__file__).resolve().parents[1]

REQUESTS = [
    {"id": 1, "method": "app.ping"},
    {"id": 2, "method": "app.info"},
    {"id": 3, "method": "serial.list_ports"},
    {"id": 4, "method": "no.such_method"},
    {"id": 5, "method": "串口.连接"},  # 中文经过 stdin 进去，再从 stdout 回来
    {"id": 6, "method": "device.list"},
    {"id": 7, "method": "param.list", "params": {"category": "采样参数"}},
    {"id": 8, "method": "serial.connect", "params": {"port": ""}},
]


def _talk(root, lines, timeout=30):
    """起一个后台进程（数据目录 = root），把 lines 写进它的标准输入后关掉，等它自己退出。

    返回 (标准输出里的每一条消息, 标准错误, 退出码)。
    """
    command = [sys.executable, "-m", "src.backend_main"]
    if root is not None:
        command += ["--root", str(root)]
    process = subprocess.Popen(
        command, cwd=PROJECT_DIR, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, text=True, encoding="utf-8",
    )
    try:
        stdout, stderr = process.communicate("\n".join(lines) + "\n", timeout=timeout)
    except subprocess.TimeoutExpired:
        process.kill()
        process.communicate()
        raise AssertionError(f"后台进程在 {timeout} 秒内没有退出") from None
    messages = []
    for line in stdout.splitlines():
        message = json.loads(line)  # stdout 只允许出现协议消息，别的输出会在这里暴露
        assert "id" in message or "event" in message, f"标准输出混进了非协议内容：{line}"
        messages.append(message)
    return messages, stderr, process.returncode


def _replies(messages):
    """按 id 取出响应（事件不算）"""
    return {message["id"]: message for message in messages if "id" in message}


def _snapshot(directory: Path) -> list:
    """目录里每个文件的文件名和修改时间"""
    return sorted((entry.name, entry.stat().st_mtime_ns) for entry in directory.iterdir() if entry.is_file())


def test_round_trip_through_real_pipes_and_clean_exit(tmp_path):
    lines = [json.dumps(request, ensure_ascii=False) for request in REQUESTS]
    lines.append("这一行不是 JSON")
    messages, stderr, code = _talk(tmp_path, lines)
    assert code == 0, stderr

    replies = _replies(messages)
    assert replies[1] == {"id": 1, "result": {"pong": True}}
    assert replies[2]["result"]["version"] and replies[2]["result"]["python"]
    assert isinstance(replies[2]["result"]["pid"], int)
    assert isinstance(replies[3]["result"]["ports"], list)
    assert replies[4]["error"]["code"] == rpc.METHOD_NOT_FOUND
    assert replies[5]["error"]["message"] == "未知方法：串口.连接"
    assert replies[6]["result"]["devices"][0]["name"] == "设备1", "空的数据目录应该回退到默认配置"
    assert [p["name"] for p in replies[7]["result"]["params"]] == ["temperature", "pressure"]
    assert replies[8]["error"]["code"] == rpc.INVALID_PARAMS
    assert replies[None]["error"]["code"] == rpc.PARSE_ERROR
    # 响应按请求的先后顺序回来
    assert [message["id"] for message in messages if "id" in message] == [1, 2, 3, 4, 5, 6, 7, 8, None]


def test_root_option_points_data_dir_elsewhere(tmp_path):
    """--root 指到哪，数据目录就在哪：真实 config/ 不能被读写（里面有 API Key 和调好的参数）"""
    real_config = PROJECT_DIR / "config"
    before = _snapshot(real_config)
    request = [{"id": 1, "method": "app.info"}, {"id": 2, "method": "device.list"}]
    messages, stderr, code = _talk(tmp_path, [json.dumps(r, ensure_ascii=False) for r in request])
    assert code == 0, stderr
    assert os.path.normcase(_replies(messages)[1]["result"]["root"]) == os.path.normcase(str(tmp_path))
    assert (tmp_path / "save" / "history.db").exists(), "历史库应该建在 --root 指的目录下"
    assert _snapshot(real_config) == before


def test_without_root_uses_project_dir(tmp_path):
    """不传 --root：数据目录就是 vibe-hmi/（和旧界面共用同一份配置）"""
    real_config = PROJECT_DIR / "config"
    before = _snapshot(real_config)
    messages, stderr, code = _talk(None, [json.dumps({"id": 1, "method": "app.info"})])
    assert code == 0, stderr
    assert os.path.normcase(_replies(messages)[1]["result"]["root"]) == os.path.normcase(str(PROJECT_DIR))
    assert _snapshot(real_config) == before
