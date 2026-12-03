import { BackendError, call, on } from './hmi'

/**
 * 调一个后台放到工作线程里做的方法（联网、可能很慢的，例如测试模型连接）：
 * 方法本身立刻返回任务号，结果另外以 job.done 事件送来。这里把两步连起来：等到这个任务的结果再返回。
 * 任务失败或者等得太久，抛 BackendError。
 */
export async function runJob<T>(method: string, params: object | undefined, timeoutMs = 90_000): Promise<T> {
  const { job_id } = await call<{ job_id: number }>(method, params)
  return new Promise<T>((resolve, reject) => {
    const off = on('job.done', (event) => {
      if (event.job_id !== job_id) return
      window.clearTimeout(timer)
      off()
      if (event.ok) resolve(event.result as T)
      else reject(new BackendError(event.error ?? '后台处理失败', 'job'))
    })
    const timer = window.setTimeout(() => {
      off()
      reject(new BackendError('后台处理超时', 'timeout'))
    }, timeoutMs)
  })
}
