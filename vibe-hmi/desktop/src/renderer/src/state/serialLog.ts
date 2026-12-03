/**
 * 串口页的日志：原始报文、诊断信息，以及把一行显示成什么样子。
 *
 * 对应旧界面 serial_page.py 里的日志部分。行数据放在模块级的状态里，
 * 攒一小段时间再通知界面，收发密集时不会一行触发一次重绘。
 */
import { on } from '../lib/hmi'
import { createStore } from '../lib/store'

export type Direction = 'tx' | 'rx' | 'info' | 'warn'
export type LogTab = 'raw' | 'diagnostic' | 'stats'
export type DisplayMode = 'ascii' | 'hex'

export interface LogLine {
  id: number
  direction: Direction
  /** TX / RX / WARN / INFO / TIMEOUT / CRC */
  label: string
  /** 报文行存 HEX 串（"01 03 …"），其余是文字 */
  content: string
  /** 行产生的时间 YYYY-MM-DD HH:MM:SS.mmm */
  at: string
  /**
   * 按 ASCII 显示时占几行：文字帧里的 \r\n、\r、\n 各处断开一行（其余的帧和 HEX 显示恒为 1 行）。
   * 终端靠它在渲染之前就知道每一行的高度，所以只渲染看得见的行
   */
  asciiLines: number
}

/** 每个页签最多留多少行；更早的丢掉（完整版的导出、自动保存在页面迁移时做） */
const MAX_LINES = { raw: 5000, diagnostic: 2000 }
/** 攒多久把新行通知给界面 */
const PUBLISH_MS = 80

/**
 * 日志的行。raw 和 diagnostic 是内部在改的数组；每次通知界面时给一份拷贝（快照）。
 *
 * 不能把内部数组直接交给界面：界面拿到的东西在两次通知之间必须不变，
 * 这样"有哪些行"和"由行算出来的位置表"才永远对得上。窗口被别的窗口挡住时浏览器会节流定时器，
 * 两次通知之间会隔到一秒，这期间界面只要因为别的原因重绘一次，就会读到新行却还按旧的位置表排版。
 */
const raw: LogLine[] = []
const diagnostic: LogLine[] = []
const EMPTY: LogLine[] = []

export const serialLog = createStore<{ raw: LogLine[]; diagnostic: LogLine[] }>({ raw: EMPTY, diagnostic: EMPTY })

let nextId = 1
let publishTimer: number | null = null
let started = false

/** 把当前的行作为一份快照交给界面 */
function publish(): void {
  if (publishTimer !== null) {
    window.clearTimeout(publishTimer)
    publishTimer = null
  }
  serialLog.set({ raw: raw.slice(), diagnostic: diagnostic.slice() })
}

/** 过一小段时间再通知界面；期间新来的行合并成一次 */
function schedulePublish(): void {
  publishTimer ??= window.setTimeout(publish, PUBLISH_MS)
}

/** Unix 时间戳（毫秒）→ YYYY-MM-DD HH:MM:SS.mmm */
export function formatTime(epochMs: number): string {
  const time = new Date(epochMs)
  const pad = (value: number, width = 2): string => String(value).padStart(width, '0')
  return (
    `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())} ` +
    `${pad(time.getHours())}:${pad(time.getMinutes())}:${pad(time.getSeconds())}.${pad(time.getMilliseconds(), 3)}`
  )
}

function append(
  tab: keyof typeof MAX_LINES,
  direction: Direction,
  label: string,
  content: string,
  at: number = Date.now()
): void {
  const lines = tab === 'raw' ? raw : diagnostic
  const line: LogLine = { id: nextId++, direction, label, content, at: formatTime(at), asciiLines: 1 }
  if (isFrame(line)) line.asciiLines = frameToTextLines(content).length
  lines.push(line)
  if (lines.length > MAX_LINES[tab]) lines.splice(0, lines.length - MAX_LINES[tab])
  schedulePublish()
}

