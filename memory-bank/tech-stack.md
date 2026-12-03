# 技术栈文档（memory-bank）

> 本文件固化 multi-protocol-hmi 上位机的技术选型与依据。
> 更新时间：2026-11-27（新增第 6 节：界面迁移到 Electron；同日补上组件库的选型）。

## 1. 总体选型

| 层 | 选型 | 理由 |
| :--- | :--- | :--- |
| 桌面框架 | **PySide6 6.11 (Qt6)** | Qt 官方 Python 绑定，LGPL 商用免费；串口/Modbus 生态强；原生控件性能好 |
| 语言 | **Python 3.11** | pymodbus/pyserial 行业标配；开发效率高；现场调试易改 |
| 串口 | **pyserial 3.5** | 纯 Python，零编译，跨平台，行业事实标准 |
| Modbus | **自研协议层**（纯 Python） | CRC16/帧编解码/float32/批量读取，30 个 pytest 验证 |
| 数据处理 | **requests** | LLM API 调用（OpenAI/Anthropic 兼容） |
| 历史数据 | **SQLite（sqlite3 内置）** | Python 3 自带，无需安装，单文件持久化 |
| 图表 | **QtCharts** | Qt 原生集成，实时曲线渲染 |
| 打包 | **PyInstaller**（onedir） | 免安装目录，目标机无需 Python |
| AI/LLM | **OpenAI 兼容 + Anthropic 兼容** | 支持智谱 GLM / DeepSeek / 通义 / OpenAI / Moonshot / MiniMax |

## 2. 为什么是 PySide6 而不是 Electron / C++ Qt

| 维度 | PySide6 | Electron | C++ Qt |
| :--- | :--- | :--- | :--- |
| 串口/Modbus 生态 | ★★★★★ pymodbus+pyserial | ★★★ modbus-serial 轻维护 | ★★★★ QModbusClient |
| 开发效率 | ★★★★★ | ★★★★ | ★★ |
| 原型复用 | ★（HTML→Qt 重写） | ★★★★★（85%复用） | ★ |
| 内存/体积 | ★★★★ | ★★（Chromium 重） | ★★★★★ |
| 工业现场口碑 | ★★★★★ | ★★★ | ★★★★★ |

**结论**：本项目是 RS485 + Modbus RTU + 离线打包 + 工控机长期运行，PySide6 是甜点位。原型 HTML 只作交互蓝本，不复用代码。

> 2026-11-26 更新：上面的结论只对了一半。串口、协议、离线打包这些业务上的判断仍然成立，所以**业务逻辑继续用 Python**；
> 但 Qt Widgets + QSS 做出来的界面在美观和灵活度上不够（用户对比 ZCode、Codex 这类桌面应用后提出），
> 用户决定把**界面**换成 Electron。见第 6 节。

## 3. 架构分层（已实现）

```text
PySide6 应用
├── UI 层（QWidget/QSS）          ← 12 个页面 + 主窗口框架
│   └── theme.py（设计令牌）+ style.py（全局 QSS）
├── 状态层（store.py）            ← 设备/参数/报警/模型配置/策略
│   └── 持久化到 config/*.json
├── 协议层（modbus_protocol.py）  ← CRC16/帧编解码/批量读取
│   └── 30 个 pytest 验证
├── 串口层（serial_manager.py）   ← pyserial 真实串口（严格模式，失败不回退模拟）
├── AI 层（ai/）                  ← LLM 客户端 + 6 工具 + 后台线程
│   └── OpenAI/Anthropic 兼容
└── 数据层（history_db.py）       ← SQLite 历史数据 + 报警存储
```

## 4. 关键依赖清单

| 依赖 | 版本 | 用途 |
| :--- | :--- | :--- |
| PySide6 | 6.11 | Qt GUI 框架（含 QtCharts/QtSvg） |
| pyserial | 3.5 | 串口访问 |
| requests | 2.34+ | LLM API 调用 |
| sqlite3 | 内置 | 历史数据（Python 3 自带） |
| pyinstaller | 6.0+ | 打包（build.bat，onedir 模式） |

注意：**未使用 pymodbus**，协议层是自研的纯 Python 实现（更可控、可测试）。pandas/openpyxl 仅在虚拟环境中安装但实际代码未使用（CSV 导出用 csv 标准库）。

## 5. 已确认的技术决策

| 问题 | 决策 |
| :--- | :--- |
| 图表选型 | **QtCharts**（已落地，原生集成，性能满足 360 点曲线） |
| LLM 接口 | **OpenAI 兼容 + Anthropic 兼容**（智谱 GLM 用 Anthropic 接口） |
| Python 版本 | **3.11** |
| 协议层 | **自研纯 Python**（非 pymodbus），30 个 pytest 验证 |
| 历史数据 | **SQLite**（非 CSV 文件） |
| 后台线程 | **QThread**（监控轮询 + LLM 请求）；Electron 版的后台改用普通线程（`src/service/poller.py`） |

## 6. 界面迁移到 Electron（2026-11-26 决定，进行中）

### 6.1 选型

