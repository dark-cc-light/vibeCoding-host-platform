import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Alert, Button, Card, Input, Space, Spin, theme } from 'antd'
import { ArrowUp, Bell, ChartLine, CircleCheck, CircleX, Cpu, Eraser, Gauge } from '../components/icons'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { PageHeader, StatusTag } from '../components/ui'
import { useFeedback } from '../lib/feedback'
import { useStore } from '../lib/store'
import { assistant, clearAssistant, sendAssistant } from '../state/assistant'
import type { ChatItem } from '../state/assistant'
import { models } from '../state/models'
import type { PageId } from './registry'

/**
 * AI 助手页：一张卡片占满——上面是对话区（长了在里面滚动），下面是输入框和"发送"。
 * 刚打开时对话区里是一段欢迎语：一行加粗的开场、四行"图标 + 能力 + 例句"、一句收尾。
 *
 * 回答要联网，整轮对话在后台的工作线程里做：这里只负责显示。
 * 对话的内容在 state/assistant.ts 里（离开这一页再回来、后台重启之后还在）。
 * 用户的话按纯文本显示，助手的话按 Markdown 渲染（模型常用表格、列表、加粗来回答）。
 */

/** 工具名 → 给人看的名字 */
const TOOL_LABELS: Record<string, string> = {
  read_sensor: '读取采样点',
  read_all_sensors: '读取全部采样参数',
  get_alarms: '查询报警记录',
  get_trend: '查询趋势数据',
  get_device_status: '查询设备状态',
  query_history: '查询历史数据',
}

/** 欢迎语里的四行能力：图标、名称、可以怎么说 */
const SKILLS: { icon: typeof Gauge; name: string; hint: string }[] = [
  { icon: Gauge, name: '读取传感器数据', hint: '"读取温度"、"读取全部采样参数"' },
  { icon: Bell, name: '查询报警记录', hint: '"有哪些报警"、"未确认的报警"' },
  { icon: ChartLine, name: '查看趋势数据', hint: '"温度趋势"' },
  { icon: Cpu, name: '查看设备状态', hint: '"设备在线情况"' },
]

function describeArgs(args: Record<string, unknown>): string {
  return Object.entries(args)
    .map(([key, value]) => `${key}：${typeof value === 'object' ? JSON.stringify(value) : String(value)}`)
    .join('，')
}

function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      {/* 不渲染模型输出的原始 HTML（组件默认就不渲染），表格、删除线、任务列表由 remark-gfm 支持 */}
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  )
}

function ChatRow({ item }: { item: ChatItem }) {
  const { token } = theme.useToken()
  if (item.kind === 'user') return <div className="chat-user">{item.text}</div>
  if (item.kind === 'assistant') {
    return (
      <div className="chat-assistant">
        <Markdown text={item.text} />
      </div>
    )
  }
  // 工具调用：左边一道细线，进行中转圈，完成是对勾、出错是叉；下面带着交给模型看的结果
  const color =
    item.status === 'done'
      ? token.colorSuccessText
      : item.status === 'error'
        ? token.colorErrorText
        : token.colorWarningText
  const hasArgs = Object.keys(item.args).length > 0
  return (
    <div className="chat-tool" data-testid="chat-tool" data-status={item.status}>
      {/* 标题行 22 高（名字 14 粗，和设计稿的工具卡片一样），参数用小字跟在后面 */}
      <div className="flex items-center gap-2 text-sm leading-[22px]">
        {item.status === 'running' ? (
          <Spin size="small" />
        ) : item.status === 'done' ? (
          <CircleCheck size={16} style={{ color }} />
        ) : (
          <CircleX size={16} style={{ color }} />
        )}
        <span className="font-bold" data-testid="chat-tool-name">
          {TOOL_LABELS[item.name] ?? item.name}
        </span>
        {hasArgs && <span className="min-w-0 truncate text-xs leading-[18px] text-fg-secondary">{describeArgs(item.args)}</span>}
      </div>
      {item.status !== 'running' && <pre className="chat-tool-result">{item.summary}</pre>}
    </div>
  )
}

