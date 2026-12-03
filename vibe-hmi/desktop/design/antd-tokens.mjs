// 算出界面实际用的全部主题令牌，写成 antd-tokens.json，给 check_tokens.py 用。
//
// theme.ts 里只写了一部分令牌；其余是组件库推导出来的（例如按下时的主色），各组件自己的默认值（例如主按钮的字色）
// 是在组件的样式里补上的。这里照 ConfigProvider 的做法把它们算出来，步骤和界面里一模一样，所以结果和界面一致：
//   1. 种子令牌 + theme.ts 的令牌 → 组件库的推导算法 → 得到全局令牌（formatToken 再把 theme.ts 里写了的盖回去）
//   2. 各组件的默认令牌（组件自己的 prepareComponentToken）+ theme.ts 里对这个组件的覆盖
//
//   node design/antd-tokens.mjs          （在 vibe-hmi/desktop 下运行）
// 这个脚本直接加载 theme.ts，用的是 Node 自带的 TypeScript 支持；Node 版本太旧时不认 .ts 文件，要加 --experimental-strip-types 运行。
// 下面引用的是组件库的内部模块（antd/lib、@ant-design/cssinjs 的 CommonJS 版本），组件库升级后如果这里报错，对照 ConfigProvider 的源码改。
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createTheme } from '@ant-design/cssinjs/lib/index.js'
import { getComputedToken } from 'antd/lib/theme/useToken.js'
import defaultTheme from 'antd/lib/theme/themes/default/theme.js'
import seedToken from 'antd/lib/theme/themes/seed.js'
import { prepareComponentToken as buttonDefaults } from 'antd/lib/button/style/token.js'
import { prepareComponentToken as radioDefaults } from 'antd/lib/radio/style/index.js'
import { prepareComponentToken as switchDefaults } from 'antd/lib/switch/style/index.js'
import { prepareComponentToken as menuDefaults } from 'antd/lib/menu/style/index.js'
import { prepareComponentToken as tableDefaults } from 'antd/lib/table/style/index.js'
import { prepareComponentToken as tabsDefaults } from 'antd/lib/tabs/style/index.js'
import { prepareComponentToken as descriptionsDefaults } from 'antd/lib/descriptions/style/index.js'
import { prepareComponentToken as tagDefaults } from 'antd/lib/tag/style/index.js'
import { prepareComponentToken as modalDefaults } from 'antd/lib/modal/style/index.js'
import { prepareComponentToken as segmentedDefaults } from 'antd/lib/segmented/style/index.js'
import { prepareComponentToken as cardDefaults } from 'antd/lib/card/style/index.js'
import { prepareComponentToken as alertDefaults } from 'antd/lib/alert/style/index.js'
import { antdThemeFor } from '../src/renderer/src/theme.ts'

const OUT = fileURLToPath(new URL('./antd-tokens.json', import.meta.url))
/** 和颜色、尺寸有关的令牌；组件内部用的间距、动效之类的不要 */
const WANTED = /^(color|fontSize|fontFamily|lineHeight|borderRadius|controlHeight|boxShadow)/
/** 校验对比度时要用到其组件令牌的组件：名字 → 求默认值的函数 */
const COMPONENTS = {
  Button: buttonDefaults,
  Radio: radioDefaults,
  Switch: switchDefaults,
  Menu: menuDefaults,
  Table: tableDefaults,
  Tabs: tabsDefaults,
  Descriptions: descriptionsDefaults,
  Tag: tagDefaults,
  Modal: modalDefaults,
  Segmented: segmentedDefaults,
  Card: cardDefaults,
  Alert: alertDefaults
}

const pick = (tokens) => Object.fromEntries(Object.entries(tokens).filter(([name]) => WANTED.test(name)))

function tokensFor(config) {
  const theme = config.algorithm ? createTheme(config.algorithm) : defaultTheme
  const mergedToken = { ...seedToken, ...config.token }
  const all = getComputedToken(mergedToken, { override: mergedToken, ...config.components }, theme)
  const components = Object.fromEntries(
    Object.entries(COMPONENTS).map(([name, defaults]) => [name, { ...pick(defaults(all)), ...config.components[name] }])
  )
  return { ...pick(all), components }
}

const result = {
  $meta: {
    name: 'vibe-hmi 桌面界面：组件库推导出的主题令牌',
    source: '由 design/antd-tokens.mjs 按 ConfigProvider 的步骤从 src/renderer/src/theme.ts 推导生成，不要手改',
    antd: (await import('antd/package.json', { with: { type: 'json' } })).default.version,
  },
  light: tokensFor(antdThemeFor(false)),
  dark: tokensFor(antdThemeFor(true)),
}
writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`)
console.log(`已写出 ${OUT}（每套主题 ${Object.keys(result.light).length - 1} 项全局令牌，另有组件令牌）`)
