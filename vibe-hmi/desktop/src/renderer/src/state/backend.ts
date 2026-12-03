import { createStore } from '../lib/store'
import type { BackendStatusInfo } from '../../../shared/protocol'

/** 后台进程的状态。界面刚打开时是 starting，随后由主进程推送变化 */
export const backendStatus = createStore<BackendStatusInfo>({ status: 'starting' })

/** 后台（重新）就绪后要重新读取的状态，各模块用 onBackendReady 登记 */
const resyncers = new Set<() => void>()

let started = false

function apply(info: BackendStatusInfo): void {
  const before = backendStatus.get().status
  backendStatus.set(info)
  // 后台重启过的话它里面什么都不剩（例如串口是断开的）：就绪后让各模块重新读一次
  if (info.status === 'ready' && before !== 'ready') resyncers.forEach((resync) => resync())
}

/** 订阅后台状态；界面加载时调用一次 */
export function startBackendStatus(): void {
  if (started) return
  started = true
  window.hmi.onStatus(apply)
  void window.hmi.getStatus().then(apply)
}

/** 登记一个"后台就绪后重新读状态"的动作；如果后台现在就是就绪的，立刻执行一次 */
export function onBackendReady(resync: () => void): void {
  resyncers.add(resync)
  if (backendStatus.get().status === 'ready') resync()
}

/** 界面上的"重试"：让主进程重新拉起后台 */
export function restartBackend(): Promise<void> {
  return window.hmi.restart()
}
