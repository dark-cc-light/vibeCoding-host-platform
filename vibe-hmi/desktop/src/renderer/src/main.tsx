import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

async function bootstrap(): Promise<void> {
  // 设计稿的字体（Noto Sans SC、Roboto Mono，声明在 styles.css 开头）先装进文档再画界面：第一帧就是它，不会先闪一下系统字体再换。
  // 装不上也照常画，退到字体栈里后面的字体
  await Promise.all([
    document.fonts.load('400 14px "Noto Sans SC"'),
    document.fonts.load('700 14px "Noto Sans SC"'),
    document.fonts.load('400 12px "Roboto Mono"'),
    document.fonts.load('700 12px "Roboto Mono"')
  ]).catch(() => undefined)
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}

void bootstrap()
