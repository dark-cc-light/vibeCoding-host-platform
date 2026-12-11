# vibe-hmi 桌面界面（Electron）

上位机的新界面，开发中。界面用 Electron + React + Tailwind + Ant Design 写，业务逻辑（串口、Modbus 协议、国网协议、
历史库、AI）仍在 Python 里，作为一个后台进程运行。

> 现状（2026-12-07）：Python 后台、应用外壳和全部十二个页面（设备总览、串口连接、设备管理、状态策略、参数配置、报警记录、
> 历史数据、实时监控、国网配置、系统设置、模型配置、AI 助手）已经做出来，串口页用接在 COM47 上的真实设备验证过收发。
> 外观以 Figma 设计稿为准（文件「上位机」）：2026-12-02 起照 `24_LVGL` 项目的风格重做——左侧导航栏 + 卡片、深蓝主色、浅深两套；
> 2026-12-03 界面逐像素对照设计稿改完（做法见 `design/DESIGN.md` 第 12 节）；2026-12-04 实时监控的趋势区按用户给的需求重做
> （分组分图 / 叠加 / 归一化、时间轴联动、各图自己的量程），历史数据页的图加了右纵轴。**用户从 2026-12-07 起在人工验收**
> （安装版装在 `D:\vibe-hmi`，接真实设备）。验收反馈里已改的两处：国网配置"传感器状态"的汇总改成按九个节点算（2026-12-04）；
> 设备回 NaN 时照实显示、不算读取失败（2026-12-07，见下面"后台主动推送的事件"后面的说明）。
> 安装包和便携 zip **2026-12-07 09:30 按这一版重新打了**（版本号仍是 0.1.0，`dist-electron/` 下，盖掉了 12-04 的同名文件）：
> 打之前六套端到端在最终构建上全过，打出来的程序用脚本验证过（便携版、安装模式各跑一遍），包里的界面和后台核对过带着上面两处修复。
> 安装程序本身这一次没有用脚本验证（用户装着上一版，脚本会拦住），用户自己装的时候做第一次真实的升级。
> 原来的 PySide6 版还在（`main.py`，打包产物 `dist/vibe-hmi/vibe-hmi.exe`）。
> 两套界面共用同一份 `config/`、`save/`、`history/`，所以**不要同时开两个**：串口同一时间只能被一个程序占用。

## 怎么跑

```bash
# 需要 Node.js 22.12 以上，以及 vibe-hmi/.venv（建法见上一级 README）
cd vibe-hmi/desktop
npm install          # 安装依赖，并下载 Electron
npm run dev          # 开发模式：改界面代码即时生效

npm run build        # 类型检查 + 构建，产物在 out/
npm run start        # 用构建产物启动

npm test             # 界面这一层的单元测试（现在只有趋势区的纯计算：test/trendMath.test.mjs）
npm run pack         # 打包：安装包 + 便携 zip，见下一节
```

后台进程由界面自动拉起，不用手工启动。

## 打包

```bash
cd vibe-hmi/desktop
npm run pack                  # 或者双击 pack.bat：界面构建 → 后台（PyInstaller）→ 安装包 → 便携 zip
npm run pack -- --portable-only   # 只重做便携 zip
```

前提是 `npm install` 过、`vibe-hmi/.venv` 里有 PyInstaller（旧版的 `build.bat` 装过就有；没有就
`vibe-hmi/.venv/Scripts/pip install pyinstaller`）。流程在 `scripts/pack.mjs` 里，第一次要下载 Electron 本体和 nsis 等工具。

产物在 `dist-electron/` 下（**不入库**，已经加进 `.gitignore`）：

| 产物 | 是什么 | 数据目录 |
| :-- | :-- | :-- |
| `vibe-hmi-setup-<版本>.exe` | 安装包：装给当前用户（不要管理员权限），能选目录，建桌面和开始菜单快捷方式 | `%APPDATA%\vibe-hmi\data` |
| `vibe-hmi-portable-<版本>.zip` | 便携版：解压出来是一个 `vibe-hmi` 文件夹，双击里面的 `vibe-hmi.exe` | 解压出来的那个文件夹 |
| `win-unpacked/` | 没压缩的程序本身（安装包装的就是它） | 同安装包 |
| `portable/vibe-hmi/` | 便携 zip 的来源 | 同便携版 |

- **数据目录为什么分两种**：安装目录在升级、卸载时会被整个换掉，安装版的数据不能放在那里；
  便携版的数据就放在程序旁边，整个文件夹拷走就都带走了（和旧的打包版一样）。两种靠程序旁边有没有 `portable.flag` 这个文件来区分。
- **随包带的配置**：`vibe-hmi/config/*.json` 会打进包里。安装版放在 `resources/config-defaults/` 下，
  第一次运行时把数据目录的 `config/` 里还没有的文件铺进去（已有的不动）；便携版直接放在程序的 `config/` 里。
  **`model_config.json` 里有 API Key**，所以打出来的包只发给信得过的人。
