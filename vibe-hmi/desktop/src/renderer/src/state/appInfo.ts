import { api } from '../api'
import { createStore } from '../lib/store'
import { onBackendReady } from './backend'

/** 应用信息：数据目录、版本。状态栏显示用 */
export const appInfo = createStore<Awaited<ReturnType<typeof api.app.info>> | null>(null)

let started = false

/** 读一次应用信息；界面加载时调用一次 */
export function startAppInfo(): void {
  if (started) return
  started = true
  const refresh = async (): Promise<void> => {
    try {
      appInfo.set(await api.app.info())
    } catch {
      // 后台没就绪：就绪后会重新读
    }
  }
  onBackendReady(() => {
    void refresh()
  })
  void refresh()
}
