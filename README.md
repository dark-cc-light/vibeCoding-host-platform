# vibeCoding-host-platform：Modbus RTU 上位机

面向 Modbus RTU 嵌入式设备的 Windows 上位机，支持多设备管理、串口连接、实时数据采集与曲线监控、参数物模型配置、报警监控、历史数据按设备筛选查询与删除（全部/时间范围）、CSV 导出（含设备列）和 AI 运维助手。

## 技术栈

- **PySide6 版**（现在在用）：PySide6 6.11 (Qt6) + Python 3.11 + pyserial + SQLite + QtCharts
- **Electron 新版**（开发中）：界面 Electron 45 + React 19 + Tailwind 4 + Ant Design 6 + TypeScript；业务逻辑仍是 Python，作为后台进程运行

## 快速开始

```bash
cd vibe-hmi
.venv\Scripts\python.exe main.py
```

## Electron 新界面（已能打包，等用户验收）

2026-11-26 起把界面迁移到 Electron，业务逻辑保留在 Python 里作为后台进程。
目前 Python 后台、应用外壳和全部十二个页面（设备总览、串口连接、设备管理、状态策略、参数配置、报警记录、历史数据、实时监控、
国网配置、系统设置、模型配置、AI 助手）已经做出来，并用真实设备验证过串口收发；
外观 2026-11-27 经用户审定通过：Ant Design 的组件，天青蓝的主色，其余配色参考 Element Plus。
安装包和便携 zip 都能打出来了，但还没有人工验收过，这段时间请继续用上面的 PySide6 版。

```bash
cd vibe-hmi/desktop     # 需要 Node.js 22.12 以上
npm install
npm run dev             # 开发模式
npm run pack            # 打包：dist-electron/ 下出安装包和便携 zip（也可以双击 pack.bat）
```

安装版的数据在 `%APPDATA%\vibe-hmi\data`，便携版的数据在解压出来的文件夹里。
**打出来的包里带着 `config/*.json`（含 API Key）**，不要外传，`dist-electron/` 不要入库。
说明见 [vibe-hmi/desktop/README.md](vibe-hmi/desktop/README.md)。

## 打包发布（生成无依赖 exe）

将上位机打包成可在**无 Python 环境**的 Windows PC 上直接运行的程序。

```bash
cd vibe-hmi
build.bat
```

产物：`vibe-hmi/dist/vibe-hmi/`（约 320 MB），双击 `vibe-hmi.exe` 即可启动。

**分发方式**：把整个 `dist/vibe-hmi/` 文件夹压缩成 zip，拷贝到目标电脑解压，
双击 `vibe-hmi.exe` 运行。目标机无需安装 Python 或任何依赖。

**用户数据位置**（首次运行在 exe 同级自动创建）：

| 目录 | 内容 |
| :--- | :--- |
| `config/` | 设备/参数/策略/模型配置（JSON） |
| `save/` | 历史采样数据库（SQLite）；Electron 版导出的诊断包在它下面的 `diagnostics/` |
| `history/` | 串口日志（TXT） |

如需重置应用，删除这三个目录后重启即可。

> 打包说明：PyInstaller onedir 模式，自动收集 PySide6/QtCharts/QtSvg/pyserial，
> 排除未使用的 pandas/pymodbus/WebEngine 等大模块以压缩体积。
> 详见 `vibe-hmi/vibe-hmi.spec` 和 `vibe-hmi/build.bat`。

## 入口导航

| 入口 | 说明 |
| :--- | :--- |
| [docs](docs/README.md) | 文档知识库总入口 |
| [docs/workFlow](docs/workFlow/README.md) | 开发工作流 |
| [docs/references](docs/references/) | 工程实践与质量门禁 |
| [决策与修改记录](memory-bank/decision-log.md) | 每次决策和修改的记录：做了什么、为什么、放弃了什么 |
| [tools](tools/README.md) | 工具配置 |
| [assets/hmi](assets/hmi/index.html) | HTML 原型（交互蓝本） |

## 界面还原规范（PySide6 重写蓝本）

| 文档 | 用途 |
| :--- | :--- |
| [总则与设计令牌](docs/hmi/ui-restoration-spec.md) | 颜色/字号/间距/圆角令牌、窗口网格 |
| [控件映射规范](docs/hmi/widget-qss-spec.md) | HTML/CSS → PySide6 控件 → QSS 映射 |
| [页面布局规范](docs/hmi/page-layout-spec.md) | 页面 ASCII 布局图、区块清单 |
| [交互规范](docs/hmi/interaction-spec.md) | 导航、状态机、协议层 |
| [组件样式参考](docs/hmi/component-style-reference.md) | 每个组件的最终渲染样式值 |
| [产品需求文档](docs/hmi/product-requirements.md) | 完整 PRD |

## 项目结构

```text
vibe-hmi/
├── main.py                 # 入口（PySide6 界面）
├── build.bat               # 一键打包脚本（PyInstaller）
├── vibe-hmi.spec           # PyInstaller 打包配置
├── config/                 # 运行时配置（params/devices/policy/model_config/send_history）
├── save/                   # SQLite 历史数据库；diagnostics/ 是 Electron 版导出的诊断包
├── src/
│   ├── paths.py            # 路径解析（开发/打包双模式感知）
│   ├── theme.py            # 设计令牌
│   ├── style.py            # 全局 QSS
│   ├── store.py            # 全局状态管理
│   ├── dialogs.py          # 应用内弹框（遮罩 + 卡片，替代系统弹框）
│   ├── toast.py            # 右下角轻提示
│   ├── backend_main.py     # Python 后台进程入口（给 Electron 界面用）
│   ├── service/            # 后台对界面提供的调用：通信层、方法表、轮询
│   ├── protocol/           # Modbus RTU 协议层
│   ├── serial/             # pyserial 串口管理
│   ├── ai/                 # LLM 客户端 + 工具层
│   ├── workers/            # 后台线程
│   └── pages/              # 12 个页面
├── desktop/                # Electron 新界面（开发中）
└── tests/                  # pytest 测试（协议层 / 串口 / 历史库 / 弹框 / 轻提示 / 后台）
```
