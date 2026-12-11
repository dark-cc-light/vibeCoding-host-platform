// 页面规格:组件与样式页的五帧 —— 布局骨架(展开 / 收起)、样式表、组件样张、对话框。
// (原来还有一帧"动态图标"摆品牌图标的动画关键帧;2026-12-03 用户说动态图标不好看、删掉,图标和这一帧一起删了)
'use strict';
const fs = require('fs');
const path = require('path');
const L = require('./lib');
const { C, T, Row, Col, Tag, Pill, Button, IconButton, Select, Input, Switch, Checkbox, Segmented, Field, InfoRow, Card, Table, Kpi, Metric, MetricGrid, LegendItem, Page, Dialog, Menu, Tooltip, walk, toPoints } = L;

const ROOT = path.resolve(__dirname, '..', '..');
const tokens = JSON.parse(fs.readFileSync(path.join(ROOT, 'design', 'tokens.json'), 'utf8'));
const spec = { page: '组件与样式', section: '00 布局与样式', key: 'C00', cols: 1, frames: [] };

/* ---- 布局骨架:在真实的外壳上把几个区域标出来 ---- */
const region = (name, x, y, w, h, note, lx, ly) => [
  { type: 'rect', name: '区域/' + name, x, y, w, h, fill: C.primary, opacity: 0.12 },
  { type: 'rect', name: '边框/' + name, x, y, w, h, fill: null, stroke: C.primary, strokeWeight: 1 },
  // 标注直接放在不做自动布局的根画板里:要写 "hug" 才会跟着文字收缩,否则停在默认的 100×100
  Row([T(name, { style: 'caption', bold: true, color: C.onPrimary }), T(note, { style: 'caption', color: C.onPrimary })], { name: '标注/' + name, x: lx == null ? x + 8 : lx, y: ly == null ? y + 8 : ly, w: 'hug', h: 'hug', padding: [3, 8], gap: 8, radius: 4, fill: C.primary }),
];
const body = [
  Kpi({ label: '指标卡', value: '0.4000', unit: 'MPa', sub: '说明一行' }),
  Card({ title: '卡片标题', tag: Tag('状态标签'), extra: [Button('次要按钮', { kind: 'secondary', size: 'sm' }), Button('主操作', { kind: 'primary', size: 'sm' })], h: 'fill', children: [
    Table({ columns: [{ title: '列一' }, { title: '列二', w: 160 }, { title: '列三', w: 160, align: 'right' }], rows: [['内容', '内容', '0.0000'], ['内容', '内容', '0.0000'], ['内容', '内容', '0.0000']] }),
  ] }),
];
const skeleton = Page({
  name: 'S00_布局骨架', active: 'overview', connected: true, tags: L.TAGS, title: '页面标题', subtitle: '一句说明这一页是做什么的',
  onToggleMenu: 'S00_布局骨架.收起',
  note: '整窗 1280×800(最小 1024×680)。左栏 240 固定;主区自上而下:顶栏 56(最左是收起菜单的按钮,然后是连接状态;串口控件在右)、页头(标题 18 粗 + 说明,46 高)、内容区(四周 24,卡片之间 16)。原来的底部状态栏去掉了:连接状态只在顶栏显示,数据目录和版本进系统设置。',
  body,
  overlay: [].concat(
    region('侧栏 240', 0, 0, 240, 800, '品牌 · 三组菜单 · 时钟', 8, 612),
    region('顶栏 56', 240, 0, 1040, 56, '收起菜单、连接状态在左;串口控件、主题在右', 528, 12),
    region('页头 46', 264, 60, 992, 46, '标题 + 说明,右边放这一页的常用控件'),
    region('内容区 内边距 24 · 卡片间距 16', 264, 122, 992, 662, '卡片:白底 细边 圆角 10 内边距 20'),
  ),
});