- **换新版本的便携版时**不要直接盖住旧文件夹（`config/` 会被新的冲掉）：先把旧的 `config`、`save`、`history` 拷出来再放回去。
- **没有签名**：别的电脑上第一次运行会有"Windows 已保护你的电脑"，点"更多信息 → 仍要运行"。
- **连不上 GitHub 的时候**：脚本默认从 npmmirror 的镜像下载 Electron 本体和 electron-builder 的工具
  （`scripts/pack.mjs` 里的 `ELECTRON_MIRROR`、`BUILDER_BINARIES_MIRROR` 两个常量，改成空字符串就回到 GitHub）。
- **图标**：`packaging/icon.ico`。想换图标就替换这个文件（256 像素见方、多尺寸），
  或者改 `packaging/make_icon.py` 后运行它重新生成。

## 目录结构

```text
desktop/
├── package.json              # 依赖和命令
├── package-lock.json         # 依赖的精确版本（要提交）
├── electron.vite.config.ts   # 构建配置（主进程 / 预加载 / 界面三份）
├── design/                   # 设计手册和设计令牌
│   ├── DESIGN.md             #   用什么、什么时候用（先读这个）
│   ├── antd-tokens.mjs       #   照 ConfigProvider 的步骤算出界面实际用的全部主题令牌（脚本）
│   ├── antd-tokens.json      #   上一行算出来的结果（脚本生成，不手改）
│   ├── design-tokens.json    #   每一组"文字压在什么底色上"的实测对比度（脚本生成，不手改）
│   └── check_tokens.py       #   改了颜色之后运行的对比度校验
├── src/
│   ├── main/                 # 主进程（Node）：只做"壳"
│   │   ├── index.ts          #   入口：建窗口、拉起后台、退出时收尾
│   │   ├── backend.ts        #   托管后台进程：启动、通话、崩溃后重启、强杀整棵进程树
│   │   ├── ipc.ts            #   界面 ↔ 后台的转发（串口字节成帧、事件攒批）；导出用的"另存为"也在这里
│   │   └── serialFramer.ts   #   串口字节按"静默 50 毫秒"分成帧
│   ├── preload/index.ts      # 预加载：只把 window.hmi 的 7 个函数暴露给界面
│   ├── shared/               # 主进程、预加载、界面共用的类型和通道名（只有类型和常量）
│   └── renderer/src/         # 界面（React）
│       ├── App.tsx           #   外壳：顶栏 + 侧边栏 + 当前页面 + 后台状态提示 + 对话框（DialogHost）
│       ├── theme.ts          #   组件库的主题：深浅两套令牌，和 design/figma/design/tokens.json 一致（深蓝主色）
│       ├── styles.css        #   外壳、卡片、表格、终端、滚动条的令牌和通用样式类；末尾一段调整组件库自己的样式
│       ├── assets/fonts/     #   随包带的字体：Noto Sans SC、Roboto Mono（都是 SIL OFL 许可），和设计稿一样
│       ├── api.ts            #   后台方法的类型声明，和 ../src/service/api.py 一一对应
│       ├── lib/              #   hmi.ts 调用后台、存文件、订阅事件；jobs.ts 等后台任务的结果；feedback.ts 确认框和轻提示；csv.ts、format.ts 小工具；store.ts 可订阅的状态
│       ├── state/            #   各份状态：后台状态、串口状态、日志、设备列表、当前设备、设备总览的数字、轮询状态、模型提供商、AI 对话、主题
│       ├── components/       #   顶栏（含连接控件）、侧边栏菜单、选设备的下拉框、趋势图（TrendChart，历史数据页用）、对话框（Dialog.tsx）、
│       │                     #   扩展指令面板、图标（icons.tsx，Lucide）、状态标签和信息行等小部件（ui.tsx）
│       │   └── trend/        #   实时监控的短周期趋势区：纯计算（trendMath.ts）、状态（TrendController.ts）、工具行和图卡（TrendArea.tsx、TrendPane.tsx）
│       └── pages/            #   页面；registry.ts 是页面注册表，和 ../src/page_registry.py 保持一致
│           └── gw/           #   国网配置页；shared.tsx 是它几张卡片共用的卡片头、读写按钮和结果对话框
├── test/                    # 界面这一层的单元测试（npm test）
├── electron-builder.yml      # 打包配置（安装包）
├── scripts/pack.mjs          # 打包流程：界面构建 → 后台 → 安装包 → 便携 zip
├── pack.bat                  # 双击就能打包
├── packaging/                # 打包要用的东西
│   ├── backend.spec          #   后台的 PyInstaller 配置
│   ├── icon.ico              #   应用图标（make_icon.py 生成的）
│   └── make_icon.py          #   生成图标的脚本
├── out/                      # 构建产物（不提交）
├── build/                    # 后台的 PyInstaller 产物（不提交）
└── dist-electron/            # 打包产物：安装包、便携 zip（不提交，里面有含 API Key 的配置）
```

## 三层结构

