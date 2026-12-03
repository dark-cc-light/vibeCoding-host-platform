import { useCallback, useEffect, useMemo, useRef, useState, type Key } from 'react'
import { Button, Card, Checkbox, Select, Space, Table } from 'antd'
import type { TableProps } from 'antd'
import { Bell, Check, ChevronLeft, ChevronRight, Download, Trash2 } from '../components/icons'
import { api } from '../api'
import type { AlarmFilter, AlarmRecord } from '../api'
import { DeviceSelect } from '../components/DeviceSelect'
import { EmptyHint, IconButton, PageHeader, StatusTag } from '../components/ui'
import { toCsv } from '../lib/csv'
import { errorText, saveTextFile, showItem } from '../lib/hmi'
import { useFeedback } from '../lib/feedback'
import { refreshOverview } from '../state/overview'

/**
 * 报警记录页：一张卡片——卡头下面一行操作和筛选，再下面是报警表，最底下是翻页。
 * 卡片只包住自己的内容（一页十条）；一条记录都没有时卡片撑满，中间是空状态。
 *
 * 内容的档次：
 *   一级  "确认勾选"——来这一页通常就是为了确认报警
 *   二级  "确认全部未确认""删除选中""导出报警"和右边的筛选
 * 有记录时这几个按钮都能点，没勾选就点了会提示先勾选（设计稿里它们不置灰）；没有记录时才是淡的。
 * 确认是不可逆的：勾选的行里已经确认过的会跳过；"确认全部"要先过一次确认框。
 */

const EMPTY_FILTER: AlarmFilter = {}
/** 报警表一页放多少条（设计稿一页十条） */
const PAGE_SIZE = 10