/** 订阅后台事件；界面加载时调用一次 */
export function startSerialLog(): void {
  if (started) return
  started = true
  // 收到的字节已经由主进程按"静默 50 毫秒"分好了帧，at 是这一帧第一段字节到达的时间
  on('serial.frame', ({ hex, at }) => append('raw', 'rx', 'RX', hex, at))
  on('log.line', ({ direction, label, content }) => {
    // 协议层的诊断信息（超时、校验失败）只进诊断日志，不混进原始报文
    const isDiagnostic = (direction === 'tx' || direction === 'rx') && ['CRC', 'TIMEOUT', 'WARN'].includes(label)
    if (isDiagnostic) append('diagnostic', direction, label, `${label}: ${content}`)
    else append('raw', direction, label, content)
  })
  // 窗口被挡住或最小化时浏览器会节流定时器；重新露出来时立刻把攒下的行发出去
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && publishTimer !== null) publish()
  })
}

export function appendSerialLine(direction: Direction, label: string, content: string): void {
  append('raw', direction, label, content)
}

export function clearSerialLog(tab: LogTab): void {
  if (tab === 'raw') raw.length = 0
  if (tab === 'diagnostic') diagnostic.length = 0
  publish()
}

/** 解析 HEX 文本（空格可有可无）→ 字节；非法返回 null */
export function parseHex(text: string): number[] | null {
  const cleaned = text.replace(/[\s,]/g, '')
  if (cleaned.length === 0 || cleaned.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(cleaned)) return null
  return cleaned.match(/.{2}/g)!.map((pair) => parseInt(pair, 16))
}

/** 文本按 ASCII 转成字节；超出 ASCII 的字符换成 ?（和旧界面一致） */
export function asciiToBytes(text: string): number[] {
  return Array.from(text, (char) => {
    const code = char.charCodeAt(0)
    return code < 127 ? code : 0x3f
  })
}

export function toHex(bytes: number[]): string {
  return bytes.map((value) => value.toString(16).padStart(2, '0')).join(' ').toUpperCase()
}

/** 行结束符：显示的文字 → 实际的字节 */
export const LINE_ENDINGS: Record<string, number[]> = {
  无: [],
  '\\r': [0x0d],
  '\\n': [0x0a],
  '\\r\\n': [0x0d, 0x0a]
}

/**
 * HEX 帧 → 一串字节。不是合法的 HEX 帧时返回 null
 */
function frameBytes(hex: string): Uint8Array | null {
  const bytes = parseHex(hex)
  return bytes ? Uint8Array.from(bytes) : null
}

/** 这一帧按 GBK 解出来的文字；解不开（出现乱码字符）返回 null */
function decodeText(bytes: Uint8Array): string | null {
  let text: string
  try {
    text = new TextDecoder('gbk').decode(bytes)
  } catch {
    return null
  }
  // 解错的字节会变成 U+FFFD；控制字符（除了制表和换行）也说明它不是文字
  return text.includes('\uFFFD') || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text) ? null : text
}

/**
 * 这一帧是不是文字（设备按 GBK 发的一行读数之类）。是就按文字显示，不是（Modbus 那样的二进制帧）就按 HEX 显示——
 * 设计稿里选着 ASCII 时也是这样：文字帧显示文字，二进制帧显示 HEX，不会出现一串"·?·A"。
 * 2026-11-27 旧设计稿时的做法是把非打印字节画成"."，2026-12-02 的新设计稿不再这样。
 */
export function isTextFrame(hex: string): boolean {
  const bytes = frameBytes(hex)
  return bytes !== null && decodeText(bytes) !== null
}

/**
 * 文字帧 → 显示的几行：\r\n、单独的 \r、单独的 \n 处各断一行。
 * 帧尾的换行照常留成空行：帧与帧之间隔开一截空白，一眼能分清哪几行是同一帧（用户 2026-11-27 审设计稿时选的）。
 * 不是文字帧时原样返回（HEX 串一行）。
 */
export function frameToTextLines(hex: string): string[] {
  const bytes = frameBytes(hex)
  const text = bytes ? decodeText(bytes) : null
  if (text === null) return [hex]
  const lines = ['']
  let previousWasCr = false
  for (const char of text) {
    if (char === '\r') {
      lines.push('')
      previousWasCr = true
    } else if (char === '\n') {
      if (!previousWasCr) lines.push('') // \r\n 算一个换行
      previousWasCr = false
    } else {
      previousWasCr = false
      lines[lines.length - 1] += char
    }
  }
  return lines
}

/** 一行是不是报文（HEX 帧）；只有报文行按 HEX/ASCII 切换显示，并按方向着色 */
export function isFrame(line: LogLine): boolean {
  return (line.direction === 'tx' || line.direction === 'rx') && (line.label === 'TX' || line.label === 'RX')
}