```text
界面（渲染进程，React）
  │  window.hmi.call(方法, 参数)          window.hmi.onEvents(一批事件)
  ▼
主进程（Node）
  │  backend.call() ──► 往后台的标准输入写一行 JSON，从标准输出按行读
  ▼
Python 后台进程（vibe-hmi/src/backend_main.py）
     service/api.py 方法表   service/poller.py 轮询   service/gw.py 国网协议的读写
     service/maintenance.py 目录占用、清理串口日志、诊断包   service/model_config.py 模型提供商配置（密钥不出后台）
     service/assistant.py AI 助手的一轮对话（模型 → 工具 → 总结）
     store / 协议 / 串口 / 历史库 / AI（不依赖 Qt）
```

- **界面**拿不到 Node，也拿不到 `ipcRenderer`，能用的只有预加载脚本暴露的几个函数：调后台、收事件、
  取后台状态、重试，以及导出用的"另存为"（`saveFile`）和"在资源管理器里显示"（`showItem`）。
- **主进程**只管传输、成帧和转发，不放业务逻辑。
- **后台**不依赖 Qt（旧界面的 `poll_worker.py`、`llm_worker.py` 仍然依赖，只给旧界面用）。

## 界面怎么用后台

调用一个方法：

```ts
const ports = await window.hmi.call('serial.list_ports')
// { ok: true, result: { ports: ['COM47', 'COM59'] } } 或 { ok: false, error: { code, message } }
```

失败不抛异常，以 `ok: false` 返回，`message` 是可以直接显示给用户的中文。`code` 是 rpc 错误码（负数），
或传输层的原因（`not-running` / `timeout` / `write` / `exited`）。界面代码一般用 `api.ts` 里带类型的封装。

后台主动推送的事件（攒批到达，每批最多隔约 33 毫秒）：

| 事件 | 内容 | 什么时候来 |
| :--- | :--- | :--- |
| `serial.frame` | `{ hex, at }` 一帧串口数据 | 主进程收到一段字节后 50 毫秒内没有后续 |
| `serial.state` | `{ connected, port, stats }` | 连接、断开时各一次；连接期间每秒一次（统计在变） |
| `poll.tick` | `{ device_id, at, values }` 一轮轮询的读数和读完的时刻 | 每轮结束；读失败的 `value` 是 `null`；读到了、但设备回的不是有限数（传感器没启动时回 NaN）`value` 是文字 `"NaN"`，`ok` 仍是 `true` |
| `poll.stopped` | `{ reason }` | 轮询自己停了（例如串口断开） |
| `log.line` | `{ direction, label, content }` 协议层的收发和诊断 | 协议层每次收发、超时、校验失败 |
| `job.done` | `{ job_id, ok, result \| error, tag }` | 后台发起的耗时任务结束：测试模型连接（tag 是 `model.test`）、AI 助手的一轮对话（`assistant.send`） |
| `ai.tool` | `{ name, args, status, summary? }` | AI 助手调用的工具开始执行（`running`）、执行完（`done` / `error`，带着交给模型的结果文字） |

**NaN 也是数据**（用户 2026-12-07 验收时定的）：传感器没启动时设备回 float32 的 NaN，协议层算读成功。JSON 里放不了 NaN，
所以后台在 `poller._for_ui` 里把它写成文字再发（`"NaN"`；±Infinity 写成 `"Infinity"` / `"-Infinity"`；类型是 `shared/protocol.ts` 的 `SpecialValue`）。
界面照实显示：点位卡写 `NaN PPM`、状态行是"更新于 …"，不显示"读取失败"；趋势区的卡头、提示框里也照实写，曲线上这一点是断开的；
读数是 NaN 的曲线在自动分组里单独成一张。历史库里 NaN 存成 NULL（历史页的曲线在这里断开、导出写 `NaN`），和旧界面一样。
读失败（超时、CRC 错）照旧是 `null`，点位卡显示 `--` 和红色的"读取失败：原因"。

完整的方法表在 `../src/service/api.py`，通信格式在 `../src/service/rpc.py`。

要联网、可能很慢的调用（普通调用 30 秒超时，还会卡住后台处理其它请求）不能做成普通方法：
后台用 `server.start_job` 放到工作线程里，方法本身立刻返回任务号，结果走 `job.done`。界面这边用 `lib/jobs.ts` 的
`runJob(方法, 参数)` 把两步连起来，等到了结果再返回，失败抛 `BackendError`。现成的例子是模型配置页的"测试连接"。

## 设计

规则都写在 [design/DESIGN.md](design/DESIGN.md)。做新的页面之前先读它。最要紧的几条：

- **外观以 Figma 设计稿为准，先改设计稿、再改界面。**控件用组件库的，颜色、圆角、字号走 `theme.ts` 的主题令牌，
  不在页面里写 `#36cefe`、`p-[13px]` 这种手调值。外壳、卡片、终端这些组件库管不到的地方，用 `styles.css` 里的令牌
  （`--color-alt`、`text-fg-secondary`……）。改完和设计稿逐像素对照（`DESIGN.md` 第 12 节）。