/* ---- 侧栏收起之后的样子:内容不变,只是外壳变了,所以只画这一帧代表所有页面 ---- */
const collapsedFrame = Page({
  name: 'S00_布局骨架.收起', active: 'overview', connected: true, tags: L.TAGS, collapsed: true, onToggleMenu: 'S00_布局骨架',
  title: '页面标题', subtitle: '一句说明这一页是做什么的',
  note: '点了顶栏的收起按钮之后(所有页面一样):侧栏缩到 64,只留图标——分组名放不下,用细线隔开;状态标签收进鼠标停留时的提示;时钟不显示。主区宽 1216,内容区跟着拉宽。顶栏同一个位置换成"展开菜单"。收起还是展开会记住,换页不变。',
  body,
  overlay: [].concat(
    region('侧栏 64', 0, 0, 64, 800, '品牌图标 · 只有图标的菜单', 72, 520),
    region('顶栏 56', 64, 0, 1216, 56, '"展开菜单"在同一个位置,其余不变', 500, 12),
    region('页头 46', 88, 60, 1168, 46, '标题 + 说明,右边放这一页的常用控件'),
    region('内容区 内边距 24 · 卡片间距 16', 88, 122, 1168, 662, '主区宽了 176:卡片跟着拉宽,表格多出来的宽度给名称列'),
    // 停留提示的示意:对着侧栏里"报警记录"那一项(展开时它带着"2"的标签)
    Col([
      T('鼠标停在图标上:', { style: 'caption', bold: true, color: C.primary }),
      Row([T('报警记录', { style: 'caption', color: C.surface }), Tag('2', 'warning')], { name: '提示/报警记录', w: 'hug', h: 28, padding: [0, 10], gap: 8, crossAlign: 'center', radius: 6, fill: C.text }),
    ], { name: '停留提示(示意)', x: 72, y: 391, w: 'hug', h: 'hug', gap: 6 }),
  ),
});

/* ---- 样式表 ---- */
const colorOrder = ['bg', 'surface', 'surface/alt', 'text/primary', 'text/secondary', 'border', 'primary', 'primary/soft', 'on/primary', 'success', 'success/soft', 'warning', 'warning/soft', 'danger', 'danger/soft', 'scrim', 'chart/1', 'chart/2', 'chart/3', 'chart/4', 'chart/5', 'chart/6', 'chart/7', 'chart/8', 'chart/9', 'chart/10'];
const swatch = (key) => Col([
  { type: 'rect', name: '色块/' + key, w: 'fill', h: 56, radius: 'radius/sm', fill: 'color/' + key, stroke: C.border },
  T(key, { style: 'caption', bold: true }),
  T('{{hex:color/' + key + '}}', { style: 'caption', mono: true, color: C.sub }),
], { name: '颜色/' + key, w: 'fill', gap: 4 });
const grid = (items, cols, gap) => {
  const rows = [];
  for (let i = 0; i < items.length; i += cols) rows.push(Row(items.slice(i, i + cols), { name: '一行', w: 'fill', gap: gap == null ? 12 : gap }));
  return Col(rows, { name: '网格', w: 'fill', gap: gap == null ? 12 : gap });
};
const typeSample = (role, sample) => Row([
  T(role, { style: 'caption', color: C.sub, w: 96 }),
  Col([T(sample, { style: role }), T(tokens.type[role].size + ' / ' + tokens.type[role].lineHeight + '  ' + tokens.type[role].weight, { style: 'caption', mono: true, color: C.sub })], { name: '样式/' + role, w: 'fill', gap: 2 }),
], { name: '字号/' + role, w: 'fill', gap: 12, crossAlign: 'center' });
const stylesheet = {
  name: 'S00_样式表', note: '颜色、圆角、间距沿用 LVGL 项目那套;字号按桌面窗口缩小一档(12/14/18/20/36)。字体 Noto Sans SC,等宽用 Roboto Mono。',
  w: 1280, h: 1180, layout: 'vertical', fill: C.bg, padding: 24, gap: 16,
  children: [
    Row([T('样式表', { style: 'title' }), T('上位机 · 浅色 / 深色', { style: 'caption', color: C.sub })], { name: '页头', w: 'fill', gap: 12, crossAlign: 'end' }),
    Card({ title: '颜色', subtitle: '状态色永远配文字,不只靠颜色', children: [grid(colorOrder.slice(0, 16).map(swatch), 8)] }),
    Card({ title: '曲线颜色', subtitle: '按顺序取用,隐藏一条不改变其余的颜色', children: [grid(colorOrder.slice(16).map(swatch), 10)] }),
    Card({ title: '字号', children: Col(Object.keys(tokens.type).map((role) => typeSample(role, {
      caption: '次要说明 标签 表头', body: '正文、表格内容、输入框', title: '页面标题 18', value: '0.4000 读数 20', display: '36.0000 大数字',
    }[role])), { name: '字号', w: 'fill', gap: 10 }) }),
    Row([
      Card({ title: '间距', w: 'fill', children: Row(['xs', 'sm', 'md', 'lg', 'xl'].map((k) => Col([
        { type: 'rect', name: '间距/' + k, w: 48, h: tokens.space[k], radius: 2, fill: C.primary, stroke: null },
        T(k + ' ' + tokens.space[k], { style: 'caption', color: C.sub }),
      ], { name: '间距/' + k, gap: 6, crossAlign: 'center' })), { name: '间距', w: 'fill', gap: 16, crossAlign: 'end' }) }),
      Card({ title: '圆角', w: 'fill', children: Row(['sm', 'md'].map((k) => Col([
        { type: 'rect', name: '圆角/' + k, w: 96, h: 56, radius: 'radius/' + k, fill: C.alt, stroke: C.border },
        T(k + ' ' + tokens.radius[k], { style: 'caption', color: C.sub }),
      ], { name: '圆角/' + k, gap: 6, crossAlign: 'center' })), { name: '圆角', w: 'fill', gap: 16, crossAlign: 'end' }) }),
    ], { name: '间距圆角', w: 'fill', gap: 16 }),
  ],
};