export function AiAssistantPage({ onOpen }: { onOpen: (page: PageId) => void }) {
  const { confirm } = useFeedback()
  const view = useStore(assistant)
  const active = useStore(models).active
  const [text, setText] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const canSend = Boolean(active) && !view.busy && text.trim().length > 0

  // 有新内容就滚到底
  useEffect(() => {
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [view.items, view.busy, view.error])

  function send(): void {
    if (!canSend) return
    const question = text
    setText('')
    void sendAssistant(question)
  }

  function onPressEnter(event: KeyboardEvent<HTMLTextAreaElement>): void {
    // 回车、Ctrl+回车都发送（旧界面是 Ctrl+回车）；Shift+回车换行
    if (event.shiftKey || !canSend) return
    event.preventDefault()
    send()
  }

  async function clear(): Promise<void> {
    const ok = await confirm({ title: '清空对话？', content: '对话历史清空后不能恢复。', okText: '清空' })
    if (ok) await clearAssistant()
  }

  return (
    <div className="page page-fill h-full">
      <PageHeader
        title="AI 助手"
        subtitle={active ? `${active.provider} · ${active.model}` : '还没有启用模型：先在「模型配置」里添加并启用一个'}
      />
      <Card
        size="small"
        className="flex min-h-0 flex-1 flex-col"
        styles={{ body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', rowGap: 16, paddingTop: 16 } }}
        title={
          <Space size={8}>
            AI 运维助手
            {active ? (
              <StatusTag tone="ok">
                {active.provider} · {active.model}
              </StatusTag>
            ) : (
              <StatusTag tone="warn">未配置模型</StatusTag>
            )}
          </Space>
        }
        extra={
          <Button
            size="small"
            type="text"
            icon={<Eraser />}
            disabled={view.items.length === 0 || view.busy}
            onClick={() => void clear()}
          >
            清空对话
          </Button>
        }
      >
        <div ref={listRef} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto" data-testid="chat-list">
          {!active && view.loaded && (
            <Alert
              type="warning"
              showIcon
              message="尚未配置 AI 模型"
              description="请先在「模型配置」页添加并启用一个模型，AI 助手才能回答。"
              action={
                <Button size="small" onClick={() => onOpen('modelConfig')}>
                  去模型配置
                </Button>
              }
            />
          )}
          {view.loaded && view.items.length === 0 && !view.busy && !view.error && (
            // 欢迎语：只是显示，不进对话历史
            <div className="flex flex-col gap-2.5" data-testid="chat-welcome">
              <div className="font-bold">你好！我是 AI 运维助手。我可以帮你：</div>
              {SKILLS.map(({ icon: Icon, name, hint }) => (
                <div key={name} className="flex items-center gap-2">
                  <Icon size={16} style={{ color: 'var(--color-primary)' }} />
                  <span className="font-bold">{name}</span>
                  <span className="text-xs text-fg-secondary">{hint}</span>
                </div>
              ))}
              <div className="max-w-[560px] text-xs leading-[18px] text-fg-secondary">
                也可以问我其他问题，比如 Modbus 协议、设备参数含义等。请直接输入你的问题。
              </div>
            </div>
          )}
          {view.items.map((item) => (
            <ChatRow key={item.id} item={item} />
          ))}
          {view.error && <Alert type="error" showIcon message={`出错了：${view.error}`} data-testid="chat-error" />}
          {view.busy && (
            <div className="flex items-center gap-2" data-testid="chat-thinking">
              <Spin size="small" />
              <span className="text-xs text-fg-secondary">AI 正在思考…</span>
            </div>
          )}
        </div>

        {/* 输入框一行 36 高，打了多行会自己长高；"发送"在右边 */}
        <div className="flex shrink-0 items-end gap-2">
          <Input.TextArea
            className="chat-input"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onPressEnter={onPressEnter}
            placeholder={active ? '输入消息…（回车发送，Shift+回车换行）' : '配置好模型之后才能对话'}
            autoSize={{ minRows: 1, maxRows: 5 }}
            disabled={!active}
            aria-label="给 AI 的消息"
          />
          {/* 设计稿里"发送"一直是主色：输入为空时点它只是没反应，不置灰（没配模型、正在回答时才是灰的） */}
          <Button type="primary" icon={<ArrowUp />} disabled={!active} loading={view.busy} onClick={send}>
            发送
          </Button>
        </div>
      </Card>
    </div>
  )
}
