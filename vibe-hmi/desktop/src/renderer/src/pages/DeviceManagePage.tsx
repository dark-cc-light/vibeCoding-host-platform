import { useState, type Key } from 'react'
import { Button, Card, Form, Input, InputNumber, Space, Table } from 'antd'
import type { TableProps } from 'antd'
import { Pencil, Save, Trash2 } from '../components/icons'
import { api } from '../api'
import type { DeviceFields, DeviceSummary } from '../api'
import { PageHeader, StatusTag } from '../components/ui'
import { errorText } from '../lib/hmi'
import { useFeedback } from '../lib/feedback'
import { useStore } from '../lib/store'
import { devices } from '../state/devices'
import { refreshOverview } from '../state/overview'

/**
 * 设备管理页：上面是设备列表（撑满，设备多了在卡片里滚动），下面是新增 / 编辑设备的表单。
 *
 * 内容的档次：
 *   一级  表单的"保存设备"——本页唯一的主操作
 *   二级  卡片头上的"编辑勾选""删除勾选"
 * 勾选一行再点"编辑勾选"，这一台就填进下面的表单；保存后表单清空，回到新增。
 */
export function DeviceManagePage() {
  const { message, confirm } = useFeedback()
  const list = useStore(devices)
  const [form] = Form.useForm<DeviceFields>()
  const [selected, setSelected] = useState<Key[]>([])
  /** 正在编辑的那一台；null 表示新增 */
  const [editing, setEditing] = useState<DeviceSummary | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)

  function resetForm(): void {
    form.resetFields()
    setEditing(null)
    setDirty(false)
    setSelected([])
  }

  /** 没勾就点了"编辑勾选""删除勾选"：说一句该怎么办（设计稿里这两个按钮不置灰） */
  function pickFirst(): DeviceSummary | null {
    const target = list.find((device) => device.id === selected[0])
    if (!target) message.info('请先在列表里勾选设备')
    return target ?? null
  }

  function editSelected(): void {
    const target = pickFirst()
    if (!target) return
    form.setFieldsValue({ name: target.name, slave_id: target.slave_id, location: target.location, desc: target.desc })
    setEditing(target)
    setDirty(false)
  }

  async function deleteSelected(): Promise<void> {
    if (!selected.length) {
      message.info('请先在列表里勾选要删除的设备')
      return
    }
    const targets = list.filter((device) => selected.includes(device.id))
    if (!targets.length) return
    const names = targets.map((device) => `「${device.name}」`).join('、')
    const ok = await confirm({
      title: `删除 ${targets.length} 个设备？`,
      content: <>将删除 {names}，它们的全部参数会一并删除。</>,
      // 补充的一句用次要色（设计稿）
      note: '历史采样与报警数据会保留在库里（报警记录里还能查到），但不再计入总览和侧栏的数字。',
      okText: '删除',
      danger: true
    })
    if (!ok) return
    try {
      await api.device.delete(targets.map((device) => device.id))
      message.success(`已删除 ${targets.length} 个设备`)
      // 正在编辑的那一台被删了，表单跟着清空
      if (editing && selected.includes(editing.id)) resetForm()
      else setSelected([])
      await refreshOverview()
    } catch (error) {
      message.error(`删除失败：${errorText(error)}`)
    }
  }

  async function save(values: DeviceFields): Promise<void> {
    setSaving(true)
    try {
      if (editing) await api.device.update(editing.id, values)
      else await api.device.add(values)
      message.success(editing ? '已保存修改' : `已添加设备「${values.name}」`)
      resetForm()
      await refreshOverview()
    } catch (error) {
      message.error(`保存失败：${errorText(error)}`)
    } finally {
      setSaving(false)
    }
  }

  const columns: TableProps<DeviceSummary>['columns'] = [
    // 和总览的设备表是同一组列（少了"状态"）
    { title: '设备名称', dataIndex: 'name', key: 'name', width: 240, ellipsis: true },
    { title: '从站地址', dataIndex: 'slave_id', key: 'slave_id', align: 'right', width: 110 },
    { title: '参数数量', dataIndex: 'param_count', key: 'param_count', align: 'right', width: 110 },
    { title: '设备位置', dataIndex: 'location', key: 'location', width: 150, ellipsis: true, render: (value: string) => value || '—' },
    { title: '描述', dataIndex: 'desc', key: 'desc', ellipsis: true, render: (value: string) => value || '—' }
  ]

  return (
    <div className="page h-full">
      <PageHeader title="设备管理" subtitle={`${list.length} 台设备 · 参数在「参数配置」里定义`} />
      <Card
        size="small"
        className="flex min-h-0 flex-1 flex-col"
        styles={{ body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } }}
        title={
          <Space size={8}>
            设备列表
            <StatusTag tone="muted">{list.length} 台</StatusTag>
          </Space>
        }
        extra={
          <Space size={8}>
            <Button size="small" icon={<Pencil />} onClick={editSelected}>
              编辑勾选
            </Button>
            <Button size="small" type="text" danger icon={<Trash2 />} onClick={() => void deleteSelected()}>
              删除勾选
            </Button>
          </Space>
        }
      >
        {/* 设备多了在卡片里滚动，表头用组件库的 sticky 贴在卡片顶上 */}
        <div className="min-h-0 flex-1 overflow-auto">
          <Table
            sticky
            rowKey="id"
            size="small"
            columns={columns}
            dataSource={list}
            pagination={false}
            rowSelection={{ selectedRowKeys: selected, onChange: setSelected, columnWidth: 44 }}
          />
        </div>
      </Card>

      <Card
        size="small"
        title={
          <Space size={8}>
            {editing ? `编辑设备：${editing.name}` : '新增设备'}
            <StatusTag tone="muted">表单</StatusTag>
          </Space>
        }
      >
        {/* form-compact：字段行之间 12（设计稿），标签列 100（标签 88 + 间隔 12） */}
        <Form
          className="form-compact form-label-12"
          form={form}
          layout="horizontal"
          labelAlign="left"
          labelCol={{ flex: '100px' }}
          wrapperCol={{ flex: 'auto' }}
          initialValues={{ slave_id: 1 }}
          onFinish={(values) => void save(values)}
          onValuesChange={() => setDirty(true)}
          requiredMark={false}
        >
          <div className="grid grid-cols-2 gap-x-6">
            <Form.Item name="name" label="设备名称" rules={[{ required: true, whitespace: true, message: '请填写设备名称' }]}>
              <Input placeholder="如：1 号主变" aria-label="设备名称" />
            </Form.Item>
            <Form.Item
              name="slave_id"
              label="从站地址"
              rules={[{ required: true, message: '请填写从站地址' }, { type: 'integer', min: 1, max: 247, message: '从站地址应在 1 到 247 之间' }]}
            >
              <InputNumber style={{ width: '100%' }} min={1} max={247} precision={0} placeholder="1-247" aria-label="从站地址" />
            </Form.Item>
            <Form.Item name="location" label="设备位置">
              <Input placeholder="如：1 号车间" aria-label="设备位置" />
            </Form.Item>
            <Form.Item name="desc" label="描述">
              <Input placeholder="可选" aria-label="描述" />
            </Form.Item>
          </div>
          <div className="flex gap-2">
            <Button type="primary" htmlType="submit" icon={<Save />} loading={saving}>
              保存设备
            </Button>
            {(editing || dirty) && <Button type="text" onClick={resetForm}>取消修改</Button>}
          </div>
        </Form>
      </Card>
    </div>
  )
}
