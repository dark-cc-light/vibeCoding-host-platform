'use strict';
// 页面规格 09–12:历史数据、系统设置、AI 助手、模型配置。
const L = require('./lib');
const { C, T, Row, Col, Tag, Button, Select, Input, Checkbox, Segmented, Field, InfoRow, Card, Table, Kpi, Chart, LegendItem, Page, Dialog } = L;
const { TREND, GASES, AXES } = require('./data');

const spec = (key, section, frames) => ({ page: '页面', section, key, cols: 1, frames });
// 一行里放几个字段,每个字段占满自己那一格
const fields = (items, labelW) => Row(items.map((it) => Col([it], { w: 'fill' })), { name: '一行字段', w: 'fill', gap: 24 });
const text = (label, value, o = {}) => Field(label, Input(value || o.ph || '', Object.assign({ w: 'fill', placeholder: !value }, o)), { labelW: o.labelW || 96 });
const choice = (label, value, o = {}) => Field(label, Select(value, Object.assign({ w: 'fill' }, o)), { labelW: o.labelW || 96 });

/* ======== 09 历史数据 ======== */

// 图例和曲线：变送器 1 的 8 个采样点位全选时是 8 条（选了几个画几条，2026-12-03 用户定的）。数值和两根纵轴见 data.js：
// 微水在右纵轴上、其余在左纵轴上，三种气体贴着底边（2026-12-04 用户定的）。颜色 8 个各不相同，和界面一样
const LEGEND = TREND.concat(GASES);
const colorOf = (index) => L.CHART[index % L.CHART.length];

function historyChart(w, h) {
  // 两边各留 56 给刻度(微水在右纵轴上)
  const box = { L: 56, R: w - 56, Tp: 16, B: h - 30 };
  const series = LEGEND.map((s, i) => ({ color: colorOf(i), points: L.toPoints(L.walk(i + 11, 90, s.base, s.amp), box, ...AXES[s.axis].range) }));
  const third = (box.R - box.L) / 3;
  const xLabels = [0, 1, 2, 3].map((i) => ({ at: box.L + i * third + (i === 0 ? 40 : i === 3 ? -40 : 0), label: ['13:30', '13:50', '14:10', '14:30'][i] }));
  return Chart({ w, h, right: 56, series, xLabels, yLabels: AXES.left.labels, yLabelsRight: AXES.right.labels });
}
const conditionRow = Row([T('时间范围', { color: C.sub }), Segmented(['近1小时', '近6小时', '近24小时', '近7天', '自定义'], '近1小时'), T('设备', { color: C.sub }), Select('变送器1', { w: 150, name: '设备' }), T('采样点位', { color: C.sub }), Select('压力  温度  密度  +5', { w: 210, name: '采样点位' })], { name: '条件行', w: 'fill', gap: 8, crossAlign: 'center' });
const buttonRow = (queried) => Row([Button('查询', { kind: 'primary', icon: 'search' }), Button('导出', { kind: 'secondary', icon: 'download', disabled: !queried }), Button('删除数据', { kind: 'dangerGhost', icon: 'trash' }), Row([], { name: '撑开', grow: 1, h: 1 }), queried ? T('最近更新：14:32:05', { style: 'caption', color: C.sub }) : null], { name: '按钮行', gap: 8, crossAlign: 'center' });
const queryCard = Card({ title: '查询条件', tag: Tag('CSV'), name: '卡片/查询条件', gap: 12, children: [conditionRow, buttonRow(true)] });
const trendLegend = Row(LEGEND.map((s, i) => LegendItem(s.name, colorOf(i))), { name: '图例', w: 'fill', gap: 6 });

