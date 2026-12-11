/**
 * 界面（渲染进程）和 Python 后台共用的类型。
 *
 * 主进程、预加载、渲染进程都 import 这里的类型；本文件只有类型，编译后不产生运行时代码。
 * 后台一侧的对应定义在 vibe-hmi/src/service/（rpc.py 通信层、api.py 方法表）。
 */

/** 后台进程的状态 */
export type BackendStatus =
  /** 正在拉起后台进程 */
  | 'starting'
  /** 后台可用 */
  | 'ready'
  /** 后台意外退出，正在重启 */
  | 'restarting'
  /** 应用退出，后台已停 */
  | 'stopped'
  /** 起不来（或反复崩溃），需要人处理 */
  | 'failed'

export interface BackendStatusInfo {
  status: BackendStatus
  /** 起不来或意外退出时的原因 */
  message?: string
  /** 后台最近的错误输出，排查"起不来"时显示给用户 */
  log?: string[]
}

/** 调用失败：code 是 rpc 错误码（负数，见 rpc.py），或传输层的原因 */
export interface CallFailure {
  code: number | 'not-running' | 'timeout' | 'write' | 'exited'
  message: string
}

export type CallResult<T> = { ok: true; result: T } | { ok: false; error: CallFailure }

/** 保存文件对话框里的文件类型过滤（名字 + 扩展名，不带点） */
export interface FileFilter {
  name: string
  extensions: string[]
}

/** "把文字存成文件"的结果：用户取消时 canceled 为 true，否则带着存到的路径 */
export type SaveFileResult = { canceled: true } | { canceled: false; path: string }

/** 后台推给界面的事件（一行一条，字段名和后台保持一致） */
export interface BackendEvents {
  /** 串口连接状态变化：连上、断开；stats 是本次连接的收发统计 */
  'serial.state': { connected: boolean; port: string; stats: SerialStats }
  /**
   * 串口上收到的一帧：一段字节之后 50 毫秒内没有后续就算一帧。hex 是 "01 03 …"，
   * at 是这一帧第一段字节到达的时间（Unix 时间戳，毫秒）。
   * 协议层请求-应答收到的帧不在这里，走 log.line
   */
  'serial.frame': { hex: string; at: number }
  /**
   * 一轮轮询结束：values 的键是参数名，读失败的 value 为 null；
   * 读到了、但设备回的不是有限数（传感器没启动时回 NaN）的 value 是文字 "NaN"（见 SpecialValue），ok 仍是 true
   */
  'poll.tick': { device_id: string; /** 这一轮读完的时刻（Unix 时间戳，毫秒） */ at: number; values: Record<string, ParamValue> }
  /** 轮询自己停了（例如串口断开） */
  'poll.stopped': { reason: string }
  /** 后台启动后按保留天数自动清理了过期的采样和报警（真的删了东西才发） */
  'history.purged': { days: number; samples: number; alarms: number }
  /**
   * AI 助手正在调用工具（读传感器、查报警……）。running 是开始执行，done / error 是结果，
   * summary 是交给模型看的文字，界面上原样显示
   */
  'ai.tool': { name: string; args: Record<string, unknown>; status: 'running' | 'done' | 'error'; summary?: string }
  /** 协议层收发日志：TX / RX 是 HEX 帧，TIMEOUT / CRC / WARN 是诊断信息 */
  'log.line': { direction: 'tx' | 'rx'; label: string; content: string }
  /** 耗时任务结束（后台用 start_job 发起的） */
  'job.done': { job_id: number; ok: boolean; result?: unknown; error?: string; tag: string }
}

export type BackendEventName = keyof BackendEvents

/** 后台推来的一条事件。界面按 event 名取对应类型的 params */
export interface BackendEvent {
  event: BackendEventName | (string & {})
  params: unknown
}

export interface SerialStats {
  tx_bytes: number
  rx_bytes: number
  tx_frames: number
  rx_frames: number
  crc_errors: number
  /** 本次连接里失败的请求次数（超时 + CRC 错 + 无响应） */
  tx_failures: number
}

/**
 * 设备回的读数不是有限数时后台写成的文字（写法和 JavaScript 的一样）。这也是设备给的数，照实显示，不算读取失败；
 * JSON 里放不了 NaN 这类数，所以后台（poller._for_ui）换成了文字
 */
export type SpecialValue = 'NaN' | 'Infinity' | '-Infinity'

export interface ParamValue {
  ok: boolean
  /** 读失败时为 null；读到了但不是有限数时是 "NaN" 这样的文字（SpecialValue） */
  value: number | SpecialValue | null
  error: string
}
