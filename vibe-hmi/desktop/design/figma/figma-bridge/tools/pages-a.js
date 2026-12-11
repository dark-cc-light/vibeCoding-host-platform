'use strict';
// 页面规格 01–04:设备总览、设备管理、串口连接、实时监控。每个函数返回 { page, section, cols, frames }。
const L = require('./lib');
const { C, T, Row, Col, Tag, Button, IconButton, Select, Input, Checkbox, Segmented, Field, InfoRow, Card, Table, Kpi, Metric, MetricGrid, Chart, LegendItem, Page, Dialog } = L;
const { DEVICES, READINGS, ALARMS } = require('./data');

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

// 趋势区 2026-12-04 按用户给的需求重做(方案他审过):不同量纲的曲线不再挤在一根纵轴上。
// 默认"分组独立分图":同单位、量程接近的合在一张,两张一行、卡片 200 高,放不下时图区纵向滚动;
// 另有"叠加"(一张宽图,每个分组一根纵轴,左二右二)和"归一化"(每条曲线按自己的最小～最大折成 0～100%)两种模式。
// 所有图共用同一个时间窗口:悬浮时是同一条准线、一个提示框;滚轮缩放、拖动平移同步到每一张。
// 示例曲线按真实量级编,最后一点就是读数卡上的当前值;颜色 = 参数在采样参数里的序号(和界面一致)
const CURVES = {
  pressure: { name: '压力', color: L.CHART[0], amp: 0.004, now: 0.407, text: '0.4070', seed: 11 },
  temperature: { name: '温度', color: L.CHART[1], amp: 1, now: 23.6, text: '23.60', seed: 13 },
  P20: { name: '密度', color: L.CHART[2], amp: 0.004, now: 0.4, text: '0.4000', seed: 15 },
  midu: { name: '密度（kg）', color: L.CHART[3], amp: 0.05, now: 31.918, text: '31.9180', seed: 17 },
  PPM20: { name: '微水PPM20', color: L.CHART[4], amp: 3, now: 486.2, text: '486.2', seed: 19 },
};
// 一条示例曲线:n 个点,最后一点正好是当前值(整条线上下平移过去)
const curve = (key, n) => {
  const c = CURVES[key];
  const v = L.walk(c.seed, n, c.now, c.amp);
  const delta = c.now - v[n - 1];
  return v.map((x) => x + delta);
};
// 默认的四张图:keys 是这张图里的曲线(按采样参数的顺序),range 是纵轴范围,labels 是刻度(上到下)
const GROUPS = [
  { keys: ['pressure', 'P20'], unit: 'MPa', range: [0.395, 0.415], labels: ['0.415', '0.410', '0.405', '0.400', '0.395'] },
  { keys: ['temperature'], unit: '℃', range: [22, 26], labels: ['26', '25', '24', '23', '22'] },
  { keys: ['midu'], unit: 'kg/m3', range: [31.9, 32.1], labels: ['32.10', '32.05', '32.00', '31.95', '31.90'] },
  { keys: ['PPM20'], unit: 'PPM', range: [480, 500], labels: ['500', '495', '490', '485', '480'] },
];
// "缩放"那一帧看的是 20 秒:各图按这 20 秒里的数据重新定的量程
const ZOOM_GROUPS = [
  { keys: ['pressure', 'P20'], unit: 'MPa', range: [0.39, 0.41], labels: ['0.410', '0.405', '0.400', '0.395', '0.390'] },
  { keys: ['temperature'], unit: '℃', range: [21, 24], labels: ['24', '23', '22', '21'] },
  { keys: ['midu'], unit: 'kg/m3', range: [31.85, 32], labels: ['32.00', '31.95', '31.90', '31.85'] },
  { keys: ['PPM20'], unit: 'PPM', range: [480, 495], labels: ['495', '490', '485', '480'] },
];
const X_LABELS = ['14:31:05', '14:31:35', '14:32:05'];
const ZOOM_X = ['14:31:20', '14:31:30', '14:31:40'];
const CARD_W = 469; // (950 - 12) / 2:两列,中间隔 12
const CHART_W = CARD_W - 28; // 图比卡窄两边各 14 的内边距
// 图区的高度:点位卡展开时趋势卡 368 高,去掉卡头、工具行是 256(第一行 200,第二行露出 44);收起后趋势卡 590 高,是 478(两行图卡各 233)
const GRID_H = 256;
const GRID_H_TILES_UP = 478;
const CARD_H = 200;
const CARD_H_TILES_UP = 233;

