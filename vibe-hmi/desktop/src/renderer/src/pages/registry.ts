/**
 * 页面注册表：和旧界面 vibe-hmi/src/page_registry.py 的 PAGES 保持一致（顺序、分组、名称）。
 * 增删页面两边一起改。
 */

export type PageGroup = '设备' | '数据' | 'AI'

export interface PageMeta {
  id: string
  name: string
  group: PageGroup
}

export const PAGES = [
  { id: 'overview', name: '设备总览', group: '设备' },
  { id: 'deviceManage', name: '设备管理', group: '设备' },
  { id: 'serial', name: '串口连接', group: '设备' },
  { id: 'monitor', name: '实时监控', group: '设备' },
  { id: 'statusPolicy', name: '状态策略', group: '设备' },
  { id: 'params', name: '参数配置', group: '设备' },
  { id: 'gwConfig', name: '国网配置', group: '设备' },
  { id: 'alarms', name: '报警记录', group: '数据' },
  { id: 'history', name: '历史数据', group: '数据' },
  { id: 'settings', name: '系统设置', group: '数据' },
  { id: 'aiAssistant', name: 'AI 助手', group: 'AI' },
  { id: 'modelConfig', name: '模型配置', group: 'AI' }
] as const satisfies readonly PageMeta[]

/** 页面 id 的联合类型，由 PAGES 推出来，不会和表里的对不上 */
export type PageId = (typeof PAGES)[number]['id']

export const GROUPS: PageGroup[] = ['设备', '数据', 'AI']
