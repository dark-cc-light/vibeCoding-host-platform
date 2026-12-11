'use strict';
// 上位机设计稿的构件库。每个函数都返回规格里的一个节点(纯 JSON),gen-pages.js 用它们拼出各页。
// 尺寸是桌面端的(窗口 1280×800):字号比 LVGL 那套(800×480 的近距离小屏)小一号,颜色、圆角、间距原样沿用。
// 这里只认三种状态色:success / warning / danger,再加 default(灰)。颜色永远配文字,不只靠颜色。

const C = {
  bg: 'color/bg', surface: 'color/surface', alt: 'color/surface/alt',
  text: 'color/text/primary', sub: 'color/text/secondary', border: 'color/border',
  primary: 'color/primary', soft: 'color/primary/soft', onPrimary: 'color/on/primary',
  success: 'color/success', successSoft: 'color/success/soft',
  warning: 'color/warning', warningSoft: 'color/warning/soft',
  danger: 'color/danger', dangerSoft: 'color/danger/soft',
  scrim: 'color/scrim',
};
const TONE = {
  success: { color: C.success, soft: C.successSoft },
  warning: { color: C.warning, soft: C.warningSoft },
  danger: { color: C.danger, soft: C.dangerSoft },
  primary: { color: C.primary, soft: C.soft },
  default: { color: C.sub, soft: C.alt },
};
const CHART = ['color/chart/1', 'color/chart/2', 'color/chart/3', 'color/chart/4', 'color/chart/5', 'color/chart/6', 'color/chart/7', 'color/chart/8', 'color/chart/9', 'color/chart/10'];

// 图标:Lucide 的线稿路径(24×24 视图盒),构建器会把它们包成描边的 svg
const ICON = {
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
  unplug: '<path d="m19 5 3-3"/><path d="m2 22 3-3"/><path d="M6.3 20.3a2.4 2.4 0 0 0 3.4 0L12 18l-6-6-2.3 2.3a2.4 2.4 0 0 0 0 3.4Z"/><path d="M7.5 13.5 10 11"/><path d="M10.5 16.5 13 14"/><path d="m12 6 6 6 2.3-2.3a2.4 2.4 0 0 0 0-3.4l-2.6-2.6a2.4 2.4 0 0 0-3.4 0Z"/>',
  chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="m19 9-5 5-4-4-3 3"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1 1 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  sliders: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  circleCheck: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  circleX: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  arrowUp: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  arrowDown: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  download: '<path d="M12 17V3"/><path d="m6 11 6 6 6-6"/><path d="M19 21H5"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
  folder: '<path d="m6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2"/>',
  eraser: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  cpu: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
  // 收起 / 展开侧栏(三道线,中间一道带箭头;照用户给的参考图)
  menuFold: '<path d="M4 6h16"/><path d="M4 18h16"/><path d="m10 9-3 3 3 3"/><path d="M13 12h7"/>',
  menuUnfold: '<path d="M4 6h16"/><path d="M4 18h16"/><path d="m7 9 3 3-3 3"/><path d="M4 12h7"/>',
  bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  // 趋势区(2026-12-04):收起点位卡、图卡头的"更多"和拖动把手、"回到最新"
  chevronUp: '<path d="m18 15-6-6-6 6"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  grip: '<circle cx="9" cy="12" r="1"/><circle cx="9" cy="5" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="19" r="1"/>',
  skipForward: '<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" x2="19" y1="5" y2="19"/>',
};

/* ---------------- 基础 ---------------- */

function T(text, o = {}) {
  const n = { type: 'text', text: String(text) };
  if (o.name) n.name = o.name;
  n.style = o.style || 'body';
  if (o.bold) n.weight = 'bold';
  if (o.color) n.color = o.color;
  if (o.align) n.align = o.align;
  if (o.valign) n.valign = o.valign;
  if (o.mono) n.mono = true;
  for (const k of ['w', 'h', 'grow', 'opacity', 'x', 'y']) if (o[k] !== undefined && o[k] !== null) n[k] = o[k];
  return n;
}

function Icon(name, size, color) {
  if (!ICON[name]) throw new Error('没有这个图标: ' + name);
  return { type: 'icon', name: '图标/' + name, svg: ICON[name], size: size || 20, color: color || C.sub };
}

function Box(layout, children, o = {}) {
  const n = { layout };
  for (const k of ['name', 'w', 'h', 'padding', 'gap', 'align', 'crossAlign', 'fill', 'stroke', 'strokeWeight', 'strokeSides', 'radius', 'opacity', 'clip', 'x', 'y', 'grow', 'scroll', 'note', 'onClick']) {
    if (o[k] !== undefined) n[k] = o[k];
  }
  n.children = (children || []).filter(Boolean);
  return n;
}
const Row = (children, o) => Box('horizontal', children, o);
const Col = (children, o) => Box('vertical', children, o);

/* ---------------- 小部件 ---------------- */

