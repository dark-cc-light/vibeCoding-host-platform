/**
 * 趋势区里的一张图（分组分图的小图、叠加 / 归一化的宽图共用）：一个 ECharts 实例 + 横轴的三个时刻 + 准线 + 接鼠标的图区。
 * 画什么由调用方给（trendOptions.ts）；鼠标操作在 usePlotPointer 里。
 * ECharts 的实例归这里管：挂上时建、跟着尺寸变、卸载时销毁。
 */
import { useEffect, useRef, useState } from 'react'
import * as echarts from 'echarts/core'
import { ChartXLabels } from '../TrendChart'
import type { TrendController } from './TrendController'
import { usePlotPointer, type HoverAt } from './usePlotPointer'
import type { Plot, TrendOption } from './trendOptions'

export interface TrendPlotProps {
  option: TrendOption
  /** 图区离图四边的距离（和 option 里的 grid 一致） */
  plot: Plot
  /** 整张图的高 */
  height: number
  window: [number, number]
  /** 鼠标停在图上的那一刻；没停是 null */
  hover: number | null
  /** 有没有点（没有时横轴的时刻不写） */
  hasPoints: boolean
  controller: TrendController
  onHover: (time: number | null, at: HoverAt | null) => void
}

export function TrendPlot({ option, plot, height, window, hover, hasPoints, controller, onHover }: TrendPlotProps) {
  const chartElement = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  const [width, setWidth] = useState(0)
  const span = Math.max(0, window[1] - window[0])
  const plotWidth = Math.max(1, width - plot.left - plot.right)
  const { plotElement, handlers } = usePlotPointer({ controller, window, plotWidth, onHover })

  // 只建一次图；宽度跟着容器量（准线的位置、拖动平移的换算都要用图区的宽）
  useEffect(() => {
    const element = chartElement.current
    if (!element) return
    const instance = echarts.init(element)
    chart.current = instance
    const observer = new ResizeObserver(() => {
      setWidth(element.clientWidth)
      instance.resize()
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      instance.dispose()
      chart.current = null
    }
  }, [])

  // 选项变了就整张重画（notMerge：曲线条数变少时，多的那条不会留下来）
  useEffect(() => {
    chart.current?.setOption(option, { notMerge: true })
  }, [option])

  /** 鼠标停在窗口里的位置（0～1）；没停、或者停的那一刻不在现在看的窗口里，是 null */
  const hoverFraction = hover === null || span <= 0 ? null : Math.min(1, Math.max(0, (hover - window[0]) / span))
  const cursorX = hoverFraction === null ? 0 : plot.left + hoverFraction * plotWidth

  return (
    <div className="relative" style={{ height }}>
      <div ref={chartElement} style={{ position: 'absolute', inset: 0 }} data-testid="trend-chart" />
      {/* 三个时刻：两头和中间（设计稿），整块在图区下面 8 */}
      {hasPoints && <ChartXLabels count={3} window={window} plot={plot} />}
      {hoverFraction !== null && (
        <div
          className="trend-cursor"
          data-testid="trend-cursor"
          data-x={cursorX.toFixed(1)}
          style={{ left: cursorX, top: plot.top, height: height - plot.top - plot.bottom }}
        />
      )}
      <div
        ref={plotElement}
        className="trend-plot"
        style={{ left: plot.left, right: plot.right, top: plot.top, bottom: plot.bottom }}
        data-testid="trend-plot"
        {...handlers}
      />
    </div>
  )
}
