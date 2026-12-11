import { useSyncExternalStore } from 'react'
import type { SpecialValue } from '../../../../shared/protocol'
import {
  DEFAULT_Y,
  autoRange,
  cardKey,
  fixedRange,
  formatRange,
  formatValue,
  groupCurves,
  normalizeUnit,
  panWindow,
  sliceWindow,
  spanLimits,
  zoomWindow,
  type AxisRange,
  type CurveDef,
  type Point,
  type YSetting
} from './trendMath'
import { TIME_RANGES, type TimeRange } from './timeRanges'

/**
 * 趋势区的控制器（实时监控的短周期趋势）：所有图共用的时间窗口、每张图的纵轴、曲线的显隐和分组、显示设置存在本机。
 * 页面每收一轮读数就调一次 setSource；这里合到下一帧重算（一轮里调几次也只算一次），换一份快照，
 * 图卡通过 useTrend 订阅快照。怎么分组、纵轴定在哪这些计算都在 trendMath.ts，这里只管状态。
 * ECharts 的实例归各张图卡自己管（建、跟着尺寸变、销毁），这里不碰。
 */

/** 三种画法：分组独立分图（默认）、多纵轴叠加、归一化 */
export type TrendMode = 'group' | 'stack' | 'normalized'

/** 最多同时显示几条曲线（用户 2026-12-04 需求里定的） */
export const MAX_CURVES = 10

/** 显示设置存在界面的本地存储里，每台设备一份：vibe-hmi:trend:<设备id> */
const CONFIG_KEY = 'vibe-hmi:trend:'

/** 页面交给趋势区的数据：每次读的都是最新的那一份 */
export interface TrendSource {
  /** 能画的曲线（"曲线展示"不是"否"的采样参数），按参数的次序 */
  curves: CurveDef[]
  /** 每条曲线的点（页面往里追加），按时间排好 */
  points: Map<string, Point[]>
  /** 每个点位最新一轮的读数：没读到是 null；读到了但不是有限数的是文字 "NaN"（照实写在卡头上） */
  latest: Record<string, number | SpecialValue | null>
  /** 最新一轮的时刻；还没采过是 null */
  lastTick: number | null
  /** 没采样时横轴的右端停在的那一刻（页面给） */
  anchor: number
  /** 清空曲线的信号：变了就当所有图从零开始 */
  revision: number
}

/** 分组和每张图的纵轴设置（跟着这张图存）。autoLayout：分组是按参数和读数自动算的（用户手动挪过曲线就是 false） */
interface CardConfig {
  id: string
  curves: string[]
  y?: YSetting
}

interface Config {
  mode: TrendMode
  hidden: string[]
  autoLayout: boolean
  cards: CardConfig[]
  autoRange: boolean
}

export interface TrendCurve extends CurveDef {
  color: string
  /** 在采样参数里的序号（颜色按它定，隐藏一条不让别的换色） */
  index: number
}

/** 图卡上画的一条线：窗口里的那一段点 */
export interface TrendSeriesModel {
  name: string
  display: string
  color: string
  points: Point[]
}

export interface CardModel {
  id: string
  curves: TrendCurve[]
  /** 卡头上写的单位：这张图里的曲线单位都一样时才写 */
  unit: string
  series: TrendSeriesModel[]
  /** 这张图上有没有点（读数是 NaN 的点也算：采样开始了，只是没有能连成线的数）；没有时两条轴都不画 */
  hasPoints: boolean
  y: AxisRange | null
  setting: YSetting
  /** 第一条曲线的设备量程（参数配置里填了才有）：固定量程的表单里当参考 */
  deviceRange: { min: number; max: number; unit: string } | null
  values: { name: string; text: string }[]
  rangeText: string
}

