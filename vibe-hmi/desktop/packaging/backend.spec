# -*- mode: python ; coding: utf-8 -*-
"""
Electron 版上位机的 Python 后台打包配置（PyInstaller onedir）。

入口: src/backend_main.py（和开发模式下的 python -m src.backend_main 是同一个文件）
产物: desktop/build/backend/vibe-hmi-backend/vibe-hmi-backend.exe，旁边是它要的 _internal/

和旧界面的 vibe-hmi.spec 的区别：后台不依赖 Qt，所以不打包 PySide6，也不打包 pandas / openpyxl / pymodbus，
产物比旧版小得多。串口（pyserial）和联网（requests）要用；它们靠动态导入的模块在 hiddenimports 里写明。

数据目录（config/ save/ history/）不打进包：由 Electron 通过 --root 告诉后台在哪儿，第一次运行时再生成。

构建（在 vibe-hmi/ 下，或者由 desktop 的打包脚本代劳）：
    .venv/Scripts/python.exe -m PyInstaller desktop/packaging/backend.spec --noconfirm ^
        --distpath desktop/build/backend --workpath desktop/build/pyinstaller
"""
import os

from PyInstaller.utils.hooks import collect_data_files

# vibe-hmi/（spec 文件在 desktop/packaging/ 下，往上两层）
ROOT = os.path.abspath(os.path.join(SPECPATH, "..", ".."))

a = Analysis(
    [os.path.join(ROOT, "src", "backend_main.py")],
    pathex=[ROOT],
    binaries=[],
    # requests 校验 HTTPS 证书要用的根证书
    datas=collect_data_files("certifi"),
    hiddenimports=[
        "serial.tools.list_ports",
        "serial.tools.list_ports_common",
        "serial.tools.list_ports_windows",
        "requests",
        "urllib3",
        "certifi",
        "charset_normalizer",
        "idna",
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "PySide6",
        "shiboken6",
        "pandas",
        "openpyxl",
        "pymodbus",
        "numpy",
        "matplotlib",
        "tkinter",
        "unittest",
        "pydoc",
        "test",
        "pytest",
        "IPython",
    ],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="vibe-hmi-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    # 不弹黑窗口。它的标准输入输出是和 Electron 之间的通道，Electron 起它的时候会把两头接上
    console=False,
    disable_windowed_traceback=False,
    argv_modifier=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="vibe-hmi-backend",
)
