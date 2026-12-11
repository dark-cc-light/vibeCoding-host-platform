import { theme as antdTheme } from 'antd'
import type { MappingAlgorithm, ThemeConfig } from 'antd'

type Tokens = NonNullable<ThemeConfig['token']>

/**
 * 界面的主题：Ant Design 的组件，外观按 Figma 设计稿（`design/figma/`，文件「上位机」）配，深浅两套。
 *
 * 颜色、圆角、间距和 24_LVGL 项目用同一套设计令牌（`design/figma/design/tokens.json`），字号按桌面窗口缩小一档：
 * 说明 12、正文 14、页标题 18、读数 20。深蓝主色；卡片白底细边圆角 10；按钮、输入框圆角 6、高 36。
 * 这里和 `design/figma/design/tokens.json` 是同一组值的两个副本，改要一起改。
 *
 * 颜色和设计令牌一样（2026-12-03 起逐像素对照设计稿，原来为了让对比度够 4.5:1 而调深过的第三级文字、危险色都改回了设计稿的值，
 * 它们本来就够 4.5:1，由 design/check_tokens.py 逐组校验）；悬停、按下、禁用这些设计稿没画的状态，是组件库按同色相推出来的。
 *
 * 用在 antd 组件上的间距、尺寸要写成 style，或者外包一层 div 再用 Tailwind 的类：
 * antd 的样式不在 CSS 图层里，优先级高于 Tailwind 的工具类，直接写在组件上的类会被它盖掉。
 */

// 和 styles.css 里的 --font-sans 是同一个值，改要一起改。
// 和设计稿是同一个字体：Noto Sans SC 的字体文件随包带着（styles.css 开头的 @font-face），没装的机器上也是它
const FONT = "'Noto Sans SC', 'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', ui-sans-serif, system-ui, sans-serif"

/** 两个主题共用的尺度：圆角 6（卡片、对话框用 10）、正文 14、控件高 36 */
const SCALE = { borderRadius: 6, borderRadiusLG: 10, fontSize: 14, controlHeight: 36, fontFamily: FONT }

// 用 satisfies 而不是标注类型：既能检查令牌名写得对不对，又保留每个值"一定是字符串"的类型（下面推导深色主题时要直接取用）
/** 浅色主题 */
const LIGHT = {
  ...SCALE,
  // 文字：正文、次要；第三级（占位提示）和第四级（禁用）
  colorText: '#1f2430',
  colorTextSecondary: '#5a6270',
  colorTextTertiary: '#5a6270',
  colorTextQuaternary: '#8a93a2',
  colorTextPlaceholder: '#5a6270',
  // 线：卡片和输入框的边、表格的行线
  colorBorder: '#d5dae1',
  colorBorderSecondary: '#e4e8ee',
  // 面：页面底、卡片、浮层；表头、次要按钮、标签的底用 surface/alt
  colorBgContainer: '#ffffff',
  colorBgLayout: '#f2f4f7',
  colorBgElevated: '#ffffff',
  colorFillAlter: '#e9edf2',
  colorFillTertiary: '#e9edf2',
  colorFillQuaternary: '#f0f3f7',
  // 对话框后面的遮罩
  colorBgMask: 'rgba(0, 0, 0, 0.4)',

  // 主色：深蓝。实心底上放白字（深色主题反过来：浅蓝底上放深色字）
  colorPrimary: '#0b62a6',
  colorPrimaryHover: '#1769b8',
  colorPrimaryActive: '#084c84',
  colorPrimaryBg: '#e3eef8',
  colorPrimaryBgHover: '#d2e4f5',
  colorPrimaryBorder: '#9fc4e6',
  colorPrimaryBorderHover: '#6fa6dc',
  colorLink: '#0b62a6',
  colorLinkHover: '#1769b8',
  colorLinkActive: '#084c84',

  // 中性的"信息"色：次要文字的颜色（组件库的消息、图标用到它）
  colorInfo: '#5a6270',
  colorInfoHover: '#6f7886',
  colorInfoActive: '#464e5a',
  colorInfoBg: '#e9edf2',
  colorInfoBgHover: '#dde3ea',
  colorInfoBorder: '#d5dae1',
  colorInfoBorderHover: '#c3cad4',
  colorInfoText: '#5a6270',
  colorInfoTextHover: '#464e5a',
  colorInfoTextActive: '#333a44',

  // 状态色：底、边框是设计稿的浅底；文字用同一组
  colorSuccess: '#17753a',
  colorSuccessHover: '#1f8c46',
  colorSuccessActive: '#125c2e',
  colorSuccessBg: '#e6f4ea',
  colorSuccessBgHover: '#d7eddd',
  colorSuccessBorder: '#a9d6b5',
  colorSuccessBorderHover: '#7fc18f',
  colorSuccessText: '#17753a',
  colorSuccessTextHover: '#125c2e',
  colorSuccessTextActive: '#0d4521',
  colorWarning: '#995200',
  colorWarningHover: '#b0660a',
  colorWarningActive: '#7a4200',
  colorWarningBg: '#fff3e0',
  colorWarningBgHover: '#ffe7c4',
  colorWarningBorder: '#f0cfa0',
  colorWarningBorderHover: '#e2b26a',
  colorWarningText: '#995200',
  colorWarningTextHover: '#7a4200',
  colorWarningTextActive: '#5e3200',
  colorError: '#d92127',
  colorErrorHover: '#e33a40',
  colorErrorActive: '#b8181e',
  colorErrorBg: '#fef2f2',
  colorErrorBgHover: '#fde2e2',
  colorErrorBgActive: '#fcd3d3',
  colorErrorBorder: '#f5b5b7',
  colorErrorBorderHover: '#ee8a8d',
  colorErrorText: '#d92127',
  colorErrorTextHover: '#a3161b',
  colorErrorTextActive: '#861115'
} satisfies Tokens

