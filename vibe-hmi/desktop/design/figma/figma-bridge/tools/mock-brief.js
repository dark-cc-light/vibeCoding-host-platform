// 把 mock-run.js 的输出压缩成摘要:每行“返回:”只留帧数、跳转和告警,布局问题照原样输出。
// 用法: node figma-bridge/tools/mock-run.js <规格...> | node figma-bridge/tools/mock-brief.js
'use strict';

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { buf += d; });
process.stdin.on('end', () => {
  for (const line of buf.split(/\r?\n/)) {
    const at = line.indexOf('返回: ');
    if (at < 0) {
      if (line.trim()) console.log(line);
      continue;
    }
    try {
      const r = JSON.parse(line.slice(at + 4));
      const flows = r.flow == null ? [] : Array.isArray(r.flow) ? r.flow : [r.flow];
      console.log('返回: 帧 ' + Object.keys(r.frames).length + ' · 跳转 ' + r.links + ' · 重连 ' + JSON.stringify(r.relinked) + ' · 可滚动 ' + r.scrolls.length +
        flows.map((f) => ' · 流程 ' + f.section + ' 缩略图 ' + f.copies + ' 连线 ' + f.edges + (f.missing.length ? ' 缺 ' + f.missing.join(',') : '')).join(''));
      (r.warnings || []).forEach((w) => console.log('  告警 ' + w));
    } catch (e) {
      console.log(line.slice(0, 200));
    }
  }
});
