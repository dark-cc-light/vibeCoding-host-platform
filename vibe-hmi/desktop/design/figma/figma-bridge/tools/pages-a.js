'use strict';
// 页面规格 01–04:设备总览、设备管理、串口连接、实时监控。每个函数返回 { page, section, cols, frames }。
const L = require('./lib');
const { C, T, Row, Col, Tag, Button, IconButton, Select, Input, Checkbox, Segmented, Field, InfoRow, Card, Table, Kpi, Metric, MetricGrid, Chart, LegendItem, Page, Dialog } = L;
const { DEVICES, READINGS, ALARMS, TREND } = require('./data');

const spec = (key, section, frames) => ({ page: '页面', section, key, cols: 1, frames });
const OFFLINE = { text: '未连接', tone: 'warning' };
const statusTag = (on) => Tag(on ? '在线' : '离线', on ? 'success' : 'default');

/* ======== 01 设备总览 ======== */

const DEVICE_COLUMNS = [
  { title: '设备名称', w: 240 }, { title: '从站地址', w: 110, align: 'right' }, { title: '参数数量', w: 110, align: 'right' },
  { title: '设备位置', w: 150 }, { title: '描述' }, { title: '状态', w: 100 },
];
const deviceRows = (connected) => DEVICES.map((d) => [d.name, String(d.slave), String(d.params), d.location, d.desc, statusTag(connected && d.online)]);
const alarmCell = (level, acked) => [Tag(level, level === '严重' ? 'danger' : level === '警告' ? 'warning' : 'default'), acked ? Tag('已确认', 'default') : Tag('未确认', 'warning')];

function overview() {
  const kpis = (connected, count, alarms) => Row([
    Kpi({ label: '当前串口', value: connected ? 'COM47' : '—', sub: Tag(connected ? '已连接' : '未连接', connected ? 'success' : 'warning') }),
    Kpi({ label: '在线设备', value: connected ? String(count) : '0', unit: '台', sub: '超过 10 秒无通讯即离线' }),
    Kpi({ label: '当前告警', value: String(alarms), unit: '条', tone: alarms ? 'warning' : null, sub: Tag(alarms ? alarms + ' 条未确认' : '全部已确认', alarms ? 'warning' : 'success') }),
    Kpi({ label: '离线阈值', value: '10', unit: '秒', sub: '作用范围：全部设备' }),
  ], { name: '指标行', w: 'fill', gap: 16 });
  // 空态的卡片撑满整页(空态提示居中),有列表时列表撑满、表单贴在页面底部
  const listCard = (connected, empty) => Card({
    title: '设备列表', tag: empty ? null : Tag('3 台'), h: 'fill',
    extra: [Button('刷新', { kind: 'secondary', size: 'sm', icon: 'refresh' })],
    children: empty
      ? L.Empty('还没有设备：先添加一台设备，才能配置参数和采集数据', { h: 'fill', button: Button('去添加设备', { kind: 'primary', icon: 'plus', onClick: '02_设备管理' }) })
      : Table({ columns: DEVICE_COLUMNS, rowH: 36, h: 'fill', rows: deviceRows(connected) }),
  });
  const bottom = Row([
    Card({
      title: '最近报警', extra: [Button('全部记录', { kind: 'ghost', size: 'sm', icon: 'chevronRight', onClick: '08_报警记录' })],
      children: [Table({ rowH: 40, columns: [{ title: '时间', w: 180, mono: true }, { title: '内容' }, { title: '设备', w: 160 }, { title: '级别', w: 90 }, { title: '状态', w: 100 }],
        rows: ALARMS.slice(0, 3).map((a) => [a[0], a[1], a[2], Tag(a[3], a[3] === '严重' ? 'danger' : a[3] === '警告' ? 'warning' : 'default'), a[4] ? Tag('已确认', 'default') : Tag('未确认', 'warning')]) })],
    }),
    Card({
      title: '快捷操作', w: 280, gap: 8,
      children: [
        Button('设备连接', { icon: 'plug', w: 'fill', onClick: '03_串口连接' }),
        Button('实时监控', { icon: 'chart', w: 'fill', onClick: '04_实时监控' }),
        Button('报警记录', { icon: 'bell', w: 'fill', onClick: '08_报警记录' }),
        Button('历史数据', { icon: 'history', w: 'fill', onClick: '09_历史数据' }),
      ],
    }),
  ], { name: '下半区', w: 'fill', gap: 16 });
  const normal = { active: 'overview', title: '设备总览', subtitle: '3 台设备 · 2 条报警未确认' };
  return spec('P01_overview', '01 设备总览', [
    Page(Object.assign({}, normal, { name: '01_设备总览', note: '默认打开的一页：只看不用改。四个运行数字、设备列表、最近报警和四个常用入口。', connected: true, tags: L.TAGS, body: [kpis(true, 3, 2), listCard(true), bottom] })),
    Page(Object.assign({}, normal, { name: '01_设备总览.未连接', note: '串口没连：串口一栏是 —，设备都算离线，侧栏的串口标签变成"未连接"。', connected: false, tags: Object.assign({}, L.TAGS, { serial: OFFLINE }), body: [kpis(false, 0, 2), listCard(false), bottom] })),
    Page(Object.assign({}, normal, { name: '01_设备总览.空态', note: '一台设备都没有：列表换成空态，唯一的操作是"去添加设备"。', connected: false, subtitle: '还没有设备', tags: Object.assign({}, L.TAGS, { serial: OFFLINE, deviceManage: null, monitor: null }), body: [kpis(false, 0, 0), listCard(false, true)] })),
  ]);
}