- **一页只有一个主操作。**没连接时是顶栏的"连接"，连上以后让给当前页面；不可恢复的删除才用红色。
- **弹框一律用自己的 `components/Dialog.tsx`**（确认框用 `lib/feedback.ts` 的 `confirm`），不用组件库自带的确认框和信息框。
- **组件库的样式会盖过 Tailwind 的工具类。**给组件库的组件定尺寸、间距，写成 `style` 或外面套一层 `div`。
- **改了 `theme.ts` 或 `styles.css` 里的颜色，运行 `node design/antd-tokens.mjs && python design/check_tokens.py`。**
  它按"文字压在最不利的底色上"校验每一组对比度（要求 4.5:1），不到就以非零退出，并重新生成两个 JSON。
  已知例外只有一条（终端里的警告 4.26:1，照设计稿），写在 `check_tokens.py` 的 `ACCEPTED` 里并说明原因。

## 做一个新页面

设备管理、参数配置、报警记录、状态策略四个页面是现成的例子，照它们的样子做：

- **布局沿用旧界面**：上面是列表卡片，下面是新增 / 编辑的表单卡片。列表用组件库的表格加行勾选，
  工具栏是"新增 / 编辑勾选 / 删除勾选"；表单的保存按钮是这一页唯一的主操作。
- **删东西先弹确认框**（`lib/feedback.ts` 的 `confirm`，危险操作把 `danger` 打开）；做完用轻提示说一声结果。
- **校验做两遍**：表单里用规则先拦（必填、格式），后台保存时再按业务规则查一遍，查出来的问题用
  `form.setFields` 标回对应的字段。
- **改了设备、参数、策略、报警之后调 `refreshOverview()`**：它重读设备列表和总览页的数字，侧边栏的标签才会跟上。
  设备列表放在 `state/devices.ts`，各处共用这一份，不要各自再向后台要。
- **后台方法**写在 `../src/service/api.py`，配测试（`../tests/test_service_config.py` 用指向临时目录的真 `Store`），
  再在 `api.ts` 里补类型。
- 导出文件：界面把文字准备好，调 `lib/hmi.ts` 的 `saveTextFile`，对话框和写文件在主进程里做。

和设备打交道的页面（国网配置）是另一种样子，照 `pages/gw/` 做：

- **协议逻辑只在后台**：帧怎么拼、分几步写、每一步怎么校验写在 `../src/service/gw.py`，配测试
  （`../tests/test_service_gw.py` 用一台会按需出错的模拟设备），界面里不用 TypeScript 再写一遍。
- **后台返回两种结果**：成功带字段和报文流水；失败是 `{ ok: false, reason, lines }`，`reason` 能直接给用户看。
  调用错误（串口没连接、值不合法）才是抛错。
- **写设备之前先弹确认框**，写明写什么、分几步；读写的结果（字段和报文流水）放在结果对话框里——流水是等宽字
  （`styles.css` 的 `.traffic-hex`），现场排错时能原样抄下来。对话框用 `components/Dialog.tsx`
  （`pages/gw/shared.tsx` 的 `useDialogs`），才会跟着主题走。

## 要守住的约定

- **后台的标准输出只属于协议。**一行一条 JSON。业务代码里的 `print`、异常堆栈一律走标准错误
  （`backend_main.py` 已经把 `sys.stdout` 指到标准错误上）。
- **串口字节在主进程成帧，而且必须在攒批之前。**"静默 50 毫秒"要按字节刚读出来的时刻量。
  攒批之后批与批之间会隔 60 毫秒以上（Windows 上定时器有十几毫秒的粒度），那时再分帧会把一帧从中间切开。
- **终端的行不按宽度折行**，只在报文里的换行符处断开。这样每行的高度由内容决定，不用等浏览器排版就能算出来，
  所以可以只渲染看得见的那几十行，行数再多也不卡。改字号、行距时同步改 `SerialPage.tsx` 里的 `LINE_HEIGHT`。
- **界面读到的状态必须是快照。**交给界面的数据在两次通知之间不能变，否则"有哪些行"和"由行算出来的东西"
  会对不上。窗口被挡住或最小化时浏览器会节流定时器，两次通知之间会隔到一秒，这个问题那时就会露出来
  （`state/serialLog.ts` 每次通知给一份拷贝）。
- **界面的串口状态只认 `serial.state` 事件**，不要另外轮询：轮询结果和事件到达的先后没有保证，
  断开的瞬间可能被旧的轮询结果盖回"已连接"。
- **渲染时不要取当前时间当显示值。**串口连着时后台每秒推一次 `serial.state`，订阅了的页面每秒重画一次，
  渲染里写的 `Date.now()` 会让显示的东西自己动（2026-12-01 实时监控页的横轴没开始采样也在滚，见决策记录）。
  该动的（时钟）用定时器更新状态；不该动的（横轴的右端）记一个固定的时刻（`MonitorPage.tsx` 的 `anchor`）。
- **结束后台进程必须结束整棵进程树。**虚拟环境里的 `python.exe` 是个启动器，真正的 Python 是它的子进程；
  只杀启动器，真正的后台会留下来继续占着串口。正常退出走"关标准输入"，后台自己收尾。
- **页面注册表两边一致**：`pages/registry.ts` 和 `../src/page_registry.py` 的顺序、分组、名称要相同。
- **后台启动后自动清理过期数据，只在后台进程入口打开。**`api.build_methods(server)` 默认什么都不清；
  `backend_main.py` 传 `purge_on_start=3.0` 才会在启动 3 秒后按保留天数清一次。测试里调用方法表不要传这个参数，
  否则几秒后有一个线程在碰库，测试结束、路径还原之后它可能去动用户真实的库。
