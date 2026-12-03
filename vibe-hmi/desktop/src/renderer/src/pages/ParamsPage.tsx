import { useCallback, useEffect, useMemo, useRef, useState, type Key } from 'react'
import { Button, Card, Form, Input, InputNumber, Select, Space, Table } from 'antd'
import type { TableProps } from 'antd'
import { ArrowDown, ArrowUp, Inbox, Pencil, Plus, Save, Trash2 } from '../components/icons'
import { api } from '../api'
import type { ParamDef, ParamInput } from '../api'
import { DeviceSelect } from '../components/DeviceSelect'
import { ControlLabel, EmptyHint, PageHeader, StatusTag } from '../components/ui'
import { errorText } from '../lib/hmi'
import { useFeedback } from '../lib/feedback'
import { useStore } from '../lib/store'
import { currentDevice, devices, setCurrentDevice } from '../state/devices'
import { refreshOverview } from '../state/overview'
import type { PageId } from './registry'

/**
 * 参数配置页：上面是当前设备的参数定义表，下面是新增 / 编辑参数的表单。
 *
 * 内容的档次：
 *   一级  表单的"保存定义"——本页唯一的主操作
 *   二级  卡头的增删改、上移下移、分类筛选、设备切换（这些按钮不置灰：没勾选就点了，提示先勾选）
 *   三级  卡片标题旁的"已同步 / 未保存"
 * 校验做两遍：表单里先拦一遍（必填、格式），后台保存时再按"同一台设备内名称、地址唯一"查一遍，
 * 后台查出来的问题标回表单对应的字段上。
 */

const CATEGORIES = ['采样参数', '配置参数']
const TYPES = ['uint8', 'int16', 'uint16', 'int32', 'uint32', 'float32', 'bool']
const ACCESSES = ['只读', '只写', '读写']
const CATEGORY_FILTERS = [{ value: 'all', label: '全部' }, ...CATEGORIES.map((item) => ({ value: item }))]

/** 新建参数时表单的初始值（和旧界面一致） */
const BLANK: ParamInput = {
  name: '',
  display: '',
  address: '',
  category: '采样参数',
  type: 'uint16',
  access: '只读',
  curve: '否',
  unit: '',
  decimals: 0,
  min: '',
  max: '',
  desc: '',
}

type CategoryFilter = 'all' | string

