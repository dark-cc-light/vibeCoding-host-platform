import { api } from '../api'
import { onBackendReady } from './backend'
import { createStore } from '../lib/store'

/** 电脑上现在能看到的串口名 */
export const serialPorts = createStore<string[]>([])

let started = false

export async function refreshSerialPorts(): Promise<void> {
  try {
    serialPorts.set(await api.serial.listPorts())
  } catch {
    // 后台没就绪：就绪后会重新读
  }
}

/** 订阅后台就绪事件并读一次串口列表；界面加载时调用一次 */
export function startSerialPorts(): void {
  if (started) return
  started = true
  onBackendReady(() => {
    void refreshSerialPorts()
  })
  void refreshSerialPorts()
}
