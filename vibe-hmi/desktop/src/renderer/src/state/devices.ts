import { api } from '../api'
import type { DeviceSummary } from '../api'
import { createStore } from '../lib/store'
import { onBackendReady } from './backend'

/**
 * 设备列表和"当前设备"。
 * 设备管理页增删改之后调 refreshDevices；总览、参数配置、报警记录这些页面从这里取设备名和台数，
 * 不各自再向后台要一遍，免得增删之后各处的数字对不上。
 */
export const devices = createStore<DeviceSummary[]>([])

/** 当前设备：参数配置、实时监控、国网配置共用的那个选择（后台记着是哪一台） */
export const currentDevice = createStore('')

let started = false

/** 向后台重新读一遍设备列表 */
export async function refreshDevices(): Promise<DeviceSummary[]> {
  const list = await api.device.list()
  devices.set(list)
  return list
}

/** 切换当前设备 */
export async function setCurrentDevice(deviceId: string): Promise<void> {
  currentDevice.set(await api.device.setCurrent(deviceId))
}

/** 后台刚就绪时对齐一次：后台重启过的话它回到了第一台设备 */
async function resync(): Promise<void> {
  await refreshDevices()
  // 传空串表示"不指定"，后台会回一个一定有效的（第一台，或者没有设备时是空串）
  currentDevice.set(await api.device.setCurrent(''))
}

/** 后台就绪时读一次；界面加载时调用一次 */
export function startDevices(): void {
  if (started) return
  started = true
  onBackendReady(() => {
    resync().catch(() => {
      // 后台没就绪：就绪后会再读
    })
  })
  resync().catch(() => {
    // 同上
  })
}