export interface TrendSnapshot {
  mode: TrendMode
  autoRange: boolean
  hidden: string[]
  curves: TrendCurve[]
  cards: CardModel[]
  /** 现在看的窗口：[起点, 终点]（毫秒时间戳） */
  window: [number, number]
  /** 跟着最新走（没缩放、没拖动过） */
  follow: boolean
  /** 鼠标停在图上的那一刻；没停是 null */
  hover: number | null
  tier: TimeRange
  revision: number
}

const NORMALIZED: AxisRange = { min: 0, max: 100, interval: 25, decimals: 0 }
const EMPTY_SOURCE: TrendSource = { curves: [], points: new Map(), latest: {}, lastTick: null, anchor: 0, revision: 0 }
const FALLBACK_COLOR = '#888888'

function newId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function loadConfig(deviceId: string | null): Config {
  const fresh: Config = { mode: 'group', hidden: [], autoLayout: true, cards: [], autoRange: true }
  if (!deviceId) return fresh
  try {
    const raw = window.localStorage.getItem(CONFIG_KEY + deviceId)
    if (!raw) return fresh
    const saved = JSON.parse(raw) as Partial<Config>
    return {
      mode: saved.mode === 'stack' || saved.mode === 'normalized' ? saved.mode : 'group',
      hidden: Array.isArray(saved.hidden) ? saved.hidden.filter((name) => typeof name === 'string') : [],
      autoLayout: saved.autoLayout !== false,
      cards: Array.isArray(saved.cards)
        ? saved.cards
            .filter((card) => card && typeof card.id === 'string' && Array.isArray(card.curves))
            .map((card) => ({ id: card.id, curves: card.curves.filter((name) => typeof name === 'string'), ...(card.y ? { y: card.y } : {}) }))
        : [],
      autoRange: saved.autoRange !== false
    }
  } catch {
    return fresh
  }
}

function valuesOf(series: TrendSeriesModel[]): number[] {
  return series.flatMap((item) => item.points.map(([, value]) => value))
}

