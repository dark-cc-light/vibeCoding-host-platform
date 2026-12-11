import { call } from './lib/hmi'
import type { SerialStats } from '../../shared/protocol'

/**
 * 后台方法的类型声明，和 vibe-hmi/src/service/api.py 的方法表一一对应。界面迁移到哪一页就补哪一组。
 * 方法抛错的约定：参数不对、业务上做不了时抛 BackendError，message 是可以直接显示给用户的中文
 */

export interface AppInfo {
  name: string
  version: string
  /** 数据目录（config/ save/ history/ 所在的位置） */
  root: string
  python: string
  /** 后台进程的 pid */
  pid: number
  /** "Windows 10 (10.0.19045)" 这样的运行平台 */
  platform: string
  /** 后台进程启动的时刻（Unix 时间戳，毫秒） */
  started_at: number
}

export interface SerialState {
  connected: boolean
  port: string
  stats: SerialStats
}

export interface SerialSettings {
  port: string
  baudrate: number
  bytesize: number
  parity: 'N' | 'E' | 'O'
  stopbits: 1 | 1.5 | 2
}

export interface DeviceSummary {
  id: string
  name: string
  slave_id: number
  desc: string
  location: string
  param_count: number
}

/** 新增、修改设备时填的内容 */
export type DeviceFields = Omit<DeviceSummary, 'id' | 'param_count'>

/** 一条参数定义（params.json 里的一项） */
export interface ParamDef {
  name: string
  display: string
  address: string
  category: string
  type: string
  access: string
  curve: string
  unit: string
  decimals: number
  /** 范围的最小值、最大值：能当成数字的存成数字，没填的是空串 */
  min: number | string
  max: number | string
  desc: string
}

/** 新增、修改参数时交给后台的内容：和 ParamDef 相同，只是数字可以写成字符串，没填的可以是 null */
export type ParamInput = Omit<ParamDef, 'decimals' | 'min' | 'max'> & {
  decimals?: number | string | null
  min?: number | string | null
  max?: number | string | null
}

/** 保存参数时校验没过：每个有问题的字段和原因 */
export type ParamRejection = { ok: false; errors: Record<string, string> }

/** 离线判定策略 */
export interface OfflinePolicy {
  enable: boolean
  /** 离线阈值，单位见 unit */
  timeout: number
  unit: string
  scope: string
  /** 历史数据保留天数，0 表示永久保留 */
  history_retention_days?: number
}

/** 一条报警记录 */
export interface AlarmRecord {
  id: number
  /** 产生的时间 YYYY-MM-DD HH:MM:SS.mmm */
  time: string
  device_id: string
  /** 设备名；设备已经删了的就还是 id */
  device_name: string
  content: string
  level: string
  acknowledged: boolean
  ack_user: string
  ack_time: string
}

export interface AlarmFilter {
  device_id?: string
  level?: string
  unacknowledged?: boolean
  start_time?: string
  end_time?: string
}

/** 能查历史数据的设备：现存设备，加上已经删了但库里还有数据的 */
export interface HistoryDevice {
  id: string
  /** 设备名；已删除的是"id（已删除）" */
  name: string
  deleted: boolean
}

/** 某设备能画的采样参数 */
export interface HistoryParam {
  name: string
  display: string
  unit: string
}

/**
 * 一条采样记录。value 为 null 表示设备回的不是有限数（传感器没启动时回 NaN；库里存成 NULL）——那也是采到的数据，
 * 历史页的曲线在这一下断开、导出时写 NaN。读失败的采样不进历史库
 */
export interface HistoryRow {
  param_name: string
  /** YYYY-MM-DD HH:MM:SS.mmm（本地时间） */
  timestamp: string
  value: number | null
}

/** 一段时间（本地时间，YYYY-MM-DD HH:MM:SS）。查询时两个都要给；统计、删除时不给就是全部 */
export interface TimeRange {
  start_time?: string
  end_time?: string
}

/** 删除前预览：有多少条采样、报警，其中未确认的报警几条 */
export interface HistoryCount {
  samples: number
  alarms: number
  unacked: number
}

/** 历史库的概况（系统设置页）。oldest / newest 是库里最早、最晚一条记录的时间，没有记录是 null */
export interface HistorySummary {
  samples: number
  alarms: number
  unacked: number
  oldest: string | null
  newest: string | null
  /** 库文件占了多少字节 */
  db_bytes: number
}

/** 一个目录（连带子目录）的占用 */
export interface DirUsage {
  bytes: number
  files: number
}

export interface StorageUsage {
  root: string
  dirs: Record<'config' | 'save' | 'history', DirUsage>
}

/** 清理串口日志之前先看一眼：会删掉几个文件、多少字节 */
export interface LogScan {
  /** 保留最近几天 */
  days: number
  dir: string
  files: number
  bytes: number
  kept: number
}

