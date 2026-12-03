'use strict';
// 一键把设计稿推进 Figma 并截图。桥接服务(24_LVGL 的 bridge.js serve)要先起着。
//   node figma-bridge/tools/build.js pages [P01,P04 …]   生成本地代码 → 推到"上位机"文件 → 分区排整齐 → 记下每帧的 id
//   node figma-bridge/tools/build.js shots [画板名,…]      按 out/frames.json 把每一帧导出成 out/shots/frames/<主题>/<画板名>.png
//   node figma-bridge/tools/build.js sheets               把截图拼成浅色 | 深色的拼图(out/shots/sheet_NN.png),方便整体看
//   node figma-bridge/tools/build.js run <脚本.js>        在"上位机"文件里跑一段代码(检查、临时整理用),打印返回值
// 每一步都显式写着 fileKey,代码开头还核对了文件名:桥接插件可能同时连着几个文件,"活动文件"会被别的标签页改掉
// (2026-12-02 两边都出过事:我把设备总览推进过 LVGL 文件,LVGL 那边的会话把参数页推进过这个文件)。
// 24_LVGL 的 bridge.js 现在给每一步 figma_execute 加了"不是 LVGL 就中止"的核对,所以这里的步骤都写 anyFile: true,
// 换成这边自己的核对(GUARD)。
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ROOT, readTokens, readPage, makePayload } = require('./payload');

const BRIDGE = 'D:/04_AI_worksapce/24_LVGL/figma-bridge/tools/bridge.js';
const FILE_KEY = 'NeDkc5cAgzkHcsCOYbqgAv'; // Figma 文件"上位机"
const FILE_NAME = '上位机';
const GUARD = "if (figma.root.name !== '" + FILE_NAME + "') throw new Error('目标文件不对,中止: ' + figma.root.name + '(这一步只许跑在「" + FILE_NAME + "」里)');\n";
const THEMES = { light: '浅色', dark: '深色' };
const OUT = path.join(ROOT, 'out');
const command = process.argv[2];
const only = (process.argv[3] || '').split(',').filter(Boolean);

function runBridge(args, opts) {
  return execFileSync('node', [BRIDGE].concat(args), Object.assign({ cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, opts || {}));
}

// 跑一个计划。bridge.js 的 plan 只在工具层面报错时才停;工具自己返回的 "success": false 它会继续往下跑,
// 所以这里把输出扫一遍,把失败的步骤列出来
function runPlan(planFile) {
  let out = '';
  try {
    out = runBridge(['plan', planFile, '--full']);
  } catch (e) {
    out = String((e && e.stdout) || '') + '\n' + String((e && e.stderr) || '');
  }
  const failures = [];
  let current = null;
  for (const line of out.split('\n')) {
    const m = /^=== \[(\d+)\] (\S+) ===/.exec(line);
    if (m) current = { step: Number(m[1]), tool: m[2] };
    else if (current && /"success":false|\[工具报错\]|调用失败/.test(line)) failures.push('第 ' + current.step + ' 步 ' + current.tool + ': ' + line.slice(0, 400));
  }
  return { out, failures };
}

// 在"上位机"文件里跑一段代码,返回它的返回值(出错就抛)
function execOne(code, timeoutMs, name) {
  const file = path.join(OUT, 'plans', (name || 'one') + '.js');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, GUARD + code, 'utf8');
  const plan = path.join(OUT, 'plans', (name || 'one') + '.json');
  fs.writeFileSync(plan, JSON.stringify([{ tool: 'figma_execute', args: { code: '@' + path.relative(ROOT, file).replace(/\\/g, '/'), timeout: timeoutMs || 120000, fileKey: FILE_KEY }, anyFile: true, timeoutMs: (timeoutMs || 120000) + 20000 }], null, 1), 'utf8');
  const text = runBridge(['plan', path.relative(ROOT, plan).replace(/\\/g, '/'), '--full']);
  const m = /\{"_mcp":.*\}/.exec(text);
  if (!m) throw new Error('没有返回: ' + text.slice(0, 300));
  const res = JSON.parse(m[0]);
  if (res.success === false || res.error) throw new Error(String(res.error || '工具报错').slice(0, 400));
  return res.result;
}