/* ---- 组件样张 ---- */
const box = { L: 40, R: 544, Tp: 16, B: 150 };
const sampleChart = L.Chart({ w: 560, h: 180, left: 40, right: 16, yLabels: ['1.0', '0.5', '0'], xLabels: [{ at: 80, label: '14:31:05' }, { at: 292, label: '14:31:35' }, { at: 504, label: '14:32:05' }],
  series: [0, 1, 2].map((i) => ({ color: L.CHART[i], points: toPoints(walk(i + 3, 40, 0.3 + i * 0.2, 0.08), box, 0, 1) })) });
/* ---- 趋势区的三个新构件(2026-12-04):图卡、菜单、悬浮提示 ---- */
// 图卡宽 568 = 组件页一张卡的里宽;高 209 只是为了和右边那张卡等高(页面里是 200)
const trendBox = { L: 52, R: 568 - 28 - 12, Tp: 6, B: 209 - 48 - 22 };
const trendSample = L.TrendCard({
  title: [{ name: '压力', color: L.CHART[0] }, { name: '密度', color: L.CHART[2] }], unit: 'MPa', values: ['0.4070', '0.4000'], range: '0.395 ~ 0.415', w: 568, h: 209,
  chart: {
    series: [0, 2].map((i) => ({ color: L.CHART[i], points: toPoints(walk(i + 11, 60, 0.404 - i * 0.002, 0.003), trendBox, 0.395, 0.415) })),
    yLabels: ['0.415', '0.410', '0.405', '0.400', '0.395'],
    xLabels: [{ at: 92, label: '14:31:05' }, { at: (52 + 528) / 2, label: '14:31:35' }, { at: 528 - 40, label: '14:32:05' }],
    cursorX: 300,
  },
});
const cardMenuSample = L.Menu([
  { kind: 'radio', label: '自动（随数据）', checked: true },
  { kind: 'radio', label: '从零开始' },
  { kind: 'radio', label: '固定量程…' },
  { kind: 'radio', label: '恢复默认' },
  { kind: 'sep' },
  { kind: 'item', label: '移到分组', sub: true },
  { kind: 'item', label: '不显示这张图的曲线', danger: true },
], { name: '图卡菜单', w: 232 });
const tooltipSample = L.Tooltip({
  name: '悬浮提示', w: 250, title: '14:31:36',
  rows: [
    { color: L.CHART[0], name: '压力', value: '0.4078', unit: 'MPa' },
    { color: L.CHART[2], name: '密度', value: '0.4021', unit: 'MPa' },
    { color: L.CHART[1], name: '温度', value: '24.31', unit: '℃' },
  ],
});