- **删文件、删记录之前先数一遍，把"会删什么"写进确认框。**清理串口日志、清理过期数据、按时间段清理都是先调一个只数不删的方法
  （`maintenance.scan_logs`、`history.expired_count`、`history.count_range`），确认了再删。
- **按时间段查、数、删，时间只经 `api.py` 的 `_time_range` 一个入口。**库里的时刻带毫秒，结束时间只写到秒时它补成那一秒的
  最后一毫秒（`.999`），不然这一秒里带毫秒的记录会漏在范围外。所有设备的按时间段清理必须给全起止时间
  （`history_db.delete_range_data` 里也拦着）：不给设备又不给时间段等于清空整库。
- **对话框里放着输入类控件（日期选择器这类内部自己记着状态的），关掉时要把内容卸掉**（`destroyOnHidden`）。
  只把组件里的状态重置回初值不够：`DeleteHistoryModal` 2026-12-01 因此在取消之后再打开时，新敲的时间段不生效。
- **和文字排在同一行的标签、徽标，要设 `overflow: hidden` 就同时设成块级。**行内块级的元素一旦 `overflow` 不是 `visible`，
  浏览器拿它的底边去对齐文字的基线，整个元素会偏高（侧边栏的状态标签 2026-12-02 因此高了 5 像素）。
- **诊断包不带 `config/model_config.json`**（里面有 API Key）。往诊断包里加东西时在 `maintenance.DIAG_CONFIG_FILES` 里加，别顺手把整个目录打进去。
- **API Key 不出后台。**后台交给界面的模型配置里没有 `api_key`，只有打码后的 `api_key_masked`（见 `service/model_config.py`）；
  编辑时密钥框留空就是不改。别为了"方便"把完整的密钥加进返回值，也别在界面的代码、日志、对话框里拼出它。
- **联网的调用放到工作线程里**（`server.start_job`，界面用 `lib/jobs.ts` 的 `runJob` 等），不要做成普通方法：普通调用 30 秒超时，
  而且会把后台处理其它请求的线程卡住。
- **`dist-electron/` 不入库**（`.gitignore` 里已经写了），也不要把它拷进任何会提交的目录：打出来的包里带着 `config/*.json`，
  其中的 `model_config.json` 含 API Key。要给别的机器，直接拷安装包或者便携 zip。
- **"数据目录放哪里"和"第一次运行铺配置"只在打包版里运行**（`src/main/index.ts` 的 `packagedRoot`、`seedConfig`），
  开发模式的端到端脚本测不到。改了这两段之后要重新 `npm run pack` 并跑 `e2e-pack.mjs`。
- **组件库的主题里，`colorPrimary`、`colorSuccess`、`colorWarning`、`colorError`、`colorInfo`、`colorLink`
  这六个是配色算法的输入**，最终值由算法推导（深色算法会把它们调暗）。要换成确定的值，像 `theme.ts` 里的
  `elementDark` 那样在算法之后覆盖。
- **验证脚本不许碰用户真实的 `config/` 和 `save/`。**要在界面上做增删改，用 `launch({ dataDir })` 起一个数据目录在
  临时目录里的真后台。脚本自己往历史库里放数据时，必须先 `paths.set_root(临时目录)`、再导入 `history_db`
  （它导入的时候就按数据目录算好了库文件的位置），写之前核对 `history_db.DB_PATH` 确实在临时目录里。
  2026-11-27 我把这两步的顺序写反过一次，测试用的报警进了用户真实的库（见决策记录）。
- **验证脚本会改到界面存在本机里的状态时（`localStorage`：趋势区的显示设置、点位卡收起没有、导航栏收起），进来先存、走时放回去、
  再读回核对。**测试窗口的本地存储和用户平时用的是同一份——`harness.mjs` 的 `launch()` 没有传 `--user-data-dir`
  （这个参数 Electron 是认的：2026-12-04 给它一个临时目录试过，存储就落在那个目录里；给 `launch()` 加上就能隔开，还没改）。
  `e2e-trend.mjs`、`shots-compare.mjs` 现在是先存、放回。
- **会响应鼠标的页面（实时监控的趋势区），测试窗口一起来就挪到屏幕外面**（`harness.mjs` 的 `parkWindow`）。真鼠标停在图上会带出准线
  和提示框、滚滚轮会缩放：2026-12-04 `e2e-trend.mjs` 因此失败过一次（窗口里的时间窗口被真实的滚轮放大到了上限）。
- **实时监控趋势区的显示设置和采样数据是两回事**：画法、显隐、分组、各图的纵轴设置只存本机（`vibe-hmi:trend:<设备id>`），
  不写回参数配置；设备量程（参数里的最小值、最大值）只在"固定量程"的表单里做参考。

## 开发调试开关

环境变量，只在开发模式下读，打包版不读：

