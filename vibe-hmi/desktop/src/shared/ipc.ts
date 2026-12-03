/**
 * 渲染进程 ↔ 主进程 的 IPC 通道名。主进程和预加载共用，所以放在 shared。
 */
export const IPC = {
  /** 渲染进程调用后台方法：invoke(method, params) → CallResult */
  call: 'hmi:call',
  /** 主进程 → 渲染进程：一批后台事件 [{ event, params }] */
  events: 'hmi:events',
  /** 主进程 → 渲染进程：后台状态变化 BackendStatusInfo */
  status: 'hmi:status',
  /** 渲染进程 → 主进程：取当前后台状态（界面刚打开时对齐用） */
  getStatus: 'hmi:get-status',
  /** 渲染进程 → 主进程：后台起不来时用户点的"重试" */
  restart: 'hmi:restart',
  /** 渲染进程 → 主进程：弹"另存为"对话框，把一段文字存成文件（导出用）→ CallResult<SaveFileResult> */
  saveFile: 'hmi:save-file',
  /** 渲染进程 → 主进程：在资源管理器里显示某个文件（导出成功之后"打开所在位置"） */
  showItem: 'hmi:show-item'
} as const