function pageKeys() {
  return fs.readdirSync(path.join(ROOT, 'design', 'pages')).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', ''));
}

function payloadPath(key, theme) {
  return path.join('out', key + '_' + theme + '.js');
}

// 整理分区:每页"浅色 | 深色"并排,按页码往下排;顺手删掉空白的 Page 1;最后列出每帧的 id
const TIDY_CODE = `
const GAP = 80;
const pageNames = ['页面', '组件与样式'];
const pages = figma.root.children.filter((p) => p.type === 'PAGE' && pageNames.indexOf(p.name) >= 0);
const rows = [];
const frames = {};
for (const pg of pages) {
  if (!pg.loaded) await pg.loadAsync();
  const secs = pg.children.filter((n) => n.type === 'SECTION');
  const order = [];
  for (const s of secs) { const base = s.name.replace(/ · (浅色|深色)$/, ''); if (!order.includes(base)) order.push(base); }
  order.sort();
  let y = 0;
  for (const base of order) {
    const light = secs.find((s) => s.name === base + ' · 浅色');
    const dark = secs.find((s) => s.name === base + ' · 深色');
    if (light) { light.x = 0; light.y = y; }
    if (dark) { dark.x = (light ? light.width : 0) + GAP; dark.y = y; }
    const h = Math.max(light ? light.height : 0, dark ? dark.height : 0);
    rows.push(pg.name + ' / ' + base + ' y=' + y + ' h=' + Math.round(h) + (light ? '' : ' (没有浅色)') + (dark ? '' : ' (没有深色)'));
    y += h + GAP;
  }
  for (const s of secs) {
    const theme = / · 深色$/.test(s.name) ? 'dark' : 'light';
    for (const f of s.children) if (f.type === 'FRAME') frames[theme + '|' + f.name] = f.id;
  }
}
// 空白的 Page 1 删掉;当前页不能删,所以先切到"页面"再删(删不掉也不算失败)
const notes = [];
try {
  const blank = figma.root.children.find((p) => p.name === 'Page 1' && p.children.length === 0);
  if (blank) { if (figma.currentPage === blank) await figma.setCurrentPageAsync(pages[0]); blank.remove(); notes.push('删掉了空白的 Page 1'); }
} catch (e) { notes.push('Page 1 没删掉: ' + ((e && e.message) || String(e))); }
return { rows, frames, notes, pages: figma.root.children.map((p) => p.name) };
`;

// 这套设计里应有的全部画板名(用来发现别的项目推进来的画板)
function expectedNames() {
  const names = [];
  for (const key of pageKeys()) readPage(path.join(ROOT, 'design', 'pages', key + '.json')).frames.forEach((f) => names.push(f.name));
  return names;
}

function buildPages() {
  execFileSync('node', [path.join(__dirname, 'gen-pages.js')], { cwd: ROOT, encoding: 'utf8' });
  const tokens = readTokens();
  const steps = [];
  for (const key of pageKeys()) {
    if (only.length && !only.includes(key)) continue;
    const spec = readPage(path.join(ROOT, 'design', 'pages', key + '.json'));
    for (const theme of Object.keys(THEMES)) {
      const file = path.join(OUT, key + '_' + theme + '.js');
      fs.writeFileSync(file, GUARD + makePayload(spec, tokens, { theme, section: spec.section + ' · ' + THEMES[theme] }), 'utf8');
      steps.push({ tool: 'figma_execute', args: { code: '@' + payloadPath(key, theme), timeout: 240000, fileKey: FILE_KEY }, anyFile: true, timeoutMs: 260000 });
    }
  }
  const plan = path.join(OUT, 'plans', 'build_pages.json');
  fs.mkdirSync(path.dirname(plan), { recursive: true });
  fs.writeFileSync(plan, JSON.stringify(steps, null, 1), 'utf8');
  console.log('推送 ' + steps.length + ' 步(' + steps.length / 2 + ' 页 × 浅色、深色)…');
  const { failures } = runPlan(path.relative(ROOT, plan).replace(/\\/g, '/'));
  failures.forEach((f) => console.log(f));
  tidy();
  if (failures.length) process.exit(1);
}