/* ======== 02 设备管理 ======== */

function deviceField(label, value, placeholder) {
  return Field(label, Input(value || placeholder, { w: 'fill', placeholder: !value }), { labelW: 88 });
}
const twoColumns = (a, b) => Row([Col([a], { w: 'fill' }), Col([b], { w: 'fill' })], { name: '一行字段', w: 'fill', gap: 24 });
function deviceForm(title, values, editing) {
  return Card({
    title, tag: Tag('表单'), name: '卡片/' + title,
    children: [
      twoColumns(deviceField('设备名称', values[0], '如：1 号主变'), deviceField('从站地址', values[1], '1-247')),
      twoColumns(deviceField('设备位置', values[2], '如：1 号车间'), deviceField('描述', values[3], '可选')),
      Row([Button('保存设备', { kind: 'primary', icon: 'save' }), editing ? Button('取消修改', { kind: 'ghost' }) : null], { name: '按钮', gap: 8 }),
    ],
  });
}
// 列表卡撑满、表单卡贴底:设备多了列表自己滚动,表单一直在下面
const deviceListCard = (checked) => Card({
  title: '设备列表', tag: Tag('3 台'), h: 'fill',
  extra: [Button('编辑勾选', { kind: 'secondary', size: 'sm', icon: 'pencil' }), Button('删除勾选', { kind: 'dangerGhost', size: 'sm', icon: 'trash' })],
  children: [Table({ checkbox: true, checked: checked || [], rowH: 40, h: 'fill', columns: DEVICE_COLUMNS.slice(0, 5), rows: DEVICES.map((d) => [d.name, String(d.slave), String(d.params), d.location, d.desc]) })],
});

