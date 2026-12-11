import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, DatePicker, Form, Input, InputNumber, Select } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { CircleCheck, CircleDashed, CircleX, Pause, Play, TriangleAlert } from '../../components/icons'

import { api } from '../../api'
import type { GwCommValues, GwDeviceValues, GwFailure, GwRealtime, GwSensorStatus, GwThresholds } from '../../api'
import { DeviceSelect } from '../../components/DeviceSelect'
import { ControlLabel, Metric, PageHeader, StatusTag } from '../../components/ui'
import { useFeedback } from '../../lib/feedback'
import { errorText } from '../../lib/hmi'
import { useStore } from '../../lib/store'
import { currentDevice, devices, setCurrentDevice } from '../../state/devices'
import { refreshOverview } from '../../state/overview'
import { serialState } from '../../state/serial'
import { GwCard, GwTag, ReadButton, WriteButton, useDialogs } from './shared'

/**
 * 国网配置页：按国网协议读写设备的配置。左栏三张要写进设备的表（通信标识、基本信息、阈值），
 * 右栏两张设备报上来的实时数据（传感器状态、实时数据），可以自动采集。
 *
 * 内容的档次：
 *   一级  每张可写的卡片（通信标识、基本信息、阈值）有一个"写入"——这张卡片里唯一的主操作
 *   二级  "读取"、"自动采集"
 *   三级  状态标签（已同步 / 未同步、已采集 / 未采集）和更新时间
 *
 * 每张卡片自己记"表单和设备里的是不是一样"：改了任何一个字段就是"未同步"，读或写成功之后才是"已同步"。
 * 读和写的结果都用对话框显示，里面有请求和响应的报文——现场排错要靠它，这一点沿用旧界面。
 * 和旧界面不同的两处：写入之前先弹一次确认（改通信地址、波特率写错了设备就联系不上了）；
 * 还没读过传感器状态时显示"未采集"（旧界面默认显示红色的"异常"）。
 */

/** 波特率代码 → 显示 */
const BAUD_RATES = [
  { value: 0, label: '2400' },
  { value: 1, label: '4800' },
  { value: 2, label: '9600' },
  { value: 3, label: '19200' },
]
/** 奇偶校验位代码 → 显示 */
const PARITIES = [
  { value: 0, label: '无校验' },
  { value: 1, label: '奇校验' },
  { value: 2, label: '偶校验' },
]
const VERSION_LABELS = 'abcdefghijklmnopqrstuvwxyz'.split('')
const VERSION_NUMBERS = Array.from({ length: 10 }, (_, index) => String(index + 1).padStart(2, '0'))
const SERIAL_MIN = 300001
const SERIAL_MAX = 999999
/** 传感器状态的九个框：显示的名字、对话框里的全名、对应的字段（顺序固定） */
const SENSOR_KEYS = [
  'leak_alarm',
  'liquefaction_alarm',
  'lock2_wiring_fault',
  'lock1_wiring_fault',
  'alarm_wiring_fault',
  'lock2_action',
  'lock1_action',
  'alarm_action',
  'overpressure_alarm',
] as const
const SENSOR_NAMES = [
  '泄漏',
  '液化',
  '闭锁2接线',
  '闭锁1接线',
  '报警接线',
  '闭锁2动作',
  '闭锁1动作',
  '报警动作',
  '超压报警',
]
const SENSOR_LABELS = [
  '泄漏报警',
  '液化报警',
  '闭锁2接线故障',
  '闭锁1接线故障',
  '报警接线故障',
  '闭锁2动作',
  '闭锁1动作',
  '报警动作',
  '超压报警',
]
/** 温度压力密度数据：字段、显示名、单位、小数位 */
const REALTIME = [
  { key: 'density', label: '密度值', unit: 'MPa', decimals: 4 },
  { key: 'temp', label: '温度值', unit: '℃', decimals: 2 },
  { key: 'pressure', label: '相对压力', unit: 'MPa', decimals: 4 },
  { key: 'water', label: '微水', unit: 'ppm', decimals: 2 },
] as const
/** 阈值的四个字段 */
const THRESHOLDS = [
  { key: 'alarm', label: '报警节点阈值' },
  { key: 'lock1', label: '闭锁1阈值' },
  { key: 'lock2', label: '闭锁2阈值' },
  { key: 'overpress', label: '超压节点阈值' },
] as const
type ThresholdKey = (typeof THRESHOLDS)[number]['key']
/** 读取时设备返回"无效 / 未配置"的阈值在输入框里显示成这个；写入时原样保留设备的无效标记 */
const INVALID = '------'

