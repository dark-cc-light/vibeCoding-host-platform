import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin } from 'vite'

/**
 * 给 index.html 里安全策略的占位符 __CSP__ 填值。
 * 打包出来的页面只允许同源脚本；开发时 Vite 的热更新要往页面里注入内联脚本，只能放宽。
 */
function contentSecurityPolicy(): Plugin {
  const policy = (dev: boolean): string =>
    [
      "default-src 'self'",
      `script-src 'self'${dev ? " 'unsafe-inline'" : ''}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      dev ? "connect-src 'self' ws://localhost:* ws://127.0.0.1:*" : "connect-src 'self'"
    ].join('; ')

  return {
    name: 'vibe-hmi:content-security-policy',
    transformIndexHtml(html, context): string {
      return html.replace('__CSP__', policy(context.server !== undefined))
    }
  }
}

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    resolve: {
      alias: { '@renderer': resolve('src/renderer/src') }
    },
    plugins: [react(), tailwindcss(), contentSecurityPolicy()]
  }
})