function deviceManage() {
  const base = { active: 'deviceManage', connected: true, tags: L.TAGS, title: '设备管理', subtitle: '3 台设备 · 参数在「参数配置」里定义' };
  const normal = Page(Object.assign({}, base, { name: '02_设备管理', note: '上面是列表(勾一行点"编辑勾选"，勾几行点"删除勾选")，下面是新增表单。"保存设备"是这一页唯一的主操作。', body: [deviceListCard(), deviceForm('新增设备', ['', '1', '', ''], false)] }));
  return spec('P02_device', '02 设备管理', [
    normal,
    Page(Object.assign({}, base, { name: '02_设备管理.编辑', note: '勾一行点"编辑勾选"：表单变成编辑态，多一个"取消修改"。', body: [deviceListCard([0]), deviceForm('编辑设备：变送器1', ['变送器1', '1', '桌上', '主变送器'], true)] })),
    (() => {
      const withChecks = Page(Object.assign({}, base, { name: '02_设备管理.删除确认', note: '删除前先确认：写明删哪几台、什么会一起没、什么会留下。', body: [deviceListCard([0, 1]), deviceForm('新增设备', ['', '1', '', ''], false)] }));
      return Object.assign(withChecks, { children: [withChecks.children[0]].concat(Dialog({
        title: '删除 2 个设备？', icon: 'alert', tone: 'danger',
        body: [
          // 两句话的宽度和对话框内容区一样（520 − 24×2 − 边框 2），换行的位置才和界面一致
          T('将删除「变送器1」、「变送器2」，它们的全部参数会一并删除。', { w: 470 }),
          // 补充的一句 2026-12-03 改了：删了设备的报警不再计入总览和侧栏的数字（用户的决定），报警记录里还能查到
          T('历史采样与报警数据会保留在库里（报警记录里还能查到），但不再计入总览和侧栏的数字。', { w: 470, color: C.sub }),
        ],
        buttons: [Button('取消', { kind: 'secondary' }), Button('删除', { kind: 'danger' })],
      })) });
    })(),
  ]);
}

/* ======== 03 串口连接 ======== */