interface CommForm {
  addr: number
  baud_code: number
  parity_code: number
  datetime: Dayjs
}

interface DeviceForm {
  model: string
  vendor: string
  ver_label: string
  ver_num: string
  serial: number
}

type ThresholdForm = Record<ThresholdKey, string>

/**
 * 按厂商代码、版本标签、版本号、产品序列号算出表计 ID（规则和后台的 gw.encode_meter_id 一致）。
 * 只用来在界面上实时显示；真正写入时后台按同样的字段重新算一遍。字段还不合法时返回 null。
 */
export function encodeMeterId(
  vendor: string,
  label: string,
  num: string,
  serial: number
): { h: string; d: string } | null {
  if (!/^[0-9a-f]{1,4}$/i.test(vendor)) return null
  const code = parseInt(vendor, 16)
  const labelValue = label.toLowerCase().charCodeAt(0) - 96 // a=1 … z=26
  const number = Number(num)
  if (!(labelValue >= 1 && labelValue <= 26) || !(number >= 1 && number <= 10)) return null
  if (!(Number.isInteger(serial) && serial >= SERIAL_MIN && serial <= SERIAL_MAX)) return null
  const bytes = [
    (code >> 8) & 0xff,
    code & 0xff,
    ((labelValue << 3) & 0xf8) | ((number >> 3) & 0x07),
    ((number << 5) & 0xe0) | ((serial >> 16) & 0x1f),
    (serial >> 8) & 0xff,
    serial & 0xff,
  ]
  return {
    h: bytes
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase(),
    d: `${String(code).padStart(5, '0')}-${label.toLowerCase()}-${num}-${String(serial).padStart(7, '0')}`,
  }
}

