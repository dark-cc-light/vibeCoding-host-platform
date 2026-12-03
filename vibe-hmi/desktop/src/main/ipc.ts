/**
 * 渲染进程和后台之间的转发：渲染进程只认识"调用方法"和"收事件"，子进程的事都在这里收口。
 *
 * 后台推来的事件在这里过一遍再给界面：
 * - 串口字节按"静默 50 毫秒"分成帧（见 serialFramer.ts），界面收到的是 serial.frame
 * - 其余事件原样转发
 * - 发给界面之前攒一小批：收发密集时不必一条事件一次 IPC
 *
 * 通道名见 shared/ipc.ts；预加载脚本（preload/）在另一头用同样的名字。
 */
import { BrowserWindow, dialog, ipcMain, shell, type WebContents } from 'electron'
import { writeFile } from 'node:fs/promises'
import { IPC } from '../shared/ipc'
import type {
  BackendEvent,
  CallFailure,
  CallResult,
  FileFilter,
  SaveFileResult
} from '../shared/protocol'
import { BackendError, type Backend, type IncomingEvent } from './backend'
import { SerialFramer } from './serialFramer'

/** 事件攒这么多毫秒再整批发给界面 */
const EVENT_BATCH_MS = 33

function toFailure(error: unknown): CallFailure {
  if (error instanceof BackendError) return { code: error.code, message: error.message }
  return { code: -32000, message: error instanceof Error ? error.message : String(error) }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFilters(value: unknown): value is FileFilter[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item.name === 'string' &&
        Array.isArray(item.extensions) &&
        item.extensions.every((extension) => typeof extension === 'string')
    )
  )
}

export function registerIpc(backend: Backend, contents: () => WebContents | null): void {
  const send = (channel: string, payload: unknown): void => contents()?.send(channel, payload)

  // ===== 发给界面的事件：攒一批再发 =====
  const outgoing: BackendEvent[] = []
  let flushTimer: NodeJS.Timeout | null = null
  const forward = (event: BackendEvent): void => {
    outgoing.push(event)
    flushTimer ??= setTimeout(() => {
      flushTimer = null
      const batch = outgoing.splice(0)
      if (batch.length) send(IPC.events, batch)
    }, EVENT_BATCH_MS)
  }
  const flushOutgoing = (): void => {
    if (flushTimer) clearTimeout(flushTimer)
    flushTimer = null
    outgoing.length = 0
  }

  // ===== 串口字节成帧 =====
  // 后台的 serial.data 是一小段一小段的原始字节，不直接给界面；成帧必须在攒批之前做；
  // 攒批之后批与批之间会隔 60 毫秒以上，那时再分帧就晚了
  const framer = new SerialFramer((frame) => forward({ event: 'serial.frame', params: frame }))

  backend.on('event', (event: IncomingEvent) => {
    if (event.event === 'serial.data' && isRecord(event.params) && typeof event.params.hex === 'string') {
      framer.push(event.params.hex, event.at)
      return
    }
    forward({ event: event.event, params: event.params })
  })
  backend.on('status', (info) => {
    if (info.status !== 'ready' && info.status !== 'starting') {
      // 后台没了（崩溃、退出）：把手里攒着的半帧发出去，别丢掉末尾的数据；界面快没了，不发攒批的事件
      framer.flush()
      flushOutgoing()
    }
    send(IPC.status, info)
  })

  ipcMain.handle(IPC.call, (event, method: unknown, params: unknown): Promise<CallResult<unknown>> => {
    // 只接主框架发来的调用；参数不对的直接挡在这里，不往后送
    if (event.senderFrame !== event.sender.mainFrame || typeof method !== 'string') {
      return Promise.resolve({ ok: false, error: { code: -32602, message: '无效的调用' } })
    }
    if (params !== undefined && !isRecord(params)) {
      return Promise.resolve({ ok: false, error: { code: -32602, message: 'params 必须是一个对象' } })
    }
    // 不抛异常，一律以 { ok, result | error } 返回：错误信息要完整地回到界面
    return backend
      .call(method, params ?? {})
      .then((result): CallResult<unknown> => ({ ok: true, result }))
      .catch((error: unknown): CallResult<unknown> => ({ ok: false, error: toFailure(error) }))
  })

  // ===== 导出 =====
  // 界面拿不到文件对话框：由这里弹"另存为"并把文字写进用户选的文件。写什么内容由界面（或后台）决定
  ipcMain.handle(IPC.saveFile, async (event, options: unknown): Promise<CallResult<SaveFileResult>> => {
    const invalid = (message: string): CallResult<SaveFileResult> => ({ ok: false, error: { code: -32602, message } })
    if (event.senderFrame !== event.sender.mainFrame) return invalid('无效的调用')
    if (!isRecord(options) || typeof options.name !== 'string' || typeof options.content !== 'string') {
      return invalid('saveFile 的参数不对：需要 name 和 content')
    }
    if (options.filters !== undefined && !isFilters(options.filters)) return invalid('filters 的格式不对')
    const dialogOptions = {
      title: typeof options.title === 'string' ? options.title : '另存为',
      defaultPath: options.name,
      filters: (options.filters as FileFilter[] | undefined) ?? [{ name: '所有文件', extensions: ['*'] }]
    }
    try {
      const target = contents()
      const owner = target ? BrowserWindow.fromWebContents(target) : null
      const chosen = owner ? await dialog.showSaveDialog(owner, dialogOptions) : await dialog.showSaveDialog(dialogOptions)
      if (chosen.canceled || !chosen.filePath) return { ok: true, result: { canceled: true } }
      await writeFile(chosen.filePath, options.content, 'utf-8')
      return { ok: true, result: { canceled: false, path: chosen.filePath } }
    } catch (error: unknown) {
      return { ok: false, error: toFailure(error) }
    }
  })

  ipcMain.handle(IPC.showItem, (event, path: unknown): boolean => {
    if (event.senderFrame !== event.sender.mainFrame || typeof path !== 'string') return false
    shell.showItemInFolder(path)
    return true
  })

  ipcMain.handle(IPC.getStatus, () => backend.statusInfo)
  ipcMain.handle(IPC.restart, () => backend.restart())
}
