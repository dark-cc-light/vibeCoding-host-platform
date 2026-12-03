'use strict';
// 上位机设计稿:页面规格的生成器入口。改 pages-*.js,然后重新运行;不要手改 design/pages/*.json。
//   node figma-bridge/tools/gen-pages.js            生成全部
//   node figma-bridge/tools/gen-pages.js P04,P07   只生成这几页
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const all = Object.assign({}, require('./pages-a'), require('./pages-b'), require('./page-gw'), require('./pages-c'), require('./page-studies'));
const wanted = process.argv[2] ? process.argv[2].split(',') : Object.keys(all);
for (const key of wanted) {
  if (!all[key]) {
    console.error('没有这一页: ' + key + '(可用: ' + Object.keys(all).join(', ') + ')');
    process.exit(2);
  }
  const spec = all[key]();
  const file = path.join(ROOT, 'design', 'pages', key + '.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(spec, null, 1));
  console.log(key + ' (' + spec.section + '): ' + spec.frames.map((f) => f.name).join(' | '));
}