export function ParamsPage({ onOpen }: { onOpen: (page: PageId) => void }) {
  const { message, confirm } = useFeedback()
  const toast = useRef(message)
  toast.current = message
  const deviceList = useStore(devices)
  const deviceId = useStore(currentDevice)
  const [form] = Form.useForm<ParamInput>()
  const [category, setCategory] = useState<CategoryFilter>('all')
  const [params, setParams] = useState<ParamDef[] | null>(null)
  const [selected, setSelected] = useState<Key[]>([])
  /** 正在修改的那一条的参数名；null 表示新增 */
  const [original, setOriginal] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    if (!deviceId) {
      setParams([])
      return
    }
    try {
      setParams(await api.param.list({ device_id: deviceId, category }))
    } catch (error) {
      // 不把 message 写进依赖（它每次渲染可能不是同一个对象，否则这个函数会跟着变、下面的副作用会反复触发）
      toast.current.error(`读取参数失败：${errorText(error)}`)
    }
  }, [deviceId, category])

  // 切换设备或筛选之后重读；表单回到新增（表单是针对某台设备的）
  useEffect(() => {
    setSelected([])
    form.resetFields()
    setOriginal(null)
    setDirty(false)
    void load()
  }, [load, form])

  /** 没勾就点了要勾选的按钮：说一句该怎么办（设计稿里这些按钮不置灰） */
  function pick(): ParamDef | null {
    if (selected.length > 1) {
      message.info('只能勾选一条参数')
      return null
    }
    const target = params?.find((param) => param.name === selected[0])
    if (!target) message.info('请先在列表里勾选一条参数')
    return target ?? null
  }

  function editSelected(): void {
    const target = pick()
    if (!target) return
    form.setFieldsValue(target)
    setOriginal(target.name)
    setDirty(false)
  }

  async function save(values: ParamInput): Promise<void> {
    if (!deviceId) return
    setSaving(true)
    try {
      const result = await api.param.save({
        device_id: deviceId,
        param: values,
        original_name: original ?? undefined,
      })
      if (!result.ok) {
        // 后台按"同一台设备内唯一"查出来的问题，标到对应的字段上
        form.setFields(
          Object.entries(result.errors).map(([name, text]) => ({
            name: name as keyof ParamInput,
            errors: [text],
          }))
        )
        return
      }
      message.success(original ? `已保存参数「${result.param.display || result.param.name}」` : '已添加参数')
      setSelected([])
      form.resetFields()
      setOriginal(null)
      setDirty(false)
      await Promise.all([load(), refreshOverview()])
    } catch (error) {
      message.error(`保存失败：${errorText(error)}`)
    } finally {
      setSaving(false)
    }
  }

  async function deleteSelected(): Promise<void> {
    if (!selected.length) {
      message.info('请先在列表里勾选要删除的参数')
      return
    }
    const targets = params?.filter((param) => selected.includes(param.name)) ?? []
    if (!targets.length || !deviceId) return
    const names = targets.map((param) => `「${param.display || param.name}」`).join('、')
    const ok = await confirm({
      title: `删除 ${targets.length} 条参数？`,
      content: `将删除 ${names}，删除后需要重新添加。`,
      okText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      await api.param.delete({
        device_id: deviceId,
        names: targets.map((param) => param.name),
      })
      setSelected([])
      if (original && targets.some((param) => param.name === original)) {
        form.resetFields()
        setOriginal(null)
        setDirty(false)
      }
      await Promise.all([load(), refreshOverview()])
    } catch (error) {
      message.error(`删除失败：${errorText(error)}`)
    }
  }

  async function move(direction: 'up' | 'down'): Promise<void> {
    const target = pick()
    if (!target || !deviceId) return
    const index = params?.findIndex((param) => param.name === target.name) ?? -1
    const last = (params?.length ?? 1) - 1
    if ((direction === 'up' && index <= 0) || (direction === 'down' && index >= last)) {
      message.info(direction === 'up' ? '这条已经在最上面了' : '这条已经在最下面了')
      return
    }
    try {
      await api.param.move({
        device_id: deviceId,
        name: target.name,
        direction,
        category,
      })
      await load()
    } catch (error) {
      message.error(`移动失败：${errorText(error)}`)
    }
  }

  async function switchDevice(next: string | undefined): Promise<void> {
    if (!next) return
    try {
      await setCurrentDevice(next)
    } catch (error) {
      message.error(`切换设备失败：${errorText(error)}`)
    }
  }

  // 前九列定宽（和设计稿一样），说明占剩下的；参数名、地址、类型用等宽字
  const columns = useMemo<TableProps<ParamDef>['columns']>(
    () => [
      {
        title: '参数名',
        dataIndex: 'name',
        key: 'name',
        width: 130,
        onCell: () => ({ className: 'font-mono' }),
      },
      {
        title: '显示名',
        dataIndex: 'display',
        key: 'display',
        width: 110,
        ellipsis: true,
      },
      {
        title: '地址',
        dataIndex: 'address',
        key: 'address',
        width: 76,
        onCell: () => ({ className: 'font-mono' }),
      },
      { title: '分类', dataIndex: 'category', key: 'category', width: 96 },
      {
        title: '类型',
        dataIndex: 'type',
        key: 'type',
        width: 84,
        onCell: () => ({ className: 'font-mono' }),
      },
      { title: '权限', dataIndex: 'access', key: 'access', width: 64 },
      { title: '单位', dataIndex: 'unit', key: 'unit', width: 84 },
      {
        title: '小数',
        dataIndex: 'decimals',
        key: 'decimals',
        align: 'right',
        width: 56,
      },
      {
        title: '范围',
        key: 'range',
        width: 130,
        render: (_, row) => (row.min === '' && row.max === '' ? '—' : `${row.min} ~ ${row.max}`),
      },
      {
        title: '说明',
        dataIndex: 'desc',
        key: 'desc',
        ellipsis: true,
        render: (value: string) => value || '—',
      },
    ],
    []
  )

  if (!deviceList.length) {
    return (
      <div className="page h-full">
        <PageHeader title="参数配置" subtitle="Modbus RTU 参数定义" />
        <Card
          size="small"
          className="flex min-h-0 flex-1 flex-col"
          title="Modbus RTU 参数定义"
          styles={{ body: { flex: 1, minHeight: 0, display: 'flex' } }}
        >
          <EmptyHint
            icon={<Inbox size={28} />}
            action={
              <Button type="primary" icon={<Plus />} onClick={() => onOpen('deviceManage')}>
                去添加设备
              </Button>
            }
          >
            还没有设备：先添加一台设备，才能为它配置参数
          </EmptyHint>
        </Card>
      </div>
    )
  }

  const deviceName = deviceList.find((item) => item.id === deviceId)?.name

  return (
    <div className="page h-full">
      <PageHeader
        title="参数配置"
        subtitle={deviceName ? `${deviceName} · Modbus RTU 参数定义` : 'Modbus RTU 参数定义'}
        actions={[
          <ControlLabel key="label">设备</ControlLabel>,
          <DeviceSelect
            key="select"
            ariaLabel="当前设备"
            value={deviceId}
            onChange={(next) => void switchDevice(next)}
            width={200}
          />,
        ]}
      />
      {/* 操作都在卡头右边（设计稿）：五个按钮、分类筛选 */}
      <Card
        size="small"
        title={
          <Space size={8}>
            Modbus RTU 参数定义
            <StatusTag tone={dirty ? 'warn' : 'ok'}>{dirty ? '未保存' : '已同步'}</StatusTag>
          </Space>
        }
        extra={
          <>
            <Button
              size="small"
              icon={<Plus />}
              onClick={() => {
                form.resetFields()
                setOriginal(null)
                setDirty(false)
                setSelected([])
              }}
            >
              新增参数
            </Button>
            <Button size="small" icon={<Pencil />} onClick={editSelected}>
              编辑勾选
            </Button>
            <Button size="small" type="text" danger icon={<Trash2 />} onClick={() => void deleteSelected()}>
              删除勾选
            </Button>
            <Button size="small" type="text" icon={<ArrowUp />} onClick={() => void move('up')}>
              上移
            </Button>
            <Button size="small" type="text" icon={<ArrowDown />} onClick={() => void move('down')}>
              下移
            </Button>
            <ControlLabel>分类筛选</ControlLabel>
            <Select
              aria-label="分类筛选"
              style={{ width: 110 }}
              value={category}
              onChange={setCategory}
              options={CATEGORY_FILTERS}
            />
          </>
        }
      >
        {/* 卡片包住全部的行，参数多了整页滚动；表头贴着滚动区的顶边 */}
        <div>
          <Table
            sticky
            rowKey="name"
            size="small"
            className="rows-36"
            loading={params === null}
            columns={columns}
            dataSource={params ?? []}
            pagination={false}
            rowSelection={{
              selectedRowKeys: selected,
              onChange: setSelected,
              columnWidth: 44,
            }}
          />
        </div>
      </Card>

      <Card
        size="small"
        title={
          <Space size={8}>
            {original ? `编辑参数：${original}` : '新增参数'}
            <StatusTag tone="muted">表单</StatusTag>
          </Space>
        }
      >
        <Form
          form={form}
          layout="vertical"
          className="form-stacked"
          initialValues={BLANK}
          onFinish={(values) => void save(values)}
          onValuesChange={() => setDirty(true)}
          requiredMark={false}
        >
          {/* 标签在控件上面、一行四个、每列等宽，列之间 16、行之间 12（设计稿的排法） */}
          <div className="grid grid-cols-4 gap-x-4">
            <Form.Item
              name="name"
              label="参数名"
              rules={[
                { required: true, whitespace: true, message: '请填写参数名' },
                {
                  pattern: /^[A-Za-z_][A-Za-z0-9_]*$/,
                  message: '仅允许字母数字下划线，且不以数字开头',
                },
              ]}
            >
              <Input placeholder="如：temperature" aria-label="参数名" />
            </Form.Item>
            <Form.Item
              name="display"
              label="显示名"
              rules={[{ required: true, whitespace: true, message: '请填写显示名' }]}
            >
              <Input placeholder="如：温度" aria-label="显示名" />
            </Form.Item>
            <Form.Item
              name="address"
              label="Modbus 地址"
              rules={[
                { required: true, whitespace: true, message: '请填写地址' },
                {
                  pattern: /^(0x[0-9a-fA-F]{1,4}|\d{1,5})$/,
                  message: '十进制如 1000，或 16 进制如 0x03E8',
                },
              ]}
            >
              <Input placeholder="0x0000 或 4096" aria-label="Modbus 地址" />
            </Form.Item>
            <Form.Item name="category" label="参数分类" rules={[{ required: true, message: '请选择分类' }]}>
              <Select options={CATEGORIES.map((item) => ({ value: item }))} aria-label="参数分类" />
            </Form.Item>
            <Form.Item name="type" label="数据类型" rules={[{ required: true, message: '请选择类型' }]}>
              <Select options={TYPES.map((item) => ({ value: item }))} aria-label="数据类型" />
            </Form.Item>
            <Form.Item name="access" label="访问权限" rules={[{ required: true, message: '请选择权限' }]}>
              <Select options={ACCESSES.map((item) => ({ value: item }))} aria-label="访问权限" />
            </Form.Item>
            <Form.Item
              name="unit"
              label="单位"
              rules={[
                {
                  required: true,
                  whitespace: true,
                  message: '请填写单位，没有单位填 -',
                },
              ]}
            >
              <Input placeholder="如：℃" aria-label="单位" />
            </Form.Item>
            <Form.Item name="decimals" label="小数位数" rules={[{ required: true, message: '请填写小数位数' }]}>
              <InputNumber
                style={{ width: '100%' }}
                min={0}
                max={6}
                precision={0}
                placeholder="0"
                aria-label="小数位数"
              />
            </Form.Item>
            <Form.Item name="min" label="最小值">
              <Input placeholder="可不填" aria-label="最小值" />
            </Form.Item>
            <Form.Item name="max" label="最大值">
              <Input placeholder="可不填" aria-label="最大值" />
            </Form.Item>
            <Form.Item name="curve" label="曲线展示">
              <Select options={['否', '是'].map((item) => ({ value: item }))} aria-label="曲线展示" />
            </Form.Item>
            <Form.Item name="desc" label="说明">
              <Input placeholder="可选" aria-label="说明" />
            </Form.Item>
          </div>
          <div className="flex gap-2">
            <Button type="primary" htmlType="submit" icon={<Save />} loading={saving}>
              保存定义
            </Button>
            {(original || dirty) && (
              <Button
                type="text"
                onClick={() => {
                  form.resetFields()
                  setOriginal(null)
                  setDirty(false)
                  setSelected([])
                }}
              >
                取消修改
              </Button>
            )}
          </div>
        </Form>
      </Card>
    </div>
  )
}
