'use strict';
// 页面规格 05–08:状态策略、参数配置、国网配置、报警记录。
const L = require('./lib');
const { C, T, Row, Col, Tag, Button, Select, Input, Segmented, Field, InfoRow, Card, Table, MetricGrid, Page, Dialog } = L;
const { PARAMS, ALARMS } = require('./data');

const spec = (key, section, frames) => ({ page: '页面', section, key, cols: 1, frames });
const levelTag = (level) => Tag(level, level === '严重' ? 'danger' : level === '警告' ? 'warning' : 'default');
const ackTag = (acked) => acked ? Tag('已确认', 'default') : Tag('未确认', 'warning');
// 一行里放几个字段,每个字段占满自己那一格
const fields = (items, gap) => Row(items.map((it) => Col([it], { w: 'fill' })), { name: '一行字段', w: 'fill', gap: gap == null ? 16 : gap });
const three = (a, b, c) => fields([a, b, c]);
const text = (label, value, o = {}) => Field(label, Input(value || o.ph || '', Object.assign({ w: 'fill', placeholder: !value }, o)), { labelW: o.labelW || 84 });
// 标签在控件上面的字段(表单字段多、一行放四个时用)
const stacked = (label, control) => Col([T(label, { style: 'caption', color: C.sub }), control], { name: '字段/' + label, w: 'fill', gap: 2 });
const ph = (value) => Input(value, { w: 'fill', placeholder: true });
const pick = (value) => Select(value, { w: 'fill' });
const choice = (label, value, o = {}) => Field(label, Select(value, Object.assign({ w: 'fill' }, o)), { labelW: o.labelW || 84 });

/* ======== 05 状态策略 ======== */

function statusPolicy() {
  const info = (label, value) => InfoRow(label, value, { labelW: 104 });
  return spec('P05_policy', '05 状态策略', [
    Page({
      name: '05_状态策略', active: 'statusPolicy', connected: true, tags: L.TAGS, title: '状态策略', subtitle: '多久没通讯算离线、对哪些设备生效',
      note: '左边是表单("保存状态策略"是主操作)，右边把策略翻译成四行一目了然的预览。改左边的数字，右边的标签和文字跟着变。两张卡撑满整页，内容从上往下排。',
      body: [Row([
        Card({
          title: '离线判定策略', w: 520, h: 'fill', gap: 20,
          extra: [Button('恢复默认策略', { kind: 'secondary', size: 'sm', icon: 'refresh' }), Button('保存状态策略', { kind: 'primary', size: 'sm', icon: 'save' })],
          children: [
            Field('启用离线判定', L.Switch(true), { labelW: 112 }),
            Field('无通讯超时', Row([Input('10', { w: 110, name: '超时' }), Select('秒', { w: 120, name: '时间单位' })], { name: '超时', gap: 8 }), { labelW: 112 }),
            Field('作用范围', Select('全部设备', { w: 238, name: '作用范围' }), { labelW: 112 }),
            Col([
              info('判定依据', '最后通讯时间超过阈值'),
              info('在线 → 离线', '超过 10 秒无通讯'),
              info('告警 → 离线', '超过 10 秒无通讯'),
              info('离线恢复', '收到有效响应后恢复在线'),
            ], { name: '判定说明', w: 'fill', padding: 12, gap: 12, fill: C.alt, radius: 'radius/sm' }),
          ],
        }),
        Card({
          title: '状态转换预览', tag: Tag('10 秒', 'warning'), h: 'fill', gap: 20,
          children: [
            Table({
              rowH: 48,
              columns: [{ title: '当前状态', w: 104 }, { title: '条件' }, { title: '设备总览显示', w: 124 }],
              rows: [
                [Tag('在线', 'success'), '10 秒 内有通讯', Tag('在线', 'success')],
                [Tag('在线', 'success'), '超过 10 秒无通讯', Tag('离线', 'default')],
                [Tag('告警', 'warning'), '10 秒 内有通讯', Tag('告警', 'warning')],
                [Tag('告警', 'warning'), '超过 10 秒无通讯', Tag('离线', 'default')],
              ],
            }),
            Col([
              T('作用范围：全部设备', { bold: true }),
              T('关掉"启用离线判定"后，设备不再因为没通讯而变成离线；报警的判定不受影响。', { style: 'caption', color: C.sub, w: 360 }),
            ], { name: '说明', w: 'fill', padding: 12, gap: 4, fill: C.alt, radius: 'radius/sm' }),
          ],
        }),
      ], { name: '两栏', w: 'fill', h: 'fill', gap: 16 })],
    }),
  ]);
}

/* ======== 06 参数配置 ======== */

