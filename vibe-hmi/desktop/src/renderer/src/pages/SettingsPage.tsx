import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Form, InputNumber, Space, Typography } from 'antd'
import { Dialog, showDialog } from '../components/Dialog'
import { Clock, Download, Eraser, FolderOpen, Save } from '../components/icons'
import { api } from '../api'
import type { HistorySummary, StorageUsage } from '../api'
import { InfoRow, PageHeader, StatusTag, type Tone } from '../components/ui'
import { useFeedback } from '../lib/feedback'
import { formatBytes, formatUptime } from '../lib/format'
import { errorText, on, showItem } from '../lib/hmi'
import { useStore } from '../lib/store'
import { appInfo } from '../state/appInfo'
import { backendStatus } from '../state/backend'
import { refreshOverview } from '../state/overview'
import { serialState } from '../state/serial'
import { DeleteHistoryModal } from './DeleteHistoryModal'

/**
 * 系统设置页。三张卡片：上面两张并排（软件信息、维护操作），下面一张撑到底（数据管理）。
 * 里面的信息都是"名称  值"的一行行（名称 88 宽、次要色，行之间 12）。
 *
 * 内容的档次：
 *   一级  数据管理里的保留天数和它的"保存策略"——这是本页唯一的主操作
 *   二级  数据管理里的"按时间段清理"（旧界面没有的新功能：自己选一段时间，把里面的采样和报警删掉），
 *         维护操作里的三个按钮（打开数据目录、清理日志、导出诊断）
 *   三级  软件信息和各项占用，只看不动
 * 旧界面里写死的几项（日志空间 128 / 512 MB、帧错误计数 1）和只弹提示的两个按钮，这里都换成真实的数据、真的做事。
 */

/** 保留天数的上限，和后台一致 */
const MAX_DAYS = 99999

interface RetentionForm {
  days: number | null
}

type Busy = 'none' | 'clean' | 'export' | 'purge'

/** 后台进程的状态 → 软件信息标题旁的标签（后台起不来时整页是另一套提示，到不了这里） */
function backendTag(status: string): { text: string; tone: Tone } {
  if (status === 'ready') return { text: '正常', tone: 'ok' }
  if (status === 'starting') return { text: '启动中', tone: 'muted' }
  return { text: '重启中', tone: 'warn' }
}

