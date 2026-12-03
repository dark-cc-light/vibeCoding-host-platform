import { useState, type Key } from 'react'
import { Button, Card, Checkbox, Form, Input, Select, Space, Table } from 'antd'
import type { TableProps } from 'antd'
import { Link, Pencil, Save, Trash2 } from '../components/icons'
import { Dialog, showDialog } from '../components/Dialog'
import { api } from '../api'
import type { ConnectionTest, ModelConfig, ModelInput } from '../api'
import { PageHeader, StatusTag } from '../components/ui'
import { useFeedback } from '../lib/feedback'
import { errorText } from '../lib/hmi'
import { runJob } from '../lib/jobs'
import { useStore } from '../lib/store'
import { models } from '../state/models'

/**
 * 模型配置页：上面是提供商列表（撑满，提供商多了自己滚动），下面贴着新增 / 编辑提供商的表单。
 *
 * API Key 不出后台：列表里只有打码后的（"••••" 加最后四位），编辑时密钥框是空的，留空就是不改。
 * "测试连接"发一句"你好"看模型答不答——要联网，后台放到工作线程里做，结果以事件送回。
 *
 * 内容的档次：
 *   一级  表单的"保存"——本页唯一的主操作
 *   二级  "测试连接"、卡头的"编辑勾选""删除勾选"（不置灰：没勾选就点了，提示先勾选）
 */