/** 状态小标签:同色的浅底 + 同色的字。tone: success | warning | danger | primary | default */
function Tag(text, tone = 'default', o = {}) {
  const t = TONE[tone] || TONE.default;
  return Row([o.icon ? Icon(o.icon, 12, t.color) : null, T(text, { style: 'caption', bold: tone !== 'default', color: t.color })], {
    name: o.name || '标签/' + text, h: 22, padding: [0, 8], gap: 4, crossAlign: 'center', radius: 'radius/sm', fill: t.soft,
  });
}

/** 胶囊:标签的大号,给"当前状态"用 */
function Pill(text, tone = 'default', o = {}) {
  const t = TONE[tone] || TONE.default;
  return Row([o.icon ? Icon(o.icon, 16, t.color) : null, T(text, { style: 'caption', bold: true, color: t.color })], {
    name: o.name || '胶囊/' + text, h: 32, padding: [0, 12], gap: 6, crossAlign: 'center', radius: 16, fill: t.soft,
  });
}

const BTN = {
  primary: { fill: C.primary, color: C.onPrimary },
  secondary: { fill: C.alt, color: C.text },
  ghost: { fill: null, color: C.text },
  danger: { fill: C.danger, color: C.onPrimary },
  dangerGhost: { fill: null, color: C.danger },
};
/** 按钮。kind: primary(一页只放一个) | secondary | ghost | danger | dangerGhost;size 'sm' 是工具行里的小号;active 是开关类按钮打开时的样子 */
function Button(text, o = {}) {
  const k = o.active ? { fill: C.soft, color: C.primary } : BTN[o.kind || 'secondary'];
  const sm = o.size === 'sm';
  return Row([o.icon ? Icon(o.icon, sm ? 14 : 16, k.color) : null, T(text, { style: sm ? 'caption' : 'body', bold: true, color: k.color })], {
    name: '按钮/' + text, h: sm ? 32 : 36, padding: [0, sm ? 12 : 16], gap: sm ? 6 : 8, crossAlign: 'center', radius: 'radius/sm', fill: k.fill,
    ...(o.w ? { w: o.w } : {}), ...(o.align ? { align: o.align } : {}),
    ...(o.disabled ? { opacity: 0.45 } : {}), ...(o.onClick ? { onClick: o.onClick } : {}),
  });
}

function IconButton(icon, o = {}) {
  return Row([Icon(icon, o.size || 18, o.color || C.sub)], {
    name: '图标按钮/' + (o.name || icon), w: o.w || 36, h: o.h || 36, align: 'center', crossAlign: 'center', radius: 'radius/sm',
    fill: o.fill === undefined ? C.surface : o.fill, stroke: o.stroke === undefined ? C.border : o.stroke, ...(o.onClick ? { onClick: o.onClick } : {}),
  });
}

/** 下拉框(画的是收起的样子) */
function Select(value, o = {}) {
  return Row([T(value, { style: 'body', color: o.placeholder ? C.sub : C.text, grow: 1 }), Icon('chevronDown', 16)], {
    name: o.name || '下拉/' + value, w: o.grow ? undefined : (o.w || 160), grow: o.grow, h: o.h || 36, padding: [0, 12], gap: 8, crossAlign: 'center', radius: 'radius/sm',
    fill: C.surface, stroke: o.stroke || C.border,
  });
}

/** 输入框。placeholder 时字是次要色;focus 画主色描边;readonly 用浅底 */
function Input(value, o = {}) {
  return Row([T(value, { style: o.style || 'body', color: o.placeholder ? C.sub : C.text, mono: o.mono, grow: 1 }), o.suffix || null], {
    name: o.name || '输入框', w: o.grow ? undefined : (o.w || 200), grow: o.grow, h: o.h || 36, padding: [0, 12], gap: 8, crossAlign: 'center', radius: 'radius/sm',
    fill: o.readonly ? C.alt : C.surface, stroke: o.focus ? C.primary : C.border, strokeWeight: o.focus ? 2 : 1,
  });
}

function Switch(on) {
  return Row([{ type: 'rect', name: '滑块', w: 16, h: 16, radius: 8, fill: on ? C.onPrimary : C.text }], {
    name: '开关', w: 36, h: 20, padding: 2, radius: 10, fill: on ? C.primary : C.alt, align: on ? 'end' : 'start', crossAlign: 'center',
  });
}

function Checkbox(checked, label) {
  const box = checked
    ? Row([Icon('check', 12, C.onPrimary)], { name: '勾选框', w: 16, h: 16, align: 'center', crossAlign: 'center', radius: 4, fill: C.primary })
    : Row([], { name: '勾选框', w: 16, h: 16, radius: 4, fill: C.surface, stroke: C.border });
  if (label == null) return box;
  return Row([box, T(label)], { name: '复选/' + label, gap: 8, crossAlign: 'center' });
}

/** 分段选择( mutually exclusive 的几个选项) */
function Segmented(options, active, o = {}) {
  return Row(options.map((x) => Row([T(x, { style: 'caption', bold: x === active, color: x === active ? C.primary : C.sub })], {
    name: '段/' + x, h: o.h || 32, padding: [0, 12], align: 'center', crossAlign: 'center', radius: 4, fill: x === active ? C.surface : null,
  })), { name: '分段选择', padding: 2, gap: 2, radius: 'radius/sm', fill: C.alt });
}

