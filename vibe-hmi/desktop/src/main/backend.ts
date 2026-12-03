/**
 * Python 后台进程的托管：拉起、通话、把后台的事件交给监听者、意外退出后重启。
 *
 * 通话协议见 vibe-hmi/src/service/rpc.py：往后台的标准输入写一行一条的 JSON 请求，
 * 从标准输出按行读响应和事件。渲染进程不直接接触子进程，一律经 IPC 走这里（见 ipc.ts）。
 *
 * 这一层只管传输：后台推来的事件每读到一条就立刻交给监听者，并带上它到达的时刻。
 * 事件怎么攒批发给界面、串口字节怎么分成帧，是转发层（ipc.ts）的事。
 *
 * 生命周期：
 * - start() 拉起进程，等到它能应答 app.ping 才算就绪
 * - 后台就绪之后意外退出 → 隔一小段时间自动重启，间隔逐次加长；连着崩 5 次就不再试，交给界面
 * - stop() 关掉后台的标准输入，后台收到输入结束就自己收尾退出（断串口、停轮询）；
 *   超时没退再强制结束整棵进程树
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { createInterface } from 'node:readline'
import type { BackendEvent, BackendStatus, BackendStatusInfo, CallFailure } from '../shared/protocol'

export interface BackendOptions {
  /** 后台的可执行文件，开发模式下是 vibe-hmi/.venv 里的 python */
  command: string
  args: string[]
  cwd?: string
}

/** 后台推来的一条事件。at 是它到达主进程的时刻（performance.now() 的刻度） */
export interface IncomingEvent extends BackendEvent {
  at: number
}

/** 后台调用失败。code：rpc 错误码（负数），或传输层的原因 */
export class BackendError extends Error {
  constructor(message: string, readonly code: CallFailure['code']) {
    super(message)
    this.name = 'BackendError'
  }
}

interface PendingCall {
  method: string
  resolve: (value: unknown) => void
  reject: (error: BackendError) => void
  timer: NodeProcessTimeout
}

/** Backend 对外发出的两个事件（参数列表） */
interface BackendEmitter {
  status: [info: BackendStatusInfo]
  event: [event: IncomingEvent]
}

/** 起后台时等它应答 app.ping 的最长时间：Python 冷启动 + 导入 pyserial 要几秒，杀毒软件可能拖慢 */
const START_TIMEOUT_MS = 20_000
/** 一次调用的最长时间。更慢的操作应该让后台用任务（rpc.start_job）做，完成后以 job.done 通知 */
const CALL_TIMEOUT_MS = 30_000
/** 关掉标准输入后，等后台自己退出的最长时间 */
const STOP_GRACE_MS = 4_000
/** 强制结束后等进程树消失的最长时间 */
const KILL_TIMEOUT_MS = 5_000
/** 后台意外退出后的重启间隔，逐次加长；用完就不再重启 */
const RESTART_DELAYS_MS = [500, 1000, 2000, 4000, 8000]
/** 后台稳定运行这么久之后，重启次数清零 */
const STABLE_MS = 10_000
/** 保留后台最近多少行错误输出 */
const STDERR_LINES_KEPT = 200

type NodeProcessTimeout = ReturnType<typeof setTimeout>

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function describeExit(code: number | null, signal: NodeJS.Signals | null): string {
  if (signal) return `信号 ${signal}`
  return `退出码 ${code ?? '未知'}`
}

export class Backend extends EventEmitter<BackendEmitter> {
  private child: ChildProcessWithoutNullStreams | null = null
  private readonly pending = new Map<number, PendingCall>()
  private nextId = 0
  private info: BackendStatusInfo = { status: 'stopped' }
  /** 后台最近一次就绪的时刻；0 表示还没就绪过 */
  private readyAt = 0
  private restarts = 0
  private restartTimer: NodeProcessTimeout | null = null
  /** true = 接下来进程退出是我们主动结束的，不算意外 */
  private stopping = true
  private queue: Promise<unknown> = Promise.resolve()
  private readonly stderrLines: string[] = []

  /**
   * @param resolve 告诉后台怎么启动（可执行文件、参数、工作目录）。
   *   环境不对时返回一段给用户看的说明，状态记为 failed。
   *   每次启动都重新问一遍：用户照着说明修好环境后点"重试"就能直接生效
   */
  constructor(private readonly resolve: () => BackendOptions | string) {
    super()
  }

  get statusInfo(): BackendStatusInfo {
    return this.info
  }

