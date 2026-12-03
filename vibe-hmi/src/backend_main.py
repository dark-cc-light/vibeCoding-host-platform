"""
Electron 版上位机的 Python 后台进程入口。

由 Electron 主进程拉起，不需要手工运行（开发时想单独试也可以）：
    python -m src.backend_main --root <数据目录>

--root 指定 config/ save/ history/ 所在的目录。不传就用 paths.app_root() 的默认值
（开发模式 = vibe-hmi/，打包模式 = 后台程序所在目录）。Electron 打包后后台程序
在安装目录深处、数据在应用根目录，所以由 Electron 通过 --root 告诉它。

进程约定：
- 和 Electron 之间只用标准输入输出通话（一行一条 JSON，见 service/rpc.py）
- stdout 只属于协议。业务代码里的 print、异常堆栈、日志一律改走 stderr
- 标准输入关闭（Electron 退出或被结束）→ 断开串口、停轮询、正常退出
"""
import argparse
import os
import sys

from src import paths


def _as_utf8(stream, fallback_path):
    """把标准流固定成 UTF-8。打包成无窗口程序时流可能是 None，给它一个空设备。"""
    if stream is None:
        return open(fallback_path, "r+", encoding="utf-8", newline="\n")
    stream.reconfigure(encoding="utf-8", newline="\n")
    return stream


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="vibe-hmi-backend", description="上位机 Python 后台进程")
    parser.add_argument("--root", help="config/ save/ history/ 所在目录")
    args = parser.parse_args(argv)

    protocol_out = _as_utf8(sys.stdout, os.devnull)   # 真 stdout：只写给界面看的协议消息
    sys.stderr = _as_utf8(sys.stderr, os.devnull)
    sys.stdout = sys.stderr                           # 业务代码里的 print 从此走 stderr
    stdin = _as_utf8(sys.stdin, os.devnull)
    # 必须在导入 store、history_db 之前：它们导入时就按数据目录算好了文件路径
    paths.set_root(args.root)

    from src.service import api, rpc

    server = rpc.RpcServer(out=protocol_out)
    # 启动 3 秒后按保留天数清理一次过期的历史数据和报警（和旧界面一样，不拖慢启动）
    server.set_methods(api.build_methods(server, purge_on_start=3.0))
    server.serve(stdin)
    return 0


if __name__ == "__main__":
    sys.exit(main())
