import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Card, Select, Space } from 'antd'
import { Eraser, Pause, Play, Plug, Plus } from '../components/icons'

import { api } from '../api'
import type { ParamDef } from '../api'
import { DeviceSelect } from '../components/DeviceSelect'
import { TrendChart, type TrendSeries } from '../components/TrendChart'
import { ControlLabel, EmptyHint, LegendItem, Metric, PageHeader, StatusTag } from '../components/ui'
import { useFeedback } from '../lib/feedback'
import { errorText, on } from '../lib/hmi'
import { useStore } from '../lib/store'
import { currentDevice, devices, setCurrentDevice } from '../state/devices'
import { pollState, pollStopped, startPolling, stopPolling } from '../state/monitor'
import { serialState } from '../state/serial'
import { theme as themeState } from '../state/theme'
import { chartColors } from '../theme'
import type { PageId } from './registry'

/**
 * 实时监控页：上面是每个采样点位的最新读数，下面是最近一段时间的曲线（撑满剩下的高度）。
 *
 * 内容的档次：
 *   一级  "开始采样"——没开始时它是这一页唯一的主操作；开始以后变成"暂停"
 *   二级  时间范围、曲线的显隐、"清除"
 * 轮询在后台里跑：这里只下命令（开始、暂停、换设备和间隔）和收每一轮的结果。
 * 离开这一页时如果还在采样，停下来（和旧界面一样：不看的时候不占着串口）。
 */

/** 时间范围：看多久、隔多久读一轮。点数大约都是 360 个 */
const TIME_RANGES = [
  { label: '1 分钟', seconds: 60, interval: 1 },
  { label: '10 分钟', seconds: 600, interval: 2 },
  { label: '1 小时', seconds: 3600, interval: 10 },
  { label: '1 天', seconds: 86_400, interval: 240 },
]

/** 每条曲线最多留多少个点（再早的丢掉，画多少个点都不卡） */
const TREND_POINTS = 360

type Reading = { ok: boolean; value: number | null; error: string }

