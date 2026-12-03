"""
路径解析(开发模式 / 打包模式 双感知)

PyInstaller frozen 后,`__file__` 指向只读临时目录 _MEIPASS,
config/save/history 等用户数据目录不能用 __file__ 反推,
必须用 sys.executable(打包后 = exe 所在目录)。
开发模式下两者都等价于项目根目录(vibe-hmi/)。

参考:https://pyinstaller.org/en/stable/runtime-information.html
"""
import os
import sys

# 显式指定的数据目录（见 set_root）；为空时按下面的规则推算
_root_override: str | None = None


def set_root(directory: str):
    """显式指定数据目录（config/ save/ history/ 所在的位置）。

    Electron 版的后台进程用：后台程序被打包在安装目录深处，数据目录却在应用根目录，
    推不出来，由 Electron 主进程通过 --root 告诉它。
    必须在导入 store、history_db 之前调用（它们在导入时就按这个目录算好了文件路径）。
    """
    global _root_override
    _root_override = os.path.abspath(directory) if directory else None


def app_root() -> str:
    """返回应用根目录(可写)。

    - 调用过 set_root: 以指定的目录为准
    - 打包模式: exe 所在目录(sys.executable 的 dirname)
    - 开发模式: vibe-hmi/(本文件位于 src/paths.py,往上 1 层即项目根)
    """
    if _root_override:
        return _root_override
    if getattr(sys, "frozen", False):
        # PyInstaller 打包后:exe 所在目录
        return os.path.dirname(sys.executable)
    # 开发模式:项目根(src/ 的上一层)
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def resource_root() -> str:
    """返回只读资源根目录(图标、QSS 等随包资源)。

    - 开发模式: 同 app_root()(项目根)
    - 打包模式: _MEIPASS(PyInstaller 解压临时目录,含 --add-data 的文件)
    """
    if getattr(sys, "frozen", False):
        # 打包后:add-data 的资源在 _MEIPASS
        return sys._MEIPASS  # type: ignore[attr-defined]
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
