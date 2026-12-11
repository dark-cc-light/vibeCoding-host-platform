/**
 * 趋势区（实时监控的短周期趋势）的纯计算：曲线怎么分组、纵轴定在哪、缩放后的窗口、归一化、某一时刻的读数。
 * 只做计算、不碰界面，也不引别的文件——单元测试（`desktop/test/trendMath.test.mjs`）用 Node 直接跑这个文件，
 * 所以这里只用"去掉类型标注就能跑"的写法（不用枚举、参数属性这些）。唯一的引入是一个类型（编译、去掉类型标注后都不剩东西）。
 */
import type { SpecialValue } from '../../../../shared/protocol'

/** 一条能画的曲线（采样参数里"曲线展示"不是"否"的） */
export interface CurveDef {
  /** 参数名（各处的键） */
  name: string
  /** 界面上显示的名字：显示名，没填就是参数名 */
  display: string
  unit: string
  /** 读数保留几位小数 */
  decimals: number
  /** 设备量程（参数配置里的最小值、最大值）；没配、或填的不是数字，就没有这两项 */
  min?: number
  max?: number
}

/** 一张图的纵轴怎么定：auto 跟着数据伸缩；zero 从 0 开始、上面跟着数据；fixed 固定在给的范围 */
export type YMode = 'auto' | 'zero' | 'fixed'

export interface YSetting {
  mode: YMode
  /** 固定量程的两头；哪一头是 null，那一头照自动量程定 */
  min: number | null
  max: number | null
}

export const DEFAULT_Y: YSetting = { mode: 'auto', min: null, max: null }

/** 纵轴的范围：两头、刻度间隔（几条等距的网格线），decimals 是刻度写几位小数 */
export interface AxisRange {
  min: number
  max: number
  interval: number
  decimals: number
}

/**
 * 一个点：[时间戳（毫秒）, 读数]。读数是 NaN / Infinity 的点也是采到的数（传感器没启动时设备回 NaN）：
 * 画出来是线断开的地方，不算"没读到"
 */
export type Point = [number, number]

/** 单位的归一：不分大小写、去掉两头的空格（Mpa 和 MPa 是同一个单位） */
export function normalizeUnit(unit: string): string {
  return unit.trim().toLowerCase()
}

/** 一张图的键：各条曲线的名字排好序用 | 连起来（同一组曲线换个次序还是同一张图） */
export function cardKey(curves: string[]): string {
  return [...curves].sort().join('|')
}

/**
 * 把曲线分到几张图里：先按单位分（不分大小写；单位按第一次出现的次序，同单位的图挨着），同一单位里再按读数的大小分——
 * 从小到大排，一条的读数比它所在那一组里最小的大 5 倍以上，就从它起另起一组。
 * 读数不到这一单位里最大读数 2% 的，比较时都按 2% 算：0.0x 之间的比值全看当时的噪声，不这样的话一会儿分一会儿合
 * （三种气体 0.0x ppm 稳稳地合在一张，又和微水的 486 分开）。
 * 读数是 0（或者还没读到）的没有大小：这一单位里有读数很小的一组（最小读数不到 4）就并进去（0 的压力和 0.4 的压力放一张没问题），
 * 不然自己成一组（微水 486 和三种气体的 0 虽然都是 ppm，量程差得太远，各画各的）。
 * 读数不是有限数的（传感器没启动，设备回的是 NaN；后台发来的是文字 "NaN"）量程不知道：各自单独成一组，不和别的并在一起。
 * 单位里的各组、各组里的曲线都按原来的次序（参数里排在前面的在前）。samples 是每条曲线的一个典型读数（一般是第一轮的读数）。
 */
export function groupCurves(curves: CurveDef[], samples: Record<string, number | SpecialValue | null | undefined>, factor = 5): string[][] {
  const byUnit = new Map<string, CurveDef[]>()
  for (const curve of curves) {
    const key = normalizeUnit(curve.unit)
    const bucket = byUnit.get(key)
    if (bucket) bucket.push(curve)
    else byUnit.set(key, [curve])
  }
  const groups: string[][] = []
  for (const bucket of byUnit.values()) {
    const unknown = new Set(
      bucket.flatMap((curve) => {
        const sample = samples[curve.name]
        return typeof sample === 'string' || (typeof sample === 'number' && !Number.isFinite(sample)) ? [curve.name] : []
      })
    )
    // 读数是有限数而且不是 0 的从小到大排，逐个归组；lows 是每一组的最小读数（从小到大）
    const levels = bucket.flatMap((curve) => {
      if (unknown.has(curve.name)) return []
      const sample = samples[curve.name]
      return typeof sample === 'number' && sample !== 0 ? [{ name: curve.name, level: Math.abs(sample) }] : []
    })
    const floor = levels.reduce((top, item) => Math.max(top, item.level), 0) * 0.02
    const sized = levels.map((item) => ({ name: item.name, level: Math.max(item.level, floor) })).sort((a, b) => a.level - b.level)
    const groupOf = new Map<string, number>()
    const lows: number[] = []
    for (const item of sized) {
      const last = lows.length - 1
      if (last < 0 || item.level > factor * lows[last]) {
        lows.push(item.level)
        groupOf.set(item.name, lows.length - 1)
      } else {
        groupOf.set(item.name, last)
      }
    }
    // 读数是 0 的那组自己占一位：这一单位里确实有读数是 0 的，而且读数最小的一组也不小（不看上面那个 2%）。
    // 一条有读数的都没有（还没开始采样）就全在一张里
    const smallest = levels.reduce((low, item) => Math.min(low, item.level), Infinity)
    const ownZero = levels.length > 0 && levels.length + unknown.size < bucket.length && smallest > factor - 1
    const sizedCount = bucket.length - unknown.size
    const split: string[][] = Array.from({ length: (sizedCount ? Math.max(1, lows.length) : 0) + (ownZero ? 1 : 0) }, () => [])
    // 每一组里头一条曲线在参数里的位置：各组按它排
    const firstAt: number[] = []
    bucket.forEach((curve, index) => {
      if (unknown.has(curve.name)) {
        split.push([curve.name])
        firstAt[split.length - 1] = index
        return
      }
      const group = groupOf.get(curve.name)
      const at = group === undefined ? 0 : group + (ownZero ? 1 : 0)
      split[at].push(curve.name)
      if (firstAt[at] === undefined || index < firstAt[at]) firstAt[at] = index
    })
    groups.push(...split.map((_, at) => at).sort((a, b) => firstAt[a] - firstAt[b]).map((at) => split[at]))
  }
  return groups
}