function params() {
  const columns = [
    { title: '参数名', w: 130, mono: true }, { title: '显示名', w: 110 }, { title: '地址', w: 76, mono: true }, { title: '分类', w: 96 },
    { title: '类型', w: 84, mono: true }, { title: '权限', w: 64 }, { title: '单位', w: 84 }, { title: '小数', w: 56, align: 'right' },
    { title: '范围', w: 130 }, { title: '说明' },
  ];
  const sm = (name, kind, icon) => Button(name, { kind, size: 'sm', icon });
  const list = Card({
    title: 'Modbus RTU 参数定义', tag: Tag('已同步', 'success'),
    extra: [
      sm('新增参数', 'secondary', 'plus'), sm('编辑勾选', 'secondary', 'pencil'), sm('删除勾选', 'dangerGhost', 'trash'),
      sm('上移', 'ghost', 'arrowUp'), sm('下移', 'ghost', 'arrowDown'), T('分类筛选', { color: C.sub }), Select('全部', { w: 110, name: '分类筛选' }),
    ],
    children: [Table({ checkbox: true, checked: [0], rowH: 36, columns, rows: PARAMS.slice(0, 6) })],
  });
  const form = Card({
    title: '新增参数', tag: Tag('表单'), gap: 12,
    children: [
      fields([stacked('参数名', ph('如：temperature')), stacked('显示名', ph('如：温度')), stacked('Modbus 地址', ph('0x0000 或 4096')), stacked('参数分类', pick('采样参数'))]),
      fields([stacked('数据类型', pick('uint16')), stacked('访问权限', pick('只读')), stacked('单位', ph('如：℃')), stacked('小数位数', ph('0'))]),
      fields([stacked('最小值', ph('可不填')), stacked('最大值', ph('可不填')), stacked('曲线展示', pick('否')), stacked('说明', ph('可选'))]),
      Row([Button('保存定义', { kind: 'primary', icon: 'save' })], { name: '按钮', gap: 8 }),
    ],
  });
  return spec('P06_params', '06 参数配置', [
    Page({
      name: '06_参数配置', active: 'params', connected: true, tags: L.TAGS, title: '参数配置', subtitle: '变送器1 · Modbus RTU 参数定义',
      note: '上面是参数表(十列，勾一行编辑、勾几行删除，上下移调顺序)，下面是新增表单，一行放四个字段。地址、范围都是设备手册里的真值。',
      actions: [T('设备', { color: C.sub }), Select('变送器1 (slave 1)', { w: 200, name: '当前设备' })],
      body: [list, form],
    }),
  ]);
}

/* ======== 08 报警记录 ======== */

function alarms() {
  const sm = (name, kind, icon) => Button(name, { kind, size: 'sm', icon });
  const normal = Page({
    name: '08_报警记录', active: 'alarms', connected: true, tags: L.TAGS, title: '报警记录', subtitle: '共 128 条 · 2 条未确认',
    note: '工具行左边是四个动作(确认勾选是主操作)，右边是三个筛选。未确认的用警告色标出来，级别用颜色 + 文字。',
    body: [Card({
      title: '报警记录', tag: Tag('2 未确认', 'warning'),
      toolbar: [
        sm('确认勾选', 'primary', 'check'), sm('确认全部未确认', 'secondary'), sm('删除选中', 'dangerGhost', 'trash'), sm('导出报警', 'secondary', 'download'),
        Row([], { name: '撑开', grow: 1, h: 1 }),
        Select('全部设备', { w: 150, placeholder: true, name: '按设备筛选' }), Select('全部级别', { w: 120, placeholder: true, name: '级别' }), L.Checkbox(false, '只看未确认'),
      ],
      children: [Table({
        checkbox: true, rowH: 40,
        columns: [{ title: '时间', w: 190, mono: true }, { title: '内容' }, { title: '设备', w: 170 }, { title: '级别', w: 90 }, { title: '状态', w: 100 }, { title: '确认信息', w: 210 }],
        rows: ALARMS.slice(0, 10).map((a) => [a[0], a[1], a[2], levelTag(a[3]), ackTag(a[4]), a[5]]),
        footer: Row([T('共 128 条', { style: 'caption', color: C.sub }), Row([], { name: '撑开', grow: 1, h: 1 }), L.IconButton('chevronLeft', { h: 32, w: 32 }), T('1 / 11', { style: 'caption', color: C.sub }), L.IconButton('chevronRight', { h: 32, w: 32 })], { name: '分页', w: 'fill', gap: 8, crossAlign: 'center', padding: [8, 0, 0, 0] }),
      })],
    })],
  });
  return spec('P08_alarms', '08 报警记录', [
    normal,
    Page({
      name: '08_报警记录.空', active: 'alarms', connected: true, tags: Object.assign({}, L.TAGS, { alarms: null }), title: '报警记录', subtitle: '还没有报警',
      note: '一条记录都没有：筛选照旧可用，动作都是灰的。',
      body: [Card({ title: '报警记录', tag: Tag('暂无记录'), h: 'fill', toolbar: [sm('确认勾选', 'primary', 'check'), sm('确认全部未确认', 'secondary'), sm('删除选中', 'dangerGhost', 'trash'), sm('导出报警', 'secondary', 'download')].map((b) => Object.assign({}, b, { opacity: 0.45 })), children: [L.Empty('暂无报警记录', { h: 'fill', icon: 'bell' })] })],
    }),
  ]);
}

module.exports = { statusPolicy, params, alarms };
