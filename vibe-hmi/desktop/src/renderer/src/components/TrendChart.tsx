/**
 * 趋势图（Apache ECharts）的封装：一条时间轴，若干条曲线。
 * 历史数据页用它；实时监控 2026-12-04 起改成分组分图（`components/trend/`），只借用这里的横轴时刻（`ChartXLabels`）。
 * 坐标轴、网格线、提示框的颜色取自组件库的主题令牌，深浅主题自动跟着变。
 *
 * 只打包用到的部分（折线图、坐标轴、提示框、图例、画布渲染），不引整个 echarts。
 */
import { useEffect, useMemo, useRef } from 'react'
import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { ComposeOption } from 'echarts/core'
// 坐标轴的选项类型只有完整的 echarts 入口才导出（echarts/core、echarts/components 里没有）；只用类型，不会把整个库打进来
import type { XAxisComponentOption, YAxisComponentOption } from 'echarts'
import type { LineSeriesOption } from 'echarts/charts'
import type { GridComponentOption, LegendComponentOption, TooltipComponentOption } from 'echarts/components'
import { theme } from 'antd'
import dayjs from 'dayjs'
import { chartColors } from '../theme'

echarts.use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

type Option = ComposeOption<
  LineSeriesOption | GridComponentOption | LegendComponentOption | TooltipComponentOption | XAxisComponentOption | YAxisComponentOption
>

/**
 * 一条曲线。points 是 [时间戳（毫秒）, 读数]；历史数据里读数为 null 表示设备回的不是有限数（NaN），曲线在这一下断开
 */
export interface TrendSeries {
  /** 提示框里显示的名字，一般写成"温度(℃)" */
  name: string
  points: [number, number | null][]
  /** 这条曲线的颜色；不给就按顺序用调色板。曲线会增减或者顺序会变的时候要给，颜色才固定 */
  color?: string
}

export interface TrendChartProps {
  series: TrendSeries[]
  /** 纵轴的名字；只有一条曲线时写"名称(单位)"，多条曲线单位可能不同，留空 */
  yName?: string
  /** 图的高度：给数字是固定高度，给 "100%" 是撑满父容器（父容器得有确定的高度） */
  height: number | string
  /** 图里自带图例（点一下能隐藏那一条）。页面自己画了可点的图例时关掉。默认开着 */
  showLegend?: boolean
  /** 横轴固定显示的时间段（毫秒时间戳）。不给就按数据的范围自动伸缩 */
  xWindow?: [number, number]
  /**
   * 横轴写几个时刻（设计稿里实时监控是 3 个：两头和中间；历史数据是 4 个：均分）。
   * 给了就按设计稿的排法自己写：第一块的头贴着图区左边、最后一块的尾贴着右边、中间的居中；不给就用组件库自己排的刻度
   */
  xTickCount?: number
  /** 横轴时刻的写法：time 是 14:31:05，hourMinute 是 13:30 */
  xLabelFormat?: 'time' | 'hourMinute'
  /** 读数最大的一条比其余各条都大 10 倍以上时，它单独画在右纵轴上。默认不开 */
  splitRightAxis?: boolean
}

/** 图区四边的距离（和设计稿一样）：左边留给纵轴的刻度，下边留给横轴的时刻 */
export type PlotInsets = { left: number; right: number; bottom: number }

/** 图区离画的这块地方四边的距离：左边留给纵轴的刻度，下边留给横轴的时刻 */
const PLOT = { left: 56, right: 16, top: 16, bottom: 30 }

/** 分了右纵轴时，图区右边留给右轴刻度的地方 */
const RIGHT_AXIS = 56

/**
 * 横轴上自己排的几块时刻（设计稿的样子，类名 chart-x-label）：每块 80 宽、字居中。
 * 第一块的头贴着图区左边（字的中点离左边 40），尾一块到图区右边止，中间的在均分点上居中；整块在图区下面 8 的地方。
 * plot 是图区左、右、下的距离（和 ECharts 的 grid 一致）。
 */