/** 按保留天数清理过期的采样和报警 */
export interface PurgeResult {
  days: number
  samples: number
  alarms: number
  unack_count: number
  summary: HistorySummary
}

/** 导出诊断包的结果 */
export interface DiagnosticsFile {
  path: string
  files: number
  bytes: number
}

/** 一个模型提供商配置。完整的 API Key 不出后台：这里只有打码后的那一位 */
export interface ModelConfig {
  id: string
  provider: string
  base_url: string
  model: string
  enabled: boolean
  /** "••••" 加最后四位 */
  api_key_masked: string
  has_key: boolean
}

/** 提供商列表和当前启用的那一个（AI 助手用的是启用的那一个） */
export interface ModelsState {
  models: ModelConfig[]
  active: ModelConfig | null
}

/** 新增、修改提供商配置时交给后台的内容。修改时 api_key 留空就是不改 */
export interface ModelInput {
  id?: string
  provider: string
  base_url: string
  api_key: string
  model: string
  enabled: boolean
}

/** 测试连接的结果（后台放到工作线程里做，结果走 job.done） */
export interface ConnectionTest {
  ok: boolean
  /** 连接正常时模型的回答 */
  reply?: string
  /** 连不上时的原因 */
  error?: string
}

/** 对话历史里的一条（用户或助手的文字）。工具调用的过程不进历史 */
export interface AssistantMessage {
  role: 'user' | 'assistant'
  content: string
}

/** AI 助手的现状：对话历史、是不是正在回答、用的是哪个模型 */
export interface AssistantState {
  messages: AssistantMessage[]
  busy: boolean
  active: ModelConfig | null
}

/** 国网协议：一次收发的记录（给人看的报文） */
export interface GwLogItem {
  label: string
  /** 请求帧，"01 66 …" */
  request: string
  /** 回包，"01 66 …" */
  response: string
}

/** 国网协议：和设备打交道失败。reason 是一句话，lines 是明细（哪一步、请求、回包） */
export interface GwFailure {
  ok: false
  reason: string
  lines: string[]
}

/** 表计通信标识 */
export interface GwCommValues {
  /** 想让设备变成的通信地址（1～247） */
  addr: number
  /** 0=2400 1=4800 2=9600 3=19200 */
  baud_code: number
  /** 0=无校验 1=奇校验 2=偶校验 */
  parity_code: number
  /** 年、月、日、时、分、秒 */
  datetime: number[]
}

export interface GwCommResult extends GwCommValues {
  ok: true
  /** 写入时帧里用的从机地址（设备当时的地址） */
  slave?: number
  log: GwLogItem[]
}

/** 设备基本信息标识 */
export interface GwDeviceValues {
  model: string
  /** 厂商代码，4 个十六进制字符，如 C1C4 */
  vendor: string
  /** 版本标签，小写字母 a～z */
  ver_label: string
  /** 版本号，"01"～"10" */
  ver_num: string
  serial: number
}

/** 读出来的设备基本信息。表计 ID 在这里拆成了各个字段 */
export interface GwDeviceResult {
  ok: true
  model: string
  /** 厂商代码，4 个十六进制字符的大写，如 C1C4 */
  vendor_hex: string
  ver_label: string
  ver_num: string
  serial: number
  /** 表计 ID（H）：12 个十六进制字符 */
  meter_id_h: string
  /** 十进制写法的表计 ID："厂商-标签-版本-序列号" */
  meter_id_d: string
  sensor_type: string
  log: GwLogItem[]
}

/** 传感器状态：十个状态位，true 表示异常 / 动作 */
export interface GwSensorStatus {
  ok: true
  sensor_status: boolean
  leak_alarm: boolean
  liquefaction_alarm: boolean
  lock2_wiring_fault: boolean
  lock1_wiring_fault: boolean
  alarm_wiring_fault: boolean
  lock2_action: boolean
  lock1_action: boolean
  alarm_action: boolean
  overpressure_alarm: boolean
  log: GwLogItem[]
}

/** 温度压力密度数据。设备返回"无效 / 未采集"的是 null */
export interface GwRealtime {
  ok: true
  density: number | null
  temp: number | null
  pressure: number | null
  water: number | null
  log: GwLogItem[]
}

/** 阈值。null 表示保持设备原来"无效 / 未配置"的标记（写入时发全 FF） */
export interface GwThresholds {
  ok: true
  alarm: number | null
  lock1: number | null
  lock2: number | null
  overpress: number | null
  log: GwLogItem[]
}

/** 后台轮询（实时监控的数据来源）的状态 */
export interface PollState {
  running: boolean
  /** 正在轮询哪台设备 */
  device_id: string
  /** 轮询间隔（秒） */
  interval_s: number
  /** 轮询的参数个数 */
  param_count: number
}