/** 深色主题：越亮越靠前——页面底最暗，卡片亮一档，浮层再亮一档；主色是浅一点的蓝，实心底上放深色字 */
const DARK = {
  ...SCALE,
  colorText: '#e8ecf1',
  colorTextSecondary: '#a3adbb',
  colorTextTertiary: '#a3adbb',
  colorTextQuaternary: '#6c7789',
  colorTextPlaceholder: '#a3adbb',
  colorBorder: '#333c48',
  colorBorderSecondary: '#2a3340',
  colorBgContainer: '#1c222b',
  colorBgLayout: '#12161c',
  colorBgElevated: '#242c37',
  colorFillAlter: '#252d38',
  colorFillTertiary: '#2a3340',
  colorFillQuaternary: '#212833',
  colorBgMask: 'rgba(0, 0, 0, 0.4)',

  colorPrimary: '#4c9ae8',
  colorPrimaryHover: '#6aaaea',
  colorPrimaryActive: '#3e86cf',
  colorPrimaryBg: '#1d2e40',
  colorPrimaryBgHover: '#243952',
  colorPrimaryBorder: '#2f5379',
  colorPrimaryBorderHover: '#3f6da3',
  colorLink: '#4c9ae8',
  colorLinkHover: '#6aaaea',
  colorLinkActive: '#3e86cf',

  colorInfo: '#a3adbb',
  colorInfoHover: '#b8c1cd',
  colorInfoActive: '#8c97a8',
  colorInfoBg: '#252d38',
  colorInfoBgHover: '#2d3744',
  colorInfoBorder: '#333c48',
  colorInfoBorderHover: '#465164',
  colorInfoText: '#a3adbb',
  colorInfoTextHover: '#b8c1cd',
  colorInfoTextActive: '#c9d1db',

  colorSuccess: '#4cc46a',
  colorSuccessHover: '#6bd083',
  colorSuccessActive: '#3da658',
  colorSuccessBg: '#17301f',
  colorSuccessBgHover: '#1d3d27',
  colorSuccessBorder: '#2b5a39',
  colorSuccessBorderHover: '#3d7d4f',
  colorSuccessText: '#4cc46a',
  colorSuccessTextHover: '#6bd083',
  colorSuccessTextActive: '#86dd9b',
  colorWarning: '#f2b134',
  colorWarningHover: '#f6c05a',
  colorWarningActive: '#d09621',
  colorWarningBg: '#3a2c0d',
  colorWarningBgHover: '#4a3a13',
  colorWarningBorder: '#6b5220',
  colorWarningBorderHover: '#8c6c2a',
  colorWarningText: '#f2b134',
  colorWarningTextHover: '#f6c05a',
  colorWarningTextActive: '#f9d084',
  colorError: '#f87171',
  colorErrorHover: '#fa8a8a',
  colorErrorActive: '#d65a5a',
  colorErrorBg: '#3a2022',
  colorErrorBgHover: '#4a282a',
  colorErrorBgActive: '#562e30',
  colorErrorBorder: '#6e3436',
  colorErrorBorderHover: '#8f4547',
  colorErrorText: '#f87171',
  colorErrorTextHover: '#fa8a8a',
  colorErrorTextActive: '#fbaaa9'
} satisfies Tokens

