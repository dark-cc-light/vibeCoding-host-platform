import { memo, useLayoutEffect, useMemo, useRef, useState, type UIEvent } from 'react'
import { Button, Card, Checkbox, Input, Popover, Segmented, Select, Tabs, theme } from 'antd'
import type { TabsProps } from 'antd'
import { ArrowUp, Bookmark, Eraser, Inbox, Plug } from '../components/icons'
import { api } from '../api'
import { errorText } from '../lib/hmi'
import { formatBytes } from '../lib/format'
import { useStore } from '../lib/store'
import { serialState } from '../state/serial'
import { describeFormat, serialSettings } from '../state/serialSettings'
import {
  appendSerialLine,
  asciiToBytes,
  clearSerialLog,
  frameToTextLines,
  isFrame,
  LINE_ENDINGS,
  parseHex,
  serialLog,
  toHex,
  type Direction,
  type DisplayMode,
  type LogLine,
  type LogTab
} from '../state/serialLog'
import { ExtCommands } from '../components/ExtCommands'
import { EmptyHint, Kpi, PageHeader } from '../components/ui'

/**
 * 串口连接页：一整块日志区（撑满）+ 发送栏。
 *
 * 内容的档次：
 *   一级  日志区里的收发报文（来这一页就是为了看数据）
 *   二级  发送栏
 *   三级  页签（原始日志 / 诊断日志 / 通信统计）、时间戳、ASCII/HEX、扩展指令、清空
 * 主操作是"发送"，而且只在连上以后才是：没连上时全屏的主操作是顶栏的"连接"。
 *
 * 日志区的行不按宽度折行，只在报文里的换行符处断开，所以行高由内容决定，
 * 渲染前就能算出来，只渲染看得见的那几十行。改字号、行距时同步改 LINE_HEIGHT（和 styles.css 的 .terminal）。
 * 每一行是：时间、方向标签（TX 蓝 / RX 绿 / WARN 红，40 宽的一列）、正文；正文一律正文色。
 *
 * 扩展指令（串口页的新功能）：把常用的自定义指令存在本机，每条前面的复选框决定按 HEX 还是 ASCII 发，点"发送"就发出去。
 */
const LINE_HEIGHT = 20 // .term-piece：12 像素、行高 18，行与行之间 2
/** 可视区上下各多渲染这么多像素的内容，滚动时不至于露出空白 */
const OVERSCAN_PX = 400

type ViewTab = Exclude<LogTab, 'stats'>
type SendFormat = 'HEX' | 'ASCII'
type Ending = keyof typeof LINE_ENDINGS

/**
 * 发一帧：format 决定怎么把文字变成字节，ending 是加在末尾的行结束符。
 * 发出去的帧由界面自己记一行 TX（后台只在收到数据时推事件）
 */
async function sendFrame(content: string, format: SendFormat, ending: Ending): Promise<void> {
  if (!content.trim()) return
  if (!(serialState.get()?.connected ?? false)) {
    appendSerialLine('warn', 'WARN', '串口未连接，无法发送')
    return
  }
  const body = format === 'HEX' ? parseHex(content) : asciiToBytes(content)
  if (body === null) {
    appendSerialLine('warn', 'WARN', 'HEX 格式非法，请输入如 01 03 00 00')
    return
  }
  const hex = toHex([...body, ...LINE_ENDINGS[ending]])
  try {
    await api.serial.send(hex)
    appendSerialLine('tx', 'TX', hex)
  } catch (error) {
    appendSerialLine('warn', 'WARN', `发送失败：${errorText(error)}`)
  }
}