| 层 | 选型 | 理由 |
| :--- | :--- | :--- |
| 界面 | **Electron 45 + React 19 + Tailwind 4 + TypeScript** | 用户决定。Web 技术做界面，美观和灵活度不受 Qt 控件限制；ZCode、Codex 等桌面应用也是这个路线 |
| 组件库 | **Ant Design 6**；主题是天青蓝的主色 + **Element Plus 2.14.8** 的文字、线和状态色 | 用户审第一版设计稿时要求外观参考 ElementUI 这类组件库，审第二版时要求主色用天青蓝（2026-11-27 审定通过）。Element Plus 只支持 Vue，不能直接用在 React 里，所以用 React 的组件库配成它的样子 |
| 构建 | **electron-vite 6 + Vite 8** | Electron 社区最常用的构建方案（create-electron 脚手架默认用它），一份配置同时管主进程、预加载、界面 |
| 界面 ↔ 后台 | **标准输入输出上的 JSON-RPC**（一行一条 JSON） | 后台由界面拉起，不用开端口、不用配地址；界面进程退出时后台跟着退出 |
| 主进程 | **Node（只做壳）** | 不放业务逻辑，只管窗口、生命周期和转发；业务只有 Python 一份，不在两种语言里重复实现 |
| 业务逻辑 | **Python 3.11 + pyserial**（不变） | 协议、国网、历史库、AI 都是现成的 Python 代码，原样保留 |
| 图表 | **Apache ECharts 6**（npm 包 `echarts`，Apache-2.0 许可） | Agent 判断（2026-11-27 做历史数据页时定）：时间序列的折线图画得快、数据多时自动抽样；只打包用到的折线、坐标轴、提示框、图例。没有选组件库配套的 @ant-design/plots：它偏统计图、更重，实时刷新不合适 |
| Markdown 渲染 | **react-markdown 10 + remark-gfm 4**（npm 包，MIT） | Agent 判断（2026-11-30 做 AI 助手页时定）：模型用表格、列表、加粗回答，旧界面也按 Markdown 渲染。默认不渲染原始 HTML，模型输出里带 HTML 也不会被执行 |
| 打包 | **electron-builder 26**（npm 包，MIT）打界面和安装包 + **PyInstaller 6.21**（`vibe-hmi/.venv` 里）打后台 | Agent 判断（2026-11-30）：后台打成 onedir（20 MB），放在程序的 `resources/backend/` 下；安装包是 NSIS，装给当前用户、不要管理员权限；便携 zip 从安装包用的同一份程序文件做出来，加一个 `portable.flag` 标记和 `config/`。包里不带 `node_modules`（界面的包构建时已经打进 `out/`）。没有签名 |

### 6.2 结构

```text
界面（渲染进程，React）      vibe-hmi/desktop/src/renderer/
  ↕ window.hmi.call / onEvents（预加载脚本只暴露这几个函数）
主进程（Node，只做壳）        vibe-hmi/desktop/src/main/      托管后台进程、转发、串口字节成帧
  ↕ 标准输入输出，一行一条 JSON
Python 后台进程               vibe-hmi/src/backend_main.py → src/service/{rpc,api,poller,gw,maintenance,model_config,assistant}.py
                              → store / 协议 / 串口 / 历史库 / AI（不依赖 Qt）
```

`gw.py` 是国网协议参数的读写（分步写入、失败停在哪一步、报文流水），由 `api.py` 的 `gw.*` 方法调用；
旧界面的国网配置页里原来那一份逻辑没有动，验收后随旧界面删除。
`maintenance.py` 是系统设置页要的几样：目录占用、清理旧的串口日志、打包诊断信息（不带含 API Key 的模型配置）。
后台启动 3 秒后会按保留天数自动清理过期的历史数据和报警（`backend_main.py` 打开，测试里不打开）。
`model_config.py` 是模型提供商配置：给界面的配置里 API Key 是打码的，测试连接放到工作线程里做（结果走 `job.done`）。
`assistant.py` 是 AI 助手的一轮对话（模型 → 工具 → 总结），整轮在工作线程里做，中间的工具调用走 `ai.tool` 事件；
它复用原来的 `src/ai/ai_tools.py`（工具）和 `src/ai/llm_client.py`（模型客户端），这两个文件不依赖 Qt。
`src/ai/llm_worker.py` 仍然依赖 Qt，只给旧界面用。

### 6.3 迁移期间

- 旧 PySide6 界面和新界面并存，共用同一份 `config/`、`save/`、`history/`；新界面验收后再删旧界面。
- `src/serial/serial_manager.py` 已经不依赖 Qt；旧界面通过 `src/qt_bridge.py` 把它的事件转成 Qt 信号。
- `src/workers/poll_worker.py`、`src/ai/llm_worker.py` 仍然依赖 Qt，只给旧界面用；新界面的轮询在 `src/service/poller.py`。

### 6.4 这一版定下来的做法

| 问题 | 做法 | 原因 |
| :--- | :--- | :--- |
| 串口数据怎么分成帧 | 在主进程里按"静默 50 毫秒"分帧，排在事件攒批之前 | 按字节刚读出来的时刻量才准；攒批之后批间隔会超过 60 毫秒，会把一帧切碎 |
| 串口状态怎么同步 | 只认后台的 `serial.state` 事件，连接期间每秒推一次 | 轮询结果和事件的先后没有保证，断开瞬间会被旧结果盖回去 |
| 终端怎么渲染 | 行不折行，行高由内容算出来，只渲染看得见的行 | 行数再多也不卡；每秒 26 KB 数据涌入时实测 60 帧/秒 |
| 后台进程怎么收尾 | 关标准输入让它自己退出；强杀时结束整棵进程树 | 虚拟环境的 python.exe 是启动器，只杀它会留下占着串口的孤儿进程 |
| 组件库的样式和 Tailwind 怎么共存 | 组件库的组件用 `style` 或外面套一层 `div` 定尺寸；调整组件库自己画出来的部分，写在样式表末尾不进图层的那一段 | 组件库的样式不在 CSS 图层里，会盖过 Tailwind 的工具类 |
| 主题令牌怎么校验 | `design/antd-tokens.mjs` 照 ConfigProvider 的步骤算出全部令牌（含组件令牌），`check_tokens.py` 逐对校验对比度 | 主题里只写了一部分令牌，其余是组件库推导的；六个主色和状态色还是配色算法的输入，深色算法会把它们调暗（`theme.ts` 里在算法之后换回了定好的值） |