/** 表单的一行:标签 + 控件(+ 说明) */
function Field(label, control, o = {}) {
  return Row([T(label, { w: o.labelW || 96, name: '标签' }), control, typeof o.hint === 'string' ? T(o.hint, { style: 'caption', color: o.hintTone ? TONE[o.hintTone].color : C.sub }) : (o.hint || null)], {
    name: '字段/' + label, w: o.w || 'fill', gap: 12, crossAlign: 'center',
  });
}

/** "名称:值"的一行信息 */
function InfoRow(label, value, o = {}) {
  return Row([T(label, { w: o.labelW || 96, color: C.sub }), typeof value === 'object' ? value : T(value, { mono: o.mono, color: o.color || C.text, grow: 1 })], {
    name: '信息/' + label, w: 'fill', gap: 12, crossAlign: 'center',
  });
}

/** 等宽的一块文字:报文、日志、工具返回 */
function Log(lines, o = {}) {
  return Col(lines.map((l) => T(l, { style: 'caption', mono: true, name: '行', color: o.color || C.text })), {
    name: o.name || '报文', w: o.w || 'fill', padding: 12, gap: 2, fill: o.fill || C.alt, radius: 'radius/sm', ...(o.h ? { h: o.h, scroll: true } : {}),
  });
}

/** 空状态:圆底的图标 + 一句话(+ 一个按钮) */
function Empty(text, o = {}) {
  return Col([
    Row([Icon(o.icon || 'inbox', 28, C.sub)], { name: '图标', w: 48, h: 48, align: 'center', crossAlign: 'center', radius: 24, fill: C.alt }),
    T(text, { style: 'body', color: C.sub, align: 'center', w: o.textW }),
    o.button || null,
  ], { name: '空态', w: 'fill', h: o.h || 'fill', padding: 24, gap: 12, align: 'center', crossAlign: 'center' });
}

/* ---------------- 卡片、表格 ---------------- */

/** 卡片:白底、细边、圆角 10。可以有卡头(标题 + 标签 + 右侧操作)、工具行和内容 */
function Card(o = {}) {
  const kids = [];
  if (o.title || o.extra) {
    kids.push(Row([
      Row([o.title ? T(o.title, { bold: true, name: '标题' }) : null, o.tag || null, o.subtitle ? T(o.subtitle, { style: 'caption', color: C.sub }) : null], { name: '标题组', gap: 8, crossAlign: 'center' }),
      o.extra && o.extra.length ? Row(o.extra, { name: '操作', gap: 8, crossAlign: 'center' }) : null,
    ], { name: '卡头', w: 'fill', align: 'spaceBetween', crossAlign: 'center' }));
  }
  if (o.toolbar) kids.push(Row(o.toolbar, { name: '工具行', w: 'fill', gap: 8, crossAlign: 'center' }));
  kids.push(...[].concat(o.children || []).filter(Boolean));
  const hasHead = !!(o.title || o.toolbar);
  return Col(kids, {
    name: o.name || '卡片/' + (o.title || ''),
    w: o.w || 'fill', h: o.h, padding: o.padding === undefined ? [hasHead ? 14 : 20, 20, 20, 20] : o.padding,
    gap: o.gap === undefined ? (o.toolbar || hasHead ? 12 : 16) : o.gap, fill: o.fill || C.surface, stroke: C.border, radius: 'radius/md',
    ...(o.scroll ? { scroll: true } : {}), ...(o.noClip ? { clip: false } : {}),
  });
}

/**
 * 表格:一行表头(浅底、次要色小字)+ 等高的行(行间细线)。
 * columns: [{ title, w(数字或省略=均分剩余宽度), align: 'right', mono, color }]
 * rows: 二维数组;单元格可以是字符串,也可以是一个节点(标签、按钮……)
 */
function Table(o) {
  const rowH = o.rowH || 40;
  const headH = o.headH || 36;
  const columns = o.columns;
  const cells = (values, header, rowIndex) => {
    const out = [];
    if (o.checkbox) {
      out.push(Row([Checkbox(!header && (o.checked || []).includes(rowIndex))], { name: header ? '表头/勾选' : '勾选', w: 44, h: header ? headH : rowH, padding: [0, 12], crossAlign: 'center' }));
    }
    columns.forEach((col, ci) => {
      const raw = values ? values[ci] : null;
      let child;
      if (raw && typeof raw === 'object') child = raw;
      else {
        const empty = raw == null || raw === '';
        child = T(header ? col.title : (empty ? (col.empty || '—') : raw), {
          style: 'caption', bold: header, color: header || empty ? C.sub : (col.color || C.text),
          align: col.align === 'right' ? 'right' : 'left', mono: col.mono,
          grow: col.w ? 0 : 1,
        });
      }
      out.push(Row([child], { name: header ? '表头/' + col.title : '单元格', w: col.w, grow: col.w ? 0 : 1, h: header ? headH : rowH, padding: [0, 12], crossAlign: 'center', align: col.align === 'right' ? 'end' : 'start' }));
    });
    return out;
  };
  const kids = [Row(cells(null, true), { name: '表头', w: 'fill', fill: C.alt, radius: 'radius/sm' })];
  (o.rows || []).forEach((r, i) => kids.push(Row(cells(r, false, i), {
    name: '行/' + (i + 1), w: 'fill', fill: (o.selected || []).includes(i) ? C.soft : null,
    stroke: i < o.rows.length - 1 ? C.border : null, strokeSides: 'bottom',
  })));
  if (o.footer) kids.push(o.footer);
  return Col(kids, { name: o.name || '表格', w: 'fill', gap: 0, ...(o.h ? { h: o.h, scroll: true } : {}) });
}