| 变量 | 作用 |
| :--- | :--- |
| `VIBE_HMI_PYTHON` | 换一个 Python 可执行文件 |
| `VIBE_HMI_BACKEND_ARGS` | 换一组后台的启动参数（JSON 数组），例如用脚本起一个带模拟串口的后台 |
| `VIBE_HMI_DEVTOOLS=1` | 启动时打开开发者工具 |
| `VIBE_HMI_BACKEND_LOG=1` | 把后台的错误输出转到主进程的终端上 |

## 依赖

都来自 npm 官方源（`registry.npmjs.org`），版本由 `package-lock.json` 锁定。

界面的依赖在 `dependencies` 里，构建时打进界面的静态文件；主进程和预加载没有运行时依赖。

| 包 | 版本 | 许可证 | 用途 |
| :--- | :--- | :--- | :--- |
| antd | 6.7.2 | MIT | 组件库（按钮、表格、菜单、页签、卡片……）；主题走 `theme.ts`，和设计稿的令牌一致（深蓝主色、深浅两套） |
| @ant-design/icons | 6.3.4 | MIT | 组件库配套的图标（组件内部用；界面上自己的图标是下一行的 Lucide） |
| lucide-react | 1.86.0 | ISC | 界面上的图标（`components/icons.tsx` 按设计稿的名字导出），线宽 2 |
| dayjs | 1.11.23 | MIT | 日期时间的格式化和换算；组件库的中文日期格式要用的 locale 也靠它 |
| echarts | 6.1.0 | Apache-2.0 | 趋势图（Apache ECharts）：实时监控、历史数据的曲线。只打包用到的折线、坐标轴、提示框、图例 |
| react-markdown | 10.1.0 | MIT | AI 助手的回答按 Markdown 渲染（表格、列表、加粗、引用、代码）；默认不渲染原始 HTML |
| remark-gfm | 4.0.1 | MIT | 上一项的插件：表格、删除线、任务列表这些 GitHub 风格的写法 |

开发依赖：

| 包 | 版本 | 许可证 | 用途 |
| :--- | :--- | :--- | :--- |
| electron | 45.5.0 | MIT | 桌面外壳 |
| electron-builder | 26.18.0 | MIT | 打安装包（`npm run pack`）。它的依赖树里有 6 条中等级别的 npm 审计提示（minimatch 的拒绝服务），只在打包时用到、不随应用发布 |
| electron-vite | 6.0.0 | MIT | 主进程 / 预加载 / 界面的构建和开发服务器 |
| vite | 8.3.8 | MIT | 构建工具 |
| @vitejs/plugin-react | 6.3.0 | MIT | React 编译和热更新 |
| react / react-dom | 19.3.1 | MIT | 界面框架 |
| @tailwindcss/vite / tailwindcss | 4.3.5 | MIT | 样式 |
| typescript | 5.9.3 | Apache-2.0 | 类型检查 |
| @types/node / @types/react / @types/react-dom | 24.19.4 / 19.3.3 / 19.3.0 | MIT | 类型声明 |

界面还带着两个字体文件（`src/renderer/src/assets/fonts/`，随构建打进界面的静态文件）：

| 字体 | 许可证 | 用途 |
| :--- | :--- | :--- |
| Noto Sans SC（可变字重） | SIL OFL 1.1 | 正文，和设计稿一样；不依赖机器上装没装 |
| Roboto Mono（可变字重） | SIL OFL 1.1 | 终端、报文、十六进制、地址和密钥这一类等宽字 |

打包还用到 Python 这边的（装在 `vibe-hmi/.venv` 里）：

| 包 | 版本 | 许可证 | 用途 |
| :--- | :--- | :--- | :--- |
| PyInstaller | 6.21.0 | GPL-2.0（带引导程序例外） | 把后台打成不依赖 Python 环境的程序（`packaging/backend.spec`）。只在打包时用到 |

electron-builder 第一次打包要下载的 nsis、7zip 等工具，默认来自 GitHub 的 electron-builder-binaries 仓库，
这台机器连不上时用 npmmirror 的镜像（见"打包"一节）。

## 已知的代价

- 随包带的中文字体有 7.8 MB（Noto Sans SC 可变字重；Roboto Mono 只有 0.2 MB），安装包因此大了一圈。
- 趋势图是画在画布上的：刻度、曲线都读不到文字，脚本只能靠前后两张图比"动没动"；真鼠标划过曲线区会出现跟随的提示线，截图也会跟着变。
- 实时监控的趋势区每张图卡一个 ECharts 实例：每收一轮读数重画一遍（合到下一帧，点多的档位先由 ECharts 自带的 `lttb` 抽稀），
  曲线到 10 条、图卡到 10 张时一轮要重画 10 张图；每条曲线最多留 4000 个点。窗口被挡住时浏览器把定时器节流到一秒一次，重画也跟着慢。
- 趋势区"最多同时显示 10 条"：参数超过 10 个时排在后面的默认不显示；颜色按参数的序号取、超过 10 个接着循环，
  所以第 1 条和第 11 条的曲线颜色相同（同时显示这两条时分不清，历史数据页也是这样）。
- 换设备会停下采样（原来的行为，这次没改）：换完要点"开始采样"。

## 还没做的

