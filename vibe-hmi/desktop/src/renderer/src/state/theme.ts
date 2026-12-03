import { createStore } from '../lib/store'

/** 界面主题：浅色 / 深色。没选过就跟随系统 */
export type Theme = 'light' | 'dark'

const STORAGE_KEY = 'vibe-hmi:theme'
// TODO(设计阶段): 主题和壁纸的保存位置待定，现在先存在浏览器本地存储里
const systemDark = window.matchMedia('(prefers-color-scheme: dark)')

function saved(): Theme | null {
  const value = localStorage.getItem(STORAGE_KEY)
  return value === 'light' || value === 'dark' ? value : null
}

function system(): Theme {
  return systemDark.matches ? 'dark' : 'light'
}

export const theme = createStore<Theme>(saved() ?? system())

function apply(value: Theme): void {
  document.documentElement.classList.toggle('dark', value === 'dark')
}

export function setTheme(value: Theme): void {
  localStorage.setItem(STORAGE_KEY, value)
  theme.set(value)
}

export function startTheme(): void {
  apply(theme.get())
  theme.subscribe(() => apply(theme.get()))
  systemDark.addEventListener('change', () => {
    if (!saved()) theme.set(system())
  })
}