/** 指标卡:名称、数值 + 单位、一行说明 */
function Kpi(o) {
  return Col([
    T(o.label, { style: 'caption', color: C.sub, name: '名称' }),
    Row([T(o.value, { style: 'value', name: '数值', color: o.tone ? TONE[o.tone].color : C.text }), o.unit ? T(o.unit, { style: 'caption', color: C.sub }) : null], { name: '数值行', gap: 4, crossAlign: 'end' }),
    o.sub ? (typeof o.sub === 'object' ? o.sub : T(o.sub, { style: 'caption', color: o.subTone ? TONE[o.subTone].color : C.sub, name: '说明' })) : null,
  ], { name: '指标/' + o.label, w: o.w || 'fill', padding: 16, gap: 8, fill: C.surface, stroke: C.border, radius: 'radius/md' });
}

/** 读数卡(实时点位):名称、数值 + 单位、状态行 */
function Metric(o) {
  const state = o.state || 'none';
  const status = state === 'ok'
    ? T('更新于 ' + o.at, { style: 'caption', color: C.sub, name: '状态' })
    : state === 'fail'
      ? Row([Icon('circleX', 12, C.danger), T(o.error || '读取失败：无数据', { style: 'caption', color: C.danger })], { name: '状态', gap: 4, crossAlign: 'center' })
      : T('还没有读到数据', { style: 'caption', color: C.sub, name: '状态' });
  return Col([
    T(o.label, { style: 'caption', color: C.sub, name: '名称' }),
    Row([T(o.value, { style: 'value', name: '数值' }), T(o.unit, { style: 'caption', color: C.sub })], { name: '数值行', gap: 4, crossAlign: 'end' }),
    status,
  ], { name: '读数/' + o.label, w: 'fill', padding: 12, gap: 4, fill: C.surface, stroke: C.border, radius: 'radius/md' });
}

/** 四列的读数网格 */
function MetricGrid(list, cols = 4) {
  const rows = [];
  for (let i = 0; i < list.length; i += cols) rows.push(Row(list.slice(i, i + cols), { name: '读数行', w: 'fill', gap: 12 }));
  return Col(rows, { name: '读数网格', w: 'fill', gap: 12 });
}

/* ---------------- 图表 ---------------- */

/**
 * 折线图:固定大小的画框里放一段 svg(网格线 + 折线)和刻度文字。
 * series: [{ color: 'color/chart/N', points: [[x, y], …] }],坐标是画框里的像素。
 * cursorX 是一条竖虚线(联动时的准线)的横坐标;yLabels / yLabelsRight 是左边 / 右边最外那根纵轴的刻度,
 * yLabelsOuter / yLabelsRightOuter 是往里第二根的(叠加模式每个分组一根纵轴,这时 left / right 要留出两列刻度的宽度)
 */