/** "自动采集"：每秒读一次，读了就交给 onData。不重叠：上一次没回来就跳过这一轮 */
function useAutoRead<T extends { ok: true }>(
  active: boolean,
  read: (deviceId: string) => Promise<T | GwFailure>,
  onData: (value: T) => void
): { status: 'idle' | 'live' | 'lost'; time: string } {
  const [status, setStatus] = useState<'idle' | 'live' | 'lost'>('idle')
  const [time, setTime] = useState('')
  const latest = useRef({ read, onData })
  latest.current = { read, onData }
  const inFlight = useRef(false)

  useEffect(() => {
    if (!active) return
    let cancelled = false
    const tick = async (): Promise<void> => {
      if (inFlight.current) return
      // 没连接串口时读不到：标成"未采集"，不去占串口
      if (!serialState.get()?.connected) {
        setStatus('lost')
        return
      }
      const deviceId = currentDevice.get()
      if (!deviceId) return
      inFlight.current = true
      try {
        const result = await latest.current.read(deviceId)
        if (cancelled) return
        if (result.ok) {
          latest.current.onData(result)
          setStatus('live')
          setTime(new Date().toLocaleTimeString('sv-SE'))
        } else {
          setStatus('lost')
        }
      } catch {
        if (!cancelled) setStatus('lost')
      } finally {
        inFlight.current = false
      }
    }
    setStatus('live')
    void tick()
    const timer = window.setInterval(() => void tick(), 1000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [active])

  return { status, time }
}

export function GwConfigPage() {
  const { confirm } = useFeedback()
  const dialogs = useDialogs()
  const connected = useStore(serialState)?.connected ?? false
  const deviceId = useStore(currentDevice)
  const deviceList = useStore(devices)
  const [commForm] = Form.useForm<CommForm>()
  const [deviceForm] = Form.useForm<DeviceForm>()
  const [thresholdForm] = Form.useForm<ThresholdForm>()
  const [commSynced, setCommSynced] = useState(true)
  const [deviceSynced, setDeviceSynced] = useState(true)
  const [thresholdSynced, setThresholdSynced] = useState(true)
  /** 三张表各自最后一次读或写成功的时间（卡片右上角的"更新：…"） */
  const [commAt, setCommAt] = useState('')
  const [deviceAt, setDeviceAt] = useState('')
  const [thresholdAt, setThresholdAt] = useState('')
  /** 正在做的那一个操作（同一时间只做一个，按钮各自显示进行中） */
  const [busy, setBusy] = useState<string | null>(null)
  const [sensor, setSensor] = useState<GwSensorStatus | null>(null)
  const [sensorAuto, setSensorAuto] = useState(false)
  /** 传感器类型标识：只有读设备基本信息时才返回 */
  const [sensorType, setSensorType] = useState('')
  const [realtime, setRealtime] = useState<GwRealtime | null>(null)
  const [realtimeAuto, setRealtimeAuto] = useState(false)
  const sensorRead = useAutoRead<GwSensorStatus>(sensorAuto, (id) => api.gw.readSensor(id), setSensor)
  const realtimeRead = useAutoRead<GwRealtime>(realtimeAuto, (id) => api.gw.readRealtime(id), setRealtime)
  /** 进入页面时的时间（日期时间字段的初始值） */
  const openedAt = useMemo(() => dayjs(), [])

  const deviceValues = Form.useWatch([], deviceForm) as Partial<DeviceForm> | undefined
  const meterId = useMemo(
    () =>
      deviceValues
        ? encodeMeterId(
            deviceValues.vendor ?? '',
            deviceValues.ver_label ?? '',
            deviceValues.ver_num ?? '',
            Number(deviceValues.serial)
          )
        : null,
    [deviceValues]
  )
  const slave = deviceList.find((device) => device.id === deviceId)?.slave_id
  const clock = (): string => new Date().toLocaleTimeString('sv-SE')
  /** 三张表的表单：标签在左（名称宽度 + 12 的间隔，写在各张表的 labelCol 里），一行两个字段 */
  const formLayout = (labelWidth: number) => ({
    layout: 'horizontal' as const,
    labelAlign: 'left' as const,
    labelCol: { flex: `${labelWidth + 12}px` },
    wrapperCol: { flex: 'auto' },
    requiredMark: false,
    className: 'form-rows form-label-12',
  })

  /** 跑一次读或写：成功交给 onOk，失败（设备没应答、值不合法）弹出原因和明细 */
  async function run<T extends { ok: true }>(
    key: string,
    action: '读取' | '写入',
    request: () => Promise<T | GwFailure>,
    onOk: (result: T) => void
  ): Promise<void> {
    if (!deviceId) {
      dialogs.error(`${action}失败`, '没有设备：先在设备管理里添加一台设备。')
      return
    }
    if (!connected) {
      dialogs.error(`${action}失败`, `串口未连接：连接串口后才能${action}。`)
      return
    }
    setBusy(key)
    try {
      const result = await request()
      if (!result.ok) {
        // 写入失败时后台给的原因是"第几步、哪一步、为什么"
        const write = action === '写入'
        dialogs.error(`${action}失败`, write ? `${result.reason}，后面的步骤没有执行。` : result.reason, result.lines)
      } else {
        onOk(result)
      }
    } catch (error) {
      dialogs.error(`${action}失败`, errorText(error))
    } finally {
      setBusy(null)
    }
  }

  async function changeDevice(next: string | undefined): Promise<void> {
    if (!next) return
    try {
      await setCurrentDevice(next)
    } catch (error) {
      dialogs.error('切换设备失败', errorText(error))
    }
  }

  // ===== 表计通信标识 =====

  async function readComm(): Promise<void> {
    await run(
      'comm-read',
      '读取',
      () => api.gw.readComm(deviceId),
      (result) => {
        const [year, month, day, hour, minute, second] = result.datetime
        const when = dayjs(new Date(year, month - 1, day, hour, minute, second))
        commForm.setFieldsValue({
          addr: result.addr,
          baud_code: result.baud_code,
          parity_code: result.parity_code,
          // 设备返回的日期 / 时间不对时退回当前时间
          datetime: when.isValid() ? when : dayjs(),
        })
        setCommSynced(true)
        setCommAt(clock())
        // 读回来的地址就是设备现在的地址，设备列表里的从站地址跟着变
        void refreshOverview()
        dialogs.success('读取成功', `已从设备（从机地址 ${slave ?? '—'}）读取国网协议参数。`, {
          fields: [
            { label: '通信地址', value: result.addr },
            {
              label: '波特率',
              value: BAUD_RATES.find((item) => item.value === result.baud_code)?.label ?? result.baud_code,
            },
            {
              label: '奇偶校验位',
              value: PARITIES.find((item) => item.value === result.parity_code)?.label ?? result.parity_code,
            },
            {
              label: '日期时间',
              value: when.isValid() ? when.format('YYYY-MM-DD HH:mm:ss') : '—',
            },
          ],
          log: result.log,
        })
      }
    )
  }

  async function writeComm(): Promise<void> {
    let values: CommForm
    try {
      values = await commForm.validateFields()
    } catch {
      return // 表单已经把问题标在字段上了
    }
    const payload: GwCommValues = {
      addr: values.addr,
      baud_code: values.baud_code,
      parity_code: values.parity_code,
      datetime: [
        values.datetime.year(),
        values.datetime.month() + 1,
        values.datetime.date(),
        values.datetime.hour(),
        values.datetime.minute(),
        values.datetime.second(),
      ],
    }
    const lines = [
      `从机地址（当前）：${slave ?? '—'}`,
      `通信地址（待写入）：${payload.addr}`,
      `波特率：${BAUD_RATES.find((item) => item.value === payload.baud_code)?.label ?? payload.baud_code}`,
      `奇偶校验位：${PARITIES.find((item) => item.value === payload.parity_code)?.label ?? payload.parity_code}`,
      `日期时间：${values.datetime.format('YYYY-MM-DD HH:mm:ss')}`,
    ]
    if (!connected) {
      dialogs.info('待写入的国网协议参数（预览）', '串口未连接，以下参数还没有写入设备。', lines)
      return
    }
    const ok = await confirm({
      title: '把表计通信标识写入设备？',
      content: `会分 4 步写入（波特率 → 奇偶校验位 → 日期时间 → 通信地址）。通信地址：${slave ?? '—'} → ${payload.addr}；写错了设备可能就联系不上了，确认无误再继续。`,
      okText: '写入',
    })
    if (!ok) return
    await run(
      'comm-write',
      '写入',
      () => api.gw.writeComm(payload, deviceId),
      (result) => {
        setCommSynced(true)
        setCommAt(clock())
        void refreshOverview()
        dialogs.success('写入成功', `国网协议参数已分 4 步写入设备（从机地址 ${result.slave}）。`, {
          lines: [
            ...lines,
            payload.addr === result.slave
              ? '通信地址没有变'
              : `通信地址：${result.slave} → ${payload.addr}（设备地址已同步）`,
          ],
          log: result.log,
        })
      }
    )
  }

  // ===== 设备基本信息标识 =====

  async function readDevice(): Promise<void> {
    await run(
      'device-read',
      '读取',
      () => api.gw.readDevice(deviceId),
      (result) => {
        deviceForm.setFieldsValue({
          model: result.model,
          vendor: result.vendor_hex,
          ver_label: result.ver_label,
          ver_num: result.ver_num,
          serial: result.serial,
        })
        setSensorType(result.sensor_type)
        setDeviceSynced(true)
        setDeviceAt(clock())
        dialogs.success('读取成功', `已从设备（从机地址 ${slave ?? '—'}）读取设备基本信息标识。`, {
          fields: [
            { label: '设备型号', value: result.model },
            { label: '厂商代码', value: result.vendor_hex },
            { label: '版本标签', value: result.ver_label },
            { label: '版本号', value: result.ver_num },
            { label: '产品序列号', value: result.serial },
            { label: '表计 ID（H）', value: result.meter_id_h },
            { label: '表计 ID（D）', value: result.meter_id_d },
            { label: '传感器类型', value: result.sensor_type },
          ],
          log: result.log,
        })
      }
    )
  }

  async function writeDevice(): Promise<void> {
    let values: DeviceForm
    try {
      values = await deviceForm.validateFields()
    } catch {
      return
    }
    if (!meterId) {
      dialogs.error('表计 ID（H）还没有生成', '厂商代码、版本标签、版本号、产品序列号还没填好。')
      return
    }
    const payload: GwDeviceValues = {
      model: values.model.trim(),
      vendor: values.vendor.trim(),
      ver_label: values.ver_label,
      ver_num: values.ver_num,
      serial: values.serial,
    }
    const lines = [
      `设备型号：${payload.model}`,
      `厂商代码：${payload.vendor.toUpperCase()}`,
      `版本标签：${payload.ver_label}`,
      `版本号：${payload.ver_num}`,
      `产品序列号：${payload.serial}`,
      `表计 ID（H）：${meterId.h}`,
    ]
    if (!connected) {
      dialogs.info('待写入的设备信息（预览）', '串口未连接，以下内容还没有写入设备。', lines)
      return
    }
    const ok = await confirm({
      title: '把设备基本信息写入设备？',
      content: '会分 2 步写入（表计 ID → 设备型号），写入后覆盖设备里原来的值。',
      okText: '写入',
    })
    if (!ok) return
    await run(
      'device-write',
      '写入',
      () => api.gw.writeDevice(payload, deviceId),
      (result) => {
        setDeviceSynced(true)
        setDeviceAt(clock())
        dialogs.success('写入成功', `设备基本信息标识已分 2 步写入设备（从机地址 ${slave ?? '—'}）。`, {
          lines,
          log: result.log,
        })
      }
    )
  }

  // ===== 传感器状态、温度压力密度数据 =====

  async function readSensor(): Promise<void> {
    await run(
      'sensor-read',
      '读取',
      () => api.gw.readSensor(deviceId),
      (result) => {
        setSensor(result)
        dialogs.success('读取成功', `已从设备（从机地址 ${slave ?? '—'}）读取传感器状态。`, {
          fields: [
            {
              label: '传感器状态',
              value: result.sensor_status ? '异常' : '正常',
            },
            ...SENSOR_KEYS.map((key, index) => ({
              label: SENSOR_LABELS[index],
              value: result[key] ? '异常' : '正常',
            })),
          ],
          log: result.log,
        })
      }
    )
  }

  async function readRealtime(): Promise<void> {
    await run(
      'realtime-read',
      '读取',
      () => api.gw.readRealtime(deviceId),
      (result) => {
        setRealtime(result)
        dialogs.success('读取成功', `已从设备（从机地址 ${slave ?? '—'}）读取温度压力密度数据。`, {
          fields: REALTIME.map((metric) => ({
            label: metric.label,
            value:
              result[metric.key] === null
                ? '------（无效 / 未配置）'
                : (result[metric.key] as number).toFixed(metric.decimals),
          })),
          log: result.log,
        })
      }
    )
  }

  // ===== 阈值 =====

  async function readThresholds(): Promise<void> {
    await run(
      'threshold-read',
      '读取',
      () => api.gw.readThresholds(deviceId),
      (result) => {
        thresholdForm.setFieldsValue(
          Object.fromEntries(
            THRESHOLDS.map(({ key }) => [key, result[key] === null ? INVALID : (result[key] as number).toFixed(4)])
          ) as ThresholdForm
        )
        setThresholdSynced(true)
        setThresholdAt(clock())
        dialogs.success('读取成功', `已从设备（从机地址 ${slave ?? '—'}）读取阈值参数。`, {
          fields: THRESHOLDS.map(({ key, label }) => ({
            label,
            value: result[key] === null ? '------（无效 / 未配置）' : (result[key] as number).toFixed(4),
          })),
          log: result.log,
        })
      }
    )
  }

  async function writeThresholds(): Promise<void> {
    let text: ThresholdForm
    try {
      text = await thresholdForm.validateFields()
    } catch {
      return
    }
    const values = Object.fromEntries(
      THRESHOLDS.map(({ key }) => [key, text[key] === INVALID ? null : Number(text[key])])
    ) as Omit<GwThresholds, 'ok' | 'log'>
    const shown = THRESHOLDS.map(
      ({ key, label }) => `${label}：${values[key] === null ? 'FFFFFFFF（无效 / 未配置）' : text[key]}`
    )
    if (!connected) {
      dialogs.info('待写入的阈值（预览）', '串口未连接，以下阈值还没有写入设备。', shown)
      return
    }
    const ok = await confirm({
      title: '把阈值写入设备？',
      content: '会分 4 步写入（报警节点 → 闭锁 1 → 闭锁 2 → 超压节点），写入后覆盖设备里原来的值。',
      okText: '写入',
    })
    if (!ok) return
    await run(
      'threshold-write',
      '写入',
      () => api.gw.writeThresholds(values, deviceId),
      (result) => {
        setThresholdSynced(true)
        setThresholdAt(clock())
        dialogs.success('写入成功', `阈值参数已分 4 步写入设备（从机地址 ${slave ?? '—'}）。`, {
          lines: shown,
          log: result.log,
        })
      }
    )
  }

  const syncTag = (synced: boolean, yes = '已同步', no = '未同步') =>
    synced ? <GwTag tone="ok">{yes}</GwTag> : <GwTag tone="warn">{no}</GwTag>
  // 采集中：主色的标签里带着最后一轮的时间；没在采集时黄色标签写原因
  const collectTag = (active: boolean, read: { status: 'idle' | 'live' | 'lost'; time: string }) =>
    active && read.status === 'live' && read.time ? (
      <GwTag tone="primary">采集中 · {read.time}</GwTag>
    ) : (
      <GwTag tone="warn">{active || read.status === 'idle' ? '未采集' : '已停止'}</GwTag>
    )
  // 一个传感器节点的状态：读过了是"正常 / 异常"，还没读是"未采集"（旧界面没读时显示红色的"异常"，这里不沿用）
  const sensorTag = (fault: boolean | undefined) =>
    fault === undefined ? (
      <StatusTag tone="muted">未采集</StatusTag>
    ) : fault ? (
      <StatusTag tone="danger">异常</StatusTag>
    ) : (
      <StatusTag tone="ok">正常</StatusTag>
    )
  const sensorIcon = (fault: boolean | undefined) => {
    if (fault === undefined) return <CircleDashed size={16} className="text-fg-muted" />
    return fault ? (
      <CircleX size={16} style={{ color: 'var(--color-danger)' }} />
    ) : (
      <CircleCheck size={16} style={{ color: 'var(--color-success)' }} />
    )
  }
  const faultNames = sensor
    ? SENSOR_KEYS.filter((key) => sensor[key]).map((key) => SENSOR_NAMES[SENSOR_KEYS.indexOf(key)])
    : []
  // 设备自己的总体状态位（Bit0）。它和九个节点各看各的，不是"九个里有没有异常"的意思
  const deviceFault = sensor?.sensor_status ?? false
  // 汇总那一行按九个节点算（2026-12-04 用户验收：超压报警是异常，这一行却写"全部正常"——原来只看了总体位）：
  // 有节点异常是红的（浅红底、警示图标，右边列出是哪几个）；总体位异常、九个节点却都正常也是红的（设备报了异常、没指明是哪一个）；
  // 都正常是绿的勾；还没读是灰的虚线圈
  const summary = !sensor
    ? {
        icon: <CircleDashed size={16} className="text-fg-muted" />,
        text: `${SENSOR_KEYS.length} 个节点还没有读取`,
        danger: false,
      }
    : faultNames.length
      ? {
          icon: <TriangleAlert size={16} style={{ color: 'var(--color-danger)' }} />,
          text: `${SENSOR_KEYS.length} 个节点里 ${faultNames.length} 个异常`,
          danger: true,
        }
      : deviceFault
        ? {
            icon: <TriangleAlert size={16} style={{ color: 'var(--color-danger)' }} />,
            text: `传感器状态异常，${SENSOR_KEYS.length} 个节点都正常`,
            danger: true,
          }
        : {
            icon: <CircleCheck size={16} style={{ color: 'var(--color-success)' }} />,
            text: `${SENSOR_KEYS.length} 个节点全部正常`,
            danger: false,
          }

  /** 三张表的卡头右边："更新"时间（读过或写过才有）、读取、写入 */
  const formExtra = (at: string, readKey: string, writeKey: string, read: () => void, write: () => void) => (
    <>
      {at && <span className="text-xs text-fg-secondary">更新：{at}</span>}
      <ReadButton onClick={read} loading={busy === readKey} />
      <WriteButton onClick={write} loading={busy === writeKey} />
    </>
  )
  /** 实时两张卡的卡头右边：读取、自动采集（采集中变成红色的"停止采集"） */
  const liveExtra = (readKey: string, read: () => void, active: boolean, toggle: (next: boolean) => void) => (
    <>
      <ReadButton onClick={read} loading={busy === readKey} />
      {active ? (
        <Button size="small" type="text" danger icon={<Pause />} onClick={() => toggle(false)}>
          停止采集
        </Button>
      ) : (
        <Button size="small" type="text" icon={<Play />} onClick={() => toggle(true)}>
          自动采集
        </Button>
      )}
    </>
  )

  const deviceName = deviceList.find((item) => item.id === deviceId)?.name

  return (
    <div className="page h-full">
      <PageHeader
        title="国网配置"
        subtitle={deviceName ? `${deviceName} · 国网协议的参数、信息和实时数据` : '国网协议的参数、信息和实时数据'}
        actions={[
          <ControlLabel key="label">设备</ControlLabel>,
          <DeviceSelect
            key="select"
            ariaLabel="国网配置的设备"
            value={deviceId}
            onChange={(next) => void changeDevice(next)}
            width={200}
          />,
        ]}
      />
      {/* 左栏 520 放三张表，右栏放剩下的；两栏都只包住自己的内容，长了整页滚动（设计稿） */}
      <div className="grid items-start gap-4" style={{ gridTemplateColumns: '520px minmax(0, 1fr)' }}>
        <div className="flex flex-col gap-4">
          <GwCard
            title="表计通信标识"
            tag={syncTag(commSynced)}
            extra={formExtra(
              commAt,
              'comm-read',
              'comm-write',
              () => void readComm(),
              () => void writeComm()
            )}
          >
            <Form<CommForm>
              name="gw-comm"
              form={commForm}
              {...formLayout(72)}
              initialValues={{
                addr: 1,
                baud_code: 2,
                parity_code: 0,
                datetime: openedAt,
              }}
              onValuesChange={() => setCommSynced(false)}
            >
              <div className="grid grid-cols-2 gap-x-6">
                <Form.Item
                  name="addr"
                  label="通信地址"
                  rules={[
                    { required: true, message: '填 1 到 247 之间的整数' },
                    {
                      type: 'integer',
                      min: 1,
                      max: 247,
                      message: '通信地址必须是 1 到 247 之间的整数',
                    },
                  ]}
                >
                  <InputNumber style={{ width: '100%' }} min={1} max={247} precision={0} aria-label="通信地址" />
                </Form.Item>
                <Form.Item name="baud_code" label="波特率">
                  <Select options={BAUD_RATES} aria-label="波特率" />
                </Form.Item>
              </div>
              <div className="grid grid-cols-2 gap-x-6">
                <Form.Item name="parity_code" label="奇偶校验位">
                  <Select options={PARITIES} aria-label="奇偶校验位" />
                </Form.Item>
                <Form.Item name="datetime" label="日期时间" rules={[{ required: true, message: '选一个日期时间' }]}>
                  {/* 不带日历小图标（设计稿没有，框也窄）；点进去照样能选日期和时间 */}
                  <DatePicker
                    showTime={{ format: 'HH:mm' }}
                    format="YYYY-MM-DD HH:mm"
                    suffixIcon={null}
                    style={{ width: '100%' }}
                    aria-label="日期时间"
                  />
                </Form.Item>
              </div>
            </Form>
          </GwCard>

          <GwCard
            title="设备基本信息标识"
            tag={syncTag(deviceSynced)}
            extra={formExtra(
              deviceAt,
              'device-read',
              'device-write',
              () => void readDevice(),
              () => void writeDevice()
            )}
          >
            <Form<DeviceForm>
              name="gw-device"
              form={deviceForm}
              {...formLayout(84)}
              initialValues={{
                model: '',
                vendor: '',
                ver_label: 'a',
                ver_num: '01',
                serial: 600001,
              }}
              onValuesChange={() => setDeviceSynced(false)}
            >
              {/* 这六项排在同一个网格里，三行，行之间也是 12 */}
              <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                <Form.Item
                  name="model"
                  label="设备型号"
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: '填写设备型号',
                    },
                  ]}
                >
                  <Input placeholder="如：R1.5G 1.1.52601" maxLength={16} aria-label="设备型号" />
                </Form.Item>
                <Form.Item
                  name="vendor"
                  label="厂商代码"
                  rules={[
                    { required: true, message: '填写厂商代码' },
                    {
                      pattern: /^[0-9a-fA-F]{1,4}$/,
                      message: '厂商代码是十六进制，如 C1C4',
                    },
                  ]}
                >
                  <Input placeholder="如：C1C4" maxLength={4} aria-label="厂商代码" />
                </Form.Item>
                <Form.Item name="ver_label" label="版本标签">
                  <Select options={VERSION_LABELS.map((item) => ({ value: item }))} aria-label="版本标签" />
                </Form.Item>
                <Form.Item name="ver_num" label="版本号">
                  <Select options={VERSION_NUMBERS.map((item) => ({ value: item }))} aria-label="版本号" />
                </Form.Item>
                <Form.Item
                  name="serial"
                  label="产品序列号"
                  rules={[
                    { required: true, message: '填写产品序列号' },
                    {
                      type: 'integer',
                      min: SERIAL_MIN,
                      max: SERIAL_MAX,
                      message: `产品序列号在 ${SERIAL_MIN} 到 ${SERIAL_MAX} 之间`,
                    },
                  ]}
                >
                  <InputNumber
                    style={{ width: '100%' }}
                    min={SERIAL_MIN}
                    max={SERIAL_MAX}
                    precision={0}
                    aria-label="产品序列号"
                  />
                </Form.Item>
                <Form.Item label="传感器类型">
                  <Input
                    readOnly
                    className="gw-readonly"
                    value={sensorType}
                    placeholder="读取后显示"
                    aria-label="传感器类型"
                  />
                </Form.Item>
              </div>
              {/* 表计 ID 是算出来的，各占一整行；名称比上面三行的长 12 */}
              <div>
                <Form.Item label="表计 ID（H）" labelCol={{ flex: '108px' }}>
                  <Input
                    readOnly
                    className="gw-readonly font-mono"
                    value={meterId?.h ?? ''}
                    placeholder="自动生成（只读）"
                    aria-label="表计 ID（H）"
                  />
                </Form.Item>
              </div>
              <div>
                <Form.Item label="表计 ID（D）" labelCol={{ flex: '108px' }}>
                  <Input
                    readOnly
                    className="gw-readonly font-mono"
                    value={meterId?.d ?? ''}
                    placeholder="自动生成（只读）"
                    aria-label="表计 ID（D）"
                  />
                </Form.Item>
              </div>
            </Form>
          </GwCard>

          <GwCard
            title="阈值设置"
            tag={syncTag(thresholdSynced, '已同步', '未保存')}
            extra={formExtra(
              thresholdAt,
              'threshold-read',
              'threshold-write',
              () => void readThresholds(),
              () => void writeThresholds()
            )}
          >
            <Form<ThresholdForm>
              name="gw-threshold"
              form={thresholdForm}
              {...formLayout(96)}
              initialValues={{ alarm: '', lock1: '', lock2: '', overpress: '' }}
              onValuesChange={() => setThresholdSynced(false)}
            >
              {([0, 2] as const).map((start) => (
                <div key={start} className="grid grid-cols-2 gap-x-6">
                  {THRESHOLDS.slice(start, start + 2).map(({ key, label }) => (
                    <Form.Item
                      key={key}
                      name={key}
                      label={label}
                      rules={[
                        {
                          required: true,
                          message: '填一个数字，或保持 ------ 表示不修改',
                        },
                        {
                          validator: (_, value: string) =>
                            value === INVALID || !Number.isNaN(Number(value))
                              ? Promise.resolve()
                              : Promise.reject(new Error('不是有效的数字')),
                        },
                      ]}
                    >
                      <Input placeholder={label} aria-label={label} />
                    </Form.Item>
                  ))}
                </div>
              ))}
            </Form>
          </GwCard>
        </div>

        <div className="flex flex-col gap-4">
          <GwCard
            title="传感器状态"
            tag={collectTag(sensorAuto, sensorRead)}
            extra={liveExtra('sensor-read', () => void readSensor(), sensorAuto, setSensorAuto)}
          >
            <div className="grid grid-cols-2 gap-2">
              {SENSOR_KEYS.map((key, index) => (
                // 九个节点两两一行，最后一个自己占一整行（设计稿）
                <div
                  key={key}
                  data-testid={`sensor-${key}`}
                  className={`flex h-10 items-center gap-2 rounded-md px-3${index % 2 === 0 && index === SENSOR_KEYS.length - 1 ? ' col-span-2' : ''}`}
                  style={{ background: 'var(--color-alt)' }}
                >
                  {sensorIcon(sensor ? sensor[key] : undefined)}
                  <span className="min-w-0 flex-1 truncate text-sm">{SENSOR_NAMES[index]}</span>
                  {sensorTag(sensor ? sensor[key] : undefined)}
                </div>
              ))}
              <div
                data-testid="sensor-summary"
                className="col-span-2 flex h-10 items-center gap-2 rounded-md px-3"
                style={{
                  background: summary.danger ? 'var(--color-danger-soft)' : 'var(--color-alt)',
                }}
              >
                {summary.icon}
                <span
                  className="min-w-0 flex-1 truncate text-sm font-bold"
                  style={summary.danger ? { color: 'var(--color-danger)' } : undefined}
                >
                  {summary.text}
                </span>
                {faultNames.length > 0 && <StatusTag tone="danger">{faultNames.join('、')}</StatusTag>}
              </div>
            </div>
          </GwCard>

          <GwCard
            title="实时数据"
            tag={collectTag(realtimeAuto, realtimeRead)}
            extra={liveExtra('realtime-read', () => void readRealtime(), realtimeAuto, setRealtimeAuto)}
          >
            <div className="grid grid-cols-2 gap-3">
              {REALTIME.map((metric) => {
                const value = realtime?.[metric.key]
                return (
                  <Metric
                    key={metric.key}
                    label={metric.label}
                    unit={metric.unit}
                    value={value == null ? '--' : value.toFixed(metric.decimals)}
                    status={
                      realtime && value == null
                        ? undefined
                        : realtime
                          ? `更新于 ${realtimeRead.time}`
                          : '还没有读到数据'
                    }
                    error={realtime && value == null ? '读取失败：设备返回无效 / 未配置' : undefined}
                    testId={`realtime-${metric.key}`}
                  />
                )
              })}
            </div>
          </GwCard>
        </div>
      </div>
    </div>
  )
}