  /** 拉起后台，等它就绪；起不来则 reject，原因同时通过 status 事件发出 */
  start(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.child) await this.spawn()
    })
  }

  /** 停掉后台（应用退出时调用） */
  stop(): Promise<void> {
    return this.enqueue(async () => {
      this.stopping = true
      await this.terminate()
      this.set('stopped')
    })
  }

  /** 停掉再拉起（界面上的"重试"）。重启次数清零，这次之后还能继续自动重启 */
  restart(): Promise<void> {
    return this.enqueue(async () => {
      await this.terminate()
      this.restarts = 0
      await this.spawn()
    })
  }

  /** 调用一个后台方法。后台没在运行时立刻拒绝 */
  call<T>(method: string, params: unknown = {}, timeoutMs = CALL_TIMEOUT_MS): Promise<T> {
    const child = this.child
    if (!child) return Promise.reject(new BackendError('后台没有运行', 'not-running'))
    const id = ++this.nextId
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new BackendError(`后台在 ${Math.round(timeoutMs / 1000)} 秒内没有回应 ${method}`, 'timeout'))
      }, timeoutMs)
      this.pending.set(id, { method, resolve: resolve as (value: unknown) => void, reject, timer })
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`, (error) => {
        if (!error) return
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new BackendError(`请求没能发给后台（${method}）：${error.message}`, 'write'))
      })
    })
  }

  /** start / stop / restart 串行执行，后一个等前一个做完 */
  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.queue.then(task, task)
    this.queue = run.catch(() => {})
    return run
  }

  private async spawn(): Promise<void> {
    const options = this.resolve()
    this.stopping = false
    if (typeof options === 'string') {
      // 环境不对（找不到 Python 等）：不起进程，把说明交给界面
      this.readyAt = 0
      this.set('failed', options)
      throw new BackendError(options, 'not-running')
    }
    this.set('starting')
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    })
    this.child = child

    let ended = false
    const finish = (reason: string): void => {
      if (ended) return
      ended = true
      if (this.child === child) this.child = null
      this.failPending(reason)
      if (!this.stopping) this.onUnexpectedExit(reason)
    }
    child.once('error', (error) => finish(`无法启动后台进程：${error.message}`))
    child.once('exit', (code, signal) => finish(`后台已退出（${describeExit(code, signal)}）`))

    // 后台的错误输出必须有人读，否则管道写满后台就卡住了。顺便留最近几行，起不来时给界面看
    const echoStderr = process.env.VIBE_HMI_BACKEND_LOG === '1'
    let rest = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        this.stderrLines.push(line)
        if (echoStderr) console.warn(`[backend] ${line}`)
        if (this.stderrLines.length > STDERR_LINES_KEPT) this.stderrLines.shift()
      }
    })
    createInterface({ input: child.stdout }).on('line', (line) => this.onLine(line))

    try {
      await this.call('app.ping', {}, START_TIMEOUT_MS)
    } catch (error) {
      // 等待期间 stop() 已经在收尾的话，这不算启动失败，状态留给 stop() 去写
      const interrupted = this.stopping
      // 起来了却不应答（或没完全起来就卡住）：主动结束它，别让它留着占串口
      this.stopping = true
      if (!ended) await this.kill(child)
      this.readyAt = 0
      if (!interrupted) {
        this.set('failed', `后台启动失败：${error instanceof Error ? error.message : String(error)}`)
      }
      throw error
    }
    this.readyAt = Date.now()
    this.restarts = 0
    this.stderrLines.length = 0
    this.set('ready')
  }

  private onUnexpectedExit(reason: string): void {
    // 还没就绪过就退出 = 起不来，不是"意外退出"：不重启，把原因交给界面
    if (!this.readyAt) {
      this.set('failed', `后台启动失败：${reason}`)
      return
    }
    if (Date.now() - this.readyAt >= STABLE_MS) this.restarts = 0
    const delay = RESTART_DELAYS_MS[this.restarts]
    if (delay === undefined) {
      this.readyAt = 0
      this.set('failed', `后台反复意外退出，已停止重启。最后一次：${reason}`)
      return
    }
    this.restarts += 1
    this.readyAt = 0
    this.set('restarting', `${reason}，${Math.round(delay / 100) / 10} 秒后自动重启`)
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      void this.start().catch(() => {})
    }, delay)
  }

  private async terminate(): Promise<void> {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    const child = this.child
    this.child = null
    this.readyAt = 0
    this.failPending('后台已停止')
    if (!child) return
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    child.stdin.end() // 标准输入一关，后台就自己收尾退出
    await Promise.race([exited, sleep(STOP_GRACE_MS)])
    await this.kill(child)
  }

  private async kill(child: ChildProcessWithoutNullStreams): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    if (process.platform === 'win32') {
      // 用虚拟环境里的 python 时，拉起来的其实是个启动器，真正的 python 是它的子进程：
      // 必须结束整棵进程树，否则真正的后台会留下来继续占着串口
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } else {
      child.kill('SIGKILL')
    }
    await Promise.race([exited, sleep(KILL_TIMEOUT_MS)])
  }

  private failPending(reason: string): void {
    for (const call of this.pending.values()) {
      clearTimeout(call.timer)
      call.reject(new BackendError(reason, 'exited'))
    }
    this.pending.clear()
  }

  private onLine(line: string): void {
    let message: Record<string, unknown>
    try {
      message = JSON.parse(line)
    } catch {
      console.warn(`[backend] 标准输出里出现了协议之外的内容：${line.slice(0, 200)}`)
      return
    }
    if (typeof message !== 'object' || message === null) return
    if (typeof message.event === 'string') {
      this.emit('event', { event: message.event, params: message.params, at: performance.now() })
      return
    }
    const pending = this.pending.get(message.id as number)
    if (!pending) return // 调用方已经超时放弃
    clearTimeout(pending.timer)
    this.pending.delete(message.id as number)
    const error = message.error as CallFailure | undefined
    if (error) pending.reject(new BackendError(error.message, error.code))
    else pending.resolve(message.result)
  }

  private set(status: BackendStatus, message?: string): void {
    this.info = {
      status,
      ...(message ? { message } : {}),
      ...(status === 'failed' ? { log: [...this.stderrLines] } : {})
    }
    this.emit('status', this.info)
  }
}
