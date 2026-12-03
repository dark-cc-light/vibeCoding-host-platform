import { api } from '../api'
import type { ModelsState } from '../api'
import { createStore } from '../lib/store'
import { onBackendReady } from './backend'

/** 模型提供商列表和当前启用的那一个。侧边栏"模型配置"的标签、模型配置页、AI 助手页都用这一份 */
export const models = createStore<ModelsState>({ models: [], active: null })

let started = false

/** 重新读一遍；后台没就绪时什么都不做（就绪后会重新读） */
export async function refreshModels(): Promise<void> {
  try {
    models.set(await api.model.list())
  } catch {
    // 后台没就绪：就绪后会重新读
  }
}

/** 后台就绪时读一次；界面加载时调用一次 */
export function startModels(): void {
  if (started) return
  started = true
  onBackendReady(() => {
    void refreshModels()
  })
  void refreshModels()
}
