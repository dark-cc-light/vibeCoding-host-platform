import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button, Card, Space, Table } from 'antd'
import type { TableProps } from 'antd'
import { Bell, ChartLine, ChevronRight, History, Inbox, Plug, Plus, Refresh } from '../components/icons'
import { api } from '../api'
import type { AlarmRecord, DeviceSummary } from '../api'
import { EmptyHint, Kpi, PageHeader, StatusTag, type Tone } from '../components/ui'
import { useStore } from '../lib/store'
import { devices } from '../state/devices'
import { overview, refreshOverview } from '../state/overview'
import { serialState } from '../state/serial'
import type { PageId } from './registry'

/**
 * 设备总览：打开后第一眼看到的页面。自上而下：页头、四个运行数字、设备列表、最近报警 + 快捷入口。
 *
 * 内容的档次：
 *   一级  四个运行数字（当前串口、在线设备、当前告警、离线阈值），各占一张小卡片排成一排
 *   二级  设备列表、最近报警、快捷入口
 *   三级  卡片标题、单位、表头
 * 这一页用来看，不用来改，所以没有主操作；"刷新"和快捷入口都是次要样式。
 * 唯一的例外是没有设备的时候：空状态里的"去添加设备"就是那时候的主操作。
 */
const QUICK_ACTIONS: { page: PageId; name: string; icon: ReactNode }[] = [
  { page: 'serial', name: '设备连接', icon: <Plug /> },
  { page: 'monitor', name: '实时监控', icon: <ChartLine /> },
  { page: 'alarms', name: '报警记录', icon: <Bell /> },
  { page: 'history', name: '历史数据', icon: <History /> }
]

/** 最近报警里显示几条 */
const RECENT = 3

const levelTone = (level: string): Tone => (level === '严重' ? 'danger' : level === '警告' ? 'warn' : 'muted')

/** 报警时间在这里只显示到秒（库里存的是带毫秒的"2026-12-02 10:23:45.000"） */
const toSecond = (time: string): string => time.slice(0, 19)

const ALARM_COLUMNS: TableProps<AlarmRecord>['columns'] = [
  {
    title: '时间',
    dataIndex: 'time',
    key: 'time',
    width: 180,
    // 等宽字加在整个格子上（不是里面包一层）：两种字体的基线不一样高，混在一行里会把行撑高 1 像素
    onCell: () => ({ className: 'whitespace-nowrap font-mono' }),
    render: (value: string) => toSecond(value)
  },
  { title: '内容', dataIndex: 'content', key: 'content', ellipsis: true },
  { title: '设备', dataIndex: 'device_name', key: 'device_name', width: 160, ellipsis: true },
  {
    title: '级别',
    dataIndex: 'level',
    key: 'level',
    width: 90,
    render: (level: string) => <StatusTag tone={levelTone(level)}>{level}</StatusTag>
  },
  {
    title: '状态',
    key: 'status',
    width: 100,
    // 状态"颜色 + 文字"一起说，不只靠颜色
    render: (_, row) => <StatusTag tone={row.acknowledged ? 'muted' : 'warn'}>{row.acknowledged ? '已确认' : '未确认'}</StatusTag>
  }
]

