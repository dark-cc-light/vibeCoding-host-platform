// 生成提交给 Figma 的代码文件(out/*.js),内容原样作为 figma_execute 的 code 参数。
// 用法: node figma-bridge/tools/make-payload.js <页面规格.json> <light|dark> [--section 分区名] [--out 输出文件]
//       [--frames "=名|子串|子串"]
//   --frames  只打包名字匹配的帧(规格大的页面分几次推,免得一次超时):
//             多个条件用 | 隔开,不含 = 的是“名字里含有”,以 = 开头的是“名字正好是”。
'use strict';

const fs = require('fs');
const path = require('path');
const { ROOT, readTokens, readPage, makePayload } = require('./payload');

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const positional = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !(i > 0 && all[i - 1].startsWith('--')));
const [specPath, theme] = positional;
if (!specPath || !theme) {
  console.error('用法: node make-payload.js <页面规格.json> <light|dark> [--section 分区名] [--out 输出文件] [--frames "=名|子串"]');
  process.exit(2);
}

const section = arg('section', null);
const spec = readPage(specPath);
const only = arg('frames', null);
if (only) {
  // 继承和部件已经展开,每帧都是完整的,可以单独打包
  const terms = String(only).split('|');
  spec.frames = spec.frames.filter((f) => terms.some((t) => (t.startsWith('=') ? f.name === t.slice(1) : f.name.includes(t))));
  if (!spec.frames.length) {
    console.error('--frames 没有匹配到任何帧: ' + only);
    process.exit(2);
  }
}
const code = makePayload(spec, readTokens(), { theme, section });
const out = arg('out', path.join(ROOT, 'out', path.basename(specPath, '.json') + '_' + theme + '.js'));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, code, 'utf8');
console.log('已生成 ' + out + ' (' + spec.frames.length + ' 帧, ' + code.length + ' 字符)');