function Chart(o) {
  const w = o.w || 960;
  const h = o.h || 260;
  const L = o.left == null ? 56 : o.left;
  const R = w - (o.right == null ? 16 : o.right);
  const Tp = o.top == null ? 16 : o.top;
  const B = h - (o.bottom == null ? 30 : o.bottom);
  const marks = [];
  const yTicks = o.yTicks || 5;
  for (let i = 0; i < yTicks; i++) {
    const y = Math.round(Tp + (i / (yTicks - 1)) * (B - Tp));
    marks.push('<line x1="' + L + '" y1="' + y + '" x2="' + R + '" y2="' + y + '" stroke="{{hex:color/border}}" stroke-width="1"/>');
  }
  (o.series || []).forEach((s) => {
    marks.push('<polyline points="' + s.points.map((p) => p[0] + ',' + Math.round(p[1] * 10) / 10).join(' ') + '" fill="none" stroke="{{hex:' + (s.color || CHART[0]) + '}}" stroke-width="2"/>');
  });
  if (o.cursorX != null) marks.push('<line x1="' + o.cursorX + '" y1="' + Tp + '" x2="' + o.cursorX + '" y2="' + B + '" stroke="{{hex:color/text/secondary}}" stroke-width="1" stroke-dasharray="3 3"/>');
  const kids = [{ type: 'svg', name: '曲线', svg: marks.join(''), w, h }];
  // 有第二根纵轴的那一边,最外那根的刻度往里挪 40,给第二根让位置
  const shiftL = o.yLabelsOuter ? 40 : 0;
  const shiftR = o.yLabelsRightOuter ? 40 : 0;
  (o.yLabelsOuter || []).forEach((label, i) => {
    const y = Tp + (i / (Math.max(o.yLabelsOuter.length, 2) - 1)) * (B - Tp);
    kids.push(T(label, { style: 'caption', color: C.sub, w: L - 10 - shiftL - 4, x: 0, y: Math.round(y - 9), align: 'right', name: '刻度/纵内' }));
  });
  (o.yLabels || []).forEach((label, i) => {
    const y = Tp + (i / (Math.max(o.yLabels.length, 2) - 1)) * (B - Tp);
    kids.push(T(label, { style: 'caption', color: C.sub, w: L - 10 - shiftL, x: shiftL, y: Math.round(y - 9), align: 'right', name: '刻度/纵' }));
  });
  // 右纵轴的刻度(yLabelsRight):和网格线一一对齐,靠左写在图区右边;第二根(yLabelsRightOuter)再往右 40
  (o.yLabelsRight || []).forEach((label, i) => {
    const y = Tp + (i / (Math.max(o.yLabelsRight.length, 2) - 1)) * (B - Tp);
    kids.push(T(label, { style: 'caption', color: C.sub, w: w - R - 10 - shiftR - 4, x: R + 10, y: Math.round(y - 9), align: 'left', name: '刻度/纵右' }));
  });
  (o.yLabelsRightOuter || []).forEach((label, i) => {
    const y = Tp + (i / (Math.max(o.yLabelsRightOuter.length, 2) - 1)) * (B - Tp);
    kids.push(T(label, { style: 'caption', color: C.sub, w: w - R - 50, x: R + 50, y: Math.round(y - 9), align: 'left', name: '刻度/纵右外' }));
  });
  (o.xLabels || []).forEach((label) => {
    kids.push(T(label.label, { style: 'caption', color: C.sub, w: 80, x: Math.round(label.at - 40), y: B + 8, align: 'center', name: '刻度/横' }));
  });
  return { name: '图表', layout: 'none', w, h, clip: false, children: kids };
}

/** 图例:圆点 + 名字,点一下隐藏/显示这条曲线 */
function LegendItem(name, color, active = true) {
  return Row([
    { type: 'rect', name: '圆点', w: 8, h: 8, radius: 4, fill: color, ...(active ? {} : { opacity: 0.4 }) },
    T(name, { style: 'caption', color: active ? C.text : C.sub, ...(active ? {} : { opacity: 0.7 }) }),
  ], { name: '图例/' + name, h: 28, padding: [0, 8], gap: 6, crossAlign: 'center', radius: 'radius/sm', fill: active ? C.alt : null });
}

/**
 * 下拉菜单(画的是展开的样子):浮在页面上的一列,配合 overlay 的 x / y 摆到按钮下面;不写 x / y 就是摆在页面里的一块样例。
 * items 里每一项:{ kind: 'item' | 'check' | 'radio' | 'caption' | 'sep' | 'footer', label, labels(footer:一行里的几个文字按钮), checked, active(灰底,表示停在上面), bold, danger, trail(右边的小字), sub(右边的箭头) }
 */
function Menu(items, o = {}) {
  const rows = items.map((it) => {
    if (it.kind === 'sep') return Row([{ type: 'rect', name: '线', w: 'fill', h: 1, fill: C.border }], { name: '分隔线', w: 'fill', h: 9, padding: [4, 0], crossAlign: 'center' });
    // 底部一行文字按钮(全选 / 全不选 这种),两头对齐
    if (it.kind === 'footer') return Row((it.labels || []).map((l) => T(l, { style: 'caption', color: C.primary, name: '操作/' + l })), { name: '底部操作', w: 'fill', h: 32, padding: [0, 8], gap: 16, align: 'spaceBetween', crossAlign: 'center' });
    if (it.kind === 'caption') return Row([T(it.label, { style: 'caption', color: C.sub })], { name: '说明/' + it.label, w: 'fill', h: 28, padding: [0, 8], crossAlign: 'center' });
    // 单选用"圈 + 点",和复选框区分开
    const mark = it.kind === 'radio'
      ? Row(it.checked ? [{ type: 'rect', name: '点', w: 8, h: 8, radius: 4, fill: C.primary }] : [], { name: '单选圈', w: 16, h: 16, radius: 8, align: 'center', crossAlign: 'center', stroke: C.primary, strokeWeight: it.checked ? 2 : 1 })
      : it.kind === 'check' ? Checkbox(it.checked) : null;
    return Row([
      mark,
      T(it.label, { grow: 1, bold: !!it.bold || it.kind === 'radio' && !!it.checked, color: it.danger ? C.danger : C.text }),
      it.trail ? T(it.trail, { style: 'caption', color: C.sub }) : null,
      it.sub ? Icon('chevronRight', 14) : null,
    ], { name: '项/' + it.label, w: 'fill', h: 32, padding: [0, 8], gap: 8, crossAlign: 'center', radius: 'radius/sm', fill: it.active ? C.alt : null });
  });
  if (o.plain) return Col(rows, { name: o.name || '菜单项', w: o.w || 'fill', h: o.h || 'hug', ...(o.scroll ? { scroll: true } : {}) });
  return Col(rows, {
    name: o.name || '菜单', x: o.x, y: o.y, w: o.w || 220, h: o.h || 'hug', padding: 4, fill: C.surface, stroke: C.border, radius: 'radius/md',
    ...(o.scroll ? { scroll: true } : {}),
  });
}