function history() {
  const base = { active: 'history', connected: true, tags: L.TAGS, title: '历史数据', subtitle: '按时间段查采样曲线，导出 CSV' };
  const normal = Page(Object.assign({}, base, {
    name: '09_历史数据', note: '上面是查询条件(时间范围、设备、点位在一行；查询是主操作)，下面的曲线卡占满剩下的高度，图例在卡片自己的工具行里。',
    body: [queryCard, Card({ title: '趋势曲线', tag: Tag('360 条'), h: 'fill', gap: 12, children: [trendLegend, historyChart(950, 318)] })],
  }));
  const deleteDialog = Dialog({
    title: '删除历史数据', icon: 'alert', tone: 'warning', w: 520, y: 150,
    body: [
      Row([L.Icon('alert', 16, C.warning), T('选择设备和时间范围，删除后不可恢复。', { color: C.warning })], { name: '提示', w: 'fill', padding: [10, 12], gap: 8, crossAlign: 'center', fill: C.warningSoft, radius: 'radius/sm' }),
      choice('设备', '变送器1', { labelW: 88 }),
      Field('时间范围', Segmented(['全部删除', '自定义时间范围'], '全部删除'), { labelW: 88 }),
      Col([
        T('将删除该设备 全部历史 内的数据：'),
        T('采样 584 条、报警 2 条（含未确认 2 条）', { color: C.sub }),
      ], { name: '统计', w: 'fill', padding: 12, gap: 4, fill: C.alt, radius: 'radius/sm' }),
    ],
    buttons: [Button('取消', { kind: 'secondary' }), Button('删除', { kind: 'danger' })],
  });
  return spec('P09_history', '09 历史数据', [
    normal,
    Page(Object.assign({}, base, {
      name: '09_历史数据.未查询', note: '刚进来还没查：曲线卡里只有一句提示，导出和删除是灰的。',
      body: [Card({ title: '查询条件', tag: Tag('CSV'), name: '卡片/查询条件', gap: 12, children: [conditionRow, buttonRow(false)] }),
        Card({ title: '趋势曲线', h: 'fill', children: [L.Empty('请点击「查询」加载数据', { h: 'fill', icon: 'history' })] })],
    })),
    Object.assign({}, normal, { name: '09_历史数据.删除数据', note: '删除历史数据：先选设备和范围，框里实时算出将删多少条，点"删除"还要再确认一次。', children: [normal.children[0]].concat(deleteDialog) }),
  ]);
}

/* ======== 10 系统设置 ======== */

function settings() {
  const info = (label, value, o) => InfoRow(label, value, Object.assign({ labelW: 88 }, o));
  // 上面两张信息卡等高（2026-12-03 用户定的）：矮的"维护操作"在内容下面补一块留白，和"软件信息"一样高（两张都是各包住自己的内容，只是这张多垫了 80）
  const software = Card({
    title: '软件信息', tag: Tag('正常', 'success'), w: 'fill',
    children: [
      info('软件名称', 'multi-protocol-hmi'), info('应用版本', 'v0.1.0'), info('运行平台', 'Windows 10 (10.0.19045)'),
      info('运行时长', '03:05:09'), info('后台服务', 'Python 3.11.2 · 进程 12345'),
      info('数据目录', 'D:/…/vibeCoding-host-platform/vibe-hmi', { mono: true }),
    ],
  });
  const maintenance = Card({
    title: '维护操作', w: 'fill',
    extra: [Button('打开数据目录', { kind: 'secondary', size: 'sm', icon: 'folder' }), Button('清理日志', { kind: 'secondary', size: 'sm', icon: 'eraser' }), Button('导出诊断', { kind: 'secondary', size: 'sm', icon: 'download' })],
    children: [
      info('日志目录', '2.1 MB（14 个文件，在 history/ 下）'), info('配置目录', '12 KB（5 个文件，在 config/ 下）'),
      info('通信统计', '收 8,642 帧 · 发 1,326 帧 · 校验错 0 · 请求失败 0'),
      // 补到和左边的卡等高：按导出图量的，两张卡的下边框差 92（第一次按行高估成 95，右卡多出 3 像素，
      // 把下面整张卡顶下去 3）；多垫的一块自己还占一个 12 的间隔，所以是 80
      Row([], { name: '留白', w: 'fill', h: 80 }),
    ],
  });
  const data = Card({
    title: '数据管理', h: 'fill', gap: 12,
    children: [
      info('当前数据量', '584 条采样记录、0 条报警记录（未确认 0 条）'),
      info('时间范围', '2026-09-09 09:19:30 ～ 2026-11-26 10:16:30', { mono: true }),
      info('占用空间', '124 KB（save/history.db）'),
      info('自动清理', '启动 3 秒后清理一次超期数据（上次 2026-12-02 09:19:33，清掉 0 条）'),
      Row([
        T('历史数据保留', { w: 88, name: '标签' }), Input('90', { w: 110, name: '保留天数', suffix: T('天', { color: C.sub }) }), T('0 = 永久保留，超期自动清理', { style: 'caption', color: C.sub, grow: 1 }),
        Button('保存策略', { kind: 'primary', icon: 'save' }),
      ], { name: '保留策略', w: 'fill', gap: 8, crossAlign: 'center' }),
      Row([
        T('手动清理', { w: 88, color: C.sub, name: '标签' }),
        Button('立即清理过期数据', { icon: 'eraser' }), Button('按时间段清理', { icon: 'clock' }),
        T('删掉的数据不能恢复，操作前会再确认一次', { style: 'caption', color: C.sub }),
      ], { name: '手动清理', w: 'fill', gap: 8, crossAlign: 'center' }),
    ],
  });
  const normal = Page({
    name: '10_系统设置', active: 'settings', connected: true, tags: L.TAGS, title: '系统设置', subtitle: '软件信息、维护操作和数据管理',
    note: '上面两张信息卡并排(一样高)，下面是数据管理，撑到底(保留天数和"保存策略"是这一页的主操作；两个清理按钮单独一行)。原来的底部状态栏并到了这里。',
    body: [Row([software, maintenance], { name: '上排', w: 'fill', gap: 16 }), data],
  });
  const rangeDialog = Dialog({
    title: '按时间段清理数据', icon: 'alert', tone: 'warning', w: 560,
    body: [
      Row([L.Icon('alert', 16, C.warning), T('选择时间段，所有设备在这段时间里的采样和报警记录都会删除，不可恢复。', { color: C.warning, w: 460 })], { name: '提示', w: 'fill', padding: [10, 12], gap: 8, crossAlign: 'center', fill: C.warningSoft, radius: 'radius/sm' }),
      Field('时间范围', Row([Select('2026-11-01 00:00:00', { w: 190 }), T('~', { color: C.sub }), Select('2026-11-30 23:59:59', { w: 190 })], { name: '时间段', gap: 8, crossAlign: 'center' }), { labelW: 88 }),
      Col([
        T('将删除所有设备在 2026-11-01 00:00:00 ~ 2026-11-30 23:59:59 内的数据：'),
        T('采样 412 条、报警 1 条（含未确认 1 条）', { color: C.sub }),
      ], { name: '统计', w: 'fill', padding: 12, gap: 4, fill: C.alt, radius: 'radius/sm' }),
    ],
    buttons: [Button('取消', { kind: 'secondary' }), Button('开始清理', { kind: 'danger' })],
  });
  return spec('P10_settings', '10 系统设置', [
    normal,
    Object.assign({}, normal, { name: '10_系统设置.按时间段清理', note: '按时间段清理(新加的功能)：不选设备、只选时间段，框里实时算出将删多少条，确认两次才删。', children: [normal.children[0]].concat(rangeDialog) }),
  ]);
}

