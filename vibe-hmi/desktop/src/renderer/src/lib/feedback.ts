import { App } from 'antd'
import type { MessageInstance } from 'antd/es/message/interface'
import { confirmDialog, type ConfirmOptions } from '../components/Dialog'

/**
 * 给用户的反馈：要他点一下才继续的用确认框，知道就行、不用处理的用轻提示。
 * 必须从 useFeedback 取（而不是组件库的静态方法），这样弹出来的东西才跟着当前的主题走。
 */
export interface Feedback {
  /** 轻提示 */
  message: MessageInstance
  /** 确认框。返回用户是否点了确定 */
  confirm(options: ConfirmOptions): Promise<boolean>
}

export type { ConfirmOptions }

export function useFeedback(): Feedback {
  const { message } = App.useApp()
  return {
    message,
    confirm: confirmDialog
  }
}