export function ChartXLabels({
  count,
  window,
  format = 'time',
  plot = PLOT
}: {
  count: number
  /** 现在显示的时间段；还没有（交给组件库自己定）时什么都不写 */
  window: [number, number] | undefined
  format?: 'time' | 'hourMinute'
  plot?: PlotInsets
}) {
  if (!window) return null
  return (
    <>
      {Array.from({ length: count }, (_, index) => {
        const first = index === 0
        const last = index === count - 1
        const fraction = count === 1 ? 0 : index / (count - 1)
        const time = window[0] + (window[1] - window[0]) * fraction
        const place = first
          ? { left: plot.left }
          : last
            ? { right: plot.right }
            : { left: `calc(${plot.left}px + (100% - ${plot.left + plot.right}px) * ${fraction})`, transform: 'translateX(-50%)' }
        return (
          <span key={index} className="chart-x-label" style={{ bottom: plot.bottom - 26, ...place }}>
            {dayjs(time).format(format === 'time' ? 'HH:mm:ss' : 'HH:mm')}
          </span>
        )
      })}
    </>
  )
}

export function TrendChart({
  series,
  yName,
  height,
  showLegend = true,
  xWindow,
  xTickCount,
  xLabelFormat = 'time',
  splitRightAxis = false
}: TrendChartProps) {
  const { token } = theme.useToken()
  // 令牌里没有"是不是深色"这一项：底色亮就是浅色主题
  const dark = isDark(token.colorBgContainer)
  const element = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  // 右纵轴上放第几条曲线（-1 是不分）
  const rightIndex = useMemo(() => (splitRightAxis ? rightAxisSeries(series) : -1), [series, splitRightAxis])
  const plot = { left: PLOT.left, right: rightIndex < 0 ? PLOT.right : RIGHT_AXIS, bottom: PLOT.bottom }

  // 只建一次图；容器大小变了让它跟着变
  useEffect(() => {
    if (!element.current) return
    const instance = echarts.init(element.current)
    chart.current = instance
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(element.current)
    return () => {
      observer.disconnect()
      instance.dispose()
      chart.current = null
    }
  }, [])

  // 数据或主题变了就整张重画（notMerge：series 条数变少时，多的那条不会留下来）
  useEffect(() => {
    chart.current?.setOption(
      buildOption(series, yName, showLegend, xWindow, Boolean(xTickCount), token, dark, rightIndex),
      { notMerge: true }
    )
  }, [series, yName, showLegend, xWindow, xTickCount, token, dark, rightIndex])

  return (
    <div style={{ position: 'relative', height }}>
      <div ref={element} style={{ height: '100%' }} />
      {xTickCount && <ChartXLabels count={xTickCount} window={xWindow} format={xLabelFormat} plot={plot} />}
    </div>
  )
}

function isDark(color: string): boolean {
  const match = color.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)
  if (!match) return false
  const [red, green, blue] = [1, 2, 3].map((index) => parseInt(match[index], 16))
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 128
}

/** 一根纵轴的范围和刻度 */
type AxisRange = { min: number; max: number; interval: number; decimals: number }

/**
 * 纵轴的范围和刻度：按数据的最小值、最大值定，上下各留一点，正好 5 条网格线（设计稿的样子）。
 * 没有数据时不加限制（交给组件库自己定）；所有的值都一样时上下各留 5%
 */
function yAxisRange(series: TrendSeries[]): AxisRange | null {
  let low = Infinity
  let high = -Infinity
  for (const item of series) {
    for (const [, value] of item.points) {
      if (value === null) continue
      if (value < low) low = value
      if (value > high) high = value
    }
  }
  if (low === Infinity) return null
  const pad = high === low ? Math.abs(low) * 0.05 || 1 : (high - low) * 0.08
  const min = low - pad
  const max = high + pad
  const interval = (max - min) / 4
  // 小数位数跟着刻度走：刻度 0.1 就写两位，0.01 写三位，最多四位
  const decimals = Math.min(4, Math.max(0, Math.ceil(-Math.log10(interval)) + 1))
  return { min, max, interval, decimals }
}

/**
 * 哪一条曲线该单独放到右纵轴上（设计稿 2026-12-04，用户选的）：读数（绝对值）最大的一条比其余各条都大 10 倍以上时是它，否则不分（-1）。
 * 比较时用"1 + 读数"，全是 0 的那几条不会把比值弄乱。只有一条曲线时不分。
 */