const TABS = ['串口原始日志', '诊断日志', '通信统计'];
// 日志区跟主题走:浅色主题是浅灰底深色字(用户不要黑底);时间灰、发送蓝、接收绿、警告红
const termLine = (time, dir, text) => Row([
  T(time, { style: 'caption', mono: true, color: C.sub }),
  T(dir, { style: 'caption', mono: true, bold: true, color: dir === 'TX' ? C.primary : dir === 'RX' ? C.success : C.danger, w: 40 }),
  T(text, { style: 'caption', mono: true, color: C.text }),
], { name: '行/' + dir, w: 'fill', gap: 12 });
const READ8 = '01 03 00 00 00 08 44 0C'; // 读 8 个采样参数(CRC 是算过的)
const READ8_REPLY = '01 03 10 3F D0 41 C0 00 00 41 BE 00 00 00 00 00 00 EA BB';
// 设备每秒报一行读数,上位机每秒读一次 8 个参数;中间夹一次读状态字和它引出的异常响应
const second = (s, p, t, d, ppm) => [
  ['14:32:0' + s + '.001', 'RX', '2026-12-02 14:32:0' + s + '  P=' + p + ' MPa  T=' + t + ' ℃  D=' + d + ' kg/m3  PPM=' + ppm + '\\r\\n'],
  ['14:32:0' + s + '.104', 'TX', READ8],
  ['14:32:0' + s + '.171', 'RX', READ8_REPLY],
];
const RAW_LINES = [
  ['14:32:02.001', 'RX', '2026-12-02 14:32:02  P=0.4069 MPa  T=23.60 ℃  D=31.9178 kg/m3  PPM=486.1\\r\\n'],
  ['14:32:02.104', 'TX', READ8],
  ['14:32:02.173', 'RX', READ8_REPLY],
  ['14:32:03.002', 'RX', '2026-12-02 14:32:03  P=0.4070 MPa  T=23.60 ℃  D=31.9180 kg/m3  PPM=486.2\\r\\n'],
  ['14:32:03.103', 'TX', READ8],
  ['14:32:03.170', 'RX', READ8_REPLY],
  ['14:32:03.708', 'TX', '01 03 03 E8 00 02 44 7B'],
  ['14:32:03.741', 'RX', '01 83 02 C0 F1'],
  ['14:32:03.742', 'WARN', '异常响应：功能码 03，异常码 02(数据地址非法)'],
  ['14:32:04.001', 'RX', '2026-12-02 14:32:04  P=0.4071 MPa  T=23.61 ℃  D=31.9183 kg/m3  PPM=486.2\\r\\n'],
  ['14:32:04.104', 'TX', READ8],
  ['14:32:04.171', 'RX', READ8_REPLY],
  ['14:32:05.001', 'RX', '2026-12-02 14:32:05  P=0.4070 MPa  T=23.60 ℃  D=31.9180 kg/m3  PPM=486.2\\r\\n'],
  ['14:32:05.104', 'TX', READ8],
  ['14:32:05.170', 'RX', READ8_REPLY],
].concat(
  second(6, '0.4070', '23.60', '31.9181', '486.3'), second(7, '0.4072', '23.61', '31.9185', '486.3'),
  second(8, '0.4071', '23.61', '31.9184', '486.2'), second(9, '0.4069', '23.60', '31.9179', '486.1'),
  second(10, '0.4068', '23.60', '31.9176', '486.0'), second(11, '0.4070', '23.60', '31.9180', '486.2'),
);
// 设备发来的一行字(文字帧,以日期开头的)后面空一行,一眼分得清哪几行是同一帧(用户 2026-11-27 审第二版时定的;2026-12-03 对照时补进设计稿)
const isTextFrame = (text) => /^20\d\d-/.test(text);
const terminal = () => Col(RAW_LINES.flatMap((l) => [termLine(l[0], l[1], l[2])].concat(isTextFrame(l[2]) ? [Row([], { name: '空行', h: 18 })] : [])), { name: '终端', w: 'fill', h: 'fill', padding: 16, gap: 2, fill: C.alt, radius: 'radius/sm', scroll: true });
const sendBar = (enabled) => Row([
  Input('输入发送内容，如 01 03 00 00 00 01（回车发送）', { grow: 1, mono: true, placeholder: true, name: '发送内容' }),
  Select('HEX', { w: 96, name: '发送格式' }),
  Select('无', { w: 96, name: '行结束符' }),
  Button('发送', { kind: 'primary', icon: 'arrowUp', disabled: !enabled }),
], { name: '发送栏', w: 'fill', gap: 8, crossAlign: 'center' });
const serialToolbar = (tab, extOpen) => Row([
  Segmented(TABS, tab),
  Row([Checkbox(true, '时间戳'), Segmented(['ASCII', 'HEX'], 'ASCII'), Button('扩展指令', { kind: 'secondary', size: 'sm', icon: 'bookmark', active: extOpen }), Button('清空', { kind: 'ghost', size: 'sm', icon: 'eraser' })], { name: '右侧', gap: 12, crossAlign: 'center' }),
], { name: '工具行', w: 'fill', align: 'spaceBetween', crossAlign: 'center' });