export function SerialPage() {
  const [tab, setTab] = useState<LogTab>('raw')
  const [showTimestamp, setShowTimestamp] = useState(true)
  const [display, setDisplay] = useState<DisplayMode>('ascii') // 和旧界面一样默认 ASCII
  const [extOpen, setExtOpen] = useState(false)
  const serial = useStore(serialState)
  const settings = useStore(serialSettings)
  const connected = serial?.connected ?? false

  const items: TabsProps['items'] = [
    {
      key: 'raw',
      label: '串口原始日志',
      children: (
        <Terminal
          tab="raw"
          showTimestamp={showTimestamp}
          display={display}
          connected={connected}
          emptyHint={!connected ? '串口未连接：在右上角连接串口后就能收发' : '还没有收到数据'}
        />
      )
    },
    {
      key: 'diagnostic',
      label: '诊断日志',
      children: (
        <Terminal
          tab="diagnostic"
          showTimestamp={showTimestamp}
          display={display}
          connected={connected}
          emptyHint={!connected ? '串口未连接：在右上角连接串口后就能收发' : '还没有诊断信息'}
        />
      )
    },
    { key: 'stats', label: '通信统计', children: <StatsPanel /> }
  ]

  return (
    <div className="page page-fill h-full">
      <PageHeader
        title="串口连接"
        subtitle={connected ? `${serial?.port ?? ''} · ${settings.baud} · ${describeFormat(settings)}` : '串口未连接：在右上角选择串口并连接'}
      />
      {/* 一张没有卡头的卡片（设计稿：上 16、左右 20、下 20，工具行、日志区、发送栏之间各隔 12） */}
      <Card
        className="flex min-h-0 flex-1 flex-col"
        styles={{ body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', rowGap: 12, padding: '16px 20px 20px' } }}
      >
        <Tabs
          className="fill-tabs tabs-segmented"
          activeKey={tab}
          onChange={(key) => setTab(key as LogTab)}
          // 只挂载当前页签：没显示的终端不必跟着日志一起重算
          destroyOnHidden
          items={items}
          // 右边这一组每个页签都在（设计稿）；在"通信统计"页签上点"清空"没有可清的，等于没点
          tabBarExtraContent={
            <div className="flex items-center gap-3">
              <Checkbox checked={showTimestamp} onChange={(event) => setShowTimestamp(event.target.checked)}>
                时间戳
              </Checkbox>
              <Segmented
                value={display}
                onChange={(value) => setDisplay(value as DisplayMode)}
                options={[
                  { label: 'ASCII', value: 'ascii' },
                  { label: 'HEX', value: 'hex' }
                ]}
              />
              <Popover
                open={extOpen}
                onOpenChange={setExtOpen}
                trigger="click"
                  // 面板 480 宽、里面 16（设计稿）；右缘和卡片内容区的右边对齐（按钮离那里还有"清空"按钮那么远，所以往右挪 80）
                  placement="bottomRight"
                  arrow={false}
                  align={{ offset: [80, 8] }}
                  styles={{ root: { width: 480 }, container: { padding: 16 } }}
                content={<ExtCommands connected={connected} onSend={(text, hex) => void sendFrame(text, hex ? 'HEX' : 'ASCII', '无')} onClose={() => setExtOpen(false)} />}
              >
                {/* 打开时是浅蓝底蓝字，和别处"当前选中的"一个样子 */}
                <Button
                  size="small"
                  icon={<Bookmark />}
                  style={extOpen ? { background: 'var(--color-primary-soft)', color: 'var(--color-primary)', borderColor: 'transparent' } : undefined}
                >
                  扩展指令
                </Button>
              </Popover>
              <Button size="small" type="text" icon={<Eraser />} onClick={() => clearSerialLog(tab)}>
                清空
              </Button>
            </div>
          }
        />
        <SendBar />
      </Card>
    </div>
  )
}

type Tones = Record<Direction, string>

function Terminal({
  tab,
  showTimestamp,
  display,
  connected,
  emptyHint
}: {
  tab: ViewTab
  showTimestamp: boolean
  display: DisplayMode
  connected: boolean
  /** 一行都没有时在中间显示的一句话 */
  emptyHint: string
}) {
  const { token } = theme.useToken()
  const log = useStore(serialLog)
  const lines = log[tab]
  const view = useRef<HTMLDivElement>(null)
  /** 可视区：top 是滚动位置，height 是可视高度；atBottom 为 true 表示正贴着底部（新来了行继续贴底） */
  const [viewport, setViewport] = useState({ top: 0, height: 0, atBottom: true })

  // 行首的方向标签：发蓝、收绿、警告红、提示灰。正文一律是正文色（设计稿：颜色只给标签）
  const tones = useMemo<Tones>(
    () => ({
      tx: 'var(--color-tx)',
      rx: 'var(--color-rx)',
      warn: token.colorErrorText,
      info: 'var(--color-fg-secondary)'
    }),
    [token.colorErrorText]
  )

  // 每一行顶部所在的高度，最后一项是总高度。
  // 依赖的是日志的快照对象（每次通知界面它都是一个新对象，两次通知之间不变），所以它和 lines 永远对得上
  const tops = useMemo(() => {
    const current = log[tab]
    const result = new Array<number>(current.length + 1)
    let top = 0
    for (const [index, line] of current.entries()) {
      result[index] = top
      top += (isFrame(line) && display === 'ascii' ? line.asciiLines : 1) * LINE_HEIGHT
    }
    result[current.length] = top
    return result
  }, [log, tab, display])
  const total = tops[lines.length]

  // 可视区的高度跟着容器走
  useLayoutEffect(() => {
    const element = view.current
    if (!element) return
    const update = (): void => setViewport((state) => ({ ...state, height: element.clientHeight }))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // 贴着底部时来了新行就继续贴底。只依赖总高度：切换时间戳、显示方式时不至于把滚动位置拉走
  useLayoutEffect(() => {
    const element = view.current
    if (element && viewport.atBottom) element.scrollTop = total
  }, [total, viewport.atBottom])

  function onScroll(event: UIEvent<HTMLDivElement>): void {
    const element = event.currentTarget
    setViewport({
      top: element.scrollTop,
      height: element.clientHeight,
      atBottom: element.scrollTop + element.clientHeight >= total - 4
    })
  }

  // 贴着底部时，可视区的位置直接由内容总高度算出来，不等滚动事件：
  // 窗口被别的窗口完全挡住时浏览器不派发滚动事件，但内容还在长，这时也得跟着走
  const visibleTop = viewport.atBottom ? Math.max(0, total - viewport.height) : viewport.top
  const first = lineAt(tops, visibleTop - OVERSCAN_PX)
  const last = lineAt(tops, visibleTop + viewport.height + OVERSCAN_PX)

  return (
    <div
      ref={view}
      onScroll={onScroll}
      data-testid="terminal"
      // 给验证脚本读的内部状态：一共多少行、渲染了第几到第几行、贴底状态、可视区
      data-lines={lines.length}
      data-window={`${first}-${last}`}
      data-at-bottom={viewport.atBottom}
      data-viewport={`${Math.round(viewport.top)}+${viewport.height}`}
      data-total={total}
      className={`terminal${lines.length === 0 && !connected ? ' is-blank' : ''}`}
    >
      {lines.length === 0 && (
        <div className="pointer-events-none absolute inset-0" data-testid="terminal-empty">
          <EmptyHint icon={<Plug size={28} />}>{emptyHint}</EmptyHint>
        </div>
      )}
      <div style={{ position: 'relative', height: total }}>
        {lines.slice(first, last + 1).map((line, offset) => (
          <Row
            key={line.id}
            line={line}
            top={tops[first + offset]}
            showTimestamp={showTimestamp}
            display={display}
            tones={tones}
          />
        ))}
      </div>
    </div>
  )
}

/** 高度 position 落在第几行里（tops 是递增的，二分查找） */
function lineAt(tops: number[], position: number): number {
  let low = 0
  let high = tops.length - 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (tops[middle] <= position) low = middle + 1
    else high = middle
  }
  return Math.max(0, low - 1)
}

// memo：只渲染新出现的行。已有的行内容不变，不必每次新行到来时重新转换 HEX、重新渲染
const Row = memo(function Row({
  line,
  top,
  showTimestamp,
  display,
  tones
}: {
  line: LogLine
  /** 这一行顶部的高度 */
  top: number
  showTimestamp: boolean
  display: DisplayMode
  tones: Tones
}) {
  const frame = isFrame(line)
  // 只有报文行的内容才是 HEX 帧，才按 HEX / ASCII 切换（ASCII 时文字帧显示文字、二进制帧还是 HEX）；诊断行是文字
  const pieces = useMemo(
    () => (frame && display === 'ascii' ? frameToTextLines(line.content) : [line.content]),
    [frame, display, line.content]
  )
  return (
    // 外面那层已经在日志区的内边距里面，所以贴着它的左右边
    <div style={{ position: 'absolute', top, left: 0, right: 0, height: pieces.length * LINE_HEIGHT }}>
      {pieces.map((piece, index) => (
        // 不折行：长行横向滚动，和旧界面的终端一致
        <div key={index} className="term-piece">
          {index === 0 && showTimestamp && (
            // 只显示时刻（和设计稿一样；正文里本来就带着日期），鼠标停上去能看到完整的日期时间
            <span className="term-time" title={line.at}>
              {line.at.slice(11)}
            </span>
          )}
          {index === 0 && (
            <span className="term-dir" style={{ color: tones[line.direction] }}>
              {line.label}
            </span>
          )}
          <span className="term-text">{piece}</span>
        </div>
      ))}
    </div>
  )
})

/** 通信统计：本次连接的收发统计，四个数字 + 一行说明 */
function StatsPanel() {
  const stats = useStore(serialState)?.stats
  if (!stats) return <EmptyHint icon={<Inbox size={28} />}>还没有连接过串口</EmptyHint>

  const frames = stats.tx_frames ?? 0
  const failures = stats.tx_failures ?? 0
  const loss = frames > 0 ? ((failures / frames) * 100).toFixed(1) : '0'
  const count = (value: number): string => value.toLocaleString('en-US')

  return (
    // 四个数字和下面的说明之间 12（和卡片里别的地方一样）
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-4 items-start gap-4">
        <Kpi label="发送" value={formatBytes(stats.tx_bytes)} sub={`${count(frames)} 帧`} />
        <Kpi label="接收" value={formatBytes(stats.rx_bytes)} sub={`${count(stats.rx_frames)} 帧`} />
        {/* 没丢包数字是绿的，丢了是琥珀色的 */}
        <Kpi label="丢包" value={count(failures)} unit="次" sub={`${loss}%`} tone={failures > 0 ? 'warn' : 'ok'} />
        <Kpi label="CRC 错误" value={count(stats.crc_errors)} unit="次" sub="校验失败的帧" />
      </div>
      <div className="panel flex items-center gap-3" data-testid="serial-stats">
        <span className="w-24 shrink-0 text-fg-secondary">丢包率</span>
        <span>本次连接里失败的请求 / 总请求，新建连接时清零</span>
      </div>
    </div>
  )
}

function SendBar() {
  const connected = useStore(serialState)?.connected ?? false
  const [text, setText] = useState('')
  const [format, setFormat] = useState<SendFormat>('HEX')
  const [ending, setEnding] = useState<Ending>('无')

  return (
    <div className="flex shrink-0 items-center gap-2">
      <Input
        aria-label="发送内容"
        className="flex-1"
        style={{ fontFamily: 'var(--font-mono)' }}
        value={text}
        placeholder="输入发送内容，如 01 03 00 00 00 01（回车发送）"
        onChange={(event) => setText(event.target.value)}
        onPressEnter={() => void sendFrame(text, format, ending)}
      />
      <Select
        aria-label="发送格式"
        style={{ width: 96 }}
        value={format}
        onChange={setFormat}
        options={[
          { value: 'HEX', label: 'HEX' },
          { value: 'ASCII', label: 'ASCII' }
        ]}
        popupMatchSelectWidth={false}
      />
      <Select
        aria-label="行结束符"
        style={{ width: 96 }}
        value={ending}
        onChange={setEnding}
        options={(Object.keys(LINE_ENDINGS) as Ending[]).map((name) => ({
          value: name,
          label: name
        }))}
        popupMatchSelectWidth={false}
      />
      <Button type="primary" icon={<ArrowUp />} disabled={!connected} onClick={() => void sendFrame(text, format, ending)}>
        发送
      </Button>
    </div>
  )
}