/** 悬浮提示(趋势图联动的那种):第一行是时刻,下面每条曲线一行——色点、名称、数值、单位。配合 overlay 的 x / y 摆 */
function Tooltip(o) {
  return Col([
    T(o.title, { style: 'caption', color: C.sub, name: '时刻' }),
    Col((o.rows || []).map((r) => Row([
      { type: 'rect', name: '圆点', w: 8, h: 8, radius: 4, fill: r.color },
      T(r.name, { style: 'caption', grow: 1, name: '名称' }),
      T(r.value, { style: 'caption', mono: true, bold: true, name: '数值' }),
      r.unit ? T(r.unit, { style: 'caption', color: C.sub, w: 48, name: '单位' }) : null,
    ], { name: '行/' + r.name, w: 'fill', h: 22, gap: 8, crossAlign: 'center' })), { name: '曲线', w: 'fill' }),
  ], { name: o.name || '悬浮提示', x: o.x, y: o.y, w: o.w || 250, h: 'hug', padding: [10, 12], gap: 4, fill: C.surface, stroke: C.border, radius: 'radius/md' });
}

/**
 * 趋势图卡(实时监控分组分图里的一张,2026-12-04):头 = 拖动把手、色点 + 名称、单位 …… 当前值、量程、"更多";下面是一张小图,自己一根纵轴。
 * o: { title: [{ name, color, hide(只画色点) }], unit, values: ['0.4070', …], range: '0.39 ~ 0.43', w, h, chart: 交给 Chart 的其余参数(series、yLabels、xLabels、cursorX…,left / right 也能在这边改) }
 */
function TrendCard(o) {
  const names = [].concat(o.title || []);
  const head = Row([
    Icon('grip', 14),
    ...names.filter((c) => c.hide).slice(0, 4).map((c) => ({ type: 'rect', name: '圆点', w: 8, h: 8, radius: 4, fill: c.color })),
    ...names.filter((c) => !c.hide).slice(0, 2).flatMap((c) => [{ type: 'rect', name: '圆点', w: 8, h: 8, radius: 4, fill: c.color }, T(c.name, { bold: true })]),
    names.length > 2 ? T(names.length + ' 条曲线', { bold: true }) : null,
    o.unit ? T(o.unit, { style: 'caption', color: C.sub }) : null,
    Row([], { name: '撑开', grow: 1, h: 1 }),
    ...(o.values || []).map((v) => T(v, { mono: true, name: '当前值' })),
    T(o.range, { style: 'caption', color: C.sub, name: '量程' }),
    IconButton('more', { size: 16, w: 28, h: 28, fill: null, stroke: null, name: '更多' }),
  ], { name: '卡头', w: 'fill', h: 36, gap: 8, crossAlign: 'center' });
  // 图高 = 卡高 - 上边距 10 - 卡头 36 - 间隔 2
  // 图比卡窄两边的内边距(各 14)
  return Col([head, Chart(Object.assign({ w: o.w - 28, h: o.h - 48, left: 52, right: 12, top: 6, bottom: 22 }, o.chart))], {
    name: o.name || '图卡', w: o.w, h: o.h, padding: [10, 14, 0, 14], gap: 2, fill: C.surface, stroke: C.border, radius: 'radius/md',
  });
}

/* ---------------- 外壳 ---------------- */

const MENU = [
  { name: '设备', items: [
    { id: 'overview', name: '设备总览', icon: 'grid', frame: '01_设备总览' },
    { id: 'deviceManage', name: '设备管理', icon: 'database', frame: '02_设备管理' },
    { id: 'serial', name: '串口连接', icon: 'plug', frame: '03_串口连接' },
    { id: 'monitor', name: '实时监控', icon: 'chart', frame: '04_实时监控' },
    { id: 'statusPolicy', name: '状态策略', icon: 'shield', frame: '05_状态策略' },
    { id: 'params', name: '参数配置', icon: 'sliders', frame: '06_参数配置' },
    { id: 'gwConfig', name: '国网配置', icon: 'zap', frame: '07_国网配置' },
  ] },
  { name: '数据', items: [
    { id: 'alarms', name: '报警记录', icon: 'bell', frame: '08_报警记录' },
    { id: 'history', name: '历史数据', icon: 'history', frame: '09_历史数据' },
    { id: 'settings', name: '系统设置', icon: 'settings', frame: '10_系统设置' },
  ] },
  { name: 'AI', items: [
    { id: 'aiAssistant', name: 'AI 助手', icon: 'bot', frame: '11_AI 助手' },
    { id: 'modelConfig', name: '模型配置', icon: 'link', frame: '12_模型配置' },
  ] },
];

/** 连上串口时侧栏里的状态标签(没连上时串口那项换成"未连接") */
const TAGS = {
  deviceManage: { text: '3 台' },
  serial: { text: 'COM47', tone: 'success' },
  monitor: { text: '8 点' },
  statusPolicy: { text: '10 秒' },
  alarms: { text: '2', tone: 'warning' },
  modelConfig: { text: '已配置', tone: 'success' },
};

