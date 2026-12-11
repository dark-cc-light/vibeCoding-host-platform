// 趋势区的纯计算（components/trend/trendMath.ts）的单元测试。在 vibe-hmi/desktop 下：npm test
// Node 24 自带"去掉类型标注"，所以能直接引 .ts（会提示一句 MODULE_TYPELESS_PACKAGE_JSON，不影响）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  autoRange,
  cardKey,
  decimalsFor,
  fixedRange,
  formatRange,
  formatValue,
  groupCurves,
  niceStep,
  normalizePoints,
  normalizeUnit,
  panWindow,
  sliceWindow,
  spanLimits,
  trimToHorizon,
  valueNear,
  zoomWindow
} from '../src/renderer/src/components/trend/trendMath.ts'

const curve = (name, unit, level) => ({ name, display: name, unit, decimals: 2, ...(level === undefined ? {} : { sample: level }) })
const samplesOf = (curves) => Object.fromEntries(curves.filter((item) => item.sample !== undefined).map((item) => [item.name, item.sample]))

// 变送器 1 的 8 个采样参数（前 5 条画曲线；三种气体"曲线展示"是"否"，这里当它们也画出来时试一试）
const TRANSMITTER = [
  curve('pressure', 'MPa', 0.407),
  curve('temperature', '℃', 23.6),
  curve('P20', 'Mpa', 0.4),
  curve('midu', 'kg/m3', 31.918),
  curve('PPM20', 'PPM', 486.2),
  curve('H2S', 'ppm', 0),
  curve('SO2', 'ppm', 0),
  curve('CO', 'ppm', 0)
]

test('单位不分大小写', () => {
  assert.equal(normalizeUnit(' Mpa '), 'mpa')
  assert.equal(normalizeUnit('MPa'), 'mpa')
  assert.equal(cardKey(['b', 'a']), cardKey(['a', 'b']))
})

test('分组：先按单位，单位不分大小写，各组和各条曲线都按原来的次序', () => {
  const groups = groupCurves(TRANSMITTER.slice(0, 5), samplesOf(TRANSMITTER))
  assert.deepEqual(groups, [['pressure', 'P20'], ['temperature'], ['midu'], ['PPM20']])
})

test('分组：同一个单位、读数差 5 倍以上的分开', () => {
  // 四路压力、四路温度（多压力传感器设备）：同单位的合在一张
  const multi = [
    curve('p1', 'Mpa', 0.51),
    curve('t1', '℃', 23.6),
    curve('p2', 'Mpa', 0.49),
    curve('t2', '℃', 23.9)
  ]
  assert.deepEqual(groupCurves(multi, samplesOf(multi)), [['p1', 'p2'], ['t1', 't2']])
  // 60 和 0.5 相差 100 多倍：分开；0.5 和 2 拉得进一个量程：合在一张；图的次序还是参数的次序（big 排在最前）
  const apart = [curve('big', 'MPa', 60), curve('small', 'MPa', 0.5), curve('mid', 'MPa', 2)]
  assert.deepEqual(groupCurves(apart, samplesOf(apart)), [['big'], ['small', 'mid']])
})

test('分组：读数是 0 的，有读数很小的一组才并进去', () => {
  // 三种气体的 0 和微水的 486 都是 ppm：各画各的
  assert.deepEqual(groupCurves(TRANSMITTER, samplesOf(TRANSMITTER)), [
    ['pressure', 'P20'],
    ['temperature'],
    ['midu'],
    ['PPM20'],
    ['H2S', 'SO2', 'CO']
  ])
  // 0 的压力和 0.4 的压力放一张没问题
  const zero = [curve('p1', 'MPa', 0.4), curve('p2', 'MPa', 0)]
  assert.deepEqual(groupCurves(zero, samplesOf(zero)), [['p1', 'p2']])
})