// 一张图卡:g 决定曲线和纵轴;n 是点数(60 = 最近 1 分钟,20 = 放大后的 20 秒);o.times 是横轴的三个时刻,o.cursorX 是准线(图里的横坐标)
const trendCard = (g, h, o = {}) => {
  const chartH = h - 48;
  const box = { L: 52, R: CHART_W - 12, Tp: 6, B: chartH - 22 };
  const times = o.times || X_LABELS;
  return L.TrendCard({
    title: g.keys.map((k) => ({ name: CURVES[k].name, color: CURVES[k].color })),
    unit: g.unit,
    values: g.keys.map((k) => CURVES[k].text),
    range: g.range[0] + ' ~ ' + g.range[1],
    w: CARD_W, h,
    chart: {
      series: g.keys.map((k) => ({ color: CURVES[k].color, points: L.toPoints(curve(k, o.n || 60), box, g.range[0], g.range[1]) })),
      yLabels: g.labels,
      xLabels: [{ at: box.L + 40, label: times[0] }, { at: (box.L + box.R) / 2, label: times[1] }, { at: box.R - 40, label: times[2] }],
      ...(o.cursorX == null ? {} : { cursorX: o.cursorX }),
    },
  });
};
// 图卡网格:两张一行;h 是这一块的高度(点位卡展开 / 收起时不一样),放不下的部分在 Figma 里被裁掉,对应界面上的纵向滚动
const cardGrid = (cards, h) => {
  const rows = [];
  for (let i = 0; i < cards.length; i += 2) rows.push(Row(cards.slice(i, i + 2), { name: '图卡行', w: 'fill', gap: 12 }));
  return Col(rows, { name: '图卡网格', w: 'fill', h, gap: 12, scroll: true });
};
// 带下拉箭头的次要按钮(字在左、箭头在右);open 是打开时的样子(主色浅底)
const dropButton = (text, open) => Row([T(text, { style: 'caption', bold: true, color: open ? C.primary : C.text }), L.Icon('chevronDown', 14, open ? C.primary : C.sub)], {
  name: '按钮/' + text, h: 32, padding: [0, 12], gap: 6, crossAlign: 'center', radius: 'radius/sm', fill: open ? C.soft : C.alt,
});
// 工具行一行放完(曲线到 10 条也不挤):模式、曲线(下拉里勾选显隐和分组)、自动量程、时间范围,[缩放过:回到最新] …… 暂停 / 开始采样、清除
// "曲线 N"的 N 是显示中的条数(和界面一样);没写 curveCount 就按这一帧画的分组数
const trendToolbar = (sampling, o = {}) => Row([
  Segmented(['分组', '叠加', '归一化'], o.mode || '分组', { h: 28 }),
  dropButton('曲线 ' + (o.curveCount || (o.groups || GROUPS).reduce((n, g) => n + g.keys.length, 0)), !!o.curvesOpen),
  Row([L.Switch(o.autoRange !== false), T('自动量程', { style: 'caption', color: C.sub })], { name: '自动量程', gap: 6, crossAlign: 'center' }),
  Select('1 分钟', { w: 110, h: 32, name: '时间范围' }),
  o.zoomed ? Button('回到最新', { kind: 'secondary', size: 'sm', icon: 'skipForward' }) : null,
  Row([], { name: '撑开', grow: 1, h: 1 }),
  sampling ? Button('暂停', { kind: 'danger', size: 'sm', icon: 'pause' }) : Button('开始采样', { kind: 'primary', size: 'sm', icon: 'play' }),
  Button('清除', { kind: 'secondary', size: 'sm', icon: 'eraser' }),
], { name: '工具行', w: 'fill', h: 32, gap: 8, crossAlign: 'center' });
// 趋势卡:卡头右边跟着最新时写操作提示,缩放、拖动过之后写现在看的窗口
const trendArea = (sampling, o) => Card({
  title: '短周期趋势',
  extra: [o.zoomed
    ? T('已缩放：14:31:20 ～ 14:31:40（20 秒）', { style: 'caption', color: C.primary, name: '窗口' })
    : T('滚轮缩放 · 拖动平移 · 双击回到最新', { style: 'caption', color: C.sub, name: '操作提示' })],
  h: 'fill', gap: 12,
  children: [trendToolbar(sampling, o), o.body],
});
// 实时点位卡:卡头右边有"收起"(折成只剩卡头,趋势区跟着变高) / "展开"
const tiles = (sampling, collapsed, o = {}) => Card({
  title: '实时点位', tag: sampling ? Tag('采集中', 'success') : Tag('未采样'),
  extra: [IconButton(collapsed ? 'chevronDown' : 'chevronUp', { size: 16, w: 28, h: 28, fill: null, stroke: null, name: collapsed ? '展开点位' : '收起点位' })],
  padding: collapsed ? [14, 20, 14, 20] : undefined,
  children: collapsed ? [] : [MetricGrid((o.readings || READINGS).map((r) => (sampling ? Metric(Object.assign({ state: 'ok', at: '14:32:05' }, r)) : Metric(Object.assign({}, r, { value: '--' })))))],
});

