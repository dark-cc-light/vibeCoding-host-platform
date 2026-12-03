import { useEffect, useState, type ReactNode } from 'react'
import { App as AntApp, Button, Popover, Select } from 'antd'
import { CircleCheck, CircleX, MenuFold, MenuUnfold, Moon, Plug, SlidersHorizontal, Sun, Unplug } from './icons'
import { api } from '../api'
import { errorText } from '../lib/hmi'
import { useStore } from '../lib/store'
import { refreshSerialPorts, serialPorts } from '../state/serialPorts'
import { serialState } from '../state/serial'
import {
  BAUDRATES,
  DATA_BITS,
  describeFormat,
  PARITIES,
  serialSettings,
  setSerialSetting,
  STOP_BITS,
  type SerialSettings
} from '../state/serialSettings'
import { setTheme, theme } from '../state/theme'
import { Pill, IconButton } from './ui'

const toOptions = (values: (string | number)[]) => values.map((value) => ({ value: String(value), label: String(value) }))

/**
 * 顶栏：在主区的最上面，每一页都有。从左到右：收起 / 展开导航的按钮、串口连接状态、串口参数；
 * 右边是串口、波特率两个下拉框，串口设置，连接 / 断开，主题切换。
 *
 * 连接控件放在顶栏，在任何页面都能直接连。只留串口和波特率两个下拉框，
 * 数据位、校验位、停止位收进"串口设置"弹出层里——平时用不到，摆在明处只会把顶栏挤满。
 *
 * 操作的档次：没连上时"连接"是全屏唯一的主操作；连上以后它退成"断开"（次要），主操作让给当前页面。
 */
