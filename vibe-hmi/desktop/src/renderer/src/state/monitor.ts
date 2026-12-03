import { api } from '../api'
import type { PollState } from '../api'
import { on } from '../lib/hmi'
import { createStore } from '../lib/store'

/**
 * 轮询（实时监控的数据来源）的状态。
 * 轮询在后台里跑，界面只负责下命令和收事件；"是否在采样"以这里为准。
 */
export const pollState = createStore<PollState | null>(null)

/** 轮询自己停下来的原因，给界面提示用；每停一次换一个值（用对象包着，同样的原因也能触发更新） */
export const pollStopped = createStore<{ reason: string } | null>(null)

let started = false

/** 开始采样：告诉后台轮询哪台设备、隔多久读一轮 */
export async function startPolling(deviceId: string, intervalS: number): Promise<void> {
  pollState.set(await api.poll.start({ device_id: deviceId, interval_s: intervalS }))
}

export async function stopPolling(): Promise<void> {
  pollState.set(await api.poll.stop())
}

/** 后台刚就绪时轮询一定是停着的（后台重启过的话）；订阅"轮询自己停了"的事件。界面加载时调用一次 */
export function startMonitor(): void {
  if (started) return
  started = true
  on('poll.stopped', ({ reason }) => {
    const current = pollState.get()
    pollState.set(current ? { ...current, running: false } : null)
    pollStopped.set({ reason })
  })
}