test('分组：读数都很小的，比值不看当时的噪声', () => {
  // 三种气体在 0.0x 之间：这一轮 0.048 和 0.005 差了近十倍，不能因此拆开（有微水的 486 在，它们都按 486 的 2% 算）
  const unit = [curve('PPM20', 'PPM', 486.2), curve('H2S', 'ppm', 0.048), curve('SO2', 'ppm', -0.005), curve('CO', 'ppm', 0.012)]
  assert.deepEqual(groupCurves(unit, samplesOf(unit)), [['PPM20'], ['H2S', 'SO2', 'CO']])
  // 换一轮读数（比值反过来了）还是这样
  assert.deepEqual(groupCurves(unit, { PPM20: 486.1, H2S: 0.003, SO2: -0.041, CO: -0.03 }), [['PPM20'], ['H2S', 'SO2', 'CO']])
  // 这一张里没有大读数的：2% 的底也就很小，照样按 5 倍分
  const small = [curve('a', 'ppm', 0.001), curve('b', 'ppm', 0.02)]
  assert.deepEqual(groupCurves(small, samplesOf(small)), [['a'], ['b']])
  // 同一单位的图挨着：两个 MPa 的组排在一起（组里头一条曲线在参数里靠前的在前），不插到别的单位中间去
  const spread = [curve('big', 'MPa', 60), curve('t1', '℃', 23.6), curve('small', 'MPa', 0.5)]
  assert.deepEqual(groupCurves(spread, samplesOf(spread)), [['big'], ['small'], ['t1']])
})

test('分组：还没有读数时只按单位分，读了之后再分一次', () => {
  assert.deepEqual(groupCurves(TRANSMITTER.slice(0, 5), {}), [
    ['pressure', 'P20'],
    ['temperature'],
    ['midu'],
    ['PPM20']
  ])
  const apart = [curve('big', 'MPa', 60), curve('small', 'MPa', 0.5)]
  assert.deepEqual(groupCurves(apart, {}), [['big', 'small']])
  assert.deepEqual(groupCurves(apart, { big: null, small: undefined }), [['big', 'small']])
})

test('分组：读数是 NaN 的（传感器没启动）量程不知道，自己一张、不和别的并在一起', () => {
  // 微水回 NaN、三种气体是 0：微水不并进气体的那一张；气体照旧合在一张
  const ppm = [curve('PPM20', 'PPM', NaN), curve('H2S', 'ppm', 0), curve('SO2', 'ppm', 0), curve('CO', 'ppm', 0)]
  assert.deepEqual(groupCurves(ppm, samplesOf(ppm)), [['PPM20'], ['H2S', 'SO2', 'CO']])
  // 后台发来的就是文字 "NaN"（气体之间相差不到 5 倍，合在一张）
  assert.deepEqual(groupCurves(ppm, { PPM20: 'NaN', H2S: 0.012, SO2: 0.004, CO: 0.015 }), [['PPM20'], ['H2S', 'SO2', 'CO']])
  // 每条都是 NaN：各画各的，按参数的次序
  const all = [curve('PPM20', 'PPM', NaN), curve('H2S', 'ppm', NaN)]
  assert.deepEqual(groupCurves(all, samplesOf(all)), [['PPM20'], ['H2S']])
  // NaN 不算进"读数是 0 的"里面：压力 0.4 和 0 照旧合在一张，NaN 的那路自己一张
  const zero = [curve('p1', 'MPa', 0.4), curve('p2', 'MPa', 0), curve('p3', 'MPa', NaN)]
  assert.deepEqual(groupCurves(zero, samplesOf(zero)), [['p1', 'p2'], ['p3']])
})

test('整刻度：不小于它的最小的 1、2、2.5、5 × 10 的几次方', () => {
  assert.equal(niceStep(0.0049), 0.005)
  assert.equal(niceStep(0.0056), 0.01)
  assert.equal(niceStep(0.25), 0.25)
  assert.equal(niceStep(0.26), 0.5)
  assert.equal(niceStep(7), 10)
  assert.equal(niceStep(1), 1)
  assert.equal(niceStep(0), 1)
})

