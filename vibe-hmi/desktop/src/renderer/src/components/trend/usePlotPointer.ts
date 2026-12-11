/**
 * 趋势区里一张图上的鼠标操作（分组分图的图卡、叠加 / 归一化的宽图共用）：
 * 移动是悬浮（所有图同一条准线）、滚轮是缩放、按住拖动是平移、双击是回到最新，都交给 TrendController。
 */
import { useEffect, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { TrendController } from './TrendController'

/** 鼠标停在图上的那个点（屏幕上的坐标；提示框照它摆） */
export interface HoverAt {
  clientX: number
  clientY: number
}

/** 按住拖动超过这么多像素才算平移（不然是点一下） */
const DRAG_THRESHOLD = 4

/** 滚轮缩放每格缩多少 */
const ZOOM_STEP = 1.2

export interface PlotPointerOptions {
  controller: TrendController
  /** 现在看的窗口 */
  window: [number, number]
  /** 图区的宽（像素）：拖动平移时把像素换算成时间 */
  plotWidth: number
  /** 鼠标在图上移动（time 是停在的那一刻）和离开（time、at 是 null） */
  onHover: (time: number | null, at: HoverAt | null) => void
}

/** 图区在窗口里的位置（0～1） */
function fractionOf(clientX: number, rect: DOMRect): number {
  if (rect.width <= 0) return 0
  return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
}

export function usePlotPointer({ controller, window, plotWidth, onHover }: PlotPointerOptions) {
  const plotElement = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; moved: boolean } | null>(null)
  const span = Math.max(0, window[1] - window[0])

  // 滚轮缩放要拦住页面滚动：React 的 onWheel 是被动监听、拦不住，所以自己挂一个
  useEffect(() => {
    const element = plotElement.current
    if (!element) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      controller.zoom(fractionOf(event.clientX, element.getBoundingClientRect()), event.deltaY > 0 ? ZOOM_STEP : 1 / ZOOM_STEP)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [controller])

  return {
    plotElement,
    handlers: {
      onPointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
        if (event.button !== 0) return
        drag.current = { x: event.clientX, moved: false }
        event.currentTarget.setPointerCapture(event.pointerId)
      },
      onPointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
        const rect = event.currentTarget.getBoundingClientRect()
        onHover(window[0] + fractionOf(event.clientX, rect) * span, { clientX: event.clientX, clientY: event.clientY })
        if (!drag.current) return
        const moved = event.clientX - drag.current.x
        if (!drag.current.moved && Math.abs(moved) < DRAG_THRESHOLD) return
        drag.current.moved = true
        drag.current.x = event.clientX
        // 图跟着鼠标走：往右拖是看更早的
        controller.pan((-moved * span) / plotWidth)
      },
      onPointerUp(): void {
        drag.current = null
      },
      onPointerCancel(): void {
        drag.current = null
      },
      onPointerLeave(): void {
        onHover(null, null)
      },
      onDoubleClick(): void {
        controller.followLatest()
      }
    }
  }
}
