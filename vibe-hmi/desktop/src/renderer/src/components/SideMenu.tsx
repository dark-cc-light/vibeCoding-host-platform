import { useEffect, useState, type ComponentType } from 'react'
import { Tooltip } from 'antd'
import type { LucideProps } from 'lucide-react'
import { Bell, Bot, ChartLine, Database, History, LayoutGrid, Link, Plug, Settings, ShieldCheck, SlidersHorizontal, Zap } from './icons'
import { GROUPS, PAGES, type PageId } from '../pages/registry'
import { useStore } from '../lib/store'
import { appInfo } from '../state/appInfo'
import { PRODUCT_NAME, StatusTag, type Tone } from './ui'

export interface PageTag {
  text: string
  tone?: 'default' | 'success' | 'warning'
}

type IconComponent = ComponentType<LucideProps>

/** 每一项的图标：和设计稿是同一套线稿（24 的视图盒、线宽 2） */
const ICONS: Record<PageId, IconComponent> = {
  overview: LayoutGrid,
  deviceManage: Database,
  serial: Plug,
  monitor: ChartLine,
  statusPolicy: ShieldCheck,
  params: SlidersHorizontal,
  gwConfig: Zap,
  alarms: Bell,
  history: History,
  settings: Settings,
  aiAssistant: Bot,
  modelConfig: Link
}

const TAG_TONE: Record<NonNullable<PageTag['tone']>, Tone> = { default: 'muted', success: 'ok', warning: 'warn' }

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 每秒走一下的时钟。用定时器更新状态，不在渲染时取当前时间（串口连着时页面每秒都会重画） */
function useClock(): { time: string; date: string } {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const pad = (value: number): string => String(value).padStart(2, '0')
  return {
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${WEEKDAYS[now.getDay()]}`
  }
}

/**
 * 导航栏：左上角是产品名和版本，中间是三组菜单（每项右边是它的状态小标签），底部是时钟。
 * 收起时缩到 64 宽，只留图标：分组名换成细线，鼠标停在图标上显示名字和标签。
 * 串口的连接状态不在这里显示，那是顶栏的事。
 *
 * 这里没有用组件库的菜单：项的位置、间距要和设计稿对得上，自己排更好控制。
 */
export function SideMenu({
  current,
  onSelect,
  collapsed,
  tags
}: {
  current: PageId
  onSelect: (page: PageId) => void
  collapsed: boolean
  tags: Partial<Record<PageId, PageTag>>
}) {
  const info = useStore(appInfo)
  const clock = useClock()

  return (
    <nav className={`sidebar${collapsed ? ' is-collapsed' : ''}`} aria-label="导航">
      <div className="brand">
        {!collapsed && (
          <div className="brand-text">
            <div className="brand-name">{PRODUCT_NAME}</div>
            <div className="brand-sub">{info ? `上位机 · v${info.version}` : '上位机'}</div>
          </div>
        )}
      </div>
      <div className="nav">
        {GROUPS.map((group, index) => (
          <div className="nav-group" key={group}>
            {collapsed ? index > 0 && <div className="nav-divider" /> : <div className="nav-group-title">{group}</div>}
            {PAGES.filter((page) => page.group === group).map((page) => {
              const Icon = ICONS[page.id]
              const tag = tags[page.id]
              const active = page.id === current
              const item = (
                <button
                  type="button"
                  key={page.id}
                  className={`nav-item${active ? ' is-active' : ''}`}
                  data-page={page.id}
                  aria-current={active ? 'page' : undefined}
                  // 收起后按钮里只有图标：名字放在无障碍标签里
                  aria-label={collapsed ? page.name : undefined}
                  onClick={() => onSelect(page.id)}
                >
                  <Icon size={20} className="shrink-0" />
                  {!collapsed && <span className="nav-item-text">{page.name}</span>}
                  {!collapsed && tag && (
                    <StatusTag tone={TAG_TONE[tag.tone ?? 'default']} className="nav-tag" title={tag.text}>
                      {tag.text}
                    </StatusTag>
                  )}
                </button>
              )
              return collapsed ? (
                <Tooltip key={page.id} title={tag ? `${page.name} · ${tag.text}` : page.name} placement="right">
                  {item}
                </Tooltip>
              ) : (
                item
              )
            })}
          </div>
        ))}
      </div>
      {!collapsed && (
        <div className="clock" aria-label="当前时间">
          <div className="clock-time tabular">{clock.time}</div>
          <div className="clock-date">{clock.date}</div>
        </div>
      )}
    </nav>
  )
}