// 扩展指令:存常用指令的面板。每行前面的复选框决定这一条按 HEX 还是 ASCII 发;最多 100 条,多了滚动。
// [指令, 是否按 HEX 发]
const EXT_COMMANDS = [
  ['01 03 00 00 00 08 44 0C', true],
  ['01 03 00 00 00 01 84 0A', true],
  ['01 03 03 E8 00 02 44 7B', true],
  ['AT+VER?', false],
  ['01 06 00 64 00 64 C9 FE', true],
  ['AT+BAUD=9600', false],
  ['68 01 01 00 00 00 00 01 68 1E 5B 16', true],
  ['68 01 01 00 00 00 00 02 68 1E 5C 16', true],
];
const extRow = (cmd, hex, hovered) => Row([
  Checkbox(hex),
  T(cmd, { style: 'body', mono: true, grow: 1, name: '指令' }),
  Button('发送', { kind: 'ghost', size: 'sm', icon: 'arrowUp' }),
  // 删除只在鼠标停在这一行时出现
  hovered ? IconButton('trash', { size: 14, w: 28, h: 28, fill: null, stroke: null, name: '删除' }) : null,
], { name: '指令/' + cmd, w: 'fill', h: 40, padding: [0, 8], gap: 10, crossAlign: 'center', radius: 'radius/sm', fill: hovered ? C.alt : null });
// 挂在"扩展指令"按钮下面,右缘和卡片内容区对齐
const extPanel = () => Col([
  Row([T('扩展指令', { bold: true, name: '标题', grow: 1 }), T(EXT_COMMANDS.length + ' / 100', { style: 'caption', color: C.sub }), IconButton('x', { size: 16, w: 28, h: 28, fill: null, stroke: null, name: '关闭' })], { name: '头', w: 'fill', gap: 8, crossAlign: 'center' }),
  T('勾选 = 按 HEX 发送；不勾 = 按 ASCII 发送', { style: 'caption', color: C.sub }),
  Row([Input('输入指令，回车添加', { grow: 1, mono: true, placeholder: true, name: '新指令' }), Button('添加', { size: 'sm', icon: 'plus' })], { name: '添加', w: 'fill', gap: 8 }),
  Col(EXT_COMMANDS.map((c, i) => extRow(c[0], c[1], i === 1)), { name: '列表', w: 'fill', h: 250, gap: 2, scroll: true }),
  T('最多 100 条，保存在本机，下次打开还在', { style: 'caption', color: C.sub }),
], { name: '扩展指令面板', x: 756, y: 180, w: 480, h: 'hug', padding: 16, gap: 10, fill: C.surface, stroke: C.border, radius: 'radius/md' });

function serial() {
  const frame = (name, connected, note, body, overlay) => Page({
    name, note, active: 'serial', connected, tags: Object.assign({}, L.TAGS, { serial: connected ? L.TAGS.serial : OFFLINE }),
    title: '串口连接', subtitle: connected ? 'COM47 · 9600 · 8 数据位 · 无校验 · 1 停止位' : '串口未连接：在右上角选择串口并连接',
    body: [Card({ name: '卡片/串口', h: 'fill', padding: [16, 20, 20, 20], gap: 12, children: body })], overlay,
  });
  const stats = Row([
    Kpi({ label: '发送', value: '1.3 KB', sub: '132 帧' }),
    Kpi({ label: '接收', value: '48.6 KB', sub: '862 帧' }),
    Kpi({ label: '丢包', value: '0 次', sub: '0%', tone: 'success' }),
    Kpi({ label: 'CRC 错误', value: '0 次', sub: '校验失败的帧' }),
  ], { name: '统计', w: 'fill', gap: 16 });
  return spec('P03_serial', '03 串口连接', [
    frame('03_串口连接', true, '一整块日志区(浅灰底深色字):页签、时间戳/ASCII-HEX/扩展指令/清空在上面一行，发送栏固定在下面。日志区占满剩下的高度。"发送"只在连上以后才是主操作。',
      [serialToolbar('串口原始日志'), terminal(), sendBar(true)]),
    frame('03_串口连接.扩展指令', true, '点工具行的"扩展指令"弹出面板(在按钮下面、右缘对齐卡片)：存常用指令。每行前面的复选框决定这一条按 HEX 还是 ASCII 发；点"发送"发出去、日志里多一条 TX；鼠标停在一行上才出现删除；最多 100 条，多了滚动；存在本机。',
      [serialToolbar('串口原始日志', true), terminal(), sendBar(true)], [extPanel()]),
    frame('03_串口连接.通信统计', true, '第三个页签：本次连接的收发统计。发送栏和别的页签一样固定在下面(切到这个页签也能发指令；2026-12-03 对照界面时补上)。',
      [serialToolbar('通信统计'), stats, Col([InfoRow('丢包率', '本次连接里失败的请求 / 总请求，新建连接时清零')], { name: '说明', w: 'fill', padding: 12, fill: C.alt, radius: 'radius/sm' }),
       Col([], { name: '留白', w: 'fill', h: 'fill' }), sendBar(true)]),
    frame('03_串口连接.未连接', false, '没连上：日志区提示先连接，发送是灰的；顶栏的按钮变成蓝色的"连接"。',
      [serialToolbar('串口原始日志'), L.Empty('串口未连接：在右上角连接串口后就能收发', { h: 'fill', icon: 'plug' }), sendBar(false)]),
  ]);
}

