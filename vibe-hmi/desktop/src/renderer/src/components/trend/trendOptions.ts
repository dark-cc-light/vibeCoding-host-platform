/**
 * 趋势区里 ECharts 的画法（只组选项，不碰界面）：分组分图的小图（一根纵轴）、叠加的宽图（每个分组一根纵轴）、
 * 归一化的宽图（0～100）。时间轴不画（时刻是自己的文字 ChartXLabels），没有提示框和图例（趋势区自己画）。
 * 抽稀用 ECharts 自带的 lttb，不另写。
 */
import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { ComposeOption } from 'echarts/core'
// 坐标轴的选项类型只有完整的 echarts 入口才导出（echarts/core、echarts/components 里没有）；只用类型，不会把整个库打进来
import type { XAxisComponentOption, YAxisComponentOption } from 'echarts'
import type { LineSeriesOption } from 'echarts/charts'
import type { GridComponentOption } from 'echarts/components'
import { normalizePoints, type AxisRange } from './trendMath'
import type { CardModel, TrendSeriesModel } from './TrendController'

echarts.use([LineChart, GridComponent, CanvasRenderer])

export type TrendOption = ComposeOption<LineSeriesOption | GridComponentOption | XAxisComponentOption | YAxisComponentOption>

/** 画图要用的主题里的三个值 */
export interface ChartColors {
  secondary: string
  border: string
  fontFamily: string
}

/** 图区离图四边的距离（和 ECharts 的 grid 一样） */
export interface Plot {
  left: number
  right: number
  top: number
  bottom: number
}

/** 分组分图的小图：左边留给纵轴刻度、下边留给横轴的时刻；图比图卡窄，两边各 14（设计稿） */
export const PANE_PLOT: Plot = { left: 52, right: 12, top: 6, bottom: 22 }

/** 宽图上、下留的地方 */
const WIDE_TOP = 6
const WIDE_BOTTOM = 22

/** 叠加的宽图里相邻两根纵轴隔多远；两边各最多两根（第二根在外面），再多的分组不显示刻度 */
const AXIS_GAP = 44

/** 一根纵轴的刻度：靠外对齐，离图区 10，12 的字；小数位数跟着刻度走（数值轴的刻度是数字，formatter 的参数就是 number） */
function axisLabel(colors: ChartColors, decimals: number, percent = false) {
  return {
    color: colors.secondary,
    fontSize: 12,
    margin: 10,
    formatter: (value: number) => value.toFixed(decimals) + (percent ? '%' : '')
  }
}

/** 一根纵轴的骨架：不画轴线和刻度线 */
function axisBase(show: boolean, range: AxisRange | null, colors: ChartColors, percent = false): YAxisComponentOption {
  return {
    type: 'value',
    show: show && range !== null,
    ...(range ? { min: range.min, max: range.max, interval: range.interval } : {}),
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: axisLabel(colors, range?.decimals ?? 0, percent)
  }
}

function line(item: TrendSeriesModel, data: [number, number][], yAxisIndex: number): LineSeriesOption {
  return {
    type: 'line',
    name: item.display,
    yAxisIndex,
    showSymbol: false,
    connectNulls: false,
    sampling: 'lttb',
    lineStyle: { width: 2, color: item.color },
    itemStyle: { color: item.color },
    data
  }
}

/** 分组分图的小图：自己一根纵轴；一个点都没有时两条轴都不画 */
export function paneOption(series: TrendSeriesModel[], y: AxisRange | null, hasPoints: boolean, window: [number, number], colors: ChartColors): TrendOption {
  return {
    animation: false,
    textStyle: { fontFamily: colors.fontFamily },
    grid: PANE_PLOT,
    xAxis: { type: 'time', show: false, min: window[0], max: window[1] },
    yAxis: { ...axisBase(hasPoints, y, colors), splitLine: { lineStyle: { color: colors.border } } },
    series: series.map((item) => line(item, hasPoints ? item.points : [], 0))
  }
}

/** 宽图（叠加 / 归一化）的图区：左边、右边按那一边纵轴的根数留地方（一根 52，两根 96） */
export function widePlot(cards: Pick<CardModel, 'hasPoints'>[], normalized: boolean): Plot {
  if (normalized) return { left: 52, right: 12, top: WIDE_TOP, bottom: WIDE_BOTTOM }
  const left = cards.filter((_, index) => index % 2 === 0).length
  const right = cards.length - left
  return { left: left > 1 ? 96 : 52, right: right > 1 ? 96 : right > 0 ? 52 : 12, top: WIDE_TOP, bottom: WIDE_BOTTOM }
}

/**
 * 宽图的画法。叠加：第 1、3 个分组在左（第 3 个在外面），第 2、4 个在右，各按自己的量程画，网格线只由第一根画，
 * 第 5 个分组起不显示刻度；归一化：每条曲线按自己在窗口里的最小～最大折成 0～100%，只有一根轴。
 */
export function wideOption(cards: CardModel[], window: [number, number], normalized: boolean, colors: ChartColors): TrendOption {
  const hasPoints = cards.some((card) => card.hasPoints)
  const normalizedRange: AxisRange = { min: 0, max: 100, interval: 25, decimals: 0 }
  const grid = { lineStyle: { color: colors.border } }
  return {
    animation: false,
    textStyle: { fontFamily: colors.fontFamily },
    grid: widePlot(cards, normalized),
    xAxis: { type: 'time', show: false, min: window[0], max: window[1] },
    yAxis: normalized
      ? [{ ...axisBase(hasPoints, normalizedRange, colors, true), splitLine: grid }]
      : cards.map((card, index): YAxisComponentOption => ({
          ...axisBase(hasPoints && index < 4, card.y, colors),
          position: index % 2 === 0 ? 'left' : 'right',
          offset: Math.floor(index / 2) * AXIS_GAP,
          splitLine: index === 0 ? grid : { show: false }
        })),
    series: cards.flatMap((card, index) =>
      card.series.map((item) => line(item, hasPoints ? (normalized ? normalizePoints(item.points) : item.points) : [], normalized ? 0 : index))
    )
  }
}
