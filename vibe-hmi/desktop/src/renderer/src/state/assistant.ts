import { api } from '../api'
import type { AssistantMessage } from '../api'
import { createStore } from '../lib/store'
import { errorText, on } from '../lib/hmi'
import { runJob } from '../lib/jobs'
import { onBackendReady } from './backend'

/**
 * 对话里显示的一项：用户的话、助手的话，或者一次工具调用。
 * 前两种在后台的历史里（重新打开页面、后台重启后还能读回来）；工具调用只在当时看得到。
 */
export type ChatItem =
  | { kind: 'user'; id: number; text: string }
  | { kind: 'assistant'; id: number; text: string }
  | {
      kind: 'tool'
      id: number
      name: string
      args: Record<string, unknown>
      status: 'running' | 'done' | 'error'
      summary: string
    }

export interface AssistantView {
  items: ChatItem[]
  /** 正在回答（这时候不能再发） */
  busy: boolean
  /** 上一轮出错了：给用户看的原因，发下一句时清掉 */
  error: string | null
  /** 至少从后台读到过一次 */
  loaded: boolean
}

export const assistant = createStore<AssistantView>({ items: [], busy: false, error: null, loaded: false })

let started = false
let nextId = 1

function set(patch: Partial<AssistantView>): void {
  assistant.set({ ...assistant.get(), ...patch })
}

/** 从后台读一遍历史和状态（打开页面、后台重新就绪时） */
export async function refreshAssistant(): Promise<void> {
  try {
    const state = await api.assistant.state()
    const items: ChatItem[] = state.messages.map((message: AssistantMessage) =>
      message.role === 'user'
        ? { kind: 'user', id: nextId++, text: message.content }
        : { kind: 'assistant', id: nextId++, text: message.content }
    )
    assistant.set({ items, busy: state.busy, error: null, loaded: true })
  } catch {
    // 后台没就绪：就绪后会重新读
  }
}

/** 用户说了一句：先把话显示出来，再等后台回答（中间的工具调用从 ai.tool 事件来） */
export async function sendAssistant(text: string): Promise<void> {
  const question = text.trim()
  if (!question || assistant.get().busy) return
  set({ items: [...assistant.get().items, { kind: 'user', id: nextId++, text: question }], busy: true, error: null })
  try {
    const answer = await runJob<{ content: string }>('assistant.send', { text: question })
    set({ items: [...assistant.get().items, { kind: 'assistant', id: nextId++, text: answer.content }], busy: false })
  } catch (error) {
    set({ busy: false, error: errorText(error) })
  }
}

/** 清空对话（不可恢复；调用方先弹确认框） */
export async function clearAssistant(): Promise<void> {
  try {
    await api.assistant.clear()
    set({ items: [], error: null })
  } catch (error) {
    set({ error: errorText(error) })
  }
}

/** 界面加载时调用一次：后台就绪时读历史；一直听着工具调用的事件 */
export function startAssistant(): void {
  if (started) return
  started = true
  onBackendReady(() => {
    void refreshAssistant()
  })
  void refreshAssistant()
  on('ai.tool', (event) => {
    const view = assistant.get()
    if (event.status === 'running') {
      set({ items: [...view.items, { kind: 'tool', id: nextId++, name: event.name, args: event.args, status: 'running', summary: '' }] })
      return
    }
    // 结果回来：找到同名的、还在进行中的那一张卡片，改成完成或出错
    const items = [...view.items]
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index]
      if (item.kind === 'tool' && item.status === 'running' && item.name === event.name) {
        items[index] = { ...item, status: event.status, summary: event.summary ?? '' }
        break
      }
    }
    set({ items })
  })
}