// 整理分区并取回每帧的 id;顺便报出不属于这套设计的画板
function tidy() {
  const result = execOne(TIDY_CODE, 120000, 'tidy');
  const known = new Set(expectedNames());
  const foreign = Object.keys(result.frames).filter((k) => !known.has(k.split('|')[1]));
  fs.writeFileSync(path.join(OUT, 'frames.json'), JSON.stringify(result.frames, null, 1), 'utf8');
  console.log('分区排好了:');
  result.rows.forEach((r) => console.log('  ' + r));
  (result.notes || []).forEach((n) => console.log('  ' + n));
  console.log('Figma 里的页: ' + result.pages.join(' / ') + ';共 ' + Object.keys(result.frames).length + ' 帧');
  if (foreign.length) console.log('!! 不是这套设计的画板(别的项目推进来的,要删掉): ' + foreign.join(', '));
}

// 截图不用 figma_capture_screenshot:它没有 fileKey 参数,会发到"活动文件"的插件通道上——用户同时开着别的文件时
// 就报"连不上 Figma"或超时(2026-12-02 开着 LVGL 文件时这样)。改成 figma_execute 里 exportAsync,走的是锁定的目标文件。
const EXPORT_CODE = `
const node = await figma.getNodeByIdAsync('__ID__');
if (!node) throw new Error('找不到节点 __ID__');
const bytes = await node.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: 1 } });
return figma.base64Encode(bytes);
`;

function exportFrame(id) {
  const b64 = execOne(EXPORT_CODE.split('__ID__').join(id), 120000, 'export');
  if (typeof b64 !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(b64.slice(0, 64))) throw new Error('导出失败: 返回的不是图片数据');
  return Buffer.from(b64, 'base64');
}

function buildShots() {
  const frames = JSON.parse(fs.readFileSync(path.join(OUT, 'frames.json'), 'utf8'));
  // 可以只截几帧:写画板名(不含主题),两种主题都截
  const wanted = (process.argv[3] || '').split(',').filter(Boolean);
  const keys = Object.keys(frames).filter((k) => !wanted.length || wanted.includes(k.split('|')[1]));
  const missing = [];
  console.log('截图 ' + keys.length + ' 帧…');
  keys.forEach((k, i) => {
    const [theme, name] = k.split('|');
    const file = path.join(OUT, 'shots', 'frames', theme, name + '.png');
    let png = null;
    for (let attempt = 1; attempt <= 2 && !png; attempt++) {
      try {
        png = exportFrame(frames[k]);
      } catch (e) {
        console.log('  [' + (i + 1) + '/' + keys.length + '] ' + k + ' 第 ' + attempt + ' 次失败: ' + String(e && e.message ? e.message : e).slice(0, 200));
      }
    }
    if (!png) {
      missing.push(k);
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, png);
    process.stdout.write('  [' + (i + 1) + '/' + keys.length + '] ' + theme + ' / ' + name + '\n');
  });
  if (missing.length) {
    console.log('缺截图: ' + missing.join(', '));
    process.exit(1);
  }
  console.log('全部存到 out/shots/frames/<主题>/');
}

function buildSheets() {
  const python = 'python';
  execFileSync(python, [path.join(__dirname, 'sheets.py')], { cwd: ROOT, stdio: 'inherit' });
}

if (command === 'pages') buildPages();
else if (command === 'tidy') tidy();
else if (command === 'shots') buildShots();
else if (command === 'sheets') buildSheets();
else if (command === 'run') {
  try {
    console.log(JSON.stringify(execOne(fs.readFileSync(path.resolve(process.cwd(), process.argv[3]), 'utf8'), 120000, 'run'), null, 1));
  } catch (e) {
    console.log(String(e && e.message ? e.message : e));
    process.exit(1);
  }
} else {
  console.error('用法: node figma-bridge/tools/build.js pages [P01,…] | tidy | shots [画板名,…] | sheets | run <脚本.js>');
  process.exit(2);
}