/* ======== 11 AI 助手 ======== */

function assistant() {
  const extra = [Button('清空对话', { kind: 'ghost', size: 'sm', icon: 'eraser', disabled: true })];
  const welcome = Col([
    T('你好！我是 AI 运维助手。我可以帮你：', { bold: true }),
    Row([L.Icon('gauge', 16, C.primary), T('读取传感器数据', { bold: true }), T('"读取温度"、"读取全部采样参数"', { style: 'caption', color: C.sub })], { name: '能力', gap: 8, crossAlign: 'center' }),
    Row([L.Icon('bell', 16, C.primary), T('查询报警记录', { bold: true }), T('"有哪些报警"、"未确认的报警"', { style: 'caption', color: C.sub })], { name: '能力', gap: 8, crossAlign: 'center' }),
    Row([L.Icon('chart', 16, C.primary), T('查看趋势数据', { bold: true }), T('"温度趋势"', { style: 'caption', color: C.sub })], { name: '能力', gap: 8, crossAlign: 'center' }),
    Row([L.Icon('cpu', 16, C.primary), T('查看设备状态', { bold: true }), T('"设备在线情况"', { style: 'caption', color: C.sub })], { name: '能力', gap: 8, crossAlign: 'center' }),
    T('也可以问我其他问题，比如 Modbus 协议、设备参数含义等。请直接输入你的问题。', { style: 'caption', color: C.sub, w: 560 }),
  ], { name: '欢迎语', w: 600, gap: 10 });
  const inputBar = Row([Input('输入消息…（回车发送，Shift+回车换行）', { grow: 1, placeholder: true, name: '消息输入' }), Button('发送', { kind: 'primary', icon: 'arrowUp' })], { name: '输入区', w: 'fill', gap: 8, crossAlign: 'center' });
  const base = { active: 'aiAssistant', connected: true, tags: L.TAGS, title: 'AI 助手', subtitle: '智谱GLM · glm-5.3' };
  const cardWith = (head) => (children) => Card({ title: 'AI 运维助手', tag: Tag('智谱GLM · glm-5.3', 'success'), extra: head, h: 'fill', gap: 16, children: [Col(children, { name: '对话区', w: 'fill', h: 'fill', gap: 16, scroll: true }), inputBar] });
  const card = cardWith(extra);
  const cardTalking = cardWith([Button('清空对话', { kind: 'ghost', size: 'sm', icon: 'eraser' })]);
  const userBubble = Row([T('读取变送器1的全部采样参数', { color: C.onPrimary })], { name: '用户消息', padding: [10, 14], radius: 'radius/md', fill: C.primary });
  const toolCall = Col([
    Row([L.Icon('circleCheck', 16, C.success), T('读取全部采样参数', { bold: true }), T('设备：变送器1', { style: 'caption', color: C.sub })], { name: '工具行', gap: 8, crossAlign: 'center' }),
    L.Log(['压力 0.4070 MPa    温度 23.60 ℃', '密度 0.4000 MPa    密度（kg） 31.9180 kg/m3', '微水PPM20 486.2 PPM    硫化氢 0.0000 ppm', '… 共 8 项，全部读取成功'], { name: '工具结果', h: 110 }),
  ], { name: '工具调用', w: 520, padding: 12, gap: 8, fill: C.alt, radius: 'radius/sm', stroke: C.border, strokeSides: 'left', strokeWeight: 3 });
  return spec('P11_assistant', '11 AI 助手', [
    Page(Object.assign({}, base, { name: '11_AI 助手', note: '刚打开：一段欢迎语说明它能做什么，下面是输入框。"发送"是主操作。', body: [card([welcome])] })),
    Page(Object.assign({}, base, { name: '11_AI 助手.对话', note: '一轮对话：用户的话靠右(蓝底)，助手的回复靠左；中间调用了工具时，有一张带状态条的卡片，展开能看到工具返回的原始数据。', body: [cardTalking([
      Row([userBubble], { name: '消息行', w: 'fill', align: 'end' }),
      Col([toolCall, T('变送器1 当前 8 个采样参数都读取成功：压力 0.4070 MPa、温度 23.60 ℃、密度 0.4000 MPa，其余气体参数都是 0，设备状态正常。', { w: 640 })], { name: '助手消息', gap: 12 }),
    ])] })),
  ]);
}