test('刻度写几位小数', () => {
  assert.equal(decimalsFor(0.0025), 4)
  assert.equal(decimalsFor(0.005), 3)
  assert.equal(decimalsFor(0.01), 2)
  assert.equal(decimalsFor(0.25), 2)
  assert.equal(decimalsFor(2.5), 1)
  assert.equal(decimalsFor(1), 0)
  assert.equal(decimalsFor(10), 0)
})

test('自动量程：上下留 8%、刻度取整（设计稿里压力是 0.395 ～ 0.415）', () => {
  const range = autoRange([0.4, 0.398, 0.411, 0.405], null, false)
  assert.deepEqual(range, { min: 0.395, max: 0.415, interval: 0.005, decimals: 3 })
  assert.equal(formatRange(range), '0.395 ~ 0.415')
  assert.equal(formatRange({ min: 31.9, max: 32.1, interval: 0.05, decimals: 2 }), '31.9 ~ 32.1')
  assert.equal(formatRange({ min: 0, max: 500, interval: 100, decimals: 0 }), '0 ~ 500')
})

test('自动量程：没有数据沿用上一次的；一直是一个数时上下各留 5%', () => {
  const first = autoRange([23.6, 24.1], null, false)
  assert.deepEqual(autoRange([], null, false), null)
  assert.deepEqual(autoRange([NaN], null, false), null)
  assert.deepEqual(autoRange([], first, false), first)
  assert.notEqual(autoRange([], first, false), first)
  const flat = autoRange([20, 20, 20], null, false)
  assert.ok(flat.min < 20 && flat.max > 20 && flat.max - flat.min <= 4)
  assert.deepEqual(autoRange([0, 0], null, false), { min: -1, max: 1, interval: 0.5, decimals: 1 })
})

test('自动量程：带滞回——数据在轴里小幅波动时轴不动，超出立刻放大，缩得太多才收回', () => {
  const first = autoRange([0.4, 0.41], null, false)
  // 小幅波动：不动（返回的是同样的一份）
  assert.deepEqual(autoRange([0.399, 0.408], first, false), first)
  assert.deepEqual(autoRange([0.401, 0.4095], first, false), first)
  // 超出：放大
  const grown = autoRange([0.4, 0.43], first, false)
  assert.ok(grown.max >= 0.43 && grown.max > first.max)
  // 一个跳点出了窗口：收回
  const wide = autoRange([0.4, 5], null, false)
  const back = autoRange([0.4, 0.41], wide, false)
  assert.ok(back.max < wide.max)
  // 在两次取整之间来回也不会一抖一抖：贴着边界的数据反复算，结果是同一份
  const edge = autoRange([0.39, 0.41], null, false)
  assert.deepEqual(autoRange([0.39, 0.41], edge, false), edge)
})

test('自动量程：从 0 开始时下头钉在 0，只看上头', () => {
  const range = autoRange([22.6, 24.1], null, true)
  assert.equal(range.min, 0)
  assert.ok(range.max >= 24.1)
  assert.deepEqual(autoRange([22.8, 23.9], range, true), range)
  assert.ok(autoRange([22.6, 40], range, true).max > range.max)
  // 数据是负的时往下留边
  const negative = autoRange([-3, 2], null, true)
  assert.ok(negative.min <= -3 && negative.max >= 2)
})

test('固定量程：两头照给，中间按整刻度分开；两头相等或反了就不成立', () => {
  // 两种刻度都分得完时取 4 格（0.25）；0～500 四格分不完（125 不是整刻度），五格正好
  assert.deepEqual(fixedRange(0, 1), { min: 0, max: 1, interval: 0.25, decimals: 2 })
  assert.equal(fixedRange(0, 500).interval, 100)
  assert.deepEqual(fixedRange(-1, 1), { min: -1, max: 1, interval: 0.5, decimals: 1 })
  assert.equal(fixedRange(0.4, 0.6).interval, 0.05)
  // 分不完的：不小于四分之一的整刻度，上头那一格不满
  assert.equal(fixedRange(0, 486).interval, 200)
  // 一头留空时由自动量程补上来的那头也是整刻度，照常分
  assert.equal(fixedRange(0, 0.415).interval, 0.2)
  assert.equal(fixedRange(1, 1), null)
  assert.equal(fixedRange(2, 1), null)
  assert.equal(fixedRange(NaN, 1), null)
})

