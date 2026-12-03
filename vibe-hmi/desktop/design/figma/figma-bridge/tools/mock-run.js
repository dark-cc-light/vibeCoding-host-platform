// 在本机用模拟的 Figma 环境跑一遍构建脚本,输出结果和布局问题。
// 可以给多个规格,它们会在同一个模拟文档里依次构建(共用分区时能看出画板排布)。
// 用法: node figma-bridge/tools/mock-run.js <规格1.json> [规格2.json ...] [--theme light,dark] [--section 名]
//       [--no-variables] [--no-noto] [--tree [层数]] [--canvas]
//   --section 名 里的 {浅色}/{深色} 会按主题替换
'use strict';

const { readTokens, readPage, makePayload } = require('./payload');
const { createMock, analyzeFrame, analyzeCanvas, printCanvas, printTree, intrinsic } = require('./mock-figma');

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return fallback;
  const next = process.argv[i + 1];
  return next === undefined || next.startsWith('--') ? true : next;
}

const positional = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !(i > 0 && all[i - 1].startsWith('--')));
if (!positional.length) {
  console.error('用法: node mock-run.js <规格1.json> [规格2.json ...] [--theme light,dark] [--section 名] [--no-variables] [--no-noto] [--tree [层数]] [--canvas]');
  process.exit(2);
}

async function main() {
  const themes = String(arg('theme', 'light')).split(',');
  const sectionName = arg('section', null);
  const tree = arg('tree', false);
  const mock = createMock({ noVariables: !!arg('no-variables', false), noNoto: !!arg('no-noto', false) });
  let errors = 0;
  let warns = 0;

  for (const theme of themes) {
    const section = typeof sectionName === 'string' ? sectionName.replace('{浅色}', theme === 'dark' ? '深色' : '浅色') : sectionName;
    for (const specPath of positional) {
      const spec = readPage(specPath);
      const code = makePayload(spec, readTokens(), { theme, section });
      const run = new Function('figma', 'return (async function () {\n' + code + '\n})();');
      const result = await run(mock.figma);
      console.log('\n======== ' + specPath + '   主题 ' + theme + (section ? '   分区 ' + section : '') + '   代码 ' + code.length + ' 字符 ========');
      console.log('返回: ' + JSON.stringify(result));
      // 标了 scroll 的容器:内容超出是有意的;标了 overflow 的容器:内容放不下是有意的
      (result.scrolls || []).forEach((id) => {
        const n = mock.nodes.get(id);
        if (n) n.scroll = true;
      });
      (result.overflows || []).forEach((id) => {
        const n = mock.nodes.get(id);
        if (n) n.overflow = true;
      });
      Object.keys(result.frames).forEach((name) => {
        let frame = null;
        mock.root.children.forEach((p) => {
          p.children.forEach((c) => {
            if (c.id === result.frames[name]) frame = c;
            if (c.type === 'SECTION') c.children.forEach((s) => { if (s.id === result.frames[name]) frame = s; });
          });
        });
        // 画板自己的高度写的是 hug:按内容量出高度再检查
        const frameH = frame.layoutMode === 'VERTICAL' && frame.primaryAxisSizingMode === 'AUTO' ? intrinsic(frame, 'h') : frame.height;
        frame._h = frameH;
        const issues = analyzeFrame(frame);
        issues.forEach((it) => {
          if (it.level === 'error') errors++;
          else if (it.level === 'warn') warns++;
        });
        console.log('画板 ' + name + ' (' + round(frame.width) + '×' + round(frame.height) + '): ' + issues.filter((it) => it.level !== 'info').length + ' 个布局问题');
        issues.forEach((it) => console.log('  [' + it.level + '] ' + it.path + ' — ' + it.msg));
        if (tree) {
          const out = [];
          printTree(frame, 0, typeof tree === 'number' ? tree : 3, out);
          console.log(out.join('\n'));
        }
      });
      // 带 onClick / onDoubleClick / onLongPress 的节点可点按区域不小于 28×28(桌面端用鼠标;LVGL 触摸屏那套是 44×44)
      (result.taps || []).forEach((id) => {
        const n = mock.nodes.get(id);
        if (!n || n._ow == null) return;
        if (n._ow < 28 - 0.5 || n._oh < 28 - 0.5) {
          errors++;
          console.log('[error] ' + pathOf(n) + ' — 可点按区域小于 28×28: ' + round(n._ow) + '×' + round(n._oh));
        }
      });
    }
  }

  const canvasIssues = analyzeCanvas(mock.root);
  canvasIssues.forEach((it) => {
    if (it.level === 'error') errors++;
    else warns++;
  });
  console.log('\n画布检查: ' + canvasIssues.length + ' 个问题');
  canvasIssues.forEach((it) => console.log('  [' + it.level + '] ' + it.path + ' — ' + it.msg));
  if (arg('canvas', false) || canvasIssues.length) console.log(printCanvas(mock.root));

  console.log('\n汇总: ' + errors + ' 个错误, ' + warns + ' 个提醒;变量 ' + Object.keys(mock.variableStore.byType.COLOR).length + ' 色 + ' + Object.keys(mock.variableStore.byType.FLOAT).length + ' 数值');
  process.exit(errors ? 1 : 0);
}

function round(v) {
  return Math.round(v * 10) / 10;
}

function pathOf(node) {
  const names = [];
  for (let n = node; n && n.type !== 'SECTION' && n.type !== 'PAGE' && n.type !== 'DOCUMENT'; n = n.parent) names.unshift(n.name);
  return names.join(' / ');
}

main().catch((e) => {
  console.error('运行失败: ' + (e && e.stack || e));
  process.exit(1);
});