// 侧栏左上角原来有一个品牌图标（主色圆角方块里一道脉冲波，是动态图标）。2026-12-03 用户说它不好看、删掉：
// 品牌那一块只剩产品名和副标题（Logo、波形函数和 S00_动态图标 那一帧一起删了）。
const PRODUCT_NAME = '多参量多协议系统';

/** 侧栏:品牌、三组菜单(当前项是浅蓝底蓝字)、底部的时钟。串口连接状态只在顶栏显示。collapsed 时缩到 64 宽,只留图标 */
function Sidebar(o = {}) {
  const items = [];
  if (o.collapsed) {
    // 分组名放不下,用一道细线隔开;状态标签收进鼠标停留时的提示里
    MENU.forEach((g, gi) => {
      if (gi) items.push(Row([{ type: 'rect', name: '分组线', w: 32, h: 1, fill: C.border }], { name: '分组线/' + g.name, w: 'fill', padding: [10, 4] }));
      g.items.forEach((it) => {
        const on = o.active === it.id;
        items.push(Row([Icon(it.icon, 20, on ? C.primary : C.sub)], { name: '菜单项/' + it.name, w: 40, h: 40, align: 'center', crossAlign: 'center', radius: 'radius/sm', fill: on ? C.soft : null, onClick: it.frame }));
      });
    });
    return Col([
      // 品牌那一块不留图标，只占 72 高（24 + 32 + 16），菜单和展开时从同一个高度开始
      Row([], { name: '品牌', w: 'fill', h: 72 }),
      Col(items, { name: '菜单', w: 'fill', h: 'fill', padding: [4, 12], gap: 4 }),
    ], { name: '侧栏', w: 64, h: 'fill', fill: C.surface, stroke: C.border, strokeSides: 'right' });
  }
  MENU.forEach((g) => {
    items.push(Row([T(g.name, { style: 'caption', color: C.sub })], { name: '分组/' + g.name, w: 'fill', padding: [12, 12, 4, 12] }));
    g.items.forEach((it) => {
      const on = o.active === it.id;
      const tag = o.tags && o.tags[it.id];
      items.push(Row([
        Icon(it.icon, 20, on ? C.primary : C.sub),
        T(it.name, { bold: on, color: on ? C.primary : C.sub, ...(tag ? { grow: 1 } : {}) }),
        tag ? Tag(tag.text, tag.tone || 'default') : null,
      ], { name: '菜单项/' + it.name, w: 'fill', h: 40, padding: [0, 12], gap: 12, crossAlign: 'center', radius: 'radius/sm', fill: on ? C.soft : null, onClick: it.frame }));
    });
  });
  return Col([
    Row([Col([T(PRODUCT_NAME, { style: 'title', name: '产品名' }), T('上位机 · v0.1.0', { style: 'caption', color: C.sub })], { name: '名字', gap: 4 })], { name: '品牌', w: 'fill', padding: [20, 20, 12, 20] }),
    Col(items, { name: '菜单', w: 'fill', h: 'fill', padding: [0, 12], gap: 0 }),
    Col([T('14:32:05', { style: 'value', name: '时间' }), T('2026-12-02 周二', { style: 'caption', color: C.sub })], { name: '时钟', w: 'fill', padding: [12, 20, 20, 20], gap: 2 }),
  ], { name: '侧栏', w: 240, h: 'fill', fill: C.surface, stroke: C.border, strokeSides: 'right' });
}

/**
 * 顶栏:最左边是收起 / 展开侧栏的按钮(两种状态下在同一个位置),然后是连接状态;右边串口、波特率、串口设置、连接/断开、主题。
 * collapsed 决定画"收起"还是"展开";onToggle 是点了以后跳去的画板名(不写就不连原型)
 */
function TopBar(o = {}) {
  const connected = !!o.connected;
  return Row([
    IconButton(o.collapsed ? 'menuUnfold' : 'menuFold', { name: o.collapsed ? '展开菜单' : '收起菜单', onClick: o.onToggle }),
    Pill(connected ? 'COM47 已连接' : '未连接', connected ? 'success' : 'warning', { icon: connected ? 'circleCheck' : 'circleX', name: '连接状态' }),
    T('8 数据位 · 无校验 · 1 停止位', { style: 'caption', color: C.sub }),
    Row([
      Select(connected || o.hasPort ? 'COM47' : '未发现串口', { w: 124, name: '串口', placeholder: !connected && !o.hasPort }),
      Select(o.baud || '9600', { w: 96, name: '波特率' }),
      IconButton('sliders', { name: '串口设置' }),
      connected ? Button('断开', { kind: 'secondary', icon: 'unplug' }) : Button('连接', { kind: 'primary', icon: 'plug' }),
      IconButton('moon', { name: '主题' }),
    ], { name: '连接控件', gap: 8, crossAlign: 'center' }),
  ], { name: '顶栏', w: 'fill', h: 56, padding: [0, 24], gap: 12, align: 'spaceBetween', crossAlign: 'center' });
}