/** 预设的提供商：选中就把 Base URL 和模型填上，可以再改。和旧界面一致 */
const PRESETS = [
  { provider: 'OpenAI', base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { provider: '通义千问', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { provider: 'DeepSeek', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { provider: '智谱GLM', base_url: 'https://open.bigmodel.cn/api/anthropic', model: 'glm-4.6' },
  { provider: 'Moonshot', base_url: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { provider: 'MiniMax', base_url: 'https://api.MiniMax.io/v1', model: 'MiniMax-Text-01' },
]
const CUSTOM = '自定义'

interface ModelForm {
  provider: string
  model: string
  base_url: string
  api_key: string
  enabled: boolean
}

export function ModelConfigPage() {
  const { message, confirm } = useFeedback()
  const state = useStore(models)
  const [form] = Form.useForm<ModelForm>()
  const [selected, setSelected] = useState<Key[]>([])
  /** 正在编辑的那一个；null 表示新增 */
  const [editing, setEditing] = useState<ModelConfig | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)

  /** 回到新增：名称默认"自定义"，其余都空着（设计稿）；选了预设再把 Base URL 和模型填上 */
  function resetForm(): void {
    form.resetFields()
    setEditing(null)
    setDirty(false)
    setSelected([])
  }

  /** 没勾就点了要勾选的按钮：说一句该怎么办 */
  function pick(): ModelConfig | null {
    if (selected.length > 1) {
      message.info('只能勾选一个提供商')
      return null
    }
    const target = state.models.find((item) => item.id === selected[0])
    if (!target) message.info('请先在列表里勾选一个提供商')
    return target ?? null
  }

  function editSelected(): void {
    const target = pick()
    if (!target) return
    // 密钥留空：后台拿存着的那一把
    form.setFieldsValue({
      provider: target.provider,
      model: target.model,
      base_url: target.base_url,
      api_key: '',
      enabled: target.enabled,
    })
    setEditing(target)
    setDirty(false)
  }

  /** 选了预设就把 Base URL 和模型填上 */
  function onValuesChange(changed: Partial<ModelForm>): void {
    setDirty(true)
    if (changed.provider === undefined) return
    const preset = PRESETS.find((item) => item.provider === changed.provider)
    if (preset) form.setFieldsValue({ base_url: preset.base_url, model: preset.model })
  }

  async function save(values: ModelForm): Promise<void> {
    setSaving(true)
    const input: ModelInput = {
      id: editing?.id,
      provider: values.provider,
      base_url: values.base_url.trim(),
      api_key: (values.api_key ?? '').trim(),
      model: values.model.trim(),
      enabled: values.enabled ?? false,
    }
    try {
      const result = await api.model.save(input)
      models.set({ models: result.models, active: result.active })
      message.success(editing ? `已保存「${values.provider}」的修改` : `已添加「${values.provider}」`)
      resetForm()
    } catch (error) {
      message.error(`保存失败：${errorText(error)}`)
    } finally {
      setSaving(false)
    }
  }

  async function deleteSelected(): Promise<void> {
    const targets = state.models.filter((item) => selected.includes(item.id))
    if (!targets.length) {
      message.info('请先在列表里勾选要删除的提供商')
      return
    }
    const names = targets.map((item) => `「${item.provider} · ${item.model}」`).join('、')
    const ok = await confirm({
      title: `删除 ${targets.length} 个提供商配置？`,
      content: `将删除 ${names}。删除后需要重新添加，API Key 不会保留。`,
      okText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      const result = await api.model.delete(targets.map((item) => item.id))
      models.set({ models: result.models, active: result.active })
      message.success(`已删除 ${result.deleted} 个提供商配置`)
      // 正在编辑的那一个被删了，表单跟着清空
      if (editing && selected.includes(editing.id)) resetForm()
      else setSelected([])
    } catch (error) {
      message.error(`删除失败：${errorText(error)}`)
    }
  }

  /** 发一句"你好"看模型答不答。结果放在对话框里：成功时能看到模型的回答，失败时能看到服务商返回的原因 */
  async function testConnection(): Promise<void> {
    // 地址、模型、密钥（新增时）没填的一起标出来，不用改一个再看下一个
    let values: Pick<ModelForm, 'base_url' | 'model'> | null = null
    let missing = false
    try {
      values = await form.validateFields(['base_url', 'model'])
    } catch {
      missing = true // 表单已经把问题标在字段上了
    }
    const apiKey = ((form.getFieldValue('api_key') as string | undefined) ?? '').trim()
    if (!editing && !apiKey) {
      form.setFields([{ name: 'api_key', errors: ['请填写服务商提供的 API Key'] }])
      missing = true
    }
    if (missing || !values) return
    const model = values.model.trim()
    setTesting(true)
    try {
      const result = await runJob<ConnectionTest>('model.test', {
        id: editing?.id,
        base_url: values.base_url.trim(),
        api_key: apiKey,
        model,
      })
      showDialog((close) => (
        <Dialog
          open
          onClose={close}
          width={560}
          tone={result.ok ? 'success' : 'danger'}
          title={result.ok ? '连接成功' : '连接失败'}
          testId="model-test-dialog"
          footer={
            <Button type="primary" onClick={close}>
              知道了
            </Button>
          }
        >
          {result.ok ? (
            <>
              <div>模型 {model} 连接正常，它回答：</div>
              {result.reply ? (
                <pre className="gw-log">{result.reply}</pre>
              ) : (
                <div className="text-fg-secondary">（没有返回文字）</div>
              )}
            </>
          ) : (
            <>
              <div>请检查 Base URL、API Key 和模型名称。</div>
              <pre className="gw-log">{result.error}</pre>
            </>
          )}
        </Dialog>
      ))
    } catch (error) {
      message.error(`测试失败：${errorText(error)}`)
    } finally {
      setTesting(false)
    }
  }

  // 提供商 150、模型 150、API Key 160、启用 100，Base URL 占剩下的；网址和密钥用等宽字（设计稿）
  const mono = () => ({ className: 'font-mono' })
  const columns: TableProps<ModelConfig>['columns'] = [
    { title: '提供商', dataIndex: 'provider', key: 'provider', width: 150 },
    { title: 'Base URL', dataIndex: 'base_url', key: 'base_url', ellipsis: true, onCell: mono },
    { title: '模型', dataIndex: 'model', key: 'model', width: 150 },
    { title: 'API Key', dataIndex: 'api_key_masked', key: 'api_key_masked', width: 160, onCell: mono },
    {
      title: '启用',
      dataIndex: 'enabled',
      key: 'enabled',
      width: 100,
      render: (enabled: boolean) =>
        enabled ? <StatusTag tone="ok">已启用</StatusTag> : <StatusTag tone="muted">未启用</StatusTag>,
    },
  ]

  return (
    <div className="page h-full">
      <PageHeader title="模型配置" subtitle="AI 助手用哪个模型；密钥只显示打码后的四位" />
      <Card
        size="small"
        className="flex min-h-0 flex-1 flex-col"
        styles={{ body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } }}
        title={
          <Space size={8}>
            模型提供商
            {state.active ? (
              <StatusTag tone="ok">
                {state.active.provider} · {state.active.model}
              </StatusTag>
            ) : (
              <StatusTag tone="warn">未配置</StatusTag>
            )}
          </Space>
        }
        extra={
          <>
            <Button size="small" icon={<Pencil />} onClick={editSelected}>
              编辑勾选
            </Button>
            <Button size="small" type="text" danger icon={<Trash2 />} onClick={() => void deleteSelected()}>
              删除勾选
            </Button>
          </>
        }
      >
        {/* 提供商多了在卡片里滚动，表头贴着卡片顶 */}
        <div className="min-h-0 flex-1 overflow-auto">
          <Table
            sticky
            rowKey="id"
            size="small"
            className="rows-44"
            columns={columns}
            dataSource={state.models}
            pagination={false}
            rowSelection={{ selectedRowKeys: selected, onChange: setSelected, columnWidth: 44 }}
            locale={{ emptyText: '还没有提供商配置，在下面添加一个' }}
          />
        </div>
      </Card>

      <Card
        size="small"
        title={
          <Space size={8}>
            {editing ? `编辑提供商：${editing.provider}` : '新增提供商'}
            <StatusTag tone="muted">表单</StatusTag>
          </Space>
        }
      >
        <Form<ModelForm>
          form={form}
          layout="horizontal"
          labelAlign="left"
          labelCol={{ flex: '108px' }}
          wrapperCol={{ flex: 'auto' }}
          className="form-compact form-label-12"
          initialValues={{ provider: CUSTOM, base_url: '', model: '', enabled: false }}
          onFinish={(values) => void save(values)}
          onValuesChange={onValuesChange}
          requiredMark={false}
        >
          {/* 名称 96 宽、离控件 12；一行两个字段，字段行之间 12 */}
          <div className="grid grid-cols-2 gap-x-6">
            <Form.Item name="provider" label="提供商" rules={[{ required: true, message: '请选择提供商' }]}>
              <Select
                options={[...PRESETS.map((item) => ({ value: item.provider })), { value: CUSTOM }]}
                aria-label="提供商"
              />
            </Form.Item>
            <Form.Item
              name="model"
              label="模型"
              rules={[{ required: true, whitespace: true, message: '请填写要使用的模型名称' }]}
            >
              <Input placeholder="如 gpt-4o-mini" aria-label="模型" />
            </Form.Item>
            <Form.Item
              name="base_url"
              label="Base URL"
              rules={[
                { required: true, whitespace: true, message: '请填写 Base URL' },
                { pattern: /^https?:\/\//i, message: 'Base URL 必须以 http:// 或 https:// 开头' },
              ]}
            >
              <Input placeholder="https://…" aria-label="Base URL" />
            </Form.Item>
            <Form.Item
              name="api_key"
              label="API Key"
              rules={[{ required: !editing, whitespace: true, message: '请填写服务商提供的 API Key' }]}
            >
              <Input.Password
                placeholder={editing ? `已保存 ${editing.api_key_masked}，不修改就留空` : 'sk-…'}
                autoComplete="new-password"
                aria-label="API Key"
              />
            </Form.Item>
          </div>
          {/* 这一行没有名称：勾选框、"启用"、一句说明；下面离按钮 12（设计稿）。
              表单项要直接包着勾选框（表单才会把取值和改动接上去） */}
          <div className="mb-3 flex items-center gap-2">
            <Form.Item name="enabled" valuePropName="checked" className="hug mb-0!">
              <Checkbox aria-label="启用">启用</Checkbox>
            </Form.Item>
            <span className="text-xs leading-[22px] text-fg-secondary">AI 助手用的是启用的提供商；启用这一个会取消其它的</span>
          </div>
          <div className="flex gap-2">
            <Button type="primary" htmlType="submit" icon={<Save />} loading={saving}>
              保存
            </Button>
            <Button icon={<Link />} loading={testing} onClick={() => void testConnection()}>
              测试连接
            </Button>
            {(editing || dirty) && <Button type="text" onClick={resetForm}>取消修改</Button>}
          </div>
        </Form>
      </Card>
    </div>
  )
}
