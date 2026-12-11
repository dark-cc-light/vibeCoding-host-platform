/**
 * 时间范围：看多久、隔多久读一轮。实时监控的趋势区和页面都用它（换档位时后台的采样间隔也跟着换）
 */
export interface TimeRange {
  label: string
  /** 横轴看多少秒 */
  seconds: number
  /** 隔多少秒读一轮 */
  interval: number
}

/** 四档，点数大约都是 360 个 */
export const TIME_RANGES: TimeRange[] = [
  { label: '1 分钟', seconds: 60, interval: 1 },
  { label: '10 分钟', seconds: 600, interval: 2 },
  { label: '1 小时', seconds: 3600, interval: 10 },
  { label: '1 天', seconds: 86_400, interval: 240 }
]
