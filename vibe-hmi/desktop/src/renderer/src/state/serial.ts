import { api } from '../api'
import type { SerialState } from '../api'
import { on } from '../lib/hmi'
import { createStore } from '../lib/store'
import { onBackendReady } from './backend'

/**
 * 串口连接状态和本次连接的收发统计；null = 还不知道（后台没就绪）。
 *
 * 状态只认后台的 serial.state 事件：连接/断开时各推一次，连接期间每秒推一次（统计在变）。
 * 只有后台刚就绪时主动读一次，期间来过事件就不采用读到的值——事件比它新。
 */
export const serialState = createStore<SerialState | null>(null)

let started = false
let revision = 0 // 收到过多少次 serial.state 事件

async function resync(): Promise<void> {
  const seen = revision
  try {
    const state = await api.serial.getState()
    if (seen === revision) serialState.set(state)
  } catch {
    // 后台没就绪：就绪后会再读
  }
}

/** 订阅串口状态；界面加载时调用一次 */
export function startSerialState(): void {
  if (started) return
  started = true
  on('serial.state', (state) => {
    revision += 1
    serialState.set(state)
  })
  onBackendReady(() => {
    void resync()
  })
  void resync()
}