export function AlarmsPage() {
  const { message, confirm } = useFeedback()
  const toast = useRef(message)
  toast.current = message
  const [records, setRecords] = useState<AlarmRecord[] | null>(null)
  const [unackCount, setUnackCount] = useState(0)
  const [filter, setFilter] = useState<AlarmFilter>(EMPTY_FILTER)
  const [selected, setSelected] = useState<Key[]>([])
  /** 翻到第几页（从 1 数） */
  const [page, setPage] = useState(1)

  const load = useCallback(async (): Promise<void> => {
    try {
      const result = await api.alarms.list(filter)
      setRecords(result.alarms)
      setUnackCount(result.unack_count)
    } catch (error) {
      // 经 ref 取轻提示：message 每次渲染可能不是同一个对象，直接用会让这个函数跟着变、下面的副作用反复触发
      toast.current.error(`读取报警记录失败：${errorText(error)}`)
    }
  }, [filter])

  useEffect(() => {
    setSelected([])
    setPage(1)
    void load()
  }, [load])

  async function refresh(): Promise<void> {
    await Promise.all([load(), refreshOverview()])
  }

  /** 勾选的行里还没确认的那些 */
  const selectedUnack = records?.filter((row) => selected.includes(row.id) && !row.acknowledged) ?? []

  async function acknowledgeSelected(): Promise<void> {
    if (!selectedUnack.length) {
      message.info(selected.length ? '勾选的报警都已经确认过了' : '请先勾选要确认的报警')
      return
    }
    try {
      const updated = await api.alarms.acknowledge(selectedUnack.map((row) => row.id))
      message.success(`已确认 ${updated} 条报警`)
      await refresh()
    } catch (error) {
      message.error(`确认失败：${errorText(error)}`)
    }
  }

  async function acknowledgeAll(): Promise<void> {
    if (!unackCount) {
      message.info('没有未确认的报警')
      return
    }
    const ok = await confirm({
      title: `确认全部 ${unackCount} 条报警？`,
      content: '将把这些未确认的报警标记为已确认。',
      okText: '确认',
    })
    if (!ok) return
    try {
      const updated = await api.alarms.acknowledge(
        (records ?? []).filter((row) => !row.acknowledged).map((row) => row.id)
      )
      message.success(`已确认 ${updated} 条报警`)
      await refresh()
    } catch (error) {
      message.error(`确认失败：${errorText(error)}`)
    }
  }

  async function deleteSelected(): Promise<void> {
    const targets = records?.filter((row) => selected.includes(row.id)) ?? []
    if (!targets.length) {
      message.info('请先勾选要删除的报警')
      return
    }
    const ok = await confirm({
      title: `删除 ${targets.length} 条报警？`,
      content: '将删除勾选的报警记录。',
      okText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      const deleted = await api.alarms.delete(targets.map((row) => row.id))
      message.success(`已删除 ${deleted} 条报警`)
      await refresh()
    } catch (error) {
      message.error(`删除失败：${errorText(error)}`)
    }
  }

  async function exportCsv(): Promise<void> {
    if (!records?.length) {
      message.info('没有可导出的报警')
      return
    }
    // 时间列写成 ="…"，和旧界面、历史数据的导出一致：Excel 才不会把它当成日期、把毫秒丢掉
    const rows = records.map((row) => [
      `="${row.time}"`,
      row.content,
      row.device_name,
      row.level,
      row.acknowledged ? '已确认' : '未确认',
      row.ack_user,
      row.ack_time,
    ])
    try {
      const path = await saveTextFile(
        'alarms.csv',
        toCsv([['时间', '内容', '终端', '级别', '状态', '确认人', '确认时间'], ...rows]),
        [{ name: 'CSV 文件', extensions: ['csv'] }]
      )
      if (!path) return
      message.success(
        <span>
          已导出 {rows.length} 条报警。
          <Button type="link" size="small" onClick={() => showItem(path)}>
            打开所在位置
          </Button>
        </span>
      )
    } catch (error) {
      message.error(`导出失败：${errorText(error)}`)
    }
  }

  const levels = useMemo(() => Array.from(new Set((records ?? []).map((row) => row.level))).sort(), [records])

  // 时间 190、设备 170、级别 90、状态 100、确认信息 210，内容占剩下的（设计稿）；时间用等宽字、只到秒
  const columns = useMemo<TableProps<AlarmRecord>['columns']>(
    () => [
      {
        title: '时间',
        dataIndex: 'time',
        key: 'time',
        width: 190,
        onCell: () => ({ className: 'font-mono' }),
        render: (value: string) => value.slice(0, 19),
      },
      { title: '内容', dataIndex: 'content', key: 'content', ellipsis: true },
      {
        title: '设备',
        dataIndex: 'device_name',
        key: 'device_name',
        width: 170,
      },
      {
        title: '级别',
        dataIndex: 'level',
        key: 'level',
        width: 90,
        render: (level: string) => (
          <StatusTag tone={level === '严重' ? 'danger' : level === '警告' ? 'warn' : 'muted'}>{level}</StatusTag>
        ),
      },
      {
        title: '状态',
        key: 'status',
        width: 100,
        // 状态"颜色 + 文字"一起说，不只靠颜色
        render: (_, row) => (
          <StatusTag tone={row.acknowledged ? 'muted' : 'warn'}>{row.acknowledged ? '已确认' : '未确认'}</StatusTag>
        ),
      },
      {
        title: '确认信息',
        key: 'ack',
        width: 210,
        // 和时间列一样只到秒（设计稿如此）；导出的 CSV 里仍是带毫秒的完整时间
        render: (_, row) => (row.acknowledged ? `${row.ack_user} ${row.ack_time.slice(0, 19)}` : '—'),
      },
    ],
    []
  )

  const total = records?.length ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  // 删掉一些之后页数变少：停在最后一页
  const current = Math.min(page, pages)
  const shown = (records ?? []).slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)
  const empty = records !== null && records.length === 0
  const titleTag =
    records === null ? (
      <StatusTag tone="muted">读取中</StatusTag>
    ) : empty ? (
      <StatusTag tone="muted">暂无记录</StatusTag>
    ) : unackCount > 0 ? (
      <StatusTag tone="warn">{unackCount} 未确认</StatusTag>
    ) : (
      <StatusTag tone="ok">全部已确认</StatusTag>
    )
  const cardTitle = (
    <Space size={8}>
      报警记录
      {titleTag}
    </Space>
  )
  /** 工具行左边的四个操作；没有记录时都是淡的（设计稿） */
  const actions = (
    <>
      <Button size="small" type="primary" icon={<Check />} disabled={!total} onClick={() => void acknowledgeSelected()}>
        确认勾选
      </Button>
      <Button size="small" disabled={!total} onClick={() => void acknowledgeAll()}>
        确认全部未确认
      </Button>
      <Button size="small" type="text" danger icon={<Trash2 />} disabled={!total} onClick={() => void deleteSelected()}>
        删除选中
      </Button>
      <Button size="small" icon={<Download />} disabled={!total} onClick={() => void exportCsv()}>
        导出报警
      </Button>
    </>
  )

  if (empty) {
    return (
      <div className="page h-full">
        <PageHeader title="报警记录" subtitle="还没有报警" />
        <Card
          size="small"
          className="flex min-h-0 flex-1 flex-col"
          title={cardTitle}
          styles={{
            body: {
              flex: 1,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              rowGap: 12,
            },
          }}
        >
          {/* 空状态只剩四个淡掉的操作，筛选不显示；中间是圆底的铃铛和一句话 */}
          <div className="flex shrink-0 items-center gap-2">{actions}</div>
          <EmptyHint icon={<Bell size={28} />} className="flex-1">
            暂无报警记录
          </EmptyHint>
        </Card>
      </div>
    )
  }

  return (
    <div className="page h-full">
      <PageHeader title="报警记录" subtitle={records ? `共 ${total} 条 · ${unackCount} 条未确认` : '读取中…'} />
      <Card
        size="small"
        className="flex flex-col"
        title={cardTitle}
        styles={{
          body: { display: 'flex', flexDirection: 'column', rowGap: 12 },
        }}
      >
        {/* 左边四个操作，右边三个筛选，中间撑开 */}
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <div className="flex-1" />
          <DeviceSelect
            ariaLabel="按设备筛选"
            allowClear
            width={150}
            value={filter.device_id}
            onChange={(deviceId) => setFilter((current) => ({ ...current, device_id: deviceId }))}
          />
          <Select
            aria-label="按级别筛选"
            allowClear
            placeholder="全部级别"
            style={{ width: 120 }}
            value={filter.level}
            onChange={(level) => setFilter((current) => ({ ...current, level }))}
            options={levels.map((level) => ({ value: level }))}
          />
          <Checkbox
            checked={filter.unacknowledged === true}
            onChange={(event) =>
              setFilter((current) => ({
                ...current,
                unacknowledged: event.target.checked ? true : undefined,
              }))
            }
          >
            只看未确认
          </Checkbox>
        </div>
        {/* 表格和翻页贴在一起（设计稿里翻页是表格的一部分，上面只隔 8） */}
        <div className="flex flex-col">
          <Table
            rowKey="id"
            size="small"
            loading={records === null}
            columns={columns}
            dataSource={shown}
            pagination={false}
            rowSelection={{
              selectedRowKeys: selected,
              onChange: setSelected,
              preserveSelectedRowKeys: true,
              columnWidth: 44,
            }}
          />
          {/* 翻页：左边一共几条，右边上一页、第几页、下一页 */}
          <div className="flex shrink-0 items-center gap-2 pt-2" data-testid="alarms-pager">
            <span className="text-xs text-fg-secondary">共 {total} 条</span>
            <div className="flex-1" />
            <IconButton
              label="上一页"
              className="icon-btn-32"
              disabled={current <= 1}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft size={16} />
            </IconButton>
            <span className="text-xs text-fg-secondary">
              {current} / {pages}
            </span>
            <IconButton
              label="下一页"
              className="icon-btn-32"
              disabled={current >= pages}
              onClick={() => setPage(current + 1)}
            >
              <ChevronRight size={16} />
            </IconButton>
          </div>
        </div>
      </Card>
    </div>
  )
}