/* ======== 04 实时监控 ======== */

function trendChart(w, h, withData) {
  const box = { L: 56, R: w - 16, Tp: 16, B: h - 30 };
  const series = withData ? TREND.map((s, i) => ({ color: L.CHART[i], points: L.toPoints(L.walk(i + 3, 60, s.base, s.amp), box, 0, 1) })) : [];
  const mid = (box.L + box.R) / 2;
  return Chart({ w, h, series, yLabels: ['0.60', '0.50', '0.40', '0.30', '0.20'], xLabels: [{ at: box.L + 40, label: '14:31:05' }, { at: mid, label: '14:31:35' }, { at: box.R - 40, label: '14:32:05' }] });
}
const legend = TREND.map((s, i) => LegendItem(s.name, L.CHART[i]));

function monitor() {
  const base = { active: 'monitor', title: '实时监控', subtitle: '变送器1 · 8 个采样点位', actions: [T('设备', { color: C.sub }), Select('变送器1 (slave 1)', { w: 200, name: '监控的设备' })] };
  const tiles = (sampling) => Card({
    title: '实时点位', tag: sampling ? Tag('采集中', 'success') : Tag('未采样'),
    children: [MetricGrid(READINGS.map((r) => sampling ? Metric(Object.assign({ state: 'ok', at: '14:32:05' }, r)) : Metric(Object.assign({}, r, { value: '--' }))))],
  });
  // 图例在左、控件在右,中间用一个撑满的空格子把它们推到两头
  const toolbar = (sampling) => Row([].concat(legend, [Row([], { name: '撑开', grow: 1, h: 1 }), Row([Select('1 分钟', { w: 110, name: '时间范围' }), sampling ? Button('暂停', { kind: 'danger', size: 'sm', icon: 'pause' }) : Button('开始采样', { kind: 'primary', size: 'sm', icon: 'play' }), Button('清除', { kind: 'secondary', size: 'sm', icon: 'eraser' })], { name: '右侧', gap: 8 })]),
    { name: '工具行', w: 'fill', gap: 6, crossAlign: 'center' });
  const trend = (sampling) => Card({
    title: '短周期趋势', h: 'fill', gap: 12,
    children: [toolbar(sampling), sampling ? trendChart(950, 224, true) : Col([T('点「开始采样」后，这里画出最近一段时间的曲线', { style: 'body', color: C.sub, align: 'center' })], { name: '空图', w: 'fill', h: 224, padding: 16, align: 'center', crossAlign: 'center' })],
  });
  return spec('P04_monitor', '04 实时监控', [
    Page(Object.assign({}, base, { name: '04_实时监控', note: '采集中：八个点位的读数每秒刷新，下面是最近 1 分钟的曲线。设备每秒推一帧、每轮读一次。', connected: true, tags: L.TAGS, body: [tiles(true), trend(true)] })),
    Page(Object.assign({}, base, { name: '04_实时监控.未采样', note: '连上了但没开始采样：读数是 --，曲线是空的，主操作是"开始采样"。离开这一页采样自动停。', connected: true, tags: L.TAGS, body: [tiles(false), trend(false)] })),
    Page(Object.assign({}, base, { name: '04_实时监控.未连接', note: '串口没连：只剩一句提示。', connected: false, tags: Object.assign({}, L.TAGS, { serial: OFFLINE }), body: [Card({ title: '实时点位', tag: Tag('未采样'), h: 'fill', children: [L.Empty('串口未连接：在右上角连接串口后，就能开始采样', { h: 'fill', icon: 'plug' })] })] })),
  ]);
}

module.exports = { overview, deviceManage, serial, monitor };