/**
 * 一页:侧栏 + 主区(顶栏、页头、内容)。根画板不做自动布局,这样状态帧可以在上面盖遮罩和对话框。
 * body 里的卡片从上往下排;高度超出 800 的部分在 Figma 里被裁掉(对应真实界面里的滚动)。
 * collapsed 画侧栏收起的样子;onToggleMenu 是顶栏那个按钮点了以后跳去的画板名。
 */
function Page(o) {
  const shell = { collapsed: !!o.collapsed, onToggle: o.onToggleMenu };
  return {
    name: o.name, note: o.note, w: 1280, h: 800, layout: 'none', fill: C.bg,
    children: [
      Row([Sidebar({ active: o.active, connected: o.connected, tags: o.tags, collapsed: shell.collapsed }), Col([
        TopBar(Object.assign({ connected: o.connected, hasPort: o.hasPort, baud: o.baud }, shell)),
        Col([
          Row([
            Col([T(o.title, { style: 'title', name: '页标题' }), o.subtitle ? T(o.subtitle, { style: 'caption', color: C.sub }) : null], { name: '标题组', gap: 2 }),
            // 没有右侧控件就不放这一行:空的画框会停在默认的 100 高,页头就被撑高 54(串口页上方那块留白是这么来的)
            o.actions && o.actions.length ? Row(o.actions, { name: '页操作', gap: 8, crossAlign: 'center' }) : null,
          ], { name: '页头', w: 'fill', align: 'spaceBetween', crossAlign: 'center' }),
          ...[].concat(o.body || []).filter(Boolean),
        ], { name: '内容', w: 'fill', h: 'fill', padding: [4, 24, 16, 24], gap: 16, scroll: true }),
      ], { name: '主区', w: 'fill', h: 'fill' })], { name: '页面', x: 0, y: 0, w: 1280, h: 800 }),
      ...[].concat(o.overlay || []).filter(Boolean),
    ],
  };
}

/**
 * 对话框(连同遮罩):盖在页面上的两层,加在 Page 的 overlay 里。
 * 默认在主区(侧栏右边)里水平、垂直都居中——用一个透明的大画框做居中层,对话框多高都自动居中;
 * 写了 y 就按坐标放(顶边贴着 y)。areaX / areaW / areaH 是居中那块区域(默认侧栏右边的整块主区)。
 */
function Dialog(o) {
  const width = o.w || 520;
  const tone = o.tone ? TONE[o.tone] : null;
  const scrim = { type: 'rect', name: '遮罩', x: 0, y: 0, w: 1280, h: o.areaH || 800, fill: C.scrim, opacity: 0.4 };
  const box = Col([
    Row([o.icon ? Icon(o.icon, 20, tone ? tone.color : C.primary) : null, T(o.title, { style: 'title', name: '标题' })], { name: '标题行', gap: 10, crossAlign: 'center' }),
    ...[].concat(o.body || []).filter(Boolean),
    // 按钮靠右、主操作在最右:这一行要撑满宽度,不写 w 就只有按钮那么宽,会贴在左边
    Row(o.buttons || [], { name: '按钮行', w: 'fill', gap: 12, align: 'end', crossAlign: 'center' }),
  ], { name: o.name || '对话框', w: width, h: 'hug', padding: 24, gap: 16, fill: C.surface, radius: 'radius/md', clip: false });
  if (o.y != null) return [scrim, Object.assign(box, { x: Math.round((1280 - width) / 2), y: o.y })];
  const areaX = o.areaX == null ? 240 : o.areaX;
  const areaW = o.areaW == null ? 1280 - areaX : o.areaW;
  return [scrim, { name: '居中层', layout: 'vertical', x: areaX, y: 0, w: areaW, h: o.areaH || 800, fill: null, align: 'center', crossAlign: 'center', children: [box] }];
}

/* ---------------- 假数据 ---------------- */

/** 一条会上下波动的曲线:确定性的伪随机,每次生成一样 */
function walk(seed, n, base, amp, drift = 0) {
  let x = seed * 2654435761 % 2147483647;
  let v = base;
  const out = [];
  for (let i = 0; i < n; i++) {
    x = (x * 16807) % 2147483647;
    v += ((x / 2147483647) - 0.5) * amp + drift;
    out.push(v);
  }
  return out;
}

/** 把一串数值变成画框里的点:值域 [lo, hi] 映射到画框的 [B, Tp] */
function toPoints(values, box, lo, hi) {
  const n = values.length;
  return values.map((v, i) => [Math.round(box.L + (i / (n - 1)) * (box.R - box.L)), box.B - ((v - lo) / (hi - lo)) * (box.B - box.Tp)]);
}

module.exports = {
  C, TONE, CHART, T, Icon, Row, Col, Tag, Pill, Button, IconButton, Select, Input, Switch, Checkbox, Segmented, Field, InfoRow, Log, Empty,
  Card, Table, Kpi, Metric, MetricGrid, Chart, LegendItem, Menu, Tooltip, TrendCard, MENU, TAGS, PRODUCT_NAME, Sidebar, TopBar, Page, Dialog, walk, toPoints,
};
