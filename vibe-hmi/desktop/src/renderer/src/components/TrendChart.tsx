/**
 * 趋势图（Apache ECharts）的封装：一条时间轴，若干条曲线。
 * 实时监控和历史数据两页都用它；坐标轴、网格线、提示框的颜色取自组件库的主题令牌，深浅主题自动跟着变。
 *
 * 只打包用到的部分（折线图、坐标轴、提示框、图例、画布渲染），不引整个 echarts。
 */
import { useEffect, useRef } from 'react'
import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { ComposeOption } from 'echarts/core'
import type { LineSeriesOption } from 'echarts/charts'
import type { GridComponentOption, LegendComponentOption, TooltipComponentOption } from 'echarts/components'
import { theme } from 'antd'
import dayjs from 'dayjs'
import { chartColors } from '../theme'

echarts.use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

type Option = ComposeOption<LineSeriesOption | GridComponentOption | LegendComponentOption | TooltipComponentOption>

/** 一条曲线。points 是 [时间戳（毫秒）, 读数]，读数为 null 表示这一下没读到（曲线在这里断开） */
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
}

/** 图区离画的这块地方四边的距离（和设计稿一样）：左边留给纵轴的刻度，下边留给横轴的时刻 */
const PLOT = { left: 56, right: 16, top: 16, bottom: 30 }

export function TrendChart({ series, yName, height, showLegend = true, xWindow, xTickCount, xLabelFormat = 'time' }: TrendChartProps) {
  const { token } = theme.useToken()
  // 令牌里没有"是不是深色"这一项：底色亮就是浅色主题
  const dark = isDark(token.colorBgContainer)
  const element = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)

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
    chart.current?.setOption(buildOption(series, yName, showLegend, xWindow, Boolean(xTickCount), token, dark), { notMerge: true })
  }, [series, yName, showLegend, xWindow, xTickCount, token, dark])

  return (
    <div style={{ position: 'relative', height }}>
      <div ref={element} style={{ height: '100%' }} />
      {xTickCount &&
        xWindow &&
        Array.from({ length: xTickCount }, (_, index) => {
          const first = index === 0
          const last = index === xTickCount - 1
          const fraction = xTickCount === 1 ? 0 : index / (xTickCount - 1)
          const time = xWindow[0] + (xWindow[1] - xWindow[0]) * fraction
          // 每块 80 宽、字居中：头一块从图区左边起（字的中点离左边 40），尾一块到图区右边止，中间的在均分点上居中
          const place = first
            ? { left: PLOT.left }
            : last
              ? { right: PLOT.right }
              : { left: `calc(${PLOT.left}px + (100% - ${PLOT.left + PLOT.right}px) * ${fraction})`, transform: 'translateX(-50%)' }
          return (
            <span key={index} className="chart-x-label" style={place}>
              {dayjs(time).format(xLabelFormat === 'time' ? 'HH:mm:ss' : 'HH:mm')}
            </span>
          )
        })}
    </div>
  )
}

function isDark(color: string): boolean {
  const match = color.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)
  if (!match) return false
  const [red, green, blue] = [1, 2, 3].map((index) => parseInt(match[index], 16))
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 128
}

/**
 * 纵轴的范围和刻度：按数据的最小值、最大值定，上下各留一点，正好 5 条网格线（设计稿的样子）。
 * 没有数据时不加限制（交给组件库自己定）；所有的值都一样时上下各留 5%
 */
function yAxisRange(series: TrendSeries[]): { min: number; max: number; interval: number; decimals: number } | null {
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

function buildOption(
  series: TrendSeries[],
  yName: string | undefined,
  showLegend: boolean,
  xWindow: [number, number] | undefined,
  ownXLabels: boolean,
  token: object,
  dark: boolean
): Option {
  const t = token as Record<string, string>
  const label = { color: t.colorTextSecondary, fontSize: 12 }
  const palette = chartColors(dark)
  const range = yAxisRange(series)
  // 一个点都没有时两条轴都不画（设计稿的"未采样"：图区是空的，只在中间写一句提示）
  const blank = series.every((item) => item.points.length === 0)
  return {
    animation: false,
    color: palette,
    textStyle: { fontFamily: t.fontFamily },
    grid: { ...PLOT, top: showLegend ? PLOT.top + 20 : PLOT.top },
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
    yAxis: {
      type: 'value',
      show: !blank,
      name: yName,
      nameTextStyle: { color: t.colorTextSecondary, fontSize: 12, align: 'left' },
      nameGap: 12,
      ...(range ? { min: range.min, max: range.max, interval: range.interval } : {}),
      axisLine: { show: false },
      axisTick: { show: false },
      // 刻度靠右对齐，离图区左边 10；小数位数跟着刻度走
      axisLabel: { ...label, margin: 10, ...(range ? { formatter: (value: number) => value.toFixed(range.decimals) } : {}) },
      splitLine: { lineStyle: { color: t.colorBorder } }
    },
    series: series.map((item, index) => {
      const color = item.color ?? palette[index % palette.length]
      return {
        name: item.name,
        type: 'line',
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