/** 刻度的小数位数：1、2、5 × 10 的 n 次方写 −n 位（不少于 0），2.5 × 10 的 n 次方多写一位 */
export function decimalsFor(step: number): number {
  if (!(step > 0) || !Number.isFinite(step)) return 0
  const power = Math.floor(Math.log10(step) + 1e-9)
  const mantissa = step / Math.pow(10, power)
  return Math.max(0, Math.abs(mantissa - 2.5) < 1e-6 ? 1 - power : -power)
}

/** 不小于 raw 的最小"整"刻度：1、2、2.5、5 × 10 的几次方 */
export function niceStep(raw: number): number {
  if (!(raw > 0)) return 1
  const power = Math.pow(10, Math.floor(Math.log10(raw)))
  for (const multiple of [1, 2, 2.5, 5, 10]) {
    const step = multiple * power
    if (step >= raw * (1 - 1e-9)) return step
  }
  return 10 * power
}

// 收掉浮点乘法带出来的零头（0.30000000000000004 → 0.3）
function tidy(value: number): number {
  return Number(value.toFixed(10))
}

/**
 * 纵轴定在哪（自动量程）：按看得见的那段数据定，上下各留 8%，刻度取整（1、2、2.5、5 × 10 的几次方），
 * 一般是 4～5 条等距的网格线。没有数据时沿用 previous（没有就是 null）。
 *
 * 带滞回，免得曲线每秒一抖：previous 是上一次的轴——
 *   数据（带着边距）还在轴里、并且没缩到不足轴的 1/4 时轴不动，不跟着数据一伸一缩；
 *   出了轴立刻重新定（放大）；缩到不足轴的 1/4（比如一个跳点出了窗口）也重新定（收回来）。
 * zeroBased：从 0 开始（这时下头钉在 0，只看上头）。
 */
export function autoRange(values: readonly number[], previous: AxisRange | null, zeroBased: boolean): AxisRange | null {
  let low = Infinity
  let high = -Infinity
  for (const value of values) {
    if (!Number.isFinite(value)) continue
    if (value < low) low = value
    if (value > high) high = value
  }
  if (low === Infinity) return previous ? { ...previous } : null
  const pad = high === low ? Math.abs(high) * 0.05 || 1 : (high - low) * 0.08
  // 从 0 开始时下头就是 0（数据是负的才往下留边）
  const lo = zeroBased ? Math.min(0, low) : low - pad
  const hi = high + pad
  if (previous) {
    const span = previous.max - previous.min
    // 两头各让一点点：刻度是乘出来的，带着浮点的零头
    const slack = span * 1e-6
    if (span > 0 && lo >= previous.min - slack && hi <= previous.max + slack && hi - lo >= span * 0.25) return { ...previous }
  }
  const interval = niceStep((hi - lo) / 4)
  const min = Math.floor(lo / interval + 1e-9) * interval
  const max = Math.ceil(hi / interval - 1e-9) * interval
  return { min: tidy(min), max: tidy(max <= min ? min + interval : max), interval, decimals: decimalsFor(interval) }
}

/**
 * 固定量程：两头是给定的值，中间照"整"刻度分开。这一段正好能用整刻度分完的（0～1 是 0.25 一格、0～500 是 100 一格）
 * 两头都落在刻度上；分不完的（0～486）取不小于四分之一那段的整刻度，上头那一格不满一格。
 * 两头相等或顺序反了时返回 null（调用方退回自动量程）。
 */
