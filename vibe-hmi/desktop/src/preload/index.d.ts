import type {
  BackendEvent,
  BackendStatusInfo,
  CallResult,
  FileFilter,
  SaveFileResult
} from '../shared/protocol'

/** 预加载脚本暴露给界面的接口，见 index.ts */
export interface HmiApi {
  call(method: string, params?: Record<string, unknown>): Promise<CallResult<unknown>>
  onEvents(handler: (events: BackendEvent[]) => void): () => void
  onStatus(handler: (info: BackendStatusInfo) => void): () => void
  getStatus(): Promise<BackendStatusInfo>
  restart(): Promise<void>
  saveFile(options: { name: string; content: string; title?: string; filters?: FileFilter[] }): Promise<CallResult<SaveFileResult>>
  showItem(path: string): Promise<boolean>
}

declare global {
  interface Window {
    hmi: HmiApi
  }
}
