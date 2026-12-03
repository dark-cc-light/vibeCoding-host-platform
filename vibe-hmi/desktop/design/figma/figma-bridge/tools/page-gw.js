'use strict';
// 页面规格 07:国网配置(从 pages-b.js 里拿出来单独放,改布局方便)。
const L = require('./lib');
const { C, T, Row, Col, Tag, Button, Select, Field, InfoRow, Card, MetricGrid, Page, Dialog } = L;

const spec = (key, section, frames) => ({ page: '页面', section, key, cols: 1, frames });
const fields = (items) => Row(items.map((it) => Col([it], { w: 'fill' })), { name: '一行字段', w: 'fill', gap: 24 });
const text = (label, value, o = {}) => Field(label, L.Input(value || o.ph || '', Object.assign({ w: 'fill', placeholder: !value }, o)), { labelW: o.labelW || 84 });
const choice = (label, value, o = {}) => Field(label, Select(value, Object.assign({ w: 'fill' }, o)), { labelW: o.labelW || 84 });
const full = (item) => Row([Col([item], { w: 'fill' })], { name: '一行字段', w: 'fill' });

function gwConfig() {
  const gwExtra = (updated) => [
    T('更新：' + updated, { style: 'caption', color: C.sub }),
    Button('读取', { kind: 'secondary', size: 'sm', icon: 'download' }),
    Button('写入', { kind: 'primary', size: 'sm', icon: 'arrowUp' }),
  ];
  const liveExtra = () => [Button('读取', { kind: 'secondary', size: 'sm', icon: 'download' }), Button('停止采集', { kind: 'dangerGhost', size: 'sm', icon: 'pause' })];
  const liveTag = Tag('采集中 · 14:32:05', 'primary');
  const sensor = (name, ok) => Row([L.Icon(ok ? 'circleCheck' : 'circleX', 16, ok ? C.success : C.danger), T(name, { grow: 1 }), Tag(ok ? '正常' : '异常', ok ? 'success' : 'danger')], { name: '传感器/' + name, w: 'fill', h: 40, padding: [0, 12], gap: 8, crossAlign: 'center', fill: C.alt, radius: 'radius/sm' });
  const NAMES = ['泄漏', '液化', '闭锁2接线', '闭锁1接线', '报警接线', '闭锁2动作', '闭锁1动作', '报警动作', '超压报警'];
  const BAD = ['报警接线', '报警动作'];
  const cells = NAMES.map((n) => sensor(n, !BAD.includes(n)));
  const summary = Row([L.Icon('alert', 16, C.danger), T('9 个节点里 2 个异常', { bold: true, color: C.danger, grow: 1 }), Tag('报警接线、报警动作', 'danger')], { name: '传感器/汇总', w: 'fill', h: 40, padding: [0, 12], gap: 8, crossAlign: 'center', fill: C.dangerSoft, radius: 'radius/sm' });
  const sensorGrid = () => Col([0, 2, 4, 6, 8].map((i) => Row(cells.slice(i, i + 2), { name: '传感器一行', w: 'fill', gap: 8 })).concat([summary]), { name: '传感器状态', w: 'fill', gap: 8 });
  const base = {
    active: 'gwConfig', connected: true, tags: L.TAGS, title: '国网配置', subtitle: '变送器1 · 国网协议的参数、信息和实时数据',
    actions: [T('设备', { color: C.sub }), Select('变送器1 (slave 1)', { w: 200, name: '国网配置的设备' })],
  };
  const body = Row([
    Col([
      Card({
        title: '表计通信标识', w: 520, tag: Tag('已同步', 'success'), extra: gwExtra('14:30:12'),
        children: [
          fields([text('通信地址', '1', { labelW: 72 }), choice('波特率', '9600', { labelW: 72 })]),
          fields([choice('奇偶校验位', '无校验', { labelW: 72 }), text('日期时间', '2026-12-02 14:30', { labelW: 72 })]),
        ],
      }),
      Card({
        title: '设备基本信息标识', w: 520, tag: Tag('已同步', 'success'), extra: gwExtra('14:30:15'),
        children: [
          fields([text('设备型号', 'R1.5G 1.1.52601'), text('厂商代码', 'C1C4')]),
          fields([choice('版本标签', 'a'), choice('版本号', '01')]),
          fields([text('产品序列号', '600001'), text('传感器类型', '', { ph: '读取后显示', readonly: true })]),
          full(text('表计 ID（H）', 'C1C4 0A01 0600001', { readonly: true, mono: true, labelW: 96 })),
          full(text('表计 ID（D）', '00000-a-01-0600001', { readonly: true, mono: true, labelW: 96 })),
        ],
      }),
      Card({
        title: '阈值设置', w: 520, tag: Tag('已同步', 'success'), extra: gwExtra('14:30:18'),
        children: [
          fields([text('报警节点阈值', '0.3500', { labelW: 96 }), text('闭锁1阈值', '0.3000', { labelW: 96 })]),
          fields([text('闭锁2阈值', '', { ph: '闭锁2阈值', labelW: 96 }), text('超压节点阈值', '0.5000', { labelW: 96 })]),
        ],
      }),
    ], { name: '左栏', w: 520, gap: 16 }),
    Col([
      Card({ title: '传感器状态', tag: liveTag, extra: liveExtra(), children: [sensorGrid()] }),
      Card({
        title: '实时数据', tag: liveTag, extra: liveExtra(),
        children: [MetricGrid([
          L.Metric({ label: '密度值', value: '0.4000', unit: 'MPa', state: 'ok', at: '14:32:05' }),
          L.Metric({ label: '温度值', value: '23.60', unit: '℃', state: 'ok', at: '14:32:05' }),
          L.Metric({ label: '相对压力', value: '0.4070', unit: 'MPa', state: 'ok', at: '14:32:05' }),
          L.Metric({ label: '微水', value: '486.20', unit: 'ppm', state: 'ok', at: '14:32:05' }),
        ], 2)],
      }),
    ], { name: '右栏', w: 'fill', gap: 16 }),
  ], { name: '两栏', w: 'fill', gap: 16, crossAlign: 'start' });
  const normal = Page(Object.assign({}, base, { name: '07_国网配置', note: '左边三张是要写进设备的表(通信标识、基本信息、阈值)，右边两张是设备报上来的实时数据(九个传感器节点和一条汇总、四个读数)，可以自动采集。每张卡右上角"读取"次要、"写入"主操作。', body: [body] }));
  // 报文流水:一个参数一块,请求一行(蓝标签)、响应一行(绿标签)。HEX 占满剩下的宽度,放不下就折行,不会被截断
  const GW_TRAFFIC = [
    ['通信地址', '68 01 01 00 00 00 00 01 68 1E 5B 16', '68 01 01 00 00 00 00 0E 68 08 01 02 00 00 00 00 01 00 00 9B 5A 16'],
    ['波特率', '68 01 01 00 00 00 00 02 68 1E 5C 16', '68 01 01 00 00 00 00 0E 68 08 01 02 00 01 00 00 02 00 00 6C 7F 16'],
    ['奇偶校验位', '68 01 01 00 00 00 00 03 68 1E 5D 16', '68 01 01 00 00 00 00 0E 68 08 01 02 00 02 00 00 00 00 00 4A 9A 16'],
    ['日期时间', '68 01 01 00 00 00 00 04 68 1E 5E 16', '68 01 01 00 00 00 00 12 68 08 01 02 00 03 00 00 26 12 02 0A 00 00 00 CS 16'],
  ];
  const msgRow = (kind, hex) => {
    const k = kind === '请求' ? L.TONE.primary : L.TONE.success;
    return Row([
      Row([T(kind, { style: 'caption', bold: true, color: k.color })], { name: '方向', w: 40, h: 22, align: 'center', crossAlign: 'center', radius: 'radius/sm', fill: k.soft }),
      T(hex, { style: 'caption', mono: true, grow: 1, name: '报文' }),
    ], { name: kind, w: 'fill', gap: 10, crossAlign: 'center' });
  };
  const traffic = Col([
    Row([T('报文流水', { bold: true }), T('HEX，可选中复制', { style: 'caption', color: C.sub })], { name: '标题', w: 'fill', align: 'spaceBetween', crossAlign: 'center' }),
    Col(GW_TRAFFIC.map(([name, req, res]) => Col([
      T(name, { style: 'caption', bold: true, name: '参数' }),
      msgRow('请求', req), msgRow('响应', res),
    ], { name: '流水/' + name, w: 'fill', gap: 4 })), { name: '流水', w: 'fill', padding: 12, gap: 12, fill: C.alt, radius: 'radius/sm' }),
  ], { name: '报文流水', w: 'fill', gap: 8 });
  const resultDialog = Dialog({
    title: '读取成功', icon: 'circleCheck', tone: 'success', w: 680,
    body: [
      T('已从设备（从机地址 1）读取国网协议参数。'),
      // 解析出来的值排成两列,四行并成两行
      Row([
        Col([InfoRow('通信地址', '1', { labelW: 84 }), InfoRow('奇偶校验位', '无校验', { labelW: 84 })], { name: '左列', w: 'fill', gap: 6 }),
        Col([InfoRow('波特率', '9600', { labelW: 84 }), InfoRow('日期时间', '2026-12-02 10:00:00', { labelW: 84 })], { name: '右列', w: 'fill', gap: 6 }),
      ], { name: '解析结果', w: 'fill', gap: 24 }),
      traffic,
    ],
    buttons: [Button('知道了', { kind: 'primary' })],
  });
  return spec('P07_gw', '07 国网配置', [
    normal,
    Object.assign({}, normal, {
      name: '07_国网配置.读取成功', note: '读、写的结果都弹这种框(在主区里居中)：一句话结论 + 解析出来的值(两列) + 报文流水(一个参数一块，请求蓝、响应绿，放不下折行；现场排错时能原样抄下来) + 右下角的"知道了"。',
      children: [normal.children[0]].concat(resultDialog),
    }),
  ]);
}

module.exports = { gwConfig };