export function TopBar({
  collapsed,
  onToggleCollapse,
  disabled
}: {
  collapsed: boolean
  onToggleCollapse: () => void
  /** 后台还没就绪：连接相关的控件先不能用 */
  disabled: boolean
}) {
  const { message } = AntApp.useApp()
  const ports = useStore(serialPorts)
  const state = useStore(serialState)
  const dark = useStore(theme) === 'dark'
  const [port, setPort] = useState('')
  const [scanning, setScanning] = useState(false) // 正在重新扫描串口
  // 串口参数放在共享的状态里：串口页的页头也要显示它们。默认值和旧界面一样
  const { baud, dataBits, parity, stopBits } = useStore(serialSettings)
  const connected = state?.connected ?? false
  const connectedPort = connected ? (state?.port ?? '') : ''

  // 列表变了（刷新、插拔）后保住原来的选择；原来选的没了就选第一个
  useEffect(() => {
    setPort((current) => (ports.includes(current) ? current : (ports[0] ?? '')))
  }, [ports])
  // 连上的可能不是下拉框里现在这个（例如后台重启前的连接）：以下发来的状态为准
  useEffect(() => {
    if (connectedPort) setPort(connectedPort)
  }, [connectedPort])

  /**
   * 点开串口的下拉框就重新扫描一遍：刚插上、刚拔掉的设备马上能在列表里看到。
   * 扫描要几十到几百毫秒：下拉框照常立刻展开（先显示上一次的列表），箭头处转圈，扫完列表原地更新
   */
  async function onPortDropdownOpen(open: boolean): Promise<void> {
    if (!open || scanning) return
    setScanning(true)
    try {
      await refreshSerialPorts()
    } finally {
      setScanning(false)
    }
  }

  async function toggleConnection(): Promise<void> {
    if (connected) {
      try {
        await api.serial.disconnect()
      } catch (error) {
        message.error(`断开失败：${errorText(error)}`)
      }
      return
    }
    if (!port) {
      message.warning('没有可选的串口：请插入设备，再点开串口下拉框')
      return
    }
    try {
      const result = await api.serial.connect({
        port,
        baudrate: Number(baud),
        bytesize: Number(dataBits),
        parity,
        stopbits: Number(stopBits) as 1 | 1.5 | 2
      })
      // 打不开不算异常：原因（被占用、不存在）直接显示给用户
      if (!result.ok) message.error(`连接失败：${result.error}`)
    } catch (error) {
      message.error(`连接失败：${errorText(error)}`)
    }
  }

  // 连着的时候不能改串口参数
  const locked = disabled || connected

  const settings = (
    <div className="flex w-64 flex-col gap-3">
      <SettingRow label="数据位">
        <Select
          aria-label="数据位"
          style={{ width: 120 }}
          value={dataBits}
          disabled={locked}
          options={DATA_BITS.map((value) => ({ value: String(value), label: String(value) }))}
          onChange={(value) => setSerialSetting('dataBits', value)}
          popupMatchSelectWidth={false}
        />
      </SettingRow>
      <SettingRow label="校验位">
        <Select
          aria-label="校验位"
          style={{ width: 120 }}
          value={parity}
          disabled={locked}
          options={PARITIES}
          onChange={(value: SerialSettings['parity']) => setSerialSetting('parity', value)}
          popupMatchSelectWidth={false}
        />
      </SettingRow>
      <SettingRow label="停止位">
        <Select
          aria-label="停止位"
          style={{ width: 120 }}
          value={stopBits}
          disabled={locked}
          options={STOP_BITS}
          onChange={(value) => setSerialSetting('stopBits', value)}
          popupMatchSelectWidth={false}
        />
      </SettingRow>
    </div>
  )

  const format = describeFormat({ baud, dataBits, parity, stopBits })

  return (
    <header className="topbar">
      {/* 四样东西两端对齐、中间均分（设计稿的排法）：收起 / 展开菜单、连接状态、串口参数、右边的连接控件 */}
      <IconButton label={collapsed ? '展开菜单' : '收起菜单'} onClick={onToggleCollapse}>
        {collapsed ? <MenuUnfold size={18} /> : <MenuFold size={18} />}
      </IconButton>
      <Pill tone={connected ? 'ok' : 'warn'} icon={connected ? <CircleCheck size={16} /> : <CircleX size={16} />}>
        {connected ? `${state?.port} 已连接` : '未连接'}
      </Pill>
      <span className="topbar-format" data-testid="serial-params">
        {format}
      </span>
      <div className="topbar-right">
        <Select
          aria-label="串口"
          style={{ width: 124 }}
          value={port || undefined}
          placeholder="未发现串口"
          disabled={locked}
          loading={scanning}
          options={ports.map((name) => ({ value: name, label: name }))}
          onChange={setPort}
          onOpenChange={(open) => void onPortDropdownOpen(open)}
          popupMatchSelectWidth={false}
        />
        <Select
          aria-label="波特率"
          style={{ width: 96 }}
          value={baud}
          disabled={locked}
          options={toOptions(BAUDRATES)}
          onChange={(value) => setSerialSetting('baud', value)}
          popupMatchSelectWidth={false}
        />
        {/* 弹出层的根节点带 topbar-popover 类：里面的下拉框连着的时候不能用，但样子不变（见 styles.css） */}
        <Popover content={settings} trigger="click" placement="bottomRight" classNames={{ root: 'topbar-popover' }}>
          <IconButton label="串口设置">
            <SlidersHorizontal size={18} />
          </IconButton>
        </Popover>
        <Button
          type={connected ? 'default' : 'primary'}
          icon={connected ? <Unplug /> : <Plug />}
          disabled={disabled || (!connected && !port)}
          onClick={() => void toggleConnection()}
        >
          {connected ? '断开' : '连接'}
        </Button>
        <IconButton label={dark ? '切换到浅色' : '切换到深色'} onClick={() => setTheme(dark ? 'light' : 'dark')}>
          {dark ? <Sun size={18} /> : <Moon size={18} />}
        </IconButton>
      </div>
    </header>
  )
}

function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="text-fg-secondary" style={{ width: 56 }}>
        {label}
      </span>
      {children}
    </div>
  )
}