- 打包方面还差的：没有签名（别的电脑上第一次运行有"Windows 已保护你的电脑"）；只在开发机上验证过，没有在别的电脑上装过、跑过；
  安装引导界面只有用户自己走过（2026-12-07，装到了 `D:\vibe-hmi`），脚本只跑过静默安装和卸载；连着真实设备的收发也只有用户验收时做过，
  脚本没有测过；**升级没有实测过**（装着旧版、直接运行新的安装包、看数据保不保留）——`e2e-upgrade.mjs` 写好了，但它要求这台机器上没装着，
  用户装着的时候跑不了；只出 64 位的包。
- AI 这两页都只对着本机的假模型服务验证过，没有用真实的模型、真实的密钥试过：
  真实的模型会不会按格式要求调用工具、智谱那种 Anthropic 形状的接口，端到端里都没有覆盖；
  读传感器这一类工具只走过"串口没连接"的出错路径，连着真实设备读成功的路径没有试过。
- 十二个页面都没有用鼠标键盘人工操作过，全是脚本驱动的（2026-12-01 起用户开始验收，按反馈改）；导出报警、导出历史、
  "打开数据目录""在资源管理器中显示"这些会弹系统对话框或资源管理器的地方脚本点不了，没有在界面上点过。
- 系统设置页的清理日志、按时间段清理只在临时目录里的假日志、假历史上试过，没有在用户真实的库上删过。
- 国网配置页没有在真实设备上用过（只在模拟串口上）：模拟设备回的是固定内容，真实设备的各种异常回包只在单元测试里测过。
  表计 ID 的算法界面（`GwConfigPage.tsx` 的 `encodeMeterId`，只用来实时显示）和后台（`gw.py`）各有一份，改协议时两边一起改。
- 历史数据页多条曲线还是画在一张图上：读数最大的一条比其余各条都大 10 倍以上时它单独用右纵轴，其余的共用左纵轴（都不到 10 倍时
  量程差得远也会被压扁）。实时监控的趋势区不受这条限制（按量级分成几张图）。
- 趋势区没有覆盖到的：真鼠标的双击和滚轮（脚本里用双击、滚轮事件代替）、拖动排序时图卡的样子、图卡多于两行时滚动条的样子。
- 串口页的其余功能：自动发送、发送历史、日志导出和自动保存、"全部显示 / 仅手动"开关。
- 用户自己挑壁纸图片；主题的保存位置（现在存在界面的本地存储里）。
- 这一版的外观全是脚本对照设计稿验证的，没有请用户看过；和设计稿不一样的地方列在 `design/DESIGN.md` 第 9 节，等用户定。

## 本机验证工具

`.debug/electron/`（不入库）里有一套端到端脚本：起真实的 Electron 窗口，通过调试协议读界面、点按钮、截图。
先 `npm run build`，脚本自己不构建。

- `node e2e.mjs all`：后台启动与关窗退出、后台被强杀后自动重启、界面被强杀后后台自己退出、
  窗口最小化期间终端保持一致、真实串口收发、大数据量涌入时的流畅度。用真实的数据目录，只读。
- `node e2e-v2.mjs`：导航栏收起 / 展开、重新加载后记住状态；对话框在主区里居中（收起、展开各量一次）、深浅主题下和页面同一套颜色；
  串口页扩展指令的添加、勾选、发送、删除、100 条上限；国网读取结果对话框的截图。
- `node e2e-pages.mjs all`：设备管理、参数配置、状态策略、报警记录四个页面的增删改，历史数据页的查询和删除，
  实时监控页的采样流程（用带模拟串口的后台；没开始采样时图区只有一句提示、采样时图卡在画、暂停之后时间窗口不动、换档位采样间隔跟着变、
  断开串口自动停、离开页面停采样；只跑这一段写 `node e2e-pages.mjs monitor`）。前两组的数据目录在临时目录里，并且直接读临时目录里的文件确认存盘了。
- `node e2e-trend.mjs`：实时监控趋势区的整套行为（47 项）——按量纲分成几张图、各图自己的量程；两张一行；悬浮时同一条准线、
  只有一个提示框；读数小幅起伏时纵轴不来回变；"曲线"下拉的勾选和 10 条上限；叠加、归一化；缩放、平移、双击、"回到最新"所有图一起动；
  从零开始、固定量程（含填错的提示）、自动量程开关；拖动排序；离开再回来、关掉重开之后设置还在；点位卡收起；离开页面画布销毁。
  用带模拟串口的后台（`SIM_TREND`）和临时数据目录，约 6 分钟。
- `node e2e-nan.mjs`：设备回 NaN 时界面照实显示（28 项）——点位卡写 NaN、状态行是"更新于 …"、没有"读取失败"；
  趋势区卡头写 NaN、全是 NaN 时图上没有线、开始回数后接着画、又回 NaN 时线在最后回数的那一点断开；提示框照实写；暂停后留着最后的读数；
  历史库里留着空值的行。用带模拟串口的后台：`sim_nan.txt` 里写着回 NaN 的寄存器地址，脚本中途删掉它（传感器启动了）再放回去。
  没覆盖到的：±Infinity 和归一化 / 叠加画法下的 NaN（只有单元测试验过）。
