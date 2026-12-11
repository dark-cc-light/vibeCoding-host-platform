import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Card, Space } from 'antd'
import dayjs from 'dayjs'
import { ChevronDown, ChevronUp, Plug, Plus } from '../components/icons'

import { api } from '../api'
import type { ParamDef } from '../api'
import type { ParamValue, SpecialValue } from '../../../shared/protocol'
import { DeviceSelect } from '../components/DeviceSelect'
import { TrendArea } from '../components/trend/TrendArea'
import { TrendController, useTrend } from '../components/trend/TrendController'
import { TIME_RANGES } from '../components/trend/timeRanges'
import { trimToHorizon, type CurveDef } from '../components/trend/trendMath'
import { ControlLabel, EmptyHint, IconButton, Metric, PageHeader, StatusTag } from '../components/ui'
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
 * 实时监控页：上面是每个采样点位的最新读数（能收起），下面是最近一段时间的趋势区（撑满剩下的高度）。
 *
 * 趋势区 2026-12-04 按用户给的需求重做（components/trend/）：不同量纲的曲线各画各的（分组独立分图，默认），
 * 另有叠加、归一化两种画法；所有图共用一个时间窗口，悬浮时同一条准线、一个提示框，缩放、平移同步；每张图自己的纵轴量程。
 * 分组、显隐、量程这些设置由 TrendController 存在本机；这里只下命令、收每一轮的读数。
 *
 * 内容的档次：
 *   一级  "开始采样"——没开始时它是这一页唯一的主操作；开始以后变成"暂停"
 *   二级  画法、曲线、自动量程、时间范围、"清除"
 * 轮询在后台里跑：这里只下命令（开始、暂停、换设备和间隔）和收每一轮的结果。
 * 离开这一页时如果还在采样，停下来（和旧界面一样：不看的时候不占着串口）。
 */

/** 每条曲线最多留多少个点（各档位都到不了，防万一） */
const TREND_POINTS = 4000

/** 实时点位卡收起没有，存在界面的本地存储里（和设备无关） */
const TILES_KEY = 'vibe-hmi:monitor:tiles'

/**
 * 每个点位一轮的读数。没读到（ok 是 false）value 是 null；
 * 读到了、但设备回的不是有限数（传感器没启动时微水回 NaN）value 是文字 "NaN"——那也是设备给的数，照实显示，不算读取失败（和旧界面一样）
 */