test('读数和量程的文字', () => {
  assert.equal(formatValue(0.407, 4), '0.4070')
  assert.equal(formatValue(23.6, 1), '23.6')
  assert.equal(formatValue(null, 2), '--')
  assert.equal(formatValue(undefined, 2), '--')
  // 设备回的 NaN 也是数据，照实写（后台发来的是文字；曲线点上的那个数写出来一样）。只有没读到才是 --
  // （2026-12-07 用户要求：这种情况不算读取失败。在这之前 NaN 写成 --）
  assert.equal(formatValue(NaN, 2), 'NaN')
  assert.equal(formatValue(Infinity, 2), 'Infinity')
  assert.equal(formatValue(-Infinity, 2), '-Infinity')
  assert.equal(formatValue('NaN', 2), 'NaN')
})

test('自动量程：读数是 NaN / Infinity 的点不看，只有这种点时等于没有数据', () => {
  assert.equal(autoRange([NaN, NaN, Infinity], null, false), null)
  const previous = { min: 0, max: 10, interval: 2.5, decimals: 1 }
  assert.deepEqual(autoRange([NaN], previous, false), previous)
  assert.deepEqual(autoRange([1, NaN, 3, Infinity], null, false), autoRange([1, 3], null, false))
})

test('缩放的范围：最短 max(10 秒, 5 × 采样间隔)，最长档位时长的两倍', () => {
  assert.deepEqual(spanLimits(60, 1), { min: 10_000, max: 120_000 })
  assert.deepEqual(spanLimits(600, 2), { min: 10_000, max: 1_200_000 })
  assert.deepEqual(spanLimits(3600, 10), { min: 50_000, max: 7_200_000 })
  assert.deepEqual(spanLimits(86_400, 240), { min: 1_200_000, max: 172_800_000 })
})

test('缩放：鼠标下的时刻不动，结果夹在范围里，右头不超过最新', () => {
  // 在正中间放大一半
  assert.deepEqual(zoomWindow([0, 60_000], 0.5, 0.5, spanLimits(60, 1), 60_000), [15_000, 45_000])
  // 鼠标在左头：左头不动
  assert.deepEqual(zoomWindow([0, 60_000], 0, 0.5, spanLimits(60, 1), 60_000), [0, 30_000])
  // 鼠标在右头：右头不动
  assert.deepEqual(zoomWindow([0, 60_000], 1, 0.5, spanLimits(60, 1), 60_000), [30_000, 60_000])
  // 放大到头是 10 秒
  assert.deepEqual(zoomWindow([0, 60_000], 0.5, 0.01, spanLimits(60, 1), 60_000), [25_000, 35_000])
  // 缩小到头是两分钟；右头不越过最新（窗口的右头原来就是最新）
  assert.deepEqual(zoomWindow([0, 60_000], 1, 10, spanLimits(60, 1), 60_000), [-60_000, 60_000])
  // 窗口停在更早的地方，缩小时右头也不越过最新（按锚点算出来伸到最新之后了，整段往回挪）
  assert.deepEqual(zoomWindow([0, 20_000], 0.5, 10, spanLimits(60, 1), 60_000), [-60_000, 60_000])
  // 按锚点算出来还在最新之前：只按锚点挪
  assert.deepEqual(zoomWindow([0, 20_000], 0.5, 2, spanLimits(60, 1), 60_000), [-10_000, 30_000])
  // 按锚点挪完伸到最新之后：整段再往回挪，右头是最新
  assert.deepEqual(zoomWindow([40_000, 60_000], 0.5, 2, spanLimits(60, 1), 60_000), [20_000, 60_000])
})