export type Palette = typeof LIGHT | typeof DARK

/** 主色的实心底上的字和标记（主按钮的字、勾选框的对勾、开关的把手）。和 styles.css 里的 --color-on-primary 是同一个值，改要一起改 */
const ON_PRIMARY = { light: '#ffffff', dark: '#0b1622' } as const

/**
 * 各组件往设计稿的样子靠：次要按钮是浅灰底没有边、表头是浅灰底小字、卡片头上 14 下 12、菜单项 40 高。
 * 颜色都从上面的令牌里取，不在另起一份字面值。
 * 凡是主色实心底上放字或标记的地方，都换成 ON_PRIMARY（浅色主题是白字，深色主题是深色字）。
 */
function componentsFor(token: Palette, dark: boolean): ThemeConfig['components'] {
  const onPrimary = ON_PRIMARY[dark ? 'dark' : 'light']
  return {
    Button: {
      primaryShadow: 'none',
      defaultShadow: 'none',
      dangerShadow: 'none',
      fontWeight: 700,
      // 红色的实心按钮（采样中的"暂停"、确认框里的"删除"）：底是危险色，字和主按钮一样用 ON_PRIMARY（组件库默认固定是白色）
      primaryColor: onPrimary,
      dangerColor: onPrimary,
      // 次要按钮：浅灰底、没有边、字是正文色；悬停和按下底色深一档
      defaultBg: token.colorInfoBg,
      defaultColor: token.colorText,
      defaultBorderColor: 'transparent',
      defaultHoverBg: token.colorInfoBgHover,
      defaultHoverColor: token.colorText,
      defaultHoverBorderColor: 'transparent',
      defaultActiveBg: token.colorInfoBorderHover,
      defaultActiveColor: token.colorText,
      defaultActiveBorderColor: 'transparent',
      // 小号按钮（工具行里用）：32 高、12 的字、里面左右各 12（加上组件库那 1 像素的透明边正好 12，所以写 11）、图标 14、圆角还是 6（组件库默认收到 4）
      borderRadiusSM: 6,
      controlHeightSM: 32,
      contentFontSizeSM: 12,
      paddingInlineSM: 11,
      onlyIconSizeSM: 14
    },
    // 按钮样式的单选选中后的字（默认白色）。选中后的圆点组件库没有留令牌，和勾选框的对勾一样在 styles.css 里改
    Radio: { buttonSolidCheckedColor: onPrimary },
    // 开关的把手（默认白色）
    // 开关 36×20、滑块 16（设计稿）；组件库默认是 44×22
    Switch: { handleBg: onPrimary, trackHeight: 20, trackMinWidth: 36, handleSize: 16 },
    // 卡片：细边、圆角 10、标题 14 粗；内容区四周 20。卡头的内边距、卡头到内容的 12 在 styles.css 里
    // （"small" 尺寸也按这个来，页面里都用它）
    Card: {
      headerFontSize: 14,
      headerFontSizeSM: 14,
      bodyPadding: 20,
      bodyPaddingSM: 20
    },
    // 表格：表头是浅灰底、次要色的字、圆角 6、没有分割线；行的上下内边距和字号在 styles.css 里（行高 40）
    Table: {
      headerBg: token.colorFillAlter,
      headerColor: token.colorTextSecondary,
      headerSplitColor: 'transparent',
      headerBorderRadius: 6,
      rowHoverBg: token.colorFillQuaternary
    },
    // 信息表（系统设置页）：没有边框和竖线，名称是次要色，值是正文色
    Descriptions: {
      labelBg: 'transparent',
      titleColor: token.colorTextSecondary,
      contentColor: token.colorText
    },
    // 表单：行与行之间 16；标签在上的字段，标签离控件近一点
    Form: { itemMarginBottom: 16, verticalLabelPadding: '0 0 2px' },
    Tabs: {
      horizontalItemGutter: 4,
      itemHoverColor: token.colorText,
      itemSelectedColor: token.colorPrimary,
      itemActiveColor: token.colorPrimaryActive
    },
    // 标签（StatusTag）：灰标签是次要色的字配浅灰的底，圆角 6；22 高、左右各 8 在 styles.css 里
    Tag: { defaultBg: token.colorInfoBg, defaultColor: token.colorTextSecondary, borderRadiusSM: 6 },
    Segmented: { trackBg: token.colorFillAlter, itemSelectedBg: token.colorBgContainer },
    // 对话框：标题 18；底色和卡片是同一层表面（组件库默认用更亮一层的"浮起色"，深色下会偏灰）。
    // 遮罩的浓淡是全局令牌 colorBgMask（上面，40% 黑）
    Modal: {
      titleFontSize: 18,
      titleLineHeight: '26px',
      contentBg: token.colorBgContainer,
      headerBg: token.colorBgContainer
    },
    Alert: { containerBorderRadius: 8 },
    Divider: { colorSplit: token.colorBorderSecondary }
  }
}

