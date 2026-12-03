"""
系统设置页要的几样东西：各目录占了多少空间、清理过期的串口日志、打包诊断信息。

路径都由调用方传进来（后台里是 paths.app_root() 下的几个目录，测试里是临时目录），模块里不记路径。
"""
import json
import os
import re
import zipfile
from datetime import datetime, timedelta

# 串口日志的文件名：serial_log_2026-11-25_165036.txt（保存那一刻的时间，见旧界面 serial_page 的自动保存）
LOG_NAME = re.compile(r"^serial_log_(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})\.txt$")

# 清理串口日志时默认保留最近几天，以及最多可以要求保留几天
DEFAULT_LOG_DAYS = 7
MAX_LOG_DAYS = 365

# 诊断包里要带的配置文件。model_config.json 里有 API Key，不带；send_history.json 是发送历史，和诊断无关
DIAG_CONFIG_FILES = ("policy.json", "devices.json", "params.json")


def dir_usage(path: str) -> dict:
    """一个目录（连带子目录）占了多少字节、有几个文件；目录不存在算 0"""
    total = count = 0
    for folder, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(folder, name))
                count += 1
            except OSError:
                pass  # 读不到的（没权限、刚被删掉）跳过
    return {"bytes": total, "files": count}


def storage(root: str) -> dict:
    """数据目录下 config/ save/ history/ 各自的占用"""
    return {"root": root, "dirs": {name: dir_usage(os.path.join(root, name)) for name in ("config", "save", "history")}}


def log_files(history_dir: str) -> list[tuple[str, datetime, int]]:
    """history/ 下的串口日志：(路径, 保存的时刻, 字节数)，按时间从早到晚。

    只认我们自己的文件名。名字对不上的（用户自己放进来的文件、正在写的临时文件）不算，
    所以清理日志不会碰到别的东西。
    """
    try:
        names = os.listdir(history_dir)
    except OSError:
        return []
    found = []
    for name in names:
        match = LOG_NAME.match(name)
        if not match:
            continue
        path = os.path.join(history_dir, name)
        try:
            when = datetime(*(int(part) for part in match.groups()))
            found.append((path, when, os.path.getsize(path)))
        except (ValueError, OSError):
            continue  # 日期不合法（比如 13 月）、读不到大小：不动它
    return sorted(found, key=lambda item: item[1])


def expired_logs(history_dir: str, days: int, now: datetime | None = None) -> list[tuple[str, datetime, int]]:
    """days 天之前保存的日志"""
    cutoff = (now or datetime.now()) - timedelta(days=days)
    return [item for item in log_files(history_dir) if item[1] < cutoff]


def scan_logs(history_dir: str, days: int, now: datetime | None = None) -> dict:
    """清理之前先看一眼：会删掉几个文件、共多少字节、还剩几个"""
    old = expired_logs(history_dir, days, now)
    return {
        "days": days,
        "dir": history_dir,
        "files": len(old),
        "bytes": sum(item[2] for item in old),
        "kept": len(log_files(history_dir)) - len(old),
    }


def clean_logs(history_dir: str, days: int, now: datetime | None = None) -> dict:
    """删掉 days 天之前保存的串口日志。返回删了几个、释放了多少字节"""
    deleted = freed = 0
    for path, _when, size in expired_logs(history_dir, days, now):
        try:
            os.remove(path)
        except OSError:
            continue  # 被占用或者没权限：跳过这一个，不中断
        deleted += 1
        freed += size
    return {"deleted": deleted, "bytes": freed}


def export_diagnostics(root: str, facts: dict, exported_at: datetime | None = None) -> dict:
    """把诊断信息打成一个 zip，放在 save/diagnostics/ 下。返回路径、里面有几个文件、多少字节。

    facts 是写进"info.txt"的键值（应用版本、运行平台、串口统计这些）；值里的字典和列表转成 JSON 文本。
    配置文件只带 DIAG_CONFIG_FILES 里的几个，缺了的跳过。压缩包里的文件名只用 ASCII：有些解压工具不认带中文的文件名。
    """
    folder = os.path.join(root, "save", "diagnostics")
    os.makedirs(folder, exist_ok=True)
    path = _unused(os.path.join(folder, f"diag_{(exported_at or datetime.now()):%Y%m%d_%H%M%S}.zip"))
    count = 0
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("info.txt", _facts_text(facts))
        count += 1
        for name in DIAG_CONFIG_FILES:
            source = os.path.join(root, "config", name)
            if os.path.isfile(source):
                archive.write(source, f"config/{name}")
                count += 1
    return {"path": path, "files": count, "bytes": os.path.getsize(path)}


def _unused(path: str) -> str:
    """同一秒里导出两次时不覆盖前一个：在文件名后面加序号"""
    base, ext = os.path.splitext(path)
    number = 2
    while os.path.exists(path):
        path = f"{base}_{number}{ext}"
        number += 1
    return path


def _facts_text(facts: dict) -> str:
    lines = []
    for key, value in facts.items():
        if isinstance(value, (dict, list)):
            lines.append(f"{key}：")
            lines.extend(f"  {line}" for line in json.dumps(value, ensure_ascii=False, indent=2).splitlines())
        else:
            lines.append(f"{key}：{value}")
    return "\n".join(lines) + "\n"