// 叠加模式的一张宽图:四个分组各一根纵轴——左边压力/密度(MPa)、密度(kg/m3),右边温度(℃)、微水(PPM);卡头就是图例
const overlayCard = () => {
  const w = 950;
  const h = GRID_H;
  const chartH = h - 48;
  const box = { L: 96, R: w - 28 - 96, Tp: 6, B: chartH - 22 };
  return L.TrendCard({
    title: GROUPS[0].keys.concat(GROUPS[1].keys, GROUPS[2].keys, GROUPS[3].keys).map((k) => ({ name: CURVES[k].name, color: CURVES[k].color })),
    unit: null, values: [],
    range: '每个分组一根纵轴',
    w, h, name: '图卡/叠加',
    chart: {
      left: 96, right: 96,
      series: GROUPS.flatMap((g) => g.keys.map((k) => ({ color: CURVES[k].color, points: L.toPoints(curve(k, 60), box, g.range[0], g.range[1]) }))),
      yLabels: GROUPS[0].labels, yLabelsOuter: GROUPS[2].labels, yLabelsRight: GROUPS[1].labels, yLabelsRightOuter: GROUPS[3].labels,
      xLabels: [{ at: box.L + 40, label: X_LABELS[0] }, { at: (box.L + box.R) / 2, label: X_LABELS[1] }, { at: box.R - 40, label: X_LABELS[2] }],
    },
  });
};
// 归一化模式的一张宽图:每条曲线按自己在窗口里的最小～最大折成 0～100%(各占满整个高度)
const normalizedCard = () => {
  const w = 950;
  const h = GRID_H;
  const chartH = h - 48;
  const box = { L: 52, R: w - 28 - 12, Tp: 6, B: chartH - 22 };
  const keys = GROUPS[0].keys.concat(GROUPS[1].keys, GROUPS[2].keys, GROUPS[3].keys);
  const series = keys.map((k) => {
    const v = curve(k, 60);
    const lo = Math.min(...v);
    const hi = Math.max(...v);
    return { color: CURVES[k].color, points: L.toPoints(v.map((x) => ((x - lo) / (hi - lo)) * 100), box, 0, 100) };
  });
  return L.TrendCard({
    title: keys.map((k) => ({ name: CURVES[k].name, color: CURVES[k].color })),
    unit: null, values: [],
    range: '各按自己的最小 ～ 最大',
    w, h, name: '图卡/归一化',
    chart: {
      series, yLabels: ['100%', '75%', '50%', '25%', '0%'],
      xLabels: [{ at: box.L + 40, label: X_LABELS[0] }, { at: (box.L + box.R) / 2, label: X_LABELS[1] }, { at: box.R - 40, label: X_LABELS[2] }],
    },
  });
};