test('平移：整个窗口挪，右头不超过最新', () => {
  assert.deepEqual(panWindow([0, 60_000], -5_000, 60_000), [-5_000, 55_000])
  assert.deepEqual(panWindow([0, 60_000], 9_000, 60_000), [0, 60_000])
  assert.deepEqual(panWindow([-30_000, 30_000], 9_000, 60_000), [-21_000, 39_000])
})

test('窗口里的那一段：两头边界的外面各多带一个点', () => {
  const points = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((time) => [time * 1000, time])
  assert.deepEqual(sliceWindow(points, 2500, 6500), [[2000, 2], [3000, 3], [4000, 4], [5000, 5], [6000, 6], [7000, 7]])
  assert.deepEqual(sliceWindow(points, 3000, 6000), [[2000, 2], [3000, 3], [4000, 4], [5000, 5], [6000, 6], [7000, 7]])
  // 整段都在窗口里：全要
  assert.deepEqual(sliceWindow(points, -5000, 50_000), points)
  // 窗口在数据的前面 / 后面：只带挨着的那个点
  assert.deepEqual(sliceWindow(points, 9500, 20_000), [[9000, 9]])
  assert.deepEqual(sliceWindow(points, -20_000, -500), [[0, 0]])
  // 整段在数据的前面 / 后面：只有挨着的那个点
  assert.deepEqual(sliceWindow(points, -20_000, -1500), [[0, 0]])
  assert.deepEqual(sliceWindow(points, 35_000, 50_000), [[9000, 9]])
  assert.deepEqual(sliceWindow([], 0, 1000), [])
})

test('某一时刻的读数：离它最近的点，差得太多就不算', () => {
  const points = [[1000, 1], [2000, 2], [3000, 3]]
  assert.equal(valueNear(points, 1800, 1500), 2)
  assert.equal(valueNear(points, 2400, 1500), 2)
  assert.equal(valueNear(points, 600, 1500), 1)
  assert.equal(valueNear(points, 5500, 1500), null)
  assert.equal(valueNear(points, 2400, 100), null)
  assert.equal(valueNear([], 1000, 1500), null)
})

test('归一化：按这一段的最小 ～ 最大折成 0 ～ 100；一直是一个数放在 50', () => {
  assert.deepEqual(normalizePoints([[0, 0], [1000, 5], [2000, 10]]), [[0, 0], [1000, 50], [2000, 100]])
  // 折出来的数带着浮点的零头（74.99999999999822）：比的时候取整到 6 位小数
  const rounded = (points) => points.map(([time, value]) => [time, Math.round(value * 1e6) / 1e6])
  assert.deepEqual(rounded(normalizePoints([[0, 31.9], [1000, 32.1], [2000, 32], [3000, 32.05]])), [
    [0, 0],
    [1000, 100],
    [2000, 50],
    [3000, 75]
  ])
  assert.deepEqual(normalizePoints([[0, 7], [1000, 7]]), [[0, 50], [1000, 50]])
  assert.deepEqual(normalizePoints([]), [])
  // 读数是 NaN 的点折不了：还是断开，也不拿来定最小 ～ 最大（0 和 10 照常折成 0 和 100）
  assert.deepEqual(normalizePoints([[0, 0], [1000, NaN], [2000, 10]]), [[0, 0], [1000, NaN], [2000, 100]])
  assert.ok(normalizePoints([[0, NaN], [1000, Infinity]]).every(([, value]) => Number.isNaN(value)))
})

test('只要某一刻以后的点，更早的留一个', () => {
  const points = [0, 1, 2, 3, 4, 5].map((time) => [time * 1000, time])
  const trimmed = trimToHorizon(points, 3500)
  assert.deepEqual(trimmed, [[3000, 3], [4000, 4], [5000, 5]])
  assert.equal(trimmed.length, 3)
  assert.equal(points.length, 6)
  // 本来就都在范围里：还是原来那个数组
  assert.equal(trimToHorizon(points, -1), points)
  assert.equal(trimToHorizon([], 0).length, 0)
})