export function SettingsPage() {
  const { message, confirm } = useFeedback()
  const [retentionForm] = Form.useForm<RetentionForm>()
  const info = useStore(appInfo)
  const status = useStore(backendStatus).status
  const serial = useStore(serialState)
  const [now, setNow] = useState(() => Date.now())
  const [summary, setSummary] = useState<HistorySummary | null>(null)
  const [storage, setStorage] = useState<StorageUsage | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState<Busy>('none')
  const [saving, setSaving] = useState(false)
  /** "按时间段清理"的对话框开没开 */
  const [rangeOpen, setRangeOpen] = useState(false)
  /** 本次运行里后台自动清理过没有、清了多少（启动 3 秒后会清一次；只在数据管理里显示） */
  const [autoPurged, setAutoPurged] = useState<{ samples: number; alarms: number } | null>(null)
  // 事件订阅的回调只建一次，里面要用最新的轻提示实例，所以放在 ref 里
  const toast = useRef(message)
  toast.current = message

  async function load(): Promise<void> {
    try {
      const [nextSummary, nextStorage, { policy }] = await Promise.all([
        api.history.summary(),
        api.maintenance.storage(),
        api.policy.get(),
      ])
      setSummary(nextSummary)
      setStorage(nextStorage)
      setLoadError(null)
      retentionForm.setFieldsValue({ days: policy.history_retention_days ?? 90 })
    } catch (error) {
      setLoadError(errorText(error))
    }
  }

  useEffect(() => {
    // 只在打开这一页时读一次
    void load()
    // 运行时长每秒走一下
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    // 后台启动一会儿后会自动清理过期的数据：条数变了就重新读
    const off = on('history.purged', ({ samples, alarms, days }) => {
      toast.current.info(`已自动清理 ${samples + alarms} 条 ${days} 天前的数据`)
      setAutoPurged({ samples, alarms })
      void load()
    })
    return () => {
      window.clearInterval(timer)
      off()
    }
  }, [])

  async function saveRetention(values: RetentionForm): Promise<void> {
    setSaving(true)
    try {
      const days = values.days ?? 0
      await api.policy.setRetention(days)
      message.success(
        days === 0 ? '保留策略已保存：永久保留，不自动清理' : `保留策略已保存：保留 ${days} 天，超期自动清理`
      )
      await refreshOverview()
    } catch (error) {
      message.error(`保存失败：${errorText(error)}`)
    } finally {
      setSaving(false)
    }
  }

  /** 按输入框里的保留天数，删掉过期的采样和报警 */
  async function purgeNow(): Promise<void> {
    const days = retentionForm.getFieldValue('days') as number | null | undefined
    if (days === 0) {
      showDialog((close) => (
        <Dialog
          open
          onClose={close}
          tone="primary"
          title="无需清理"
          footer={
            <Button type="primary" onClick={close}>
              知道了
            </Button>
          }
        >
          <div>当前策略为永久保留（0 天），没有数据会被清理。</div>
        </Dialog>
      ))
      return
    }
    if (typeof days !== 'number') {
      message.warning('请先填写保留天数')
      return
    }
    setBusy('purge')
    try {
      // 先数一遍，确认框里写明会删多少
      const { samples, alarms } = await api.history.expiredCount(days)
      if (samples + alarms === 0) {
        message.info(`没有 ${days} 天前的数据，不需要清理`)
        return
      }
      const ok = await confirm({
        title: '清理过期数据？',
        content: `将删除 ${days} 天前的 ${samples.toLocaleString()} 条采样记录、${alarms.toLocaleString()} 条报警记录。删除后不能恢复。`,
        okText: '开始清理',
        danger: true,
      })
      if (!ok) return
      const result = await api.history.purgeExpired(days)
      message.success(
        `已删除 ${result.samples.toLocaleString()} 条采样记录、${result.alarms.toLocaleString()} 条报警记录`
      )
      // 报警少了，侧边栏的未确认数要跟上
      await Promise.all([load(), refreshOverview()])
    } catch (error) {
      message.error(`清理失败：${errorText(error)}`)
    } finally {
      setBusy('none')
    }
  }

  /** 删掉 7 天前的串口日志（只动 history/ 下我们自己命名的文件） */
  async function cleanLogs(): Promise<void> {
    setBusy('clean')
    try {
      const scan = await api.maintenance.scanLogs()
      if (scan.files === 0) {
        message.info(`没有需要清理的日志：${scan.days} 天内的都保留着`)
        return
      }
      const ok = await confirm({
        title: '清理串口日志？',
        content: `将删除 ${scan.dir} 下 ${scan.days} 天前的 ${scan.files} 个日志文件，共 ${formatBytes(scan.bytes)}；最近的 ${scan.kept} 个保留。`,
        okText: '开始清理',
        danger: true,
      })
      if (!ok) return
      const result = await api.maintenance.cleanLogs()
      message.success(`已删除 ${result.deleted} 个日志文件，释放 ${formatBytes(result.bytes)}`)
      setStorage(await api.maintenance.storage())
    } catch (error) {
      message.error(`清理失败：${errorText(error)}`)
    } finally {
      setBusy('none')
    }
  }

  /** 把诊断信息打成一个 zip。模型配置里有 API Key，后台不会打包进去 */
  async function exportDiagnostics(): Promise<void> {
    setBusy('export')
    try {
      const file = await api.maintenance.exportDiagnostics()
      showDialog((close) => (
        <Dialog
          open
          onClose={close}
          width={560}
          tone="success"
          title="诊断包已导出"
          footer={
            <Button type="primary" onClick={close}>
              知道了
            </Button>
          }
        >
          <div>
            打包了软件信息、串口统计、历史库概况和配置文件（设备、参数、策略），共 {file.files} 个文件、
            {formatBytes(file.bytes)}。模型配置里有 API Key，没有打包。
          </div>
          <div>
            保存位置：
            <Typography.Text code copyable={{ text: file.path }} style={{ wordBreak: 'break-all' }}>
              {file.path}
            </Typography.Text>
          </div>
          {/* 结果类的对话框只有一个按钮，所以"打开所在位置"做成链接，关掉对话框不必先打开文件夹 */}
          <Typography.Link onClick={() => showItem(file.path)}>在资源管理器中显示</Typography.Link>
        </Dialog>
      ))
    } catch (error) {
      message.error(`导出失败：${errorText(error)}`)
    } finally {
      setBusy('none')
    }
  }

  const dash = '—'
  const backend = backendTag(status)
  const stats = serial?.stats
  const count = (value: number): string => value.toLocaleString('en-US')
  /** 数据目录太长放不进一行：留盘符和最后两级，鼠标停上去看全的（设计稿里也是缩写的） */
  const shortRoot = info
    ? info.root.replace(/[\\/]+/g, '/').replace(/^([A-Za-z]:)\/.*?([^/]+\/[^/]+)$/, '$1/…/$2')
    : dash

  return (
    <div className="page h-full">
      <PageHeader title="系统设置" subtitle="软件信息、维护操作和数据管理" />
      {loadError && (
        <Alert
          type="error"
          showIcon
          message="没能读到系统信息"
          description={loadError}
          action={
            <Button size="small" onClick={() => void load()}>
              重试
            </Button>
          }
        />
      )}
      {/* 上面两张信息卡等高（2026-12-03 用户定的：矮的那张下面留白）；每行"名称  值"：名称 88 宽、次要色，行之间 12 */}
      <div className="grid grid-cols-2 gap-4">
        <Card
          size="small"
          className="h-full"
          title={
            <Space size={8}>
              软件信息
              <StatusTag tone={backend.tone}>{backend.text}</StatusTag>
            </Space>
          }
        >
          <div className="flex flex-col gap-3">
            <InfoRow labelWidth={88} label="软件名称">
              {info?.name ?? dash}
            </InfoRow>
            <InfoRow labelWidth={88} label="应用版本">
              {info ? `v${info.version}` : dash}
            </InfoRow>
            <InfoRow labelWidth={88} label="运行平台">
              {info?.platform ?? dash}
            </InfoRow>
            <InfoRow labelWidth={88} label="运行时长">
              {info ? formatUptime(now - info.started_at) : dash}
            </InfoRow>
            <InfoRow labelWidth={88} label="后台服务">
              {info ? `Python ${info.python} · 进程 ${info.pid}` : dash}
            </InfoRow>
            <InfoRow labelWidth={88} label="数据目录" mono>
              {info ? (
                <span title={info.root} className="truncate">
                  {shortRoot}
                </span>
              ) : (
                dash
              )}
            </InfoRow>
          </div>
        </Card>

        <Card
          size="small"
          className="h-full"
          title="维护操作"
          extra={
            <>
              <Button size="small" icon={<FolderOpen />} disabled={!info} onClick={() => info && showItem(info.root)}>
                打开数据目录
              </Button>
              <Button size="small" icon={<Eraser />} loading={busy === 'clean'} onClick={() => void cleanLogs()}>
                清理日志
              </Button>
              <Button
                size="small"
                icon={<Download />}
                loading={busy === 'export'}
                onClick={() => void exportDiagnostics()}
              >
                导出诊断
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <InfoRow labelWidth={88} label="日志目录">
              {storage
                ? `${formatBytes(storage.dirs.history.bytes)}（${storage.dirs.history.files} 个文件，在 history/ 下）`
                : dash}
            </InfoRow>
            <InfoRow labelWidth={88} label="配置目录">
              {storage
                ? `${formatBytes(storage.dirs.config.bytes)}（${storage.dirs.config.files} 个文件，在 config/ 下）`
                : dash}
            </InfoRow>
            <InfoRow labelWidth={88} label="通信统计">
              {stats
                ? `收 ${count(stats.rx_frames)} 帧 · 发 ${count(stats.tx_frames)} 帧 · 校验错 ${count(stats.crc_errors)} · 请求失败 ${count(stats.tx_failures)}`
                : dash}
            </InfoRow>
          </div>
        </Card>
      </div>

      <Card
        size="small"
        className="flex min-h-0 flex-1 flex-col"
        title="数据管理"
        styles={{ body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', rowGap: 12 } }}
      >
        <div className="flex flex-col gap-3">
          <InfoRow labelWidth={88} label="当前数据量">
            {summary
              ? `${count(summary.samples)} 条采样记录、${count(summary.alarms)} 条报警记录（未确认 ${summary.unacked} 条）`
              : dash}
          </InfoRow>
          <InfoRow labelWidth={88} label="时间范围" mono>
            {/* 只到秒，和设计稿一样（后台给的时间带着毫秒） */}
            {summary
              ? summary.oldest && summary.newest
                ? `${summary.oldest.slice(0, 19)} ～ ${summary.newest.slice(0, 19)}`
                : '库里还没有记录'
              : dash}
          </InfoRow>
          <InfoRow labelWidth={88} label="占用空间">
            {summary ? `${formatBytes(summary.db_bytes)}（save/history.db）` : dash}
          </InfoRow>
          <InfoRow labelWidth={88} label="自动清理">
            {autoPurged
              ? `启动 3 秒后清理一次超期数据（本次运行已清掉采样 ${count(autoPurged.samples)} 条、报警 ${count(autoPurged.alarms)} 条）`
              : '启动 3 秒后清理一次超期数据（按下面的保留天数；本次运行还没有清理）'}
          </InfoRow>
        </div>
        {/* 保留天数和"保存策略"是这一页的主操作：名称 88 宽、输入框 110（后面跟个"天"）、说明撑开、按钮在右 */}
        <Form<RetentionForm>
          form={retentionForm}
          requiredMark={false}
          onFinish={(values) => void saveRetention(values)}
        >
          <div className="flex items-center gap-2">
            <span className="shrink-0" style={{ width: 88 }}>
              历史数据保留
            </span>
            <Form.Item
              name="days"
              className="mb-0!"
              rules={[
                { required: true, message: '请填写保留天数' },
                { type: 'integer', min: 0, max: MAX_DAYS, message: `保留天数应是 0 到 ${MAX_DAYS} 之间的整数` },
              ]}
            >
              <InputNumber
                style={{ width: 110 }}
                min={0}
                max={MAX_DAYS}
                precision={0}
                suffix="天"
                aria-label="历史数据保留天数"
              />
            </Form.Item>
            <span className="min-w-0 flex-1 truncate text-xs text-fg-secondary">0 = 永久保留，超期自动清理</span>
            <Button type="primary" htmlType="submit" icon={<Save />} loading={saving}>
              保存策略
            </Button>
          </div>
        </Form>
        {/* 两个清理按钮单独一行；名称是次要色 */}
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-fg-secondary" style={{ width: 88 }}>
            手动清理
          </span>
          <Button icon={<Eraser />} loading={busy === 'purge'} onClick={() => void purgeNow()}>
            立即清理过期数据
          </Button>
          <Button icon={<Clock />} onClick={() => setRangeOpen(true)}>
            按时间段清理
          </Button>
          <span className="text-xs text-fg-secondary">删掉的数据不能恢复，操作前会再确认一次</span>
        </div>
      </Card>
      {/* 所有设备、自己选的一段时间：对话框里先看将删多少条，确认了才删 */}
      <DeleteHistoryModal
        allDevices
        open={rangeOpen}
        onClose={() => setRangeOpen(false)}
        onDeleted={async () => {
          // 报警少了，侧边栏的未确认数要跟上
          await Promise.all([load(), refreshOverview()])
        }}
      />
    </div>
  )
}