export function MonitorPage({ onOpen }: { onOpen: (page: PageId) => void }) {
  const { message } = useFeedback()
  // 经 ref 取轻提示：message 每次渲染可能不是同一个对象，副作用里直接用会让副作用反复重建
  const toast = useRef(message)
  toast.current = message
  const connected = useStore(serialState)?.connected ?? false
  const deviceId = useStore(currentDevice)
  const deviceList = useStore(devices)
  const running = useStore(pollState)?.running ?? false
  const dark = useStore(themeState) === 'dark'
  const [params, setParams] = useState<ParamDef[]>([])
  const [range, setRange] = useState(0)
  /** 不画的曲线（点了曲线的小标签） */
  const [hidden, setHidden] = useState<string[]>([])
  /** 每个点位最新一轮的读数 */
  const [latest, setLatest] = useState<Record<string, Reading>>({})
  const [lastTick, setLastTick] = useState<number | null>(null)
  /**
   * 横轴的右端：采样时跟着最新一轮走；没在采样时停在"进这一页、换设备、换时间范围"的那一刻，之后不动（和旧界面一样）。
   * 不能在渲染时取当前时间——串口连着时页面每秒重画一次，横轴会自己往右滚，看起来像在采样
   */
  const [anchor, setAnchor] = useState(() => Date.now())
  /** 清空曲线之后靠它触发一次重画 */
  const [revision, setRevision] = useState(0)
  /** 每条曲线的点。放在 ref 里：每一轮往末尾追加，界面只按最新的读数重画 */
  const trend = useRef(new Map<string, [number, number][]>())
  const deviceIdRef = useRef(deviceId)
  deviceIdRef.current = deviceId
  const rangeRef = useRef(range)
  rangeRef.current = range

  const palette = useMemo(() => chartColors(dark), [dark])

  // 换设备：重读这台设备的采样参数，曲线和读数清空；正在采样的话换成采这台
  useEffect(() => {
    setParams([])
    setHidden([])
    setLatest({})
    setLastTick(null)
    setAnchor(Date.now())
    trend.current.clear()
    if (!deviceId) return
    let cancelled = false
    api.param.list({ device_id: deviceId, category: '采样参数' }).then(
      (list) => {
        if (cancelled) return
        setParams(list)
        for (const item of list) trend.current.set(item.name, [])
        if (pollState.get()?.running) {
          api.poll
            .start({ device_id: deviceId, interval_s: TIME_RANGES[rangeRef.current].interval })
            .then(pollState.set, (error) => toast.current.error(`没能开始采样：${errorText(error)}`))
        }
      },
      (error) => toast.current.error(`读取采样参数失败：${errorText(error)}`)
    )
    return () => {
      cancelled = true
    }
  }, [deviceId])

  // 每一轮的结果：记下最新读数，往曲线上追加一个点（没读到的不加点，曲线连过去）
  useEffect(() => {
    return on('poll.tick', (tick) => {
      if (tick.device_id !== deviceIdRef.current) return
      for (const [name, info] of Object.entries(tick.values)) {
        const points = trend.current.get(name)
        if (points && info.ok && info.value !== null) {
          points.push([tick.at, info.value])
          if (points.length > TREND_POINTS) points.splice(0, points.length - TREND_POINTS)
        }
      }
      setLatest(tick.values)
      setLastTick(tick.at)
    })
  }, [])

  // 轮询自己停了（串口断开之类）：说一声原因
  useEffect(() => {
    return pollStopped.subscribe(() => {
      const reason = pollStopped.get()?.reason
      if (reason) toast.current.warning(`采样已停止：${reason}`)
    })
  }, [])

  // 离开这一页时还在采样的话停下来
  useEffect(() => {
    return () => {
      if (pollState.get()?.running) api.poll.stop().then(pollState.set, () => undefined)
    }
  }, [])

  /** index 是时间范围的档位；换档位时要把新的档位传进来（这时 range 还没更新） */
  async function start(index = range): Promise<void> {
    if (!deviceId) return
    try {
      await startPolling(deviceId, TIME_RANGES[index].interval)
    } catch (error) {
      message.error(`没能开始采样：${errorText(error)}`)
    }
  }

  async function pause(): Promise<void> {
    try {
      await stopPolling()
    } catch (error) {
      message.error(`没能停止采样：${errorText(error)}`)
    }
  }

  function clear(): void {
    for (const points of trend.current.values()) points.length = 0
    setRevision((value) => value + 1)
    setLatest({})
  }

  function changeRange(next: number): void {
    setRange(next)
    // 不同档位读的间隔不一样，旧数据和新的接不上，清掉；正在采样就换成新的间隔（下一轮生效）
    clear()
    // 横轴回到"现在"：没在采样时停在换档位的那一刻，采样中下一轮来了接着走
    setLastTick(null)
    setAnchor(Date.now())
    if (running) void start(next)
  }

  async function changeDevice(next: string | undefined): Promise<void> {
    if (!next) return
    try {
      if (pollState.get()?.running) await stopPolling()
      await setCurrentDevice(next)
    } catch (error) {
      message.error(`切换设备失败：${errorText(error)}`)
    }
  }

  // 画在图上的曲线："曲线展示"不是"否"、也没被点掉的采样参数。
  // 颜色按参数在采样参数里的位置定（和旧界面一致），所以隐藏一条不会让别的换颜色
  const indexOf = (param: ParamDef): number => params.findIndex((item) => item.name === param.name)
  const series = useMemo<TrendSeries[]>(() => {
    const windowStart = (lastTick ?? anchor) - TIME_RANGES[range].seconds * 1000
    return params.flatMap((param) => {
      if (param.curve === '否' || hidden.includes(param.name)) return []
      const points = trend.current.get(param.name)
      if (!points?.length) return []
      const shown: [number, number][] = []
      for (const [time, value] of points) if (time >= windowStart) shown.push([time, value])
      const display = param.display || param.name
      return [
        {
          name: param.unit ? `${display}(${param.unit})` : display,
          color: palette[indexOf(param) % palette.length],
          points: shown,
        },
      ]
    })
    // revision 是"清空"的信号；indexOf 只读 params
  }, [params, hidden, lastTick, range, palette, revision, anchor])
  const only = series.length === 1 ? series[0].name : undefined

  const curveParams = params.filter((param) => param.curve !== '否')
  const now = lastTick ?? anchor
  const deviceName = deviceList.find((item) => item.id === deviceId)?.name

  return (
    <div className="page page-fill h-full">
      <PageHeader
        title="实时监控"
        subtitle={
          deviceName
            ? `${deviceName} · ${params.length ? `${params.length} 个采样点位` : '还没有采样参数'}`
            : '先选一台设备'
        }
        actions={[
          <ControlLabel key="label">设备</ControlLabel>,
          <DeviceSelect
            key="select"
            ariaLabel="监控的设备"
            value={deviceId}
            onChange={(next) => void changeDevice(next)}
            width={200}
          />,
        ]}
      />

      {!connected || !params.length ? (
        <Card
          size="small"
          className="flex min-h-0 flex-1 flex-col"
          title={
            <Space size={8}>
              实时点位
              <StatusTag tone="muted">未采样</StatusTag>
            </Space>
          }
          styles={{ body: { flex: 1, minHeight: 0, display: 'flex' } }}
        >
          <EmptyHint
            className="flex-1"
            icon={<Plug size={28} />}
            action={
              connected && !params.length ? (
                <Button type="primary" icon={<Plus />} onClick={() => onOpen('params')}>
                  去参数配置
                </Button>
              ) : undefined
            }
          >
            {!connected
              ? '串口未连接：在右上角连接串口后，就能开始采样'
              : '这台设备还没有采样参数：先在参数配置里加上"采样参数"，才能监控'}
          </EmptyHint>
        </Card>
      ) : (
        <>
          <Card
            size="small"
            title={
              <Space size={8}>
                实时点位
                <StatusTag tone={running ? 'ok' : 'muted'}>{running ? '采集中' : '未采样'}</StatusTag>
              </Space>
            }
          >
            <div className="grid grid-cols-4 gap-3">
              {params.map((param) => (
                <Metric
                  key={param.name}
                  label={param.display || param.name}
                  unit={param.unit}
                  value={metricValue(latest[param.name], param.decimals)}
                  status={metricStatus(latest[param.name], lastTick)}
                  error={metricError(latest[param.name])}
                  testId="metric-value"
                />
              ))}
            </div>
          </Card>

          <Card
            size="small"
            className="flex min-h-0 flex-1 flex-col"
            title="短周期趋势"
            styles={{ body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', rowGap: 12 } }}
          >
            {/* 图例在左、控件在右，中间撑开。图例每块 28 高、浅灰底；点一下隐藏 / 显示那条曲线 */}
            <div className="flex flex-wrap items-center gap-1.5">
              {curveParams.map((param) => (
                <LegendItem
                  key={param.name}
                  name={param.unit ? `${param.display || param.name}(${param.unit})` : param.display || param.name}
                  color={palette[indexOf(param) % palette.length]}
                  active={!hidden.includes(param.name)}
                  onClick={() =>
                    setHidden((current) =>
                      current.includes(param.name)
                        ? current.filter((item) => item !== param.name)
                        : [...current, param.name]
                    )
                  }
                />
              ))}
              <div className="flex-1" />
              {/* 右边的控件顶边对齐（设计稿），互相之间隔 8 */}
              <div className="flex items-start gap-2">
                <Select
                  aria-label="时间范围"
                  style={{ width: 110 }}
                  value={range}
                  onChange={changeRange}
                  options={TIME_RANGES.map((item, index) => ({ value: index, label: item.label }))}
                />
                {running ? (
                  // 采样中"暂停"是红色的实心按钮
                  <Button size="small" type="primary" danger icon={<Pause />} onClick={() => void pause()}>
                    暂停
                  </Button>
                ) : (
                  <Button size="small" type="primary" icon={<Play />} onClick={() => void start()}>
                    开始采样
                  </Button>
                )}
                <Button size="small" icon={<Eraser />} onClick={clear}>
                  清除
                </Button>
              </div>
            </div>
            {/* 图固定 224 高（设计稿）：上面 16、下面 30 留给刻度。还没有点的时候图中间是一句提示，横轴的时刻也不画（设计稿的"未采样"） */}
            <div className="relative">
              <TrendChart
                series={series}
                yName={only}
                height={224}
                showLegend={false}
                xWindow={[now - TIME_RANGES[range].seconds * 1000, now]}
                xTickCount={series.length > 0 ? 3 : undefined}
                xLabelFormat="time"
              />
              {series.length === 0 && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-fg-secondary">
                  点了「开始采样」后，这里画出最近一段时间的曲线
                </div>
              )}
            </div>
          </Card>
        </>
      )}
    </div>
  )
}

/** 一个点位的读数：读到了就按小数位格式化，没读到是 -- */
function metricValue(reading: Reading | undefined, decimals: number): string {
  if (!reading?.ok || reading.value === null || reading.value === undefined) return '--'
  return reading.value.toFixed(decimals)
}

/** 读数卡的状态行：读到了写"更新于"，还没读过写"还没有读到数据"，读失败时不写（由原因顶替） */
function metricStatus(reading: Reading | undefined, at: number | null): string | undefined {
  if (!reading) return '还没有读到数据'
  if (reading.ok && reading.value !== null && reading.value !== undefined) {
    return `更新于 ${at !== null ? new Date(at).toLocaleTimeString('sv-SE') : ''}`
  }
  return undefined
}

/** 读数卡读失败的原因（有它时状态行用红色显示它） */
function metricError(reading: Reading | undefined): string | undefined {
  if (!reading || (reading.ok && reading.value !== null && reading.value !== undefined)) return undefined
  return `读取失败：${reading.error || '无数据'}`
}
