import { createLucideIcon, type LucideProps } from 'lucide-react'
import {
  ArrowDown as ArrowDownIcon,
  ArrowUp as ArrowUpIcon,
  Bell as BellIcon,
  Bookmark as BookmarkIcon,
  Bot as BotIcon,
  ChartLine as ChartLineIcon,
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  ChevronLeft as ChevronLeftIcon,
  Clock as ClockIcon,
  ChevronRight as ChevronRightIcon,
  ChevronUp as ChevronUpIcon,
  CircleCheck as CircleCheckIcon,
  CircleDashed as CircleDashedIcon,
  CircleX as CircleXIcon,
  Code as CodeIcon,
  Copy as CopyIcon,
  Cpu as CpuIcon,
  Database as DatabaseIcon,
  Download as DownloadIcon,
  Ellipsis as EllipsisIcon,
  Eraser as EraserIcon,
  FolderOpen as FolderOpenIcon,
  Gauge as GaugeIcon,
  GripVertical as GripVerticalIcon,
  History as HistoryIcon,
  Inbox as InboxIcon,
  Info as InfoIcon,
  LayoutGrid as LayoutGridIcon,
  Link as LinkIcon,
  Moon as MoonIcon,
  Pause as PauseIcon,
  Pencil as PencilIcon,
  Play as PlayIcon,
  Plug as PlugIcon,
  Plus as PlusIcon,
  RotateCw as RotateCwIcon,
  Save as SaveIcon,
  Search as SearchIcon,
  Settings as SettingsIcon,
  ShieldCheck as ShieldCheckIcon,
  SkipForward as SkipForwardIcon,
  SlidersHorizontal as SlidersHorizontalIcon,
  Sun as SunIcon,
  Trash2 as Trash2Icon,
  TriangleAlert as TriangleAlertIcon,
  Unplug as UnplugIcon,
  X as XIcon,
  Zap as ZapIcon
} from 'lucide-react'

/**
 * 设计稿里用的图标（Lucide 的线稿，和 Figma 文件里是同一套路径；`design/figma/figma-bridge/tools/lib.js` 的 ICON）。
 * 线宽 2，随着 24 的视图盒一起缩放。按钮里的图标是 16，小号按钮里 14，菜单里 20，图标按钮里 18，标签里 12。
 * 页面里从这里拿图标，不直接用组件库配套的那套（形状和线都不一样）。
 */

type LucideIcon = React.ComponentType<LucideProps>

/** 包一层，定下大小；调用处可以再用 size 覆盖 */
function sized(Icon: LucideIcon, size: number) {
  function Component(props: LucideProps) {
    return <Icon size={size} strokeWidth={2} {...props} />
  }
  return Component
}

const at16 = (Icon: LucideIcon) => sized(Icon, 16)

// 收起 / 展开侧栏（三道线，中间一道带箭头）。Lucide 没有这两个，路径和设计稿一样
const MenuFoldIcon = createLucideIcon('MenuFold', [
  ['path', { d: 'M4 6h16', key: '1' }],
  ['path', { d: 'M4 18h16', key: '2' }],
  ['path', { d: 'm10 9-3 3 3 3', key: '3' }],
  ['path', { d: 'M13 12h7', key: '4' }]
])
const MenuUnfoldIcon = createLucideIcon('MenuUnfold', [
  ['path', { d: 'M4 6h16', key: '1' }],
  ['path', { d: 'M4 18h16', key: '2' }],
  ['path', { d: 'm7 9 3 3-3 3', key: '3' }],
  ['path', { d: 'M4 12h7', key: '4' }]
])

export const LayoutGrid = at16(LayoutGridIcon)
export const Database = at16(DatabaseIcon)
export const Plug = at16(PlugIcon)
export const Unplug = at16(UnplugIcon)
export const ChartLine = at16(ChartLineIcon)
export const ShieldCheck = at16(ShieldCheckIcon)
export const SlidersHorizontal = at16(SlidersHorizontalIcon)
export const Zap = at16(ZapIcon)
export const Bell = at16(BellIcon)
export const History = at16(HistoryIcon)
export const Settings = at16(SettingsIcon)
export const Bot = at16(BotIcon)
export const Link = at16(LinkIcon)
export const Sun = at16(SunIcon)
export const Moon = at16(MoonIcon)
export const MenuFold = at16(MenuFoldIcon)
export const MenuUnfold = at16(MenuUnfoldIcon)
export const ChevronDown = at16(ChevronDownIcon)
export const ChevronRight = at16(ChevronRightIcon)
export const ChevronLeft = at16(ChevronLeftIcon)
export const Clock = at16(ClockIcon)
export const Check = at16(CheckIcon)
export const CircleCheck = at16(CircleCheckIcon)
export const CircleDashed = at16(CircleDashedIcon)
export const CircleX = at16(CircleXIcon)
export const TriangleAlert = at16(TriangleAlertIcon)
export const Search = at16(SearchIcon)
export const Plus = at16(PlusIcon)
export const Pencil = at16(PencilIcon)
export const Trash2 = at16(Trash2Icon)
export const ArrowUp = at16(ArrowUpIcon)
export const ArrowDown = at16(ArrowDownIcon)
export const Download = at16(DownloadIcon)
export const Play = at16(PlayIcon)
export const Pause = at16(PauseIcon)
export const Refresh = at16(RotateCwIcon)
export const FolderOpen = at16(FolderOpenIcon)
export const Gauge = at16(GaugeIcon)
export const Eraser = at16(EraserIcon)
export const Inbox = at16(InboxIcon)
export const Info = at16(InfoIcon)
export const Code = at16(CodeIcon)
export const Copy = at16(CopyIcon)
export const Cpu = at16(CpuIcon)
export const Save = at16(SaveIcon)
export const Bookmark = at16(BookmarkIcon)
export const X = at16(XIcon)
// 趋势区的图卡（2026-12-04）：拖动排序的把手、"更多"菜单、收起 / 展开、"回到最新"
export const GripVertical = at16(GripVerticalIcon)
export const Ellipsis = at16(EllipsisIcon)
export const ChevronUp = at16(ChevronUpIcon)
export const SkipForward = at16(SkipForwardIcon)
