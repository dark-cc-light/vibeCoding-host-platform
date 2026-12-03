import type { ReactNode } from 'react'
import { Button, Card, Space } from 'antd'
import type { GwLogItem } from '../../api'
import { ArrowUp, Download } from '../../components/icons'
import { Dialog, showDialog, type DialogTone } from '../../components/Dialog'
import { InfoRow, StatusTag, type Tone } from '../../components/ui'

/**
 * 国网配置页里几张卡片共用的东西：带状态标签和操作按钮的卡片头、"读取 / 写入"按钮、读写结果的对话框。
 * 这几张卡片的结构是一样的：标题、状态、更新时间、操作按钮。
 */

/** 卡片标题旁的状态标签，样子就是 StatusTag（这里只是换个名字，读起来顺） */
export function GwTag({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <StatusTag tone={tone}>{children}</StatusTag>
}

export function GwCard({
  title,
  tag,
  extra,
  children,
}: {
  title: string
  tag: ReactNode
  /** 卡头右边的操作（更新时间、读取、写入……），互相之间隔 8 */
  extra: ReactNode
  children: ReactNode
}) {
  return (
    <Card
      size="small"
      title={
        <Space size={8}>
          {title}
          {tag}
        </Space>
      }
      extra={extra}
    >
      {children}
    </Card>
  )
}

/** 结果对话框里、一句话结论后面的明细 */
export interface GwDetail {
  /** 解析出来的字段：名称和值，两列排 */
  fields?: { label: string; value: ReactNode }[]
  /** 报文流水：一步一块，请求一行、响应一行 */
  log?: GwLogItem[]
  /** 写入时给人看的明细（要写进去的值），等宽文字 */
  lines?: string[]
}

export interface Dialogs {
  /** 成功：一句话结论 + 解析出来的字段 + 报文流水 */
  success(title: string, message: ReactNode, detail?: GwDetail): void
  /** 失败：原因 + 明细 */
  error(title: string, message: ReactNode, lines?: string[]): void
  /** 只是给人看看（没连接时写入的预览） */
  info(title: string, message: ReactNode, lines?: string[]): void
}

/** 报文流水：一个参数一块（名称，请求一行、响应一行），整块是浅灰底；HEX 占满剩下的宽度、放不下折行 */
function Traffic({ log }: { log: GwLogItem[] }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="font-bold">报文流水</span>
        <span className="text-xs text-fg-secondary">HEX，可选中复制</span>
      </div>
      <div className="panel flex flex-col gap-3" data-testid="gw-traffic">
        {log.map((item) => (
          <div key={item.label} className="flex flex-col gap-1">
            <div className="text-xs font-bold">{item.label}</div>
            <div className="traffic-row">
              <StatusTag tone="primary">请求</StatusTag>
              <span className="traffic-hex">{item.request}</span>
            </div>
            <div className="traffic-row">
              <StatusTag tone="ok">响应</StatusTag>
              <span className="traffic-hex">{item.response}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * 读写结果的对话框（设计稿里的 Dialog，宽 680）：标题行带着表示结果的图标；一句话结论；解析出来的字段两列；
 * 报文流水一步一块——现场排错时能原样抄下来，这一点沿用旧界面。
 * 必须从钩子取，弹出来的对话框才跟着当前的主题走。
 */
export function useDialogs(): Dialogs {
  const show = (tone: DialogTone, title: string, body: ReactNode, detail?: GwDetail, lines?: string[]): void => {
    showDialog((close) => (
      <Dialog
        open
        onClose={close}
        width={680}
        tone={tone}
        title={title}
        testId="gw-result-dialog"
        footer={
          <Button type="primary" onClick={close}>
            知道了
          </Button>
        }
      >
        <div>{body}</div>
        {detail?.fields && detail.fields.length > 0 && (
          // 名称 84 宽、行之间 6、两列之间 24（设计稿）
          <div className="grid grid-cols-2 gap-x-6 gap-y-1.5">
            {detail.fields.map((field) => (
              <InfoRow key={field.label} label={field.label} labelWidth={84}>
                {field.value}
              </InfoRow>
            ))}
          </div>
        )}
        {detail?.lines && detail.lines.length > 0 && <pre className="gw-log">{detail.lines.join('\n')}</pre>}
        {detail?.log && detail.log.length > 0 && <Traffic log={detail.log} />}
        {lines && lines.length > 0 && <pre className="gw-log">{lines.join('\n')}</pre>}
      </Dialog>
    ))
  }
  return {
    success: (title, message, detail) => show('success', title, message, detail),
    error: (title, message, lines) => show('danger', title, message, undefined, lines),
    info: (title, message, lines) => show('primary', title, message, undefined, lines),
  }
}

/** 把每一步的请求 / 响应排成"报文流水"（给只收文字的地方用，例如失败时的明细） */
export function logLines(log: { label: string; request: string; response: string }[]): string[] {
  return log.map((item) => `[${item.label}]\n  请求：${item.request}\n  响应：${item.response}`)
}

/** "读取"：次要按钮 */
export function ReadButton({ onClick, loading }: { onClick: () => void; loading?: boolean }) {
  return (
    <Button size="small" onClick={onClick} loading={loading} className="gw-read" icon={<Download />}>
      读取
    </Button>
  )
}

/** "写入"：某张卡片里唯一的主操作 */
export function WriteButton({ onClick, loading }: { onClick: () => void; loading?: boolean }) {
  return (
    <Button size="small" type="primary" onClick={onClick} loading={loading} className="gw-write" icon={<ArrowUp />}>
      写入
    </Button>
  )
}
