import { useState } from 'react'
import { Button, Checkbox, Input } from 'antd'
import { ArrowUp, Plus, Trash2, X } from './icons'
import { IconButton } from './ui'

/**
 * 扩展指令：存常用的自定义指令，每条前面的复选框决定它按 HEX 还是 ASCII 发。
 * 最多 100 条，多了滚动；存在界面的本地存储里，下次打开还在。
 * 这一块只是面板的内容，挂在串口页"扩展指令"按钮下面的浮层里；真正发送由串口页做（onSend）
 */

/** 最多存多少条 */
export const EXT_MAX = 100
const STORAGE_KEY = 'vibe-hmi:ext-commands'

interface ExtCommand {
  id: string
  text: string
  /** 勾上了：按 HEX 发；没勾：按 ASCII 发 */
  hex: boolean
}

function load(): ExtCommand[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw
      .filter((item): item is { id: string; text: string; hex: boolean } => {
        const it = item as Partial<ExtCommand> | null
        return !!it && typeof it.id === 'string' && typeof it.text === 'string' && typeof it.hex === 'boolean'
      })
      .slice(0, EXT_MAX)
  } catch {
    return []
  }
}

function save(list: ExtCommand[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
}

/** 一串两位的十六进制字节（"01 03 00 00"）：这样的指令默认按 HEX 发 */
const LOOKS_LIKE_HEX = /^([0-9a-f]{2}\s*)+$/i

const newId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export function ExtCommands({
  connected,
  onSend,
  onClose
}: {
  /** 没连上串口时"发送"是灰的 */
  connected: boolean
  onSend: (text: string, hex: boolean) => void
  onClose: () => void
}) {
  const [list, setList] = useState<ExtCommand[]>(load)
  const [text, setText] = useState('')
  const full = list.length >= EXT_MAX

  function update(next: ExtCommand[]): void {
    setList(next)
    save(next)
  }

  /** 回车或点"添加"：加到最前面 */
  function add(): void {
    const value = text.trim()
    if (!value || full) return
    update([{ id: newId(), text: value, hex: LOOKS_LIKE_HEX.test(value) }, ...list])
    setText('')
  }

  return (
    // 面板 480 宽、里面 16、各行之间 10（浮层的宽度和内边距在串口页的 Popover 上）
    <div className="flex flex-col gap-2.5" data-testid="ext-commands">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-sm font-bold">扩展指令</span>
        <span className="tabular text-xs text-fg-secondary">
          {list.length} / {EXT_MAX}
        </span>
        <IconButton label="关闭扩展指令" className="icon-btn-sm icon-btn-plain" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </div>
      <span className="text-xs text-fg-secondary">勾选 = 按 HEX 发送；不勾 = 按 ASCII 发送</span>
      <div className="flex items-center gap-2">
        <Input
          aria-label="新指令"
          className="font-mono"
          value={text}
          placeholder={full ? `已经存了 ${EXT_MAX} 条，先删几条` : '输入指令，回车添加'}
          disabled={full}
          onChange={(event) => setText(event.target.value)}
          onPressEnter={add}
        />
        <Button size="small" icon={<Plus />} disabled={full || text.trim().length === 0} onClick={add}>
          添加
        </Button>
      </div>
      {/* 列表固定 250 高，条数多了在里面滚动 */}
      <div className="flex h-[250px] flex-col gap-0.5 overflow-y-auto" data-testid="ext-list">
        {list.map((item) => (
          // 一行 40 高、里面左右各 8，复选框、指令、发送、删除之间各隔 10；鼠标停在这一行才出现删除
          <div key={item.id} className="ext-row flex h-10 shrink-0 items-center gap-2.5 rounded-md px-2 transition-colors hover:bg-alt">
            <Checkbox
              aria-label={`${item.text} 按 HEX 发送`}
              checked={item.hex}
              onChange={(event) => update(list.map((command) => (command.id === item.id ? { ...command, hex: event.target.checked } : command)))}
            />
            <span className="min-w-0 flex-1 truncate font-mono text-sm" title={item.text}>
              {item.text}
            </span>
            <Button size="small" type="text" icon={<ArrowUp />} disabled={!connected} onClick={() => onSend(item.text, item.hex)}>
              发送
            </Button>
            <IconButton
              className="icon-btn-sm icon-btn-plain ext-delete"
              label={`删除指令 ${item.text}`}
              onClick={() => update(list.filter((command) => command.id !== item.id))}
            >
              <Trash2 size={14} />
            </IconButton>
          </div>
        ))}
        {list.length === 0 && <div className="py-6 text-center text-xs text-fg-secondary">还没有保存的指令：在上面输入一条，回车添加</div>}
      </div>
      <span className="text-xs text-fg-secondary">最多 {EXT_MAX} 条，保存在本机，下次打开还在</span>
    </div>
  )
}
