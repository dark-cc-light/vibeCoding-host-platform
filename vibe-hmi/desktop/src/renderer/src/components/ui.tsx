import type { CSSProperties, ReactNode, Ref } from 'react'
import { Tag, theme } from 'antd'
import { CircleX } from './icons'

/**
 * 设计稿里各页共用的小构件：页头、胶囊、指标卡、读数卡、状态标签。
 * 颜色都从 styles.css 的令牌或组件库的主题里取，这里不写字面值。
 */

/** 产品名（导航栏左上角、窗口标题都用它） */
export const PRODUCT_NAME = '多参量多协议系统'

/** 页头：标题、一句说明，右边放这一页的常用控件 */
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}

/** 控件前面的名称（页头右侧的"设备"、工具行里的"分类筛选"）：正文字号、次要色 */
export function ControlLabel({ children }: { children: ReactNode }) {
  return <span className="text-sm text-fg-secondary">{children}</span>
}

/** 胶囊：顶栏里的"当前状态" */
export function Pill({ tone, icon, children }: { tone: 'ok' | 'warn'; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={`pill ${tone === 'ok' ? 'pill-ok' : 'pill-warn'}`}>
      {icon}
      {children}
    </span>
  )
}

/**
 * 图标按钮：36 见方的白底细边框，里面一个 18 的图标（次要色）。顶栏的收起菜单、串口设置、主题切换用它。
 * 没有用组件库的按钮：它是浅灰底、字色的图标，要改到设计稿的样子得盖掉七八条规则，不如自己写一个。
 * onClick 可以不给：外面套了弹出层的时候，点一下由弹出层去接
 */