/* ======== 12 模型配置 ======== */

function modelConfig() {
  // 列表卡撑满(提供商多了自己滚动),新增表单贴在页面底部。密钥打码的写法照界面：四个点加后四位
  const list = Card({
    title: '模型提供商', tag: Tag('智谱GLM · glm-5.3', 'success'), h: 'fill',
    extra: [Button('编辑勾选', { kind: 'secondary', size: 'sm', icon: 'pencil' }), Button('删除勾选', { kind: 'dangerGhost', size: 'sm', icon: 'trash' })],
    children: [Table({
      checkbox: true, checked: [0], h: 'fill', rowH: 44,
      columns: [{ title: '提供商', w: 150 }, { title: 'Base URL', mono: true }, { title: '模型', w: 150 }, { title: 'API Key', w: 160, mono: true }, { title: '启用', w: 100 }],
      rows: [['智谱GLM', 'https://open.bigmodel.cn/api/anthropic', 'glm-5.3', '••••9058', Tag('已启用', 'success')]],
    })],
  });
  const form = Card({
    title: '新增提供商', tag: Tag('表单'), gap: 12,
    children: [
      fields([choice('提供商', '自定义'), text('模型', '', { ph: '如 gpt-4o-mini' })]),
      fields([text('Base URL', '', { ph: 'https://…' }), text('API Key', '', { ph: 'sk-…' })]),
      Row([L.Checkbox(false), T('启用'), T('AI 助手用的是启用的提供商；启用这一个会取消其它的', { style: 'caption', color: C.sub })], { name: '启用', gap: 8, crossAlign: 'center' }),
      Row([Button('保存', { kind: 'primary', icon: 'save' }), Button('测试连接', { icon: 'link' })], { name: '按钮', gap: 8 }),
    ],
  });
  return spec('P12_models', '12 模型配置', [
    Page({
      name: '12_模型配置', active: 'modelConfig', connected: true, tags: L.TAGS, title: '模型配置', subtitle: 'AI 助手用哪个模型；密钥只显示打码后的四位',
      note: '上面是已配置的提供商(API Key 只露后四位)，下面是新增表单。"保存"是主操作，"测试连接"会真的连一次服务商。',
      body: [list, form],
    }),
  ]);
}

module.exports = { history, settings, assistant, modelConfig };
