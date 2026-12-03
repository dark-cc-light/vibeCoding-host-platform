import { useEffect, useState } from 'react'
import { Button, DatePicker, Segmented, Select } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { api } from '../api'
import type { HistoryCount, HistoryDevice, TimeRange } from '../api'
import { Dialog, DialogBanner } from '../components/Dialog'
import { ChevronDown } from '../components/icons'
import { errorText } from '../lib/hmi'
import { useFeedback } from '../lib/feedback'

type Range = [Dayjs, Dayjs]

type Deletion = { samples: number; alarms: number; unack_count: number }

/**
 * 按条件删除历史数据的对话框：选设备（或者所有设备）和时间范围，实时显示将删多少条，点"删除"再确认一次才执行。
 * 采样和报警一起删，同一个事务，不可恢复——所以是两步：对话框里看清楚，确认框里再点一次。
 *
 * 所有设备的情形（系统设置页的"按时间段清理"，框宽 560）：不选设备，时间段必须自己选，没有"全部删除"——
 * 不然一点开就是整库，确认框上看到的数字再大也只是个数字。
 */
export function DeleteHistoryModal({
  open,
  onClose,
  onDeleted,
  allDevices = false,
  devices = [],
  defaultDeviceId,
}: {
  open: boolean
  onClose: () => void
  /** 删完之后：页面要清掉曲线、重读概况 */
  onDeleted: () => Promise<void>
  /** 不选设备，删掉所有设备在某段时间内的数据 */
  allDevices?: boolean
  /** 能选的设备；allDevices 时不用给 */
  devices?: HistoryDevice[]
  /** 打开时默认选中的设备 */
  defaultDeviceId?: string
}) {
  const { message, confirm } = useFeedback()
  const [deviceId, setDeviceId] = useState<string>()
  const [mode, setMode] = useState<'all' | 'custom'>('all')
  /** 选好的时间段；所有设备的情形一开始是空的，要用户自己选 */
  const [custom, setCustom] = useState<Range | null>(null)
  const [preview, setPreview] = useState<HistoryCount | null>(null)
  /** 时间范围不对、后台没应答这类原因：有它就不能删 */
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // 每次打开都回到初始状态：默认停在页面上选的那台设备、默认删最近一天；所有设备时不预设时间段
  useEffect(() => {
    if (!open) return
    setDeviceId(devices.some((device) => device.id === defaultDeviceId) ? defaultDeviceId : devices[0]?.id)
    setMode('all')
    setCustom(allDevices ? null : [dayjs().subtract(1, 'day'), dayjs()])
    // 设备列表和默认设备在打开期间不会变；变了也不该把用户已经选的冲掉，所以只在"打开"时重置
  }, [open])

  const pickingRange = allDevices || mode === 'custom'
  /** 选定的时间段；"全部删除"或者还没选的时候是 null */
  const period: Required<TimeRange> | null =
    pickingRange && custom
      ? { start_time: custom[0].format('YYYY-MM-DD HH:mm:ss'), end_time: custom[1].format('YYYY-MM-DD HH:mm:ss') }
      : null
  const rangeText = period ? `${period.start_time} ~ ${period.end_time}` : '全部历史'

  /** 统计和删除用同一组条件：所有设备时必须有时间段；某台设备时不给时间段就是它的全部 */
  function request(): { count: () => Promise<HistoryCount>; remove: () => Promise<Deletion> } | null {
    if (allDevices) {
      return period
        ? { count: () => api.history.countRange(period), remove: () => api.history.deleteRange(period) }
        : null
    }
    if (!deviceId) return null
    const query = { device_id: deviceId, ...(period ?? {}) }
    return { count: () => api.history.count(query), remove: () => api.history.delete(query) }
  }

  // 条件一变就重新统计将删的条数
  useEffect(() => {
    if (!open) {
      setPreview(null)
      return
    }
    if (period && period.start_time >= period.end_time) {
      setProblem('开始时间必须早于结束时间')
      setPreview(null)
      return
    }
    setProblem(null)
    setPreview(null)
    const current = request()
    if (!current) return
    let cancelled = false
    current.count().then(
      (result) => {
        if (!cancelled) setPreview(result)
      },
      (error) => {
        if (!cancelled) setProblem(errorText(error))
      }
    )
    return () => {
      cancelled = true
    }
  }, [open, allDevices, deviceId, period?.start_time, period?.end_time])

  const device = devices.find((item) => item.id === deviceId)
  const canDelete = !!preview && !problem && (preview.samples > 0 || preview.alarms > 0)
  const count = (value: number): string => value.toLocaleString('en-US')

  async function remove(): Promise<void> {
    const current = request()
    if (!canDelete || !preview || !current) return
    const ok = await confirm(
      allDevices
        ? {
            title: '清理这段时间的数据？',
            content: `将删除 ${rangeText} 之间所有设备的采样 ${count(preview.samples)} 条、报警 ${count(preview.alarms)} 条（其中未确认 ${count(preview.unacked)} 条）。删除后不能恢复。`,
            okText: '开始清理',
            danger: true,
          }
        : {
            title: `删除 ${device?.name ?? ''} 的历史数据？`,
            content: `将删除${rangeText}：采样 ${count(preview.samples)} 条、报警 ${count(preview.alarms)} 条。`,
            okText: '删除',
            danger: true,
          }
    )
    if (!ok) return
    setBusy(true)
    try {
      const result = await current.remove()
      message.success(`已删除 ${count(result.samples)} 条采样、${count(result.alarms)} 条报警记录`)
      await onDeleted()
      onClose()
    } catch (error) {
      message.error(`删除失败：${errorText(error)}`)
    } finally {
      setBusy(false)
    }
  }

  const hasData = !!preview && (preview.samples > 0 || preview.alarms > 0)
  /** 将删多少条：浅灰底的一块，第一行说范围，第二行（次要色）是条数 */
  const summary = problem ? (
    <div style={{ color: 'var(--color-danger)' }}>{problem}</div>
  ) : allDevices && !period ? (
    <div>请选择要清理的时间段</div>
  ) : !preview ? (
    <div>正在统计…</div>
  ) : !hasData ? (
    <div>这个范围内没有数据</div>
  ) : (
    <>
      <div>
        将删除{allDevices ? '所有设备在' : '该设备'} {rangeText} 内的数据：
      </div>
      <div className="text-fg-secondary">
        采样 {count(preview.samples)} 条、报警 {count(preview.alarms)} 条（含未确认 {count(preview.unacked)} 条）
      </div>
    </>
  )

  return (
    <Dialog
      open={open}
      onClose={onClose}
      width={allDevices ? 560 : 520}
      // 删某台设备的历史数据：框贴着上面一点（设计稿里离顶边 150）
      top={allDevices ? undefined : 150}
      tone="warning"
      title={allDevices ? '按时间段清理数据' : '删除历史数据'}
      testId="delete-history-dialog"
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" danger disabled={!canDelete} loading={busy} onClick={() => void remove()}>
            {allDevices ? '开始清理' : '删除'}
          </Button>
        </>
      }
    >
      <DialogBanner>
        {allDevices
          ? '选择时间段，所有设备在这段时间里的采样和报警记录都会删除，不可恢复。'
          : '选择设备和时间范围，删除后不可恢复。'}
      </DialogBanner>
      {/* 名称 88 宽、离控件 12（设计稿） */}
      {!allDevices && (
        <div className="flex items-center gap-2">
          <span className="w-[88px] shrink-0">设备</span>
          <Select
            aria-label="要删除的设备"
            style={{ flex: 1 }}
            value={deviceId}
            onChange={setDeviceId}
            options={devices.map((item) => ({ value: item.id, label: item.name }))}
            popupMatchSelectWidth={false}
          />
        </div>
      )}
      {allDevices ? (
        // 一台设备都不选时：开始和结束是两个各 190 宽的日期时间框，中间一个"~"
        <div className="flex items-center gap-2">
          <span className="w-[88px] shrink-0">时间范围</span>
          <DatePicker
            aria-label="清理的开始时间"
            showTime
            suffixIcon={<ChevronDown size={16} />}
            format="YYYY-MM-DD HH:mm:ss"
            allowClear={false}
            placeholder="开始时间"
            style={{ width: 190 }}
            value={custom?.[0] ?? null}
            onChange={(value) => value && setCustom([value, custom?.[1] ?? value])}
          />
          <span className="text-fg-secondary">~</span>
          <DatePicker
            aria-label="清理的结束时间"
            showTime
            suffixIcon={<ChevronDown size={16} />}
            format="YYYY-MM-DD HH:mm:ss"
            allowClear={false}
            placeholder="结束时间"
            style={{ width: 190 }}
            value={custom?.[1] ?? null}
            onChange={(value) => value && setCustom([custom?.[0] ?? value, value])}
          />
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <span className="w-[88px] shrink-0">时间范围</span>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            {/* 分段选择只包住两段文字，不撑满（外面再包一层，它才不会被弹性布局拉开） */}
            <div>
              <Segmented
                aria-label="删除的时间范围"
                value={mode}
                onChange={(value) => setMode(value as 'all' | 'custom')}
                options={[
                  { value: 'all', label: '全部删除' },
                  { value: 'custom', label: '自定义时间范围' },
                ]}
              />
            </div>
            {mode === 'custom' && (
              <DatePicker.RangePicker
                aria-label="要删除的时间段"
                showTime
                format="YYYY-MM-DD HH:mm:ss"
                allowClear={false}
                placeholder={['开始时间', '结束时间']}
                value={custom}
                onCalendarChange={(value) => value?.[0] && value[1] && setCustom([value[0], value[1]])}
              />
            )}
          </div>
        </div>
      )}
      <div className="panel flex flex-col gap-1">{summary}</div>
    </Dialog>
  )
}