export function rightAxisSeries(series: TrendSeries[]): number {
  if (series.length < 2) return -1
  const peaks = series.map((item) => {
    let peak = 0
    for (const [, value] of item.points) if (value !== null) peak = Math.max(peak, Math.abs(value))
    return peak
  })
  let top = -1
  peaks.forEach((peak, index) => {
    if (top < 0 || peak > peaks[top]) top = index
  })
  return peaks.every((peak, index) => index === top || 1 + peaks[top] > 10 * (1 + peak)) ? top : -1
}

function buildOption(
  series: TrendSeries[],
  yName: string | undefined,
  showLegend: boolean,
  xWindow: [number, number] | undefined,
  ownXLabels: boolean,
  token: object,
  dark: boolean,
  rightIndex: number
): Option {
  const t = token as Record<string, string>
  const label = { color: t.colorTextSecondary, fontSize: 12 }
  const palette = chartColors(dark)
  // 一个点都没有时两条轴都不画（设计稿的"未采样"：图区是空的，只在中间写一句提示）
  const blank = series.every((item) => item.points.length === 0)
  const range = yAxisRange(rightIndex < 0 ? series : series.filter((_, index) => index !== rightIndex))
  const rangeRight = rightIndex < 0 ? null : yAxisRange([series[rightIndex]])
  // 刻度靠右对齐，离图区左边 10；小数位数跟着刻度走
  const axisLabel = (range: AxisRange | null) => ({ ...label, margin: 10, ...(range ? { formatter: (value: number) => value.toFixed(range.decimals) } : {}) })
  const bounds = (range: AxisRange | null) => (range ? { min: range.min, max: range.max, interval: range.interval } : {})
  const leftAxis: YAxisComponentOption = {
    type: 'value',
    show: !blank,
    name: yName,
    nameTextStyle: { color: t.colorTextSecondary, fontSize: 12, align: 'left' },
    nameGap: 12,
    ...bounds(range),
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: axisLabel(range),
    splitLine: { lineStyle: { color: t.colorBorder } }
  }
  // 右纵轴只写刻度，网格线由左轴画
  const rightAxis: YAxisComponentOption = {
    type: 'value',
    show: !blank,
    position: 'right',
    ...bounds(rangeRight),
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: axisLabel(rangeRight),
    splitLine: { show: false }
  }
  return {
    animation: false,
    color: palette,
    textStyle: { fontFamily: t.fontFamily },
    grid: { ...PLOT, right: rightIndex < 0 ? PLOT.right : RIGHT_AXIS, top: showLegend ? PLOT.top + 20 : PLOT.top },
    legend: {
      show: showLegend,
      top: 0,
      left: 0,
      icon: 'roundRect',
      itemWidth: 14,
      itemHeight: 4,
      itemGap: 16,
      inactiveColor: t.colorTextQuaternary,
      textStyle: { color: t.colorTextSecondary, fontSize: 12 }
    },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: t.colorBgElevated,
      borderColor: t.colorBorder,
      padding: [8, 12],
      textStyle: { color: t.colorText, fontSize: 12 },
      axisPointer: {
        type: 'line',
        lineStyle: { color: t.colorTextTertiary, type: 'dashed' },
        label: {
          // 轴上的时间标签默认写得很长，改成和界面里一致的短格式
          formatter: (params: { value?: unknown }): string => {
            const value = params.value
            return typeof value === 'number' ? dayjs(value).format('MM-DD HH:mm:ss') : String(value ?? '')
          }
        }
      }
    },
    xAxis: {
      type: 'time',
      show: !blank,
      min: xWindow?.[0],
      max: xWindow?.[1],
      // 横轴不画线（设计稿里只有横着的几条网格线）
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { ...label, show: !ownXLabels, hideOverlap: true },
      splitLine: { show: false }
    },
    yAxis: rightIndex < 0 ? [leftAxis] : [leftAxis, rightAxis],
    series: series.map((item, index) => {
      const color = item.color ?? palette[index % palette.length]
      return {
        name: item.name,
        type: 'line',
        yAxisIndex: rightIndex < 0 ? 0 : index === rightIndex ? 1 : 0,
        showSymbol: false,
        connectNulls: false,
        sampling: 'lttb',
        lineStyle: { width: 2, color },
        itemStyle: { color },
        emphasis: { focus: 'series' },
        data: item.points
      }
    })
  }
}