export const api = {
  app: {
    info: () => call<AppInfo>('app.info')
  },
  serial: {
    listPorts: async () => (await call<{ ports: string[] }>('serial.list_ports')).ports,
    /** 连接串口。打不开时不抛错，返回 ok: false 和给用户看的原因 */
    connect: (settings: SerialSettings) => call<{ ok: boolean; error: string }>('serial.connect', { ...settings }),
    disconnect: () => call<{ ok: boolean }>('serial.disconnect'),
    getState: () => call<SerialState>('serial.get_state'),
    /** 手动发送一帧，hex 形如 "01 03 00 00" */
    send: (hex: string) => call<{ ok: boolean }>('serial.send', { hex })
  },
  device: {
    list: async () => (await call<{ devices: DeviceSummary[] }>('device.list')).devices,
    /** 切换"当前设备"（各个页面共用的那个选择） */
    setCurrent: async (deviceId: string) =>
      (await call<{ device_id: string }>('device.set_current', { device_id: deviceId })).device_id,
    add: async (fields: DeviceFields) => (await call<{ device: DeviceSummary }>('device.add', { ...fields })).device,
    update: async (deviceId: string, fields: DeviceFields) =>
      (await call<{ device: DeviceSummary }>('device.update', { device_id: deviceId, ...fields })).device,
    /** 删除设备，连同它的参数定义。返回删掉的台数 */
    delete: async (ids: string[]) =>
      (await call<{ deleted: number; device_id: string }>('device.delete', { ids })).deleted
  },
  param: {
    /** 某设备的参数；category 给 "采样参数" / "配置参数" 就只返回那一类 */
    list: async (params: { device_id?: string; category?: string }) =>
      (await call<{ params: ParamDef[] }>('param.list', params)).params,
    /** 新增一条参数定义；给了 originalName 就是修改那一条（可以顺便改名） */
    save: (params: { device_id: string; param: ParamInput; original_name?: string }) =>
      call<{ ok: true; param: ParamDef } | ParamRejection>('param.save', params),
    delete: async (params: { device_id: string; names: string[] }) =>
      (await call<{ removed: number }>('param.delete', params)).removed,
    /** 上移、下移一位。返回是否真的移动了（已经在头或尾就不算） */
    move: async (params: { device_id: string; name: string; direction: 'up' | 'down'; category?: string }) =>
      (await call<{ moved: boolean }>('param.move', params)).moved
  },
  policy: {
    get: () => call<{ policy: OfflinePolicy; defaults: OfflinePolicy }>('policy.get'),
    update: async (policy: OfflinePolicy) => (await call<{ policy: OfflinePolicy }>('policy.update', policy)).policy,
    /** 只改历史数据保留天数（0 是永久保留），策略里的其它项不动 */
    setRetention: async (days: number) => (await call<{ policy: OfflinePolicy }>('policy.set_retention', { days })).policy
  },
  alarms: {
    /** 还没确认的报警条数 */
    unackCount: async () => (await call<{ count: number }>('alarms.unack_count')).count,
    /** 报警记录，最新的在前 */
    list: (filter: AlarmFilter = {}) => call<{ alarms: AlarmRecord[]; unack_count: number }>('alarms.list', filter),
    /** 确认报警（不可逆）。返回这次真正确认的条数 */
    acknowledge: async (ids: number[]) =>
      (await call<{ updated: number; unack_count: number }>('alarms.acknowledge', { ids })).updated,
    delete: async (ids: number[]) => (await call<{ deleted: number; unack_count: number }>('alarms.delete', { ids })).deleted
  },
  history: {
    devices: async () => (await call<{ devices: HistoryDevice[] }>('history.devices')).devices,
    params: async (deviceId: string) =>
      (await call<{ params: HistoryParam[] }>('history.params', { device_id: deviceId })).params,
    query: (query: TimeRange & { device_id: string; param_names: string[] }) =>
      call<{ rows: HistoryRow[]; count: number }>('history.query', query),
    /** 删除前预览：有多少条采样、报警，其中未确认的报警几条 */
    count: (query: TimeRange & { device_id: string }) => call<HistoryCount>('history.count', query),
    /** 删除某设备（在某段时间内）的采样和报警。不可恢复 */
    delete: (query: TimeRange & { device_id: string }) =>
      call<{ samples: number; alarms: number; unack_count: number }>('history.delete', query),
    /** 按时间段清理（所有设备）之前先看一眼 */
    countRange: (range: Required<TimeRange>) => call<HistoryCount>('history.count_range', range),
    /** 删掉这段时间内所有设备的采样和报警。不可恢复 */
    deleteRange: (range: Required<TimeRange>) =>
      call<{ samples: number; alarms: number; unack_count: number }>('history.delete_range', range),
    /** 历史库的概况：条数、时间跨度、库文件大小 */
    summary: () => call<HistorySummary>('history.summary'),
    /** 按保留天数算，已经过期的采样、报警各有多少条 */
    expiredCount: (days: number) => call<{ samples: number; alarms: number }>('history.expired_count', { days }),
    /** 立即删掉过期的采样和报警。不可恢复 */
    purgeExpired: (days: number) => call<PurgeResult>('history.purge_expired', { days })
  },
  maintenance: {
    /** 数据目录下 config/ save/ history/ 各自占了多少空间 */
    storage: () => call<StorageUsage>('maintenance.storage'),
    /** 清理串口日志之前先看一眼。days 是保留最近几天，不给是 7 */
    scanLogs: (days?: number) => call<LogScan>('maintenance.scan_logs', { days }),
    /** 删掉 days 天之前保存的串口日志（只动 history/ 下我们自己命名的文件） */
    cleanLogs: (days?: number) => call<{ deleted: number; bytes: number }>('maintenance.clean_logs', { days }),
    /** 把诊断信息打成一个 zip，放在 save/diagnostics/ 下。不含模型配置（里面有 API Key） */
    exportDiagnostics: () => call<DiagnosticsFile>('maintenance.export_diagnostics')
  },
  model: {
    list: () => call<ModelsState>('model.list'),
    /** 新增一个提供商配置；给了 id 就是修改那一条（密钥留空就是不改）。启用一个会把其它的都取消启用 */
    save: (input: ModelInput) => call<ModelsState & { saved: ModelConfig }>('model.save', { ...input }),
    delete: (ids: string[]) => call<ModelsState & { deleted: number }>('model.delete', { ids }),
    /**
     * 测试连接（发一句"你好"）。要联网，后台放到工作线程里做：这里返回任务号，
     * 结果走 job.done（tag 是 model.test）。界面用 lib/jobs.ts 的 runJob 把两步连起来
     */
    test: (input: { id?: string; base_url: string; api_key: string; model: string }) =>
      call<{ job_id: number }>('model.test', { ...input })
  },
  assistant: {
    state: () => call<AssistantState>('assistant.state'),
    /**
     * 用户说了一句。回答要联网，后台放到工作线程里做：这里返回任务号，助手最终说的话走 job.done
     * （tag 是 assistant.send），中间调用了哪些工具走 ai.tool 事件。界面用 lib/jobs.ts 的 runJob 等结果
     */
    send: (text: string) => call<{ job_id: number }>('assistant.send', { text }),
    /** 清空对话历史 */
    clear: async () => (await call<{ messages: AssistantMessage[] }>('assistant.clear')).messages
  },
  poll: {
    /** 开始轮询（已经在轮询的话只换设备和间隔，下一轮生效）。串口没连上、没有采样参数时抛错 */
    start: (options: { device_id: string; interval_s: number }) => call<PollState>('poll.start', options),
    stop: () => call<PollState>('poll.stop'),
    getState: () => call<PollState>('poll.get_state')
  },
  gw: {
    /** 读表计通信标识。读回来的通信地址会记成这台设备现在的地址 */
    readComm: (deviceId?: string) => call<GwCommResult | GwFailure>('gw.read_comm', { device_id: deviceId }),
    /** 分四步写入表计通信标识（波特率 → 奇偶校验位 → 日期时间 → 通信地址）。全部成功后设备地址换成新的 */
    writeComm: (values: GwCommValues, deviceId?: string) =>
      call<GwCommResult | GwFailure>('gw.write_comm', { ...values, device_id: deviceId }),
    readDevice: (deviceId?: string) => call<GwDeviceResult | GwFailure>('gw.read_device', { device_id: deviceId }),
    /** 分两步写入设备基本信息（表计 ID → 设备型号）。表计 ID 由后台按厂商代码、版本标签、版本号、序列号算出来 */
    writeDevice: (values: GwDeviceValues, deviceId?: string) =>
      call<GwDeviceResult | GwFailure>('gw.write_device', { ...values, device_id: deviceId }),
    readSensor: (deviceId?: string) => call<GwSensorStatus | GwFailure>('gw.read_sensor', { device_id: deviceId }),
    readRealtime: (deviceId?: string) => call<GwRealtime | GwFailure>('gw.read_realtime', { device_id: deviceId }),
    readThresholds: (deviceId?: string) => call<GwThresholds | GwFailure>('gw.read_thresholds', { device_id: deviceId }),
    /** 分四步写入阈值（报警节点 → 闭锁 1 → 闭锁 2 → 超压节点） */
    writeThresholds: (values: Omit<GwThresholds, 'ok' | 'log'>, deviceId?: string) =>
      call<GwThresholds | GwFailure>('gw.write_thresholds', { values, device_id: deviceId })
  }
}