// "多压力传感器设备"的 8 条曲线(四路压力、四路温度,都画曲线):证明曲线多时工具行还是一行、图卡按单位合并
const MULTI_READINGS = [
  { label: 'MPM3808压力', value: '0.5120', unit: 'Mpa' }, { label: 'MPM3808温度', value: '23.60', unit: '℃' },
  { label: 'snpm602b压力', value: '0.4987', unit: 'Mpa' }, { label: 'snpm602b温度', value: '23.85', unit: '℃' },
  { label: 'cps121压力', value: '0.5031', unit: 'Mpa' }, { label: 'cps121温度', value: '23.41', unit: '℃' },
  { label: 'scce压力', value: '0.4876', unit: 'Mpa' }, { label: 'scce温度', value: '23.72', unit: '℃' },
];
const MULTI_GROUPS = [
  { keys: ['MPM3808压力', 'snpm602b压力', 'cps121压力', 'scce压力'].map((n, i) => ({ name: n, color: L.CHART[i * 2], hide: true })), unit: 'Mpa', range: [0.48, 0.52], labels: ['0.52', '0.51', '0.50', '0.49', '0.48'] },
  { keys: ['MPM3808温度', 'snpm602b温度', 'cps121温度', 'scce温度'].map((n, i) => ({ name: n, color: L.CHART[i * 2 + 1], hide: true })), unit: '℃', range: [23, 24.5], labels: ['24.5', '24.0', '23.5', '23.0'] },
];
// 多路设备的两张图卡:每张 4 条曲线(卡头只写"4 条曲线")
const multiCard = (g, h) => L.TrendCard({
  title: g.keys, unit: g.unit, values: [],
  range: g.range[0] + ' ~ ' + g.range[1],
  w: CARD_W, h,
  chart: {
    series: g.keys.map((c, i) => ({ color: c.color, points: L.toPoints(L.walk(31 + i * 7, 60, g.range[0] + (g.range[1] - g.range[0]) * (0.3 + i * 0.12), (g.range[1] - g.range[0]) * 0.05), { L: 52, R: CHART_W - 12, Tp: 6, B: h - 48 - 22 }, g.range[0], g.range[1]) })),
    yLabels: g.labels,
    xLabels: [{ at: 92, label: X_LABELS[0] }, { at: (52 + CHART_W - 12) / 2, label: X_LABELS[1] }, { at: CHART_W - 52, label: X_LABELS[2] }],
  },
});
// "曲线"下拉(从按钮下面展开):第一行说明最多 10 条;中间每条曲线一行(勾选 = 显示),列表最多露出 5 行、多了滚动;最下面一行是全选 / 全不选 / 重新自动分组
const curveMenu = (x, y) => Col([
  L.Menu([{ kind: 'caption', label: '最多同时显示 10 条曲线' }], { name: '说明', plain: true }),
  L.Menu(MULTI_READINGS.map((r) => ({ kind: 'check', label: r.label + '(' + r.unit + ')', checked: r.label !== 'scce温度', active: r.label === 'cps121温度' })), { name: '曲线列表', plain: true, h: 160, scroll: true }),
  L.Menu([{ kind: 'sep' }, { kind: 'footer', labels: ['全选', '全不选', '重新自动分组'] }], { name: '底部', plain: true }),
], { name: '曲线下拉', x, y, w: 260, h: 'hug', padding: 4, fill: C.surface, stroke: C.border, radius: 'radius/md' });
// 一张图卡的"更多"菜单(从按钮下面展开):量程四选一(固定量程优先于工具行的"自动量程")、移到分组、不显示。
// 故意只有 209 高:800 高的窗口里第一行图卡的按钮下面只剩 240 左右,再长弹层就得翻到上面去;设备量程写在"固定量程"的表单里
const cardMenu = (x, y) => L.Menu([
  { kind: 'radio', label: '自动（随数据）', checked: true },
  { kind: 'radio', label: '从零开始' },
  { kind: 'radio', label: '固定量程…' },
  { kind: 'radio', label: '恢复默认' },
  { kind: 'sep' },
  { kind: 'item', label: '移到分组', sub: true },
  { kind: 'item', label: '不显示这张图的曲线', danger: true },
], { name: '图卡菜单', x, y, w: 232 });
// "固定量程"的小表单(挂在"更多"按钮下面,右缘和按钮对齐):最小值、最大值(带单位),留空的那一头还是自动;小字那行是设备量程,只做参考、不改配置
const fixedRangeForm = (x, y) => Col([
  T('固定量程', { bold: true, name: '标题' }),
  Row([T('最小值', { w: 48, color: C.sub }), Input('0.39', { w: 88, mono: true, focus: true, name: '最小值' }), T('最大值', { w: 48, color: C.sub }), Input('0.43', { w: 88, mono: true, name: '最大值' }), T('MPa', { style: 'caption', color: C.sub })], { name: '输入行', w: 'fill', gap: 8, crossAlign: 'center' }),
  T('留空 = 自动 · 设备量程 -1.0 ～ 1.0 MPa', { style: 'caption', color: C.sub, name: '说明' }),
  Row([Row([], { name: '撑开', grow: 1, h: 1 }), Button('取消', { size: 'sm' }), Button('应用', { size: 'sm', kind: 'primary' })], { name: '按钮行', w: 'fill', gap: 8, crossAlign: 'center' }),
], { name: '固定量程表单', x, y, w: 360, h: 'hug', padding: 14, gap: 10, fill: C.surface, stroke: C.border, radius: 'radius/md' });
// 联动的悬浮提示:时刻 + 每条可见曲线的值(和读数卡同一个时刻)
const trendTooltip = (x, y) => L.Tooltip({
  name: '悬浮提示', x, y, w: 250, title: '14:31:36',
  rows: [
    { color: CURVES.pressure.color, name: '压力', value: '0.4078', unit: 'MPa' },
    { color: CURVES.P20.color, name: '密度', value: '0.4021', unit: 'MPa' },
    { color: CURVES.temperature.color, name: '温度', value: '24.31', unit: '℃' },
    { color: CURVES.midu.color, name: '密度（kg）', value: '31.9740', unit: 'kg/m3' },
    { color: CURVES.PPM20.color, name: '微水PPM20', value: '489.6', unit: 'PPM' },
  ],
});

