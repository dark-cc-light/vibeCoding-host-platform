# vibe-hmi 上位机

Modbus RTU 嵌入式设备的 Windows 桌面 HMI 应用。

- **PySide6 版**（现在在用）：PySide6 6.11 (Qt6) + Python 3.11 + pyserial + SQLite + QtCharts
- **Electron 新版**（开发中）：界面换成 Electron + React + Tailwind + Ant Design，业务逻辑仍在 Python 里，见 [desktop/README.md](desktop/README.md)

## 开发运行

```bash
# 首次：创建虚拟环境并装依赖
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt

# 启动
.venv\Scripts\python.exe main.py
```

Electron 新版（需要 Node.js 22.12 以上；十二个页面已全部迁完：设备总览、串口连接、设备管理、状态策略、参数配置、报警记录、历史数据、实时监控、国网配置、系统设置、模型配置、AI 助手；能打包了，等用户验收）：

```bash
cd desktop
npm install
npm run dev             # 开发模式
npm run pack            # 打包：dist-electron/ 下出安装包和便携 zip（也可以双击 pack.bat）
```

## 打包发布（Electron 新版）

```bash
cd desktop
npm run pack            # 或者双击 desktop\pack.bat
```

产物在 `desktop/dist-electron/`：安装包 `vibe-hmi-setup-<版本>.exe`（约 117 MB）、便携 zip `vibe-hmi-portable-<版本>.zip`（约 150 MB）。
安装版的数据在 `%APPDATA%\vibe-hmi\data`，便携版的数据在解压出来的文件夹里；两者都带着 `config/*.json`（含 API Key），
所以 `dist-electron/` 不入库、打出来的包不外传。详见 [desktop/README.md](desktop/README.md) 的"打包"一节。

## 打包发布（PySide6 旧版）

把应用打包成可在无 Python 环境的电脑上直接运行的 exe：

```bash
build.bat
```

产物：`dist/vibe-hmi/vibe-hmi.exe`（onedir 模式，约 320 MB）。

把整个 `dist/vibe-hmi/` 压缩成 zip 拷给目标机，解压后双击 exe 即可运行。首次运行会在 exe 同级自动创建 `config/`（设备配置）、`save/`（历史数据库）、`history/`（串口日志）三个用户数据目录。

详见仓库根目录 [README.md](../README.md) 的「打包发布」章节。

## 目录结构

| 路径 | 作用 |
| :--- | :--- |
| `main.py` | 程序入口（PySide6 界面） |
| `build.bat` | 一键打包脚本 |
| `vibe-hmi.spec` | PyInstaller 打包配置 |
| `src/` | 源码（store / dialogs / toast / protocol / serial / ai / pages） |
| `src/backend_main.py` | Python 后台进程入口（给 Electron 界面用） |
| `src/service/` | 后台对界面提供的调用：通信层 `rpc.py`、方法表 `api.py`、轮询 `poller.py` |
| `desktop/` | Electron 新界面（开发中），详见 [desktop/README.md](desktop/README.md) |
| `config/` | 运行时配置（JSON，自动生成） |
| `save/` | 历史采样数据库（SQLite，自动生成）；Electron 版导出的诊断包在它下面的 `diagnostics/` |
| `history/` | 串口日志（TXT，自动生成） |
| `assets/icons/` | 图标资源 |
| `tests/` | pytest 测试（协议层 / 串口 / 历史库 / 弹框 / 轻提示 / 后台通信层与服务方法 / 后台进程） |