- `node e2e-gw.mjs`：国网配置页五块内容的读和写、自动采集、离开页面后停下，以及深浅主题下对话框和页面的颜色一致
  （用带模拟串口的后台，模拟端口 `SIM_ECHO` 会应答国网协议）。
- `node e2e-settings.mjs`：系统设置页的保存保留天数、清理过期数据、按时间段清理（对话框里选时间、实时预览、二次确认，
  时间段里的删了、外面的留着）、清理日志、导出诊断（真后台 + 临时数据目录，
  数据由同目录的 `seed_settings.py` 放好，跑完直接读临时目录里的文件核对）。
- `node e2e-models.mjs`：模型配置页的新增、编辑、删除、测试连接（真后台 + 临时数据目录，`seed_models.py` 放的是假密钥；
  "测试连接"对着同目录 `fake_llm.py` 起的本机假模型服务做，不碰真实的服务商和真实的密钥）。
- `node e2e-assistant.mjs`：AI 助手页的对话——直接回答（Markdown）、工具调用成功和出错、回答期间不能再发、模型出错、
  离开再回来、界面重新加载后读回历史、清空、没有启用的模型（同样对着本机的假模型服务）。
- `node e2e-pack.mjs`：验证打出来的程序（先跑过 `npm run pack`）。把真正的便携 zip 解压到临时目录运行，再运行 `win-unpacked` 里的程序
  （安装模式）；都带临时的 `--user-data-dir`，不碰真实的用户数据目录（2026-12-04 核对过：跑完 `%APPDATA%\vibe-hmi\data` 没有被建出来）。
- `node e2e-installer.mjs`：验证安装程序本身——静默装到临时目录、启动一次、静默卸载，核对卸载项和快捷方式清理干净。
  会在桌面和开始菜单短暂出现一个快捷方式。**用户自己装着安装版时不能跑**（2026-12-07 起脚本开头会检查"程序和功能"里的卸载项和
  两个快捷方式，发现有就直接退出、什么都不动）：它装了又卸，而安装包分不出装着的那一份是谁装的，会把用户装的程序弄没。
  `node check-installed.mjs` 只读地看一眼装没装、程序在不在运行。
- `node e2e-ports.mjs`：点开顶栏的串口下拉框会重新扫描串口。用模拟串口 `SIM_HOTPLUG`（数据目录里有 `sim_hotplug.txt` 才出现）
  模拟插上、拔掉，在两次点开之间放上、删掉这个文件。
- `fake_backend.py`：带模拟串口的后台（`launch({ fake: true })` 用 `VIBE_HMI_BACKEND_ARGS` 指到它，除了串口其余都是真实的后台代码）。
  模拟端口按名字选行为：`SIM_ECHO`（Modbus 一律回 12.5，国网协议能读能写）、`SIM_TREND`（每个参数按寄存器地址回各自的读数，
  随时间小幅起伏）、`SIM_FLOOD`（不停地报数据）、`SIM_HOTPLUG`（`sim_hotplug.txt` 存在才出现，模拟插拔）。
  和设计稿对照截图用的那个端口（`sim_design.txt` 里写着名字，比如 COM47）回设计稿里的读数，`sim_wave.txt` 存在时围着设计稿的值起伏。
  `sim_nan.txt` 里写着寄存器地址（一行一个）的参数回 NaN，每次读请求都重新看这个文件（传感器没启动的设备就这样回）。
- 交付（用户要打包时）用的几个脚本：`run-delivery.sh`（依次跑端到端，有一套失败就停、退出码 1）、`run-pack.sh`（`npm run pack` → `e2e-pack.mjs`）、
  `check-user-data.sh before` 和 `check-user-data.sh`（跑打包验证的前后比对用户真实的 `%APPDATA%\vibe-hmi\data`：只列文件名、大小、修改时间，
  不读内容，证明验证没碰它）、`check-pack-backend.py`（从打好的后台程序里取出一个模块，看某次改动在不在包里——PyInstaller 把字节码压在程序里，
  外面 grep 不到）。包里的界面靠文件名里的内容哈希核对：`app.asar` 里 `out/renderer/assets/index-<哈希>.js` 的名字和端到端验证过的
  那次构建（`npm run build` 的输出）一样，就是同一份。`e2e-pages.mjs` 的 monitor 那一段 2026-12-07 起也把测试窗口挪到屏幕外
  （那一段的图和按钮会响应鼠标；真鼠标动到窗口上，回归失败过一次）。

`.debug/design/`（不入库）里是和设计稿逐像素对照的脚本（`cmp-all.sh` 截图加比对、`cmptable.py` 汇总、`pair.py` 叠图、`rows.py` / `textrows.py` / `line.py`
量色块和文字的位置，用法见 `design/DESIGN.md` 第 12 节），`verify-antd-tokens.mjs` 把 `design/antd-tokens.json` 和运行中的应用逐项比对。
截图由 `.debug/electron/shots-compare.mjs` 用设计稿里的示例数据（`seed_design.py`，模拟串口叫 COM47）截，不碰真实的串口、配置和库；
测试窗口被挪到屏幕外面（`harness.mjs` 的 `parkWindow`），真鼠标停不到上面，截图不带悬停的底色。
