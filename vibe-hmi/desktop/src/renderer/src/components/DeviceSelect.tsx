import { Select } from 'antd'
import { useStore } from '../lib/store'
import { devices } from '../state/devices'

/**
 * 选一台设备的下拉框（参数配置、国网配置、报警记录的筛选都用它）。
 * 选项文字是"设备名 (slave 地址)"，和旧界面一致。
 */
export function DeviceSelect({
  value,
  onChange,
  allowClear = false,
  size,
  ariaLabel,
  width
}: {
  value?: string
  onChange: (deviceId: string | undefined) => void
  allowClear?: boolean
  /** 工具行里用小号（32 高） */
  size?: 'small' | 'middle' | 'large'
  ariaLabel: string
  width?: number
}) {
  const list = useStore(devices)
  return (
    <Select
      aria-label={ariaLabel}
      size={size}
      style={{ width }}
      value={value}
      onChange={onChange}
      allowClear={allowClear}
      placeholder={allowClear ? '全部设备' : undefined}
      options={list.map((device) => ({ value: device.id, label: `${device.name} (slave ${device.slave_id})` }))}
      popupMatchSelectWidth={false}
    />
  )
}