export function IconButton({
  label,
  onClick,
  disabled,
  children,
  className,
  ref,
}: {
  /** 给读屏软件说的用途，也是鼠标停上去的提示 */
  label: string
  onClick?: () => void
  disabled?: boolean
  children: ReactNode
  className?: string
  /** 外面套弹出层时它要把引用挂到这个按钮上 */
  ref?: Ref<HTMLButtonElement>
}) {
  return (
    <button
      type="button"
      ref={ref}
      className={`icon-btn${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/**
 * 指标卡（总览页的四个数字、串口页的通信统计）：名称、数值 + 单位、一行说明。
 * tone 给数值上色：warn 是琥珀色，ok 是绿色；不给就是正文色
 */
export function Kpi({
  label,
  value,
  unit,
  sub,
  tone,
}: {
  label: string
  value: ReactNode
  unit?: string
  sub?: ReactNode
  tone?: 'ok' | 'warn'
}) {
  const { token } = theme.useToken()
  const color = tone === 'warn' ? token.colorWarningText : tone === 'ok' ? token.colorSuccessText : undefined
  return (
    <div className="kpi">
      <span className="metric-label">{label}</span>
      <div className="metric-value-row">
        <span className="metric-value tabular" style={color ? { color } : undefined}>
          {value}
        </span>
        {unit && <span className="metric-unit">{unit}</span>}
      </div>
      {sub && <div className="metric-status">{sub}</div>}
    </div>
  )
}

/**
 * "名称  值"的一行信息（设计稿里的 InfoRow）：名称定宽、次要色，和值之间隔 12；一行 22 高。
 * 用在说明框（浅灰底）和系统设置页的信息卡里，几行之间隔 12
 */
export function InfoRow({
  label,
  labelWidth = 96,
  mono,
  children,
}: {
  label: string
  labelWidth?: number
  mono?: boolean
  children: ReactNode
}) {
  return (
    <div className="info-row" style={{ '--label-width': `${labelWidth}px` } as CSSProperties}>
      <span className="info-label">{label}</span>
      <span className="info-value" style={mono ? { fontFamily: 'var(--font-mono)' } : undefined}>
        {children}
      </span>
    </div>
  )
}

/**
 * 空状态（设计稿里的 Empty）：圆底的图标 + 一句话（+ 一个操作），在自己的格子里居中。放在撑满的卡片里就是整块居中
 */
export function EmptyHint({
  icon,
  action,
  className,
  children,
  testId,
}: {
  icon: ReactNode
  action?: ReactNode
  /** 例如 flex-1：卡片撑满时让空状态占满剩下的地方、整块居中 */
  className?: string
  children: ReactNode
  testId?: string
}) {
  return (
    <div className={`empty-hint${className ? ` ${className}` : ''}`} data-testid={testId}>
      <div className="empty-hint-icon">{icon}</div>
      <div>{children}</div>
      {action}
    </div>
  )
}

/**
 * 图例的一块（设计稿里的 LegendItem）：8 的圆点是这条曲线的颜色，后面是名称；28 高、浅灰底、里面隔 6。
 * 给了 onClick 就是个按钮（点一下隐藏 / 显示这条曲线），不给只是一块说明
 */
export function LegendItem({
  name,
  color,
  active = true,
  onClick,
}: {
  name: string
  color: string
  active?: boolean
  onClick?: () => void
}) {
  const className = 'flex h-7 max-w-[220px] items-center gap-1.5 rounded-md px-2 text-xs'
  const style = {
    fontFamily: 'inherit',
    color: active ? 'var(--color-fg)' : 'var(--color-fg-secondary)',
    background: active ? 'var(--color-alt)' : 'transparent',
    textDecoration: active ? 'none' : 'line-through',
  }
  const dot = <span className="h-2 w-2 rounded-full" style={{ background: color, opacity: active ? 1 : 0.4 }} />
  const text = <span className="truncate">{name}</span>
  if (!onClick) {
    return (
      <span className={className} style={style} title={name}>
        {dot}
        {text}
      </span>
    )
  }
  return (
    <button
      type="button"
      aria-pressed={active}
      title={name}
      onClick={onClick}
      className={`${className} cursor-pointer transition-colors`}
      style={style}
    >
      {dot}
      {text}
    </button>
  )
}

/**
 * 读数卡（实时监控的点位、国网的实时数据）：名称、数值 + 单位、状态行。
 * error 有值时状态行用危险色显示它
 */
export function Metric({
  label,
  value,
  unit,
  status,
  error,
  testId,
}: {
  label: string
  value: ReactNode
  unit?: string
  /** 状态行："更新于 …"、"还没有读到数据" */
  status?: ReactNode
  /** 读失败的原因；有它时显示它，红色 */
  error?: ReactNode
  testId?: string
}) {
  const content = error ?? status
  return (
    <div className="metric">
      <span className="metric-label" title={label}>
        {label}
      </span>
      <div className="metric-value-row">
        <span className="metric-value tabular" data-testid={testId}>
          {value}
        </span>
        {unit && <span className="metric-unit">{unit}</span>}
      </div>
      {/* 读失败：红圈叉 + 原因（设计稿里的 fail 状态） */}
      <span
        className={`metric-status${error ? ' is-error' : ''}`}
        title={typeof content === 'string' ? content : undefined}
      >
        {error && <CircleX size={12} className="shrink-0" />}
        {typeof content === 'string' ? <span className="truncate">{content}</span> : content}
      </span>
    </div>
  )
}

export type Tone = 'ok' | 'warn' | 'muted' | 'danger' | 'primary'

/**
 * 状态标签（设计稿里的 Tag）：22 高、里面左右各 8、圆角 6、12 的字。有颜色的字配同色的浅底，不用组件库给标签预设的颜色；
 * 灰标签是次要色的字配浅灰的底、常规字重，其余几种加粗。状态永远"颜色 + 文字"一起说，不只靠颜色
 */
export function StatusTag({
  tone,
  className,
  title,
  children,
}: {
  tone: Tone
  className?: string
  title?: string
  children: ReactNode
}) {
  const { token } = theme.useToken()
  const style =
    tone === 'ok'
      ? { color: token.colorSuccessText, background: token.colorSuccessBg }
      : tone === 'warn'
        ? { color: token.colorWarningText, background: token.colorWarningBg }
        : tone === 'danger'
          ? { color: token.colorErrorText, background: token.colorErrorBg }
          : tone === 'primary'
            ? { color: token.colorPrimary, background: token.colorPrimaryBg }
            : { color: token.colorTextSecondary, background: token.colorFillAlter }
  return (
    <Tag
      bordered={false}
      className={className ? `status-tag ${className}` : 'status-tag'}
      title={title}
      // verticalAlign top：放在表格的格子里时顶边贴着行框顶边，行框正好是标签的 22 高（按基线排会多出 1 像素）
      style={{ marginInlineEnd: 0, fontWeight: tone === 'muted' ? 400 : 700, verticalAlign: 'top', ...style }}
    >
      {children}
    </Tag>
  )
}