/**
 * 深色主题的推导规则。
 *
 * 组件库的深色算法会自己调主色和状态色（colorPrimary、colorSuccess、colorWarning、colorError、colorInfo、colorLink），
 * 写在这几个令牌里的值只是它的输入。这几个颜色这里都是定死的（设计令牌），所以要在它算完之后换回来；其余的推导照旧。
 */
const designDark: MappingAlgorithm = (seed, map) => ({
  ...antdTheme.darkAlgorithm(seed, map),
  colorPrimary: DARK.colorPrimary,
  colorSuccess: DARK.colorSuccess,
  colorWarning: DARK.colorWarning,
  colorError: DARK.colorError,
  colorInfo: DARK.colorInfo,
  colorLink: DARK.colorLink
})

/**
 * 趋势图里每条曲线的颜色（实时监控、历史数据）：和设计稿的 chart/1～10 一致（`design/figma/design/tokens.json`）——
 * 主色、成功、警告、危险，再补紫、青、品红、青灰、橄榄绿、紫红。2026-12-04 从 6 个补到 10 个：十条以内各不相同；
 * 取用时按曲线的序号（`index % 长度`），参数超过 10 个时接着循环（第 1 条和第 11 条同色）。
 * 第三条用的是设计稿里曲线专用的 #b06000（比警告文字色 #995200 亮一点），不是 colorWarning。
 */
export function chartColors(dark: boolean): string[] {
  const token = dark ? DARK : LIGHT
  const extra = dark
    ? ['#a78bfa', '#2dd4bf', '#eb2f96', '#a8b1c0', '#a3c63a', '#e879f9']
    : ['#6f42c1', '#0e7c86', '#c41d7f', '#5b6b7f', '#6b8e00', '#a21caf']
  return [token.colorPrimary, token.colorSuccess, dark ? token.colorWarning : '#b06000', token.colorError, ...extra]
}

/**
 * @param dark 是否深色主题
 */
export function antdThemeFor(dark: boolean): ThemeConfig {
  const token = dark ? DARK : LIGHT
  return {
    algorithm: dark ? designDark : antdTheme.defaultAlgorithm,
    token,
    components: componentsFor(token, dark)
  }
}