const content = {
  name: '内容', w: 1280, h: 1325, layout: 'vertical', fill: C.bg, padding: 24, gap: 16,
  children: [
    Row([T('组件', { style: 'title' }), T('上位机 · 浅色 / 深色', { style: 'caption', color: C.sub })], { name: '页头', w: 'fill', gap: 12, crossAlign: 'end' }),
    Row([
      Card({ title: '按钮', w: 'fill', gap: 14, children: [
        Row([Button('主操作', { kind: 'primary', icon: 'save' }), Button('次要', { icon: 'download' }), Button('文字', { kind: 'ghost' }), Button('危险', { kind: 'danger' }), Button('危险文字', { kind: 'dangerGhost', icon: 'trash' }), Button('不可用', { kind: 'primary', disabled: true })], { name: '标准 36', gap: 8, crossAlign: 'center' }),
        Row([IconButton('menuFold', { name: '收起菜单' }), IconButton('menuUnfold', { name: '展开菜单' }), Button('小号主操作', { kind: 'primary', size: 'sm' }), Button('小号次要', { size: 'sm', icon: 'pencil' }), Button('小号文字', { kind: 'ghost', size: 'sm' }), IconButton('sliders'), IconButton('moon'), IconButton('chevronLeft')], { name: '小号 32 / 图标 36', gap: 8, crossAlign: 'center' }),
      ] }),
      Card({ title: '标签与胶囊', w: 'fill', gap: 14, children: [
        Row([Tag('在线', 'success'), Tag('未连接', 'warning'), Tag('严重', 'danger'), Tag('已确认', 'default'), Tag('采集中', 'primary'), Tag('3 台'), Tag('2 未确认', 'warning')], { name: '标签 22', gap: 6, crossAlign: 'center' }),
        Row([Pill('COM47 已连接', 'success', { icon: 'circleCheck' }), Pill('未连接', 'warning', { icon: 'circleX' }), Pill('状态正常', 'success', { icon: 'circleCheck' })], { name: '胶囊 32', gap: 8, crossAlign: 'center' }),
        Row([L.LegendItem('压力(MPa)', L.CHART[0]), L.LegendItem('温度(℃)', L.CHART[1]), L.LegendItem('密度(MPa)', L.CHART[2], false)], { name: '图例', gap: 6 }),
      ] }),
    ], { name: '上排', w: 'fill', gap: 16, crossAlign: 'start' }),
    Row([
      Card({ title: '输入', w: 'fill', gap: 12, children: [
        Field('文本', Input('变送器1', { w: 'fill' }), { labelW: 72 }),
        Field('占位', Input('如：1 号主变', { w: 'fill', placeholder: true }), { labelW: 72 }),
        Field('聚焦', Input('10', { w: 'fill', focus: true, suffix: T('天', { color: C.sub }) }), { labelW: 72 }),
        Field('只读', Input('C1C4 0A01 0600001', { w: 'fill', readonly: true, mono: true }), { labelW: 72 }),
        Row([Select('9600', { w: 120 }), Select('全部设备', { w: 160, placeholder: true }), Select('全部级别', { w: 140, placeholder: true })], { name: '下拉', gap: 8 }),
        Row([Switch(true), Switch(false), Checkbox(true, '时间戳'), Checkbox(false, '只看未确认')], { name: '开关和复选', gap: 14, crossAlign: 'center' }),
        Row([Segmented(['ASCII', 'HEX'], 'HEX'), Segmented(['近1小时', '近6小时', '近24小时'], '近6小时')], { name: '分段选择', gap: 14, crossAlign: 'center' }),
      ] }),
      Card({ title: '读数与曲线', w: 'fill', gap: 12, children: [
        MetricGrid([Metric({ label: '压力', value: '0.4070', unit: 'MPa', state: 'ok', at: '14:32:05' }), Metric({ label: '温度', value: '--', unit: '℃' }), Metric({ label: '密度', value: '--', unit: 'Mpa', state: 'fail', error: '读取失败：超时' }), Metric({ label: '微水', value: '486.2', unit: 'PPM', state: 'ok', at: '14:32:05' })], 2),
        sampleChart,
      ] }),
    ], { name: '中排', w: 'fill', gap: 16, crossAlign: 'start' }),
    Row([
      Card({ title: '趋势图卡', subtitle: '每张图自己一根纵轴;虚线是联动时的准线', w: 'fill', children: [trendSample] }),
      Card({ title: '下拉菜单与悬浮提示', subtitle: '菜单一行 32;提示 = 时刻 + 每条曲线一行', w: 'fill', children: [
        Row([cardMenuSample, tooltipSample], { name: '菜单与提示', w: 'fill', gap: 16, crossAlign: 'start' }),
      ] }),
    ], { name: '趋势排', w: 'fill', gap: 16, crossAlign: 'start' }),
    Row([
      Card({ title: '表格', w: 'fill', children: [Table({ checkbox: true, checked: [1], selected: [1], columns: [{ title: '设备名称' }, { title: '地址', w: 90, mono: true }, { title: '状态', w: 100 }], rows: [['变送器1', '1000', Tag('在线', 'success')], ['变送器2', '', Tag('离线')], ['多压力传感器设备', '1300', Tag('在线', 'success')]] })] }),
      Card({ title: '信息行与报文', w: 'fill', gap: 8, children: [
        InfoRow('软件名称', 'multi-protocol-hmi'), InfoRow('数据目录', 'D:/…/vibe-hmi', { mono: true }),
        L.Log(['[通信地址]   请求：68 01 01 00 00 00 00 01 68 1E 5B 16', '                  响应：68 01 01 00 00 00 00 0E 68 08 01 02 00 00 CS 16'], { name: '报文' }),
        Col([T('将删除该设备 全部历史 内的数据：'), T('采样 584 条、报警 2 条（含未确认 2 条）', { color: C.sub })], { name: '统计框', w: 'fill', padding: 12, gap: 4, fill: C.alt, radius: 'radius/sm' }),
      ] }),
    ], { name: '下排', w: 'fill', gap: 16, crossAlign: 'start' }),
  ],
};
const components = { name: 'S00_组件', note: '按钮:一页只放一个 primary;工具行用 sm 小号。顶栏最左是收起 / 展开菜单。标签:同色浅底 + 同色字。表格:表头浅底小字,行间细线。趋势图卡:每张图自己一根纵轴,卡头写当前值和量程;菜单一行 32;悬浮提示第一行是时刻。', w: 1280, h: 1325, layout: 'none', fill: C.bg, children: [Object.assign({}, content, { x: 0, y: 0 })] };
const dialogSample = Object.assign({}, components, {
  name: 'S00_组件.对话框', note: '对话框:遮罩 40%,宽 520(报文类 640),在主区(侧栏右边)里水平、垂直都居中,多高都居中;标题 18 粗带图标,按钮靠右,主操作在最右。',
  children: [Object.assign({}, content, { x: 0, y: 0 })].concat(Dialog({
    title: '删除 2 个设备？', icon: 'alert', tone: 'danger', areaH: 1325,
    body: [
      T('将删除「变送器1」、「变送器2」，它们的全部参数会一并删除。'),
      T('历史采样与报警数据会保留在库里，但删除后不再可见。', { color: C.sub }),
      Row([L.Icon('alert', 16, C.warning), T('提示条：警告色浅底 + 警告色文字，放在对话框最上面说明后果。', { color: C.warning })], { name: '提示', w: 'fill', padding: [10, 12], gap: 8, crossAlign: 'center', fill: C.warningSoft, radius: 'radius/sm' }),
    ],
    buttons: [Button('取消', { kind: 'secondary' }), Button('删除', { kind: 'danger' })],
  })),
});

spec.frames = [skeleton, collapsedFrame, stylesheet, components, dialogSample];
module.exports = { C00_studies: () => spec };