function monitor() {
  const base = { active: 'monitor', title: '实时监控', subtitle: '变送器1 · 8 个采样点位', actions: [T('设备', { color: C.sub }), Select('变送器1 (slave 1)', { w: 200, name: '监控的设备' })] };
  // overlay 是浮在这一帧上面的东西(下拉、菜单、提示框),节点里带着绝对坐标
  const page = (name, note, o, overlay) => Page(Object.assign({}, base, { name, note, connected: true, tags: L.TAGS }, o, overlay ? { overlay } : {}));
  const grouped = (o) => cardGrid((o.groups || GROUPS).map((g) => trendCard(g, o.cardH || CARD_H, o)), o.gridH || GRID_H);
  const emptyTrend = Col([T('点了「开始采样」后，这里画出最近一段时间的曲线', { style: 'body', color: C.sub, align: 'center' })], { name: '空图区', w: 'fill', h: GRID_H, align: 'center', crossAlign: 'center' });
  return spec('P04_monitor', '04 实时监控', [
    page('04_实时监控', '采集中,默认的分组分图:同单位、量程接近的合在一张(压力·密度 / 温度 / 密度kg / 微水),两张一行、各 200 高、各有一根纵轴;放不下的在图区里滚动(第二行被卡片底边裁掉一截)。工具行一行放完。点位卡头的箭头能把它收起。',
      { body: [tiles(true), trendArea(true, { body: grouped({}) })] }),
    page('04_实时监控.点位卡收起', '点位卡收成只剩卡头(用户 2026-12-04 定的):趋势区多出 222,两行图卡各 233 高都看得见。',
      { body: [tiles(true, true), trendArea(true, { body: grouped({ cardH: CARD_H_TILES_UP, gridH: GRID_H_TILES_UP }) })] }),
    page('04_实时监控.联动', '鼠标停在任意一张图上:所有图同一条竖虚线(同一个时刻),旁边只有一个提示框,列出这一刻每条曲线的值和单位。',
      { body: [tiles(true), trendArea(true, { body: grouped({ cursorX: 210 }) })] }, [trendTooltip(520, 570)]),
    page('04_实时监控.曲线选择', '"曲线"下拉(换成 8 条曲线的设备):每条一行,勾上 = 显示;列表最多露出 5 行、多了滚动;最下面一行是全选 / 全不选 / 重新自动分组。同单位的 4 路压力合在一张图里。曲线再多工具行也还是一行。按钮上的数字是显示中的条数(勾掉一条就是 7)。',
      { subtitle: '多压力传感器设备 · 8 个采样点位', actions: [T('设备', { color: C.sub }), Select('多压力传感器设备 (slave 1)', { w: 240, name: '监控的设备' })],
        body: [tiles(true, false, { readings: MULTI_READINGS }), trendArea(true, { curveCount: 7, curvesOpen: true, body: cardGrid(MULTI_GROUPS.map((g) => multiCard(g, CARD_H)), GRID_H) })] },
      [curveMenu(457, 500)]),
    page('04_实时监控.图表设置', '一张图卡的"更多"菜单:量程四选一(自动 / 从零开始 / 固定量程 / 恢复默认,固定量程优先于工具行的"自动量程")、移到分组、不显示这张图的曲线(一张图里可能有几条曲线,这一项一次隐藏整张图的)。菜单故意不长:第一行图卡的按钮下面只剩 240 左右。',
      { body: [tiles(true), trendArea(true, { body: grouped({}) })] }, [cardMenu(507, 554)]),
    page('04_实时监控.固定量程', '点了"固定量程…":挂在"更多"按钮下面的小表单——最小值、最大值(带单位),留空的那一头还是自动;小字是设备量程,只做参考、不改参数配置。应用后这张图不再跟着数据伸缩。',
      { body: [tiles(true), trendArea(true, { body: grouped({}) })] }, [fixedRangeForm(379, 554)]),
    page('04_实时监控.叠加', '多 Y 轴叠加模式:一张宽图,每个分组一根纵轴(左边压力/密度 MPa、密度 kg/m3,右边温度 ℃、微水 PPM),卡头就是图例。分组超过四个时,多出来的分组照自己的量程画、不显示刻度。',
      { body: [tiles(true), trendArea(true, { mode: '叠加', body: overlayCard() })] }),
    page('04_实时监控.归一化', '归一化模式:一张宽图,每条曲线按自己在窗口里的最小～最大折成 0～100%;悬浮提示里显示的是真实值。',
      { body: [tiles(true), trendArea(true, { mode: '归一化', body: normalizedCard() })] }),
    page('04_实时监控.缩放', '滚轮放大、拖动之后:不再跟着最新,卡头右边写现在看的窗口,工具行多一个"回到最新"(双击图也回去)。所有图的横轴一起缩放、平移。',
      { body: [tiles(true), trendArea(true, { zoomed: true, body: grouped({ groups: ZOOM_GROUPS, n: 20, times: ZOOM_X }) })] }),
    page('04_实时监控.未采样', '连上了但没开始采样:读数是 --,图区只有一句提示,主操作是"开始采样"。离开这一页采样自动停。',
      { body: [tiles(false), trendArea(false, { body: emptyTrend })] }),
    page('04_实时监控.未连接', '串口没连:只剩一句提示。',
      { connected: false, tags: Object.assign({}, L.TAGS, { serial: OFFLINE }),
        body: [Card({ title: '实时点位', tag: Tag('未采样'), h: 'fill', children: [L.Empty('串口未连接：在右上角连接串口后，就能开始采样', { h: 'fill', icon: 'plug' })] })] }),
  ]);
}

module.exports = { overview, deviceManage, serial, monitor };
