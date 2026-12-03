import { useEffect, useState } from 'react'
import { Alert, Button, Card, Form, InputNumber, Select, Space, Switch, Table } from 'antd'
import { Refresh, Save } from '../components/icons'
import { api } from '../api'
import type { OfflinePolicy } from '../api'
import { InfoRow, PageHeader, StatusTag } from '../components/ui'
import { errorText } from '../lib/hmi'
import { useFeedback } from '../lib/feedback'
import { refreshOverview } from '../state/overview'

/**
 * 状态策略页：设备多久没通讯算离线。两张卡片并排，撑满整页。
 *
 * 内容的档次：
 *   一级  左边卡片里的策略表单（来这一页就是为了改它）和它的"保存"——这是本页唯一的主操作
 *   二级  右边的状态转换预览：跟着表单里的数字变，不用保存就能看到效果
 *   三级  判定规则的说明文字
 */

const UNITS = ['分钟', '秒']
const SCOPES = ['全部设备', '仅采样设备', '自定义设备']

interface PolicyForm {
  enable: boolean
  timeout: number | null
  unit: string
  scope: string
}

/** 状态转换预览的四行：当前状态在什么条件下变成什么 */
const TRANSITIONS: {
  current: string
  tone: 'ok' | 'warn'
  within: boolean
  result: string
  resultTone: 'ok' | 'warn' | 'muted'
}[] = [
  {
    current: '在线',
    tone: 'ok',
    within: true,
    result: '在线',
    resultTone: 'ok',
  },
  {
    current: '在线',
    tone: 'ok',
    within: false,
    result: '离线',
    resultTone: 'muted',
  },
  {
    current: '告警',
    tone: 'warn',
    within: true,
    result: '告警',
    resultTone: 'warn',
  },
  {
    current: '告警',
    tone: 'warn',
    within: false,
    result: '离线',
    resultTone: 'muted',
  },
]