export function fixedRange(min: number, max: number): AxisRange | null {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null
  const span = max - min
  // 格子数按 4、5、6……试，分出来的刻度正好是整刻度（1、2、2.5、5 × 10 的几次方）就用它
  let interval = niceStep(span / 4)
  for (const count of [4, 5, 6, 3, 7, 8, 2]) {
    const step = span / count
    if (Math.abs(step / niceStep(step) - 1) < 1e-6) {
      interval = step
      break
    }
  }
  return { min, max, interval: tidy(interval), decimals: decimalsFor(interval) }
}

/**
 * 一个读数按小数位写成文字；没读到是 --。
 * 读到了但不是有限数的照实写（那也是设备给的数）：后台发来的就是文字 "NaN"，曲线的点上是数——String(NaN) 写出来一样是 "NaN"
 */
export function formatValue(value: number | SpecialValue | null | undefined, decimals: number): string {
  if (typeof value === 'string') return value
  if (typeof value !== 'number') return '--'
  return Number.isFinite(value) ? value.toFixed(decimals) : String(value)
}

/** 量程的文字："31.90 ~ 32.10" 写成 "31.9 ~ 32.1"（小数点末尾的 0 去掉） */
export function formatRange(range: AxisRange): string {
  const text = (value: number) => {
    const fixed = value.toFixed(range.decimals)
    return range.decimals > 0 ? fixed.replace(/\.?0+$/, '') : fixed
  }
  return `${text(range.min)} ~ ${text(range.max)}`
}

/** 缩放时窗口能有多长：最短 max(10 秒, 5 × 采样间隔)，最长是档位时长的两倍（界面里留着的数据范围） */
export function spanLimits(tierSeconds: number, intervalSeconds: number): { min: number; max: number } {
  return { min: Math.max(10, 5 * intervalSeconds) * 1000, max: tierSeconds * 2 * 1000 }
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value))
}

/**
 * 缩放：窗口的长短乘以 factor（小于 1 是放大），锚点在窗口里的位置（anchorFraction，0～1）不变；
 * 结果夹在 limits 里，右头不超过 latest（最新一个点）。往右看更早的数据时窗口不越过最新点。
 */
export function zoomWindow(
  window: [number, number],
  anchorFraction: number,
  factor: number,
  limits: { min: number; max: number },
  latest: number
): [number, number] {
  const span = window[1] - window[0]
  const next = clamp(span * factor, limits.min, limits.max)
  const ratio = clamp(anchorFraction, 0, 1)
  // 往两头各让出多少：按锚点的比例分；右头让出的不能超过它到最新点的距离
  const shift = Math.min((span - next) * ratio, latest - window[0] - next)
  const start = window[0] + shift
  return [Math.round(start), Math.round(start + next)]
}

/** 平移：窗口整个挪 delta 毫秒（正数往晚的方向，负数往早的方向）；右头不超过 latest */
export function panWindow(window: [number, number], delta: number, latest: number): [number, number] {
  let start = window[0] + delta
  let end = window[1] + delta
  if (end > latest) {
    start -= end - latest
    end = latest
  }
  return [Math.round(start), Math.round(end)]
}

/** 窗口里的那一段：两头边界的外面各多带一个点，曲线能画到边上。points 按时间排好了 */
export function sliceWindow(points: readonly Point[], start: number, end: number): Point[] {
  let low = 0
  let high = points.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (points[middle][0] < start) low = middle + 1
    else high = middle
  }
  let last = low
  let upper = points.length
  while (last < upper) {
    const middle = (last + upper) >> 1
    if (points[middle][0] <= end) last = middle + 1
    else upper = middle
  }
  return points.slice(Math.max(0, low - 1), Math.min(points.length, last + 1))
}

/** 某一时刻的读数：曲线上离它最近的那个点（时间差不超过 tolerance 毫秒才算），没有返回 null */
export function valueNear(points: readonly Point[], time: number, tolerance: number): number | null {
  if (!points.length) return null
  let low = 0
  let high = points.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (points[middle][0] < time) low = middle + 1
    else high = middle
  }
  let best: Point | null = null
  for (const index of [low - 1, low]) {
    const point = points[index]
    if (point && (!best || Math.abs(point[0] - time) < Math.abs(best[0] - time))) best = point
  }
  return best && Math.abs(best[0] - time) <= tolerance ? best[1] : null
}

/** 归一化：按这一段里的最小～最大折成 0～100；一直是一个数的放在 50。读数不是有限数的点（NaN 这类）折不了，还是断开 */
export function normalizePoints(points: readonly Point[]): Point[] {
  let low = Infinity
  let high = -Infinity
  for (const [, value] of points) {
    if (!Number.isFinite(value)) continue
    if (value < low) low = value
    if (value > high) high = value
  }
  const span = high - low
  return points.map(([time, value]) => [time, !Number.isFinite(value) ? Number.NaN : span > 0 ? ((value - low) / span) * 100 : 50])
}

/**
 * 只要 earliest 以后的点：更早的全丢掉，最早的那个留一个（曲线能连到窗口边上）。
 * 返回的还是原来那个数组时说明没丢东西
 */
export function trimToHorizon(points: Point[], earliest: number): Point[] {
  let low = 0
  let high = points.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (points[middle][0] < earliest) low = middle + 1
    else high = middle
  }
  return low <= 1 ? points : points.slice(low - 1)
}
