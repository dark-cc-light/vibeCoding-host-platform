import { api } from '../api'
import type { OfflinePolicy } from '../api'
import { on } from '../lib/hmi'
import { createStore } from '../lib/store'
import { onBackendReady } from './backend'
import { refreshDevices } from './devices'

/** 设备总览页要显示的数据（设备列表另见 state/devices.ts）：离线阈值、未确认报警数、采样参数个数 */
export interface OverviewData {
  policy: OfflinePolicy | null
  alarmCount: number
  /** 当前设备的采样参数个数（实时监控页的采样点数） */
  sampleCount: number
  /** 至少读到过一次 */
  loaded: boolean
}

export const overview = createStore<OverviewData>({
  policy: null,
  alarmCount: 0,
  sampleCount: 0,
  loaded: false
})

let started = false

/**
 * 重新读一遍：设备列表、离线阈值、未确认报警数、采样参数个数。
 * 任何一处改了设备、参数、策略、报警之后调它，侧边栏的标签和总览页的数字才会跟上。
 * 后台没就绪时什么都不做（就绪后会重新读）
 */
export async function refreshOverview(): Promise<void> {
  try {
    const [, policy, alarmCount, params] = await Promise.all([
      refreshDevices(),
      api.policy.get(),
      api.alarms.unackCount(),
      api.param.list({ category: '采样参数' })
    ])
    overview.set({ policy: policy.policy, alarmCount, sampleCount: params.length, loaded: true })
  } catch {
    // 后台没就绪：就绪后会重新读
  }
}

/** 后台就绪时读一次；界面加载时调用一次 */
export function startOverview(): void {
  if (started) return
  started = true
  onBackendReady(() => {
    void refreshOverview()
  })
  // 后台启动一会儿后会自动清理过期的历史数据：报警的未确认数可能变了，重新读一遍
  on('history.purged', () => {
    void refreshOverview()
  })
  void refreshOverview()
}