export function StatusPolicyPage() {
  const { message } = useFeedback()
  const [form] = Form.useForm<PolicyForm>()
  const [defaults, setDefaults] = useState<OfflinePolicy | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // 预览跟着表单里的数字和单位走
  const timeout = Form.useWatch('timeout', form)
  const unit = Form.useWatch('unit', form)
  const scope = Form.useWatch('scope', form)

  async function load(): Promise<void> {
    try {
      const { policy, defaults: fallback } = await api.policy.get()
      form.setFieldsValue(policy)
      setDefaults(fallback)
      setLoadError(null)
    } catch (error) {
      setLoadError(errorText(error))
    }
  }

  useEffect(() => {
    // 只在打开这一页时读一次
    void load()
  }, [])

  async function save(values: PolicyForm): Promise<boolean> {
    setSaving(true)
    try {
      await api.policy.update({
        enable: values.enable,
        timeout: values.timeout ?? 0,
        unit: values.unit,
        scope: values.scope,
      })
      // 总览页的"离线阈值"和侧边栏的标签用的是同一个数
      await refreshOverview()
      return true
    } catch (error) {
      message.error(`保存失败：${errorText(error)}`)
      return false
    } finally {
      setSaving(false)
    }
  }

  async function onSubmit(values: PolicyForm): Promise<void> {
    if (await save(values)) message.success('状态策略已保存')
  }

  async function reset(): Promise<void> {
    if (!defaults) return
    const values: PolicyForm = {
      enable: defaults.enable,
      timeout: defaults.timeout,
      unit: defaults.unit,
      scope: defaults.scope,
    }
    if (await save(values)) {
      form.setFieldsValue(values)
      message.success('已恢复默认的状态策略')
    }
  }

  // 没填或还没读到时用破折号，预览里不出现"undefined"
  const threshold = `${timeout ?? '—'} ${unit ?? ''}`.trim()

  return (
    <div className="page h-full">
      <PageHeader title="状态策略" subtitle="多久没通讯算离线、对哪些设备生效" />
      <div className="grid min-h-0 flex-1 gap-4" style={{ gridTemplateColumns: '520px minmax(0, 1fr)' }}>
        {/* 两张卡片的间距都是 20（设计稿）：卡头到底下的内容、表单行之间、表格到说明框 */}
        <Card
          size="small"
          className="flex flex-col"
          styles={{
            body: {
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              rowGap: 20,
              paddingTop: 20,
            },
          }}
          title="离线判定策略"
          extra={
            <Space size={8}>
              <Button size="small" icon={<Refresh />} disabled={!defaults || saving} onClick={() => void reset()}>
                恢复默认策略
              </Button>
              <Button size="small" type="primary" htmlType="submit" form="policy-form" icon={<Save />} loading={saving}>
                保存状态策略
              </Button>
            </Space>
          }
        >
          {loadError && (
            <Alert
              type="error"
              showIcon
              message="没能读到状态策略"
              description={loadError}
              action={
                <Button size="small" onClick={() => void load()}>
                  重试
                </Button>
              }
              style={{ marginBottom: 16 }}
            />
          )}
          {/* 标签 112 宽、离控件 12；字段行之间 20。第一行只有开关：按 22 高算，不占 36 */}
          <Form<PolicyForm>
            className="form-label-12 form-gap-20"
            id="policy-form"
            form={form}
            layout="horizontal"
            labelAlign="left"
            labelCol={{ flex: '124px' }}
            wrapperCol={{ flex: 'auto' }}
            onFinish={(values) => void onSubmit(values)}
            requiredMark={false}
          >
            <Form.Item name="enable" label="启用离线判定" valuePropName="checked" className="hug">
              <Switch aria-label="启用离线判定" />
            </Form.Item>
            {/* 数字和时间单位在同一行：110 的输入框、隔 8、120 的下拉框。第二项没有标签，和输入框的顶边对齐 */}
            <div className="flex items-start gap-2">
              <Form.Item
                name="timeout"
                label="无通讯超时"
                rules={[
                  { required: true, message: '请填写超时时间' },
                  { type: 'integer', min: 1, message: '必须是大于 0 的整数' },
                ]}
              >
                <InputNumber style={{ width: 110 }} min={1} precision={0} aria-label="无通讯超时" />
              </Form.Item>
              <Form.Item name="unit" rules={[{ required: true, message: '请选择时间单位' }]}>
                <Select style={{ width: 120 }} options={UNITS.map((item) => ({ value: item }))} aria-label="时间单位" />
              </Form.Item>
            </div>
            <Form.Item name="scope" label="作用范围" rules={[{ required: true, message: '请选择作用范围' }]}>
              <Select style={{ width: 238 }} options={SCOPES.map((item) => ({ value: item }))} aria-label="作用范围" />
            </Form.Item>
          </Form>

          <div className="panel flex flex-col gap-3">
            <InfoRow label="判定依据" labelWidth={104}>
              最后通讯时间超过阈值
            </InfoRow>
            <InfoRow label="在线 → 离线" labelWidth={104}>
              超过 {threshold} 无通讯
            </InfoRow>
            <InfoRow label="告警 → 离线" labelWidth={104}>
              超过 {threshold} 无通讯
            </InfoRow>
            <InfoRow label="离线恢复" labelWidth={104}>
              收到有效响应后恢复在线
            </InfoRow>
          </div>
        </Card>

        <Card
          size="small"
          className="flex flex-col"
          styles={{
            body: {
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              rowGap: 20,
              paddingTop: 20,
            },
          }}
          title={
            <Space size={8}>
              状态转换预览
              <StatusTag tone="warn">{threshold}</StatusTag>
            </Space>
          }
        >
          <Table
            rowKey={(_, index) => String(index)}
            size="small"
            className="rows-48"
            pagination={false}
            dataSource={TRANSITIONS}
            columns={[
              {
                title: '当前状态',
                key: 'current',
                width: 104,
                render: (_, row) => <StatusTag tone={row.tone}>{row.current}</StatusTag>,
              },
              {
                title: '条件',
                key: 'condition',
                render: (_, row) => (row.within ? `${threshold} 内有通讯` : `超过 ${threshold} 无通讯`),
              },
              {
                title: '设备总览显示',
                key: 'result',
                width: 124,
                render: (_, row) => <StatusTag tone={row.resultTone}>{row.result}</StatusTag>,
              },
            ]}
          />
          <div className="panel flex flex-col gap-1">
            <div className="font-bold">作用范围：{scope ?? '—'}</div>
            <div className="max-w-[360px] text-xs leading-[18px] text-fg-secondary">
              关掉"启用离线判定"后，设备不再因为没通讯而变成离线；报警的判定不受影响。
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}
