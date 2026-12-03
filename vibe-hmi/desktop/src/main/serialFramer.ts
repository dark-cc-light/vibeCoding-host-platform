/**
 * 把串口上陆续到达的字节切成"帧"（串口原始日志里的一行）。
 *
 * 规则和旧界面的串口页一致：一段数据之后 50 毫秒内没有后续就算一帧——设备常把一帧拆成几次发回来。
 * 另加两个兜底（旧界面没有）：数据连续不断时"静默"永远等不到，所以最多攒 1 秒或 4096 字节就先切开，
 * 否则终端会一直不出字。
 *
 * "静默"按每段字节的到达时刻来量，时刻取自它们刚从后台读出来的那一刻（最接近在线缆上到达的时间）。
 * 不能等事件转发到界面之后再量：攒批发送时批与批之间会隔 60 毫秒以上，那样一帧会被从中间切开。
 */
const SILENCE_MS = 50
const MAX_WAIT_MS = 1000
const MAX_BYTES = 4096

export interface SerialFrame {
  /** 这一帧的全部字节，每个字节之间一个空格："01 03 00 …"（和手动发送的帧同一个写法） */
  hex: string
  /** 这一帧第一段字节到达的时间（Unix 时间戳，毫秒） */
  at: number
}

export class SerialFramer {
  /** 攒着的字节：每段是一个不带空格的 HEX 串 */
  private parts: string[] = []
  private bytes = 0
  private startedAt = 0
  private lastAt = 0
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly emit: (frame: SerialFrame) => void) {}

  /**
   * 收到一段字节。
   * @param hex 这一段的字节，不带空格的 HEX 串
   * @param at 这一段到达的时刻（performance.now() 的刻度）
   */
  push(hex: string, at: number): void {
    const silence = at - this.lastAt
    const held = at - this.startedAt
    if (this.parts.length && (silence >= SILENCE_MS || held >= MAX_WAIT_MS || this.bytes >= MAX_BYTES)) {
      this.flush()
    }
    if (!this.parts.length) this.startedAt = at
    this.lastAt = at
    this.parts.push(hex)
    this.bytes += hex.length / 2
    // 到现在还没有下一段的话，再等够静默时间就把这一帧发出去
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), Math.max(0, SILENCE_MS - (performance.now() - at)))
  }

  /** 把攒着的字节作为一帧发出去（没有就不发） */
  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (!this.parts.length) return
    const frame: SerialFrame = { hex: this.parts.join('').replace(/(..)/g, '$1 ').trim(), at: this.epoch }
    this.parts = []
    this.bytes = 0
    this.emit(frame)
  }

  /** 这一帧第一段字节到达的时刻，换成 Unix 时间戳 */
  private get epoch(): number {
    return Date.now() - Math.round(performance.now() - this.startedAt)
  }
}