type Reading = ParamValue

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
  /** 能画的曲线（"曲线展示"不是"否"的采样参数），交给趋势区 */
  const curves = useMemo<CurveDef[]>(() => params.filter((param) => param.curve !== '否').map(toCurve), [params])
  /** 每个点位最新一轮的读数 */
  const [latest, setLatest] = useState<Record<string, Reading>>({})
  /** 同一份读数（趋势区卡头上的当前值）：没读到是 null，NaN 是文字 */
  const readings = useMemo<Record<string, Reading['value']>>(
    () => Object.fromEntries(Object.entries(latest).map(([name, reading]) => [name, reading.ok ? reading.value : null])),
    [latest]
  )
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

  // 趋势区的状态（时间窗口、纵轴、分组、显隐）归 TrendController 管：换设备、换档位、换主题、来新数据时告诉它
  const [controller] = useState(() => new TrendController())
  const trendState = useTrend(controller)
  useEffect(() => {
    controller.setDevice(deviceId)
  }, [controller, deviceId])
  useEffect(() => {
    controller.setRange(TIME_RANGES[range])
  }, [controller, range])
  useEffect(() => {
    controller.setPalette(palette)
  }, [controller, palette])
  useEffect(() => {
    controller.setSource({ curves, points: trend.current, latest: readings, lastTick, anchor, revision })
  }, [controller, curves, readings, lastTick, anchor, revision])

  // 实时点位卡收起没有（用户 2026-12-04 要的）：收起后趋势区多出一大块
  const [tilesCollapsed, setTilesCollapsed] = useState(readTilesCollapsed)
  useEffect(() => {
    try {
      window.localStorage.setItem(TILES_KEY, tilesCollapsed ? '1' : '0')
    } catch {
      // 存不下就算了，这一回照样能用
    }
  }, [tilesCollapsed])

  // 换设备：重读这台设备的采样参数，曲线和读数清空；正在采样的话换成采这台
  useEffect(() => {
    setParams([])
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

  // 每一轮的结果：记下最新读数，往曲线上追加一个点（没读到的不加点，曲线连过去）。
  // 设备回 NaN 的也是一个点（曲线在这一下断开，提示框里照实写 NaN）：后台发来的是文字，Number('NaN') 就是那个数。
  // 曲线只留"当前档位时长两倍"以内的（放大时往回看用得上），更早的丢掉
  useEffect(() => {
    return on('poll.tick', (tick) => {
      if (tick.device_id !== deviceIdRef.current) return
      const horizon = tick.at - TIME_RANGES[rangeRef.current].seconds * 2000
      for (const [name, info] of Object.entries(tick.values)) {
        let points = trend.current.get(name)
        if (!points) continue
        if (points.length && points[0][0] < horizon) {
          points = trimToHorizon(points, horizon)
          trend.current.set(name, points)
        }
        if (info.ok && info.value !== null) {
          points.push([tick.at, typeof info.value === 'number' ? info.value : Number(info.value)])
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

  const device = deviceList.find((item) => item.id === deviceId)
  const deviceName = device?.name
  // 页头的设备下拉要放得下"设备名 (slave 地址)"：名字长的时候跟着变宽，最窄 200（设计稿）
  const deviceSelectWidth = useMemo(() => (device ? fitSelectWidth(`${device.name} (slave ${device.slave_id})`) : 200), [device])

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
            width={deviceSelectWidth}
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
            className={tilesCollapsed ? 'tiles-card is-collapsed' : 'tiles-card'}
            title={
              <Space size={8}>
                实时点位
                <StatusTag tone={running ? 'ok' : 'muted'}>{running ? '采集中' : '未采样'}</StatusTag>
              </Space>
            }
            extra={
              <IconButton
                label={tilesCollapsed ? '展开点位' : '收起点位'}
                className="icon-btn-sm icon-btn-plain"
                onClick={() => setTilesCollapsed((value) => !value)}
              >
                {tilesCollapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
              </IconButton>
            }
          >
            <div className={tilesCollapsed ? 'hidden' : 'grid grid-cols-4 gap-3'}>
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
            className="trend-card flex min-h-0 flex-1 flex-col"
            title="短周期趋势"
            // 跟着最新时右边是操作提示；缩放、拖动过之后写现在看的窗口
            extra={
              trendState.follow ? (
                <span className="text-xs text-fg-secondary">滚轮缩放 · 拖动平移 · 双击回到最新</span>
              ) : (
                <span className="text-xs" style={{ color: 'var(--color-primary)' }} data-testid="trend-window">
                  {formatWindow(trendState.window)}
                </span>
              )
            }
            styles={{ body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', rowGap: 12 } }}
          >
            <TrendArea
              controller={controller}
              ranges={TIME_RANGES}
              range={range}
              onChangeRange={changeRange}
              running={running}
              onStart={() => void start()}
              onPause={() => void pause()}
              onClear={clear}
            />
          </Card>
        </>
      )}
    </div>
  )
}

/** 一个采样参数变成趋势区的一条曲线：设备量程里填了数字才带上 */
function toCurve(param: ParamDef): CurveDef {
  const min = toNumber(param.min)
  const max = toNumber(param.max)
  return {
    name: param.name,
    display: param.display || param.name,
    unit: param.unit,
    decimals: param.decimals,
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max })
  }
}

/** 参数配置里填的范围：能当成数字的转成数字，没填或不是数字就没有 */
function toNumber(value: number | string): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  const text = value.trim()
  if (!text) return undefined
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** 实时点位卡是不是收着的 */
function readTilesCollapsed(): boolean {
  try {
    return window.localStorage.getItem(TILES_KEY) === '1'
  } catch {
    return false
  }
}

/** 一个下拉框放得下这段文字要多宽：文字的宽 + 两头的内边距和右边的箭头（组件库默认样式的下拉框）。最窄 200 */
function fitSelectWidth(text: string): number {
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return 200
  context.font = `14px ${getComputedStyle(document.body).fontFamily}`
  return Math.max(200, Math.ceil(context.measureText(text).width) + 48)
}

/** 缩放、拖动之后的窗口说明："已缩放：14:31:20 ～ 14:31:40（20 秒）" */
function formatWindow(window: [number, number]): string {
  const seconds = Math.round((window[1] - window[0]) / 1000)
  const duration =
    seconds % 3600 === 0 ? `${seconds / 3600} 小时` : seconds % 60 === 0 ? `${seconds / 60} 分钟` : `${seconds} 秒`
  return `已缩放：${dayjs(window[0]).format('HH:mm:ss')} ～ ${dayjs(window[1]).format('HH:mm:ss')}（${duration}）`
}

/** 读到了的读数：数字，或者设备回的 NaN 这样的文字；没读到（这一轮读失败，或者还没读过）是 undefined */
function readValue(reading: Reading | undefined): number | SpecialValue | undefined {
  if (!reading?.ok || reading.value === null || reading.value === undefined) return undefined
  return reading.value
}

/** 一个点位的读数：读到了就按小数位格式化，没读到是 --；设备回的 NaN 照实写 */
function metricValue(reading: Reading | undefined, decimals: number): string {
  const value = readValue(reading)
  if (value === undefined) return '--'
  return typeof value === 'string' ? value : value.toFixed(decimals)
}

/** 读数卡的状态行：读到了写"更新于"，还没读过写"还没有读到数据"，读失败时不写（由原因顶替） */
function metricStatus(reading: Reading | undefined, at: number | null): string | undefined {
  if (!reading) return '还没有读到数据'
  if (readValue(reading) !== undefined) {
    return `更新于 ${at !== null ? new Date(at).toLocaleTimeString('sv-SE') : ''}`
  }
  return undefined
}

/** 读数卡读失败的原因（有它时状态行用红色显示它） */
function metricError(reading: Reading | undefined): string | undefined {
  if (!reading || readValue(reading) !== undefined) return undefined
  return `读取失败：${reading.error || '无数据'}`
}