export class TrendController {
  private listeners = new Set<() => void>()
  private source = EMPTY_SOURCE
  private config: Config = loadConfig(null)
  private deviceId: string | null = null
  private tier: TimeRange = TIME_RANGES[0]
  private palette: string[] = []
  /** 缩放、拖动之后固定的窗口；null 是跟着最新走 */
  private fixed: [number, number] | null = null
  private hover: number | null = null
  /** 各张图上一次的纵轴，带"有效期"印记（见 view） */
  private axes = new Map<string, { stamp: string; range: AxisRange | null }>()
  /** 窗口被缩放、拖动、换档位、换曲线、清空时加一：之前算的轴不再沿用，按现在的数据重新定 */
  private view = 0
  private lastRevision = 0
  /** 上一次自动分组时的"参数 + 有没有读数"；变了才重新分 */
  private layoutStamp = ''
  private snapshot: TrendSnapshot = {
    mode: 'group',
    autoRange: true,
    hidden: [],
    curves: [],
    cards: [],
    window: [0, 0],
    follow: true,
    hover: null,
    tier: TIME_RANGES[0],
    revision: 0
  }
  private frame = 0

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): TrendSnapshot => this.snapshot

  /** 换设备：读这台设备的显示设置，窗口、悬浮、纵轴都从头来 */
  setDevice(deviceId: string | null): void {
    this.deviceId = deviceId
    this.config = loadConfig(deviceId)
    this.layoutStamp = ''
    this.resetView()
  }

  /** 换时间范围的档位：窗口回到跟着最新走 */
  setRange(tier: TimeRange): void {
    this.tier = tier
    this.resetView()
  }

  /** 曲线的颜色（主题换了要换）：按采样参数的序号取用 */
  setPalette(colors: string[]): void {
    this.palette = colors
    this.refresh()
  }

  /** 页面交数据：每收一轮读数、清空、换设备之后调 */
  setSource(source: TrendSource): void {
    this.source = source
    this.refresh()
  }

  /** 数据变了之后调：合到下一帧重算一遍、通知订阅的图卡 */
  refresh(): void {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.snapshot = this.rebuild()
      this.listeners.forEach((listener) => listener())
    })
  }

  setMode(mode: TrendMode): void {
    if (this.config.mode === mode) return
    this.config.mode = mode
    this.view++
    this.save()
    this.refresh()
  }

  /**
   * 自动量程的总开关：关掉后所有图冻在现在显示的这一份量程上（固定量程的图不受它管）；
   * 重新打开就接着按数据定（拿冻住的那一份做滞回的基准）
   */
  setAutoRange(on: boolean): void {
    this.config.autoRange = on
    this.save()
    this.refresh()
  }

  /** 勾上 / 勾掉一条曲线。再勾就超过 10 条时勾不上，返回 false */
  toggleCurve(name: string): boolean {
    const hidden = this.config.hidden
    if (hidden.includes(name)) {
      const shown = this.source.curves.filter((curve) => !hidden.includes(curve.name)).length
      if (shown >= MAX_CURVES) return false
      this.config.hidden = hidden.filter((item) => item !== name)
    } else {
      this.config.hidden = [...hidden, name]
    }
    this.view++
    this.save()
    this.refresh()
    return true
  }

  /** 全选（最多 10 条：多了只勾上前 10 条） */
  showAll(): void {
    const names = this.source.curves.map((curve) => curve.name)
    this.config.hidden = names.slice(MAX_CURVES)
    this.view++
    this.save()
    this.refresh()
  }

  hideAll(): void {
    this.config.hidden = this.source.curves.map((curve) => curve.name)
    this.view++
    this.save()
    this.refresh()
  }

  /** 一次勾掉几条曲线（图卡菜单里"不显示这张图的曲线"）；已经在隐藏的跳过 */
  hideCurves(names: string[]): void {
    this.config.hidden = [...new Set([...this.config.hidden, ...names])]
    this.view++
    this.save()
    this.refresh()
  }

  /** 重新自动分组：分组和图的次序回到按参数、读数算出来的样子（各图自己的量程设置留着） */
  regroup(): void {
    this.config.autoLayout = true
    this.layoutStamp = ''
    this.view++
    this.save()
    this.refresh()
  }

  /** 一张图的纵轴设置；setting 是 null 就是恢复默认（自动量程） */
  setY(cardId: string, setting: YSetting | null): void {
    this.config.cards = this.config.cards.map((card) => {
      if (card.id !== cardId) return card
      const next: CardConfig = { ...card }
      if (setting) next.y = setting
      else delete next.y
      return next
    })
    this.view++
    this.save()
    this.refresh()
  }

  /**
   * 把一条曲线挪到另一张图里（target 是那张图的 id）；target 是 null 就让它单独成一张图，放在它原来那张图的后面。
   * 挪过之后分组就算手动调过的了，不再自动重分
   */
  moveCurve(name: string, target: string | null): void {
    const cards = this.config.cards
    const from = cards.findIndex((card) => card.curves.includes(name))
    if (from < 0) return
    const source = cards[from]
    const remain = source.curves.filter((item) => item !== name)
    if (target === null && remain.length === 0) return
    // 它原来那张图还有别的曲线：新图紧跟在后面；没有了：补在前面那张的后面
    const after = remain.length ? source.id : (cards[from - 1]?.id ?? null)
    const next = cards
      .map((card) => (card.id === source.id ? { ...card, curves: remain } : card))
      .filter((card) => card.curves.length)
    if (target === null) {
      next.splice(after ? next.findIndex((card) => card.id === after) + 1 : 0, 0, { id: newId(), curves: [name] })
    } else {
      const index = next.findIndex((card) => card.id === target)
      if (index < 0 || target === source.id) return
      next[index] = { ...next[index], curves: [...next[index].curves, name] }
    }
    this.config.autoLayout = false
    this.config.cards = next
    this.view++
    this.save()
    this.refresh()
  }

  /** 拖动排序：把一张图挪到另一张图（before）前面；before 是 null 就挪到最后。只是换个次序，纵轴不动 */
  moveCard(cardId: string, before: string | null): void {
    const cards = this.config.cards
    const from = cards.findIndex((card) => card.id === cardId)
    if (from < 0) return
    const rest = cards.filter((_, index) => index !== from)
    const at = before === null ? rest.length : rest.findIndex((card) => card.id === before)
    if (at < 0) return
    rest.splice(at, 0, cards[from])
    this.config.autoLayout = false
    this.config.cards = rest
    this.save()
    this.refresh()
  }

  /** 滚轮缩放：anchorFraction 是鼠标在窗口里的位置（0～1），factor 大于 1 是缩小、小于 1 是放大。缩放后不再跟着最新走 */
  zoom(anchorFraction: number, factor: number): void {
    const latest = this.source.lastTick ?? this.source.anchor
    this.fixed = zoomWindow(
      this.currentWindow(),
      anchorFraction,
      factor,
      spanLimits(this.tier.seconds, this.tier.interval),
      latest
    )
    this.view++
    this.hover = null
    this.refresh()
  }

  /** 拖动平移：窗口整个挪 delta 毫秒（正数往晚的方向挪，负数往早的方向）。拖过之后不再跟着最新走 */
  pan(delta: number): void {
    this.fixed = panWindow(this.currentWindow(), delta, this.source.lastTick ?? this.source.anchor)
    this.view++
    this.refresh()
  }

  /** 回到最新：窗口重新跟着最新一轮走 */
  followLatest(): void {
    if (!this.fixed) return
    this.fixed = null
    this.view++
    this.refresh()
  }

  /** 鼠标停在图上的那一刻（毫秒时间戳）；离开是 null。所有图的准线和提示框跟着它走 */
  setHover(time: number | null): void {
    if (time === this.hover) return
    this.hover = time
    this.refresh()
  }

  private resetView(): void {
    this.fixed = null
    this.hover = null
    this.view++
    this.refresh()
  }

  private currentWindow(): [number, number] {
    if (this.fixed) return this.fixed
    const end = this.source.lastTick ?? this.source.anchor
    return [end - this.tier.seconds * 1000, end]
  }

  private save(): void {
    if (!this.deviceId) return
    try {
      window.localStorage.setItem(CONFIG_KEY + this.deviceId, JSON.stringify(this.config))
    } catch {
      // 存不下（本地存储满了、被禁用了）就算了，这一回照样能用
    }
  }

  /**
   * 现在的分组。自动布局时按参数和读数算（参数换了、或者第一轮读数到了才算一次），用户手动挪过曲线的保留，
   * 后来新加的参数按自动分组补到最后。最后按"最多同时显示 10 条"截一次
   */
  private layout(curves: TrendCurve[], source: TrendSource): CardConfig[] {
    const cards = this.arrange(curves, source)
    // 曲线多出来的时候，排在后面的那些当成没勾上（勾掉一条别的，它们才能勾上）
    const overflow = curves.map((curve) => curve.name).filter((name) => !this.config.hidden.includes(name)).slice(MAX_CURVES)
    if (overflow.length) {
      this.config.hidden = [...this.config.hidden, ...overflow]
      this.save()
    }
    return cards
  }

  private arrange(curves: TrendCurve[], source: TrendSource): CardConfig[] {
    const names = curves.map((curve) => curve.name)
    const known = (cards: CardConfig[]) =>
      cards.map((card) => ({ ...card, curves: card.curves.filter((name) => names.includes(name)) })).filter((card) => card.curves.length)
    const makeCards = (groups: string[][], old: CardConfig[]): CardConfig[] =>
      groups.map((group) => {
        const same = old.find((card) => cardKey(card.curves) === cardKey(group))
        return { id: same?.id ?? newId(), curves: group, ...(same?.y ? { y: same.y } : {}) }
      })
    // 第一轮读数到了才算采过样（读数是 NaN 也算读到了）
    const sampled = curves.some((curve) => source.latest[curve.name] !== null && source.latest[curve.name] !== undefined)
    const stamp = `${names.join('|')}|${sampled}`
    if (this.config.autoLayout) {
      if (stamp !== this.layoutStamp) {
        this.config.cards = makeCards(groupCurves(curves, source.latest), known(this.config.cards))
        this.layoutStamp = stamp
      }
      return known(this.config.cards)
    }
    const kept = known(this.config.cards)
    const missing = names.filter((name) => !kept.some((card) => card.curves.includes(name)))
    if (missing.length) {
      kept.push(...makeCards(groupCurves(curves.filter((curve) => missing.includes(curve.name)), source.latest), []))
      this.config.cards = kept
    }
    return kept
  }

  /** 一张图的纵轴：归一化都是 0～100；固定量程优先；总开关关着就冻在上一次的轴上；其余按数据定（带上一次的轴做滞回） */
  private axisFor(setting: YSetting, series: TrendSeriesModel[], previous: AxisRange | null): AxisRange | null {
    if (this.config.mode === 'normalized') return series.some((item) => item.points.length) ? NORMALIZED : null
    if (setting.mode !== 'fixed') {
      if (!this.config.autoRange && previous) return previous
      return autoRange(valuesOf(series), previous, setting.mode === 'zero')
    }
    const both = setting.min !== null && setting.max !== null
    const auto = both ? null : autoRange(valuesOf(series), null, false)
    return fixedRange(setting.min ?? auto?.min ?? 0, setting.max ?? auto?.max ?? 1) ?? previous ?? auto
  }

  private rebuild(): TrendSnapshot {
    const source = this.source
    const curves: TrendCurve[] = source.curves.map((curve, index) => ({
      ...curve,
      color: this.palette[index % this.palette.length] ?? FALLBACK_COLOR,
      index
    }))
    if (source.revision !== this.lastRevision) {
      this.lastRevision = source.revision
      this.view++
    }
    const layout = this.layout(curves, source)
    const { hidden } = this.config
    const window = this.currentWindow()
    const cards = layout
      .filter((card) => card.curves.some((name) => !hidden.includes(name)))
      .map((card) => {
        const members = card.curves.flatMap((name) => {
          const curve = curves.find((item) => item.name === name)
          return curve && !hidden.includes(name) ? [curve] : []
        })
        const series = members.map((curve) => ({
          name: curve.name,
          display: curve.display,
          color: curve.color,
          points: sliceWindow(source.points.get(curve.name) ?? [], window[0], window[1])
        }))
        const setting = card.y ?? DEFAULT_Y
        const key = cardKey(card.curves)
        const stamp = `${this.view}|${this.config.mode}|${key}`
        const held = this.axes.get(key)
        const y = this.axisFor(setting, series, held?.stamp === stamp ? held.range : null)
        this.axes.set(key, { stamp, range: y })
        // 单位不分大小写地比（Mpa 和 MPa 是同一个单位）；写的是头一条曲线自己的写法
        const units = new Set(members.map((curve) => normalizeUnit(curve.unit)))
        const first = members[0]
        return {
          id: card.id,
          curves: members,
          unit: units.size === 1 && first ? first.unit.trim() : '',
          series,
          hasPoints: series.some((item) => item.points.length > 0),
          y,
          setting,
          deviceRange:
            first && typeof first.min === 'number' && typeof first.max === 'number' && first.max > first.min
              ? { min: first.min, max: first.max, unit: first.unit }
              : null,
          values: members.map((curve) => ({ name: curve.name, text: formatValue(source.latest[curve.name], curve.decimals) })),
          rangeText: y ? formatRange(y) : ''
        }
      })
    return {
      mode: this.config.mode,
      autoRange: this.config.autoRange,
      hidden,
      curves,
      cards,
      window,
      follow: this.fixed === null,
      hover: this.hover,
      tier: this.tier,
      revision: source.revision
    }
  }
}

/** 图卡和工具行读趋势区的状态 */
export function useTrend(controller: TrendController): TrendSnapshot {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
}
