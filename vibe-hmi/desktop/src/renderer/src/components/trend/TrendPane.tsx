/**
 * 趋势区的一张图卡（实时监控的分组分图）：卡头（拖动把手、色点 + 名称、单位、当前值、纵轴量程、"更多"菜单），
 * 下面一张自己一根纵轴的小图。图本身在 TrendPlot 里；准线画在每张图上、位置由 TrendArea 给；提示框只有一份，也在 TrendArea 里。
 */
import { Fragment, useMemo, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { Button, Dropdown, Input, Popover, theme } from 'antd'
import type { MenuProps } from 'antd'
import { Ellipsis, GripVertical } from '../icons'
import { IconButton } from '../ui'
import { useFeedback } from '../../lib/feedback'
import type { CardModel, TrendController } from './TrendController'
import { PANE_PLOT, paneOption, type ChartColors } from './trendOptions'
import { TrendPlot } from './TrendPlot'
import type { HoverAt } from './usePlotPointer'

/** 图卡里图上头的高：上边距 10 + 卡头 36 + 间隔 2 */
export const PANE_HEAD = 48

export interface TrendPaneProps {
  controller: TrendController
  card: CardModel
  window: [number, number]
  hover: number | null
  height: number
  /** 同一个趋势区里的其它图（"移到分组"的候选） */
  others: CardModel[]
  /** 正在被拖动排序 */
  dragging: boolean
  onDragStart: (cardId: string, event: ReactPointerEvent<HTMLElement>) => void
  /** 鼠标在图上移动（time 是停在的那一刻）和离开（time、at 是 null） */
  onHover: (time: number | null, at: HoverAt | null) => void
}

/** 图卡的标题（"移到分组"的候选里用）：一条写名字，多条写"N 条曲线（单位）" */
export function cardTitle(card: Pick<CardModel, 'curves' | 'unit'>): string {
  if (card.curves.length === 1) return card.curves[0].display
  return `${card.curves.length} 条曲线${card.unit ? `（${card.unit}）` : ''}`
}

/**
 * 卡头的左半截（设计稿的样子）：每条曲线一个色点跟着名字；两条以内都写名字，
 * 三条以上：图卡窄，只画色点（最多四个）、写"N 条曲线"；宽图里地方够（lead），先写两条的名字再写"N 条曲线"
 */
export function PaneTitle({ card, lead = false }: { card: Pick<CardModel, 'curves' | 'unit'>; lead?: boolean }) {
  const named = lead || card.curves.length <= 2
  return (
    <>
      {named
        ? card.curves.slice(0, 2).map((curve) => (
            <Fragment key={curve.name}>
              <span className="trend-dot" style={{ background: curve.color }} />
              <span className="truncate text-sm font-bold" title={curve.display}>
                {curve.display}
              </span>
            </Fragment>
          ))
        : card.curves.slice(0, 4).map((curve) => <span key={curve.name} className="trend-dot" style={{ background: curve.color }} />)}
      {card.curves.length > 2 && <span className="text-sm font-bold">{card.curves.length} 条曲线</span>}
      {card.unit && <span className="text-xs text-fg-secondary">{card.unit}</span>}
    </>
  )
}

/** 卡头的右半截的字：两条以内每条写当前值；再写纵轴量程 */
export function PaneValues({ card }: { card: Pick<CardModel, 'curves' | 'values' | 'rangeText'> }) {
  return (
    <>
      {card.curves.length <= 2 &&
        card.values.map((value) => (
          <span key={value.name} className="text-sm tabular-nums" data-testid="trend-value">
            {value.text}
          </span>
        ))}
      {card.rangeText && (
        <span className="text-xs text-fg-secondary" data-testid="trend-range">
          {card.rangeText}
        </span>
      )}
    </>
  )
}

export function TrendPane({ controller, card, window, hover, height, others, dragging, onDragStart, onHover }: TrendPaneProps) {
  const { token } = theme.useToken()
  const [menuOpen, setMenuOpen] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const colors = useMemo<ChartColors>(
    () => ({ secondary: token.colorTextSecondary, border: token.colorBorder, fontFamily: token.fontFamily }),
    [token]
  )
  const option = useMemo(() => paneOption(card.series, card.y, card.hasPoints, window, colors), [card.series, card.y, card.hasPoints, window, colors])

  // "更多"菜单：纵轴四项（自动 / 从零开始 / 固定量程 是单选；恢复默认是动作，圆圈不点亮）、移到分组、不显示
  const mark = (on: boolean) => <span className={`trend-mark${on ? ' is-on' : ''}`} />
  // 一条曲线能挪去的地方：别的图，或者单独成一张图。键是 to:<曲线>:<目标图的 id>（目标空的表示单独成一张图）
  const targets = (curve: string): MenuProps['items'] => [
    ...others.map((other) => ({ key: `to:${curve}:${other.id}`, label: cardTitle(other) })),
    { key: `to:${curve}:`, label: '单独成一张图' }
  ]
  const modeItem = (mode: 'auto' | 'zero' | 'fixed', label: string) => ({
    key: `y:${mode}`,
    'data-testid': `trend-y-${mode}`,
    label: (
      <span className="trend-menu-label trend-menu-label--radio">
        {mark(card.setting.mode === mode)}
        {label}
      </span>
    )
  })
  const menuItems: MenuProps['items'] = [
    modeItem('auto', '自动（随数据）'),
    modeItem('zero', '从零开始'),
    modeItem('fixed', '固定量程…'),
    {
      key: 'y:reset',
      'data-testid': 'trend-y-reset',
      label: (
        <span className="trend-menu-label trend-menu-label--radio">
          {mark(false)}恢复默认
        </span>
      )
    },
    { type: 'divider' },
    // 一条曲线的图：直接列出去处；几条曲线的图：先选曲线（把"压力"从"压力·密度"里单独拆出去）
    card.curves.length === 1
      ? { key: 'move', label: '移到分组', children: targets(card.curves[0].name), popupClassName: 'trend-popup' }
      : {
          key: 'move',
          label: '移到分组',
          popupClassName: 'trend-popup',
          children: card.curves.map((curve) => ({
            key: `pick:${curve.name}`,
            label: curve.display,
            popupClassName: 'trend-popup',
            children: targets(curve.name)
          }))
        },
    {
      key: 'hide',
      danger: true,
      label: card.curves.length > 1 ? '不显示这张图的曲线' : '不显示这条曲线'
    }
  ]
  const onMenuClick: MenuProps['onClick'] = ({ key }) => {
    if (key === 'y:auto') controller.setY(card.id, { mode: 'auto', min: null, max: null })
    else if (key === 'y:zero') controller.setY(card.id, { mode: 'zero', min: null, max: null })
    else if (key === 'y:reset') controller.setY(card.id, null)
    else if (key === 'y:fixed') setFormOpen(true)
    else if (key === 'hide') controller.hideCurves(card.curves.map((curve) => curve.name))
    else if (key.startsWith('to:')) {
      // 曲线名里可能也有冒号，从最后一个冒号处切开
      const rest = key.slice(3)
      const cut = rest.lastIndexOf(':')
      controller.moveCurve(rest.slice(0, cut), rest.slice(cut + 1) || null)
    }
  }

  return (
    <div
      className={`trend-pane${dragging ? ' is-dragging' : ''}`}
      style={{ height }}
      data-card={card.id}
      data-curves={card.curves.map((curve) => curve.name).join(',')}
      data-y-min={card.y?.min}
      data-y-max={card.y?.max}
      data-window-start={window[0]}
      data-window-end={window[1]}
    >
      <div className="trend-pane-head">
        <button
          type="button"
          className="trend-grip"
          aria-label="拖动排序"
          title="拖动排序"
          onPointerDown={(event) => {
            event.preventDefault()
            onDragStart(card.id, event)
          }}
        >
          <GripVertical size={14} />
        </button>
        <PaneTitle card={card} />
        <span className="min-w-2 flex-1" />
        <PaneValues card={card} />
        <Popover
          open={formOpen}
          trigger={[]}
          placement="bottomRight"
          arrow={false}
          classNames={{ root: 'trend-popup' }}
          content={
            <FixedRangeForm
              unit={card.unit}
              deviceRange={card.deviceRange}
              initial={card.setting.mode === 'fixed' ? card.setting : { min: card.y?.min ?? null, max: card.y?.max ?? null }}
              onCancel={() => setFormOpen(false)}
              onApply={(min, max) => {
                controller.setY(card.id, { mode: 'fixed', min, max })
                setFormOpen(false)
              }}
            />
          }
        >
          <span className="inline-flex" data-testid="trend-more">
            <Dropdown
              trigger={['click']}
              placement="bottomRight"
              open={menuOpen}
              onOpenChange={setMenuOpen}
              classNames={{ root: 'trend-popup trend-popup--card' }}
              menu={{ items: menuItems, onClick: onMenuClick }}
            >
              <IconButton label="图表设置" className="icon-btn-sm icon-btn-plain">
                <Ellipsis size={16} />
              </IconButton>
            </Dropdown>
          </span>
        </Popover>
      </div>
      <TrendPlot
        option={option}
        plot={PANE_PLOT}
        height={height - PANE_HEAD}
        window={window}
        hover={hover}
        hasPoints={card.hasPoints}
        controller={controller}
        onHover={onHover}
      />
    </div>
  )
}

/**
 * "固定量程"的小表单：最小值、最大值（带单位），留空的那一头照自动量程定；小字那行是设备量程，只做参考、不改参数配置。
 * 两个框一开始填着现在显示的量程（设计稿）：不改直接点"应用"就是把现在的量程固定住
 */
export function FixedRangeForm({
  unit,
  deviceRange,
  initial,
  onApply,
  onCancel
}: {
  unit: string
  deviceRange: CardModel['deviceRange']
  initial: { min: number | null; max: number | null }
  onApply: (min: number | null, max: number | null) => void
  onCancel: () => void
}) {
  const { message } = useFeedback()
  const [minText, setMinText] = useState(initial.min?.toString() ?? '')
  const [maxText, setMaxText] = useState(initial.max?.toString() ?? '')

  function apply(): void {
    const min = minText.trim() ? Number(minText) : null
    const max = maxText.trim() ? Number(maxText) : null
    if ((min !== null && !Number.isFinite(min)) || (max !== null && !Number.isFinite(max))) {
      message.error('固定量程要填数字')
      return
    }
    if (min === null && max === null) {
      message.warning('最小值、最大值至少填一头')
      return
    }
    if (min !== null && max !== null && max <= min) {
      message.error('最大值要比最小值大')
      return
    }
    onApply(min, max)
  }

  return (
    <div className="trend-form" data-testid="trend-fixed-form">
      <div className="trend-form-title">固定量程</div>
      <div className="trend-form-row">
        <span className="trend-form-label">最小值</span>
        <Input
          autoFocus
          aria-label="固定量程最小值"
          value={minText}
          onChange={(event) => setMinText(event.target.value)}
          style={{ width: 88 }}
        />
        <span className="trend-form-label">最大值</span>
        <Input aria-label="固定量程最大值" value={maxText} onChange={(event) => setMaxText(event.target.value)} style={{ width: 88 }} />
        <span className="text-xs text-fg-secondary">{unit}</span>
      </div>
      <div className="trend-form-note">
        留空 = 自动
        {deviceRange ? ` · 设备量程 ${deviceRange.min} ～ ${deviceRange.max} ${deviceRange.unit}` : ''}
      </div>
      <div className="trend-form-buttons">
        <Button size="small" onClick={onCancel}>
          取消
        </Button>
        <Button size="small" type="primary" onClick={apply}>
          应用
        </Button>
      </div>
    </div>
  )
}