export function OverviewPage({ onOpen }: { onOpen: (page: PageId) => void }) {
  const data = useStore(overview)
  // 设备列表是各处共用的那一份；每次进到这一页重读一遍，别处增删设备之后数字才是新的
  const list = useStore(devices)
  const serial = useStore(serialState)
  const connected = serial?.connected ?? false
  // 连上串口就算在线（和旧界面的算法一致）
  const online = connected ? list.length : 0
  /** 最近几条报警（最新的在前）；null 表示还没读到 */
  const [alarms, setAlarms] = useState<AlarmRecord[] | null>(null)

  useEffect(() => {
    // 先把设备列表读新，再按它筛最近报警：只要现在还有的设备的——设备删了以后它的报警留在库里，但不再在这一页出现
    // （2026-12-03 用户的决定，侧栏和"当前告警"的数字同理，在后台算）
    void refreshOverview().then(() =>
      api.alarms.list({}).then(
        (result) =>
          setAlarms(result.alarms.filter((alarm) => devices.get().some((device) => device.id === alarm.device_id)).slice(0, RECENT)),
        () => setAlarms([])
      )
    )
  }, [])

  const columns = useMemo<TableProps<DeviceSummary>['columns']>(
    () => [
      // 前五列是定宽的，描述占剩下的宽度
      { title: '设备名称', dataIndex: 'name', key: 'name', width: 240, ellipsis: true },
      { title: '从站地址', dataIndex: 'slave_id', key: 'slave_id', align: 'right', width: 110 },
      { title: '参数数量', dataIndex: 'param_count', key: 'param_count', align: 'right', width: 110 },
      { title: '设备位置', dataIndex: 'location', key: 'location', width: 150, ellipsis: true, render: (value: string) => value || '—' },
      { title: '描述', dataIndex: 'desc', key: 'desc', ellipsis: true, render: (value: string) => value || '—' },
      {
        title: '状态',
        key: 'status',
        width: 100,
        render: () => <StatusTag tone={connected ? 'ok' : 'muted'}>{connected ? '在线' : '离线'}</StatusTag>
      }
    ],
    [connected]
  )

  const threshold = data.policy ? data.policy.timeout : null
  const thresholdUnit = data.policy ? data.policy.unit : ''
  // 一台设备都没有（设计稿的"空态"那一帧）：页头写"还没有设备"，列表换成空状态，"最近报警""快捷操作"两张卡不显示，
  // 这一页只剩"去添加设备"一个操作
  const empty = data.loaded && list.length === 0
  const subtitle = empty
    ? '还没有设备'
    : data.loaded
      ? `${list.length} 台设备${data.alarmCount > 0 ? ` · ${data.alarmCount} 条报警未确认` : ' · 报警全部已确认'}`
      : `${list.length} 台设备`

  return (
    <div className="page h-full">
      <PageHeader title="设备总览" subtitle={subtitle} />
      {/* 两排卡片都是各占各的高度、顶边对齐（设计稿里同一排的卡片不一样高） */}
      <div className="grid grid-cols-4 items-start gap-4">
        <Kpi
          label="当前串口"
          value={connected ? (serial?.port ?? '—') : '—'}
          sub={<StatusTag tone={connected ? 'ok' : 'warn'}>{connected ? '已连接' : '未连接'}</StatusTag>}
        />
        <Kpi
          label="在线设备"
          value={data.loaded ? online : '—'}
          unit="台"
          sub={data.policy ? `超过 ${threshold} ${thresholdUnit}无通讯即离线` : undefined}
        />
        <Kpi
          label="当前告警"
          value={data.loaded ? data.alarmCount : '—'}
          unit="条"
          // 有未确认的报警时数字用警告色；数量本身就说明了情况，颜色只是辅助
          tone={data.alarmCount > 0 ? 'warn' : undefined}
          sub={
            data.loaded ? (
              <StatusTag tone={data.alarmCount > 0 ? 'warn' : 'ok'}>{data.alarmCount > 0 ? `${data.alarmCount} 条未确认` : '全部已确认'}</StatusTag>
            ) : undefined
          }
        />
        <Kpi label="离线阈值" value={threshold ?? '—'} unit={thresholdUnit} sub={data.policy ? `作用范围：${data.policy.scope}` : undefined} />
      </div>

      <Card
        size="small"
        className="flex min-h-0 flex-1 flex-col"
        styles={{ body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } }}
        title={
          <Space size={8}>
            设备列表
            {data.loaded && !empty && <StatusTag tone="muted">{list.length} 台</StatusTag>}
          </Space>
        }
        extra={
          <Button size="small" icon={<Refresh />} onClick={() => void refreshOverview()}>
            刷新
          </Button>
        }
      >
        {empty ? (
          <EmptyHint
            className="flex-1"
            icon={<Inbox size={28} />}
            action={
              <Button type="primary" icon={<Plus />} onClick={() => onOpen('deviceManage')}>
                去添加设备
              </Button>
            }
          >
            还没有设备：先添加一台设备，才能配置参数和采集数据
          </EmptyHint>
        ) : (
          <Table<DeviceSummary>
            rowKey="id"
            size="small"
            className="rows-36"
            columns={columns}
            dataSource={list}
            pagination={false}
            locale={{ emptyText: '正在读取设备列表…' }}
          />
        )}
      </Card>

      {!empty && (
        <div className="grid items-start gap-4" style={{ gridTemplateColumns: 'minmax(0, 1fr) 280px' }}>
          <Card
            size="small"
            title="最近报警"
            extra={
              <Button size="small" type="text" icon={<ChevronRight />} onClick={() => onOpen('alarms')}>
                全部记录
              </Button>
            }
          >
            <Table<AlarmRecord>
              rowKey="id"
              size="small"
              columns={ALARM_COLUMNS}
              dataSource={alarms ?? []}
              pagination={false}
              loading={alarms === null}
              locale={{ emptyText: '暂无报警记录' }}
            />
          </Card>
          {/* 四个入口左对齐（设计稿里图标和字靠左），卡头到按钮只隔 8 */}
          <Card size="small" title="快捷操作" styles={{ body: { display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8 } }}>
            {QUICK_ACTIONS.map((action) => (
              <Button key={action.page} block icon={action.icon} style={{ justifyContent: 'flex-start' }} onClick={() => onOpen(action.page)}>
                {action.name}
              </Button>
            ))}
          </Card>
        </div>
      )}
    </div>
  )
}
