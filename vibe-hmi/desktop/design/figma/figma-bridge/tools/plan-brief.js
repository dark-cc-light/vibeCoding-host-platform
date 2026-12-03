// 把 bridge.js plan 的输出压缩成摘要,每步一行:
//   构建(返回里有 relinked)→ 帧数、重连、告警;检查(返回里有 misaligned)→ 断链、没对齐、分区坐标;
//   清理 / 排序(返回数组)→ 原样;其余 → 成功与否和前 300 字。
// 用法: node figma-bridge/tools/bridge.js plan <计划.json> --full | node figma-bridge/tools/plan-brief.js
'use strict';

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { buf += d; });
process.stdin.on('end', () => {
  const t0 = Date.now();
  let stepAt = t0;
  for (const line of buf.split(/\r?\n/)) {
    const head = line.match(/^=== \[(\d+)\] (\S+) ===$/);
    if (head) {
      if (stepAt !== t0) process.stdout.write('  (' + ((Date.now() - stepAt) / 1000).toFixed(1) + ' s)\n');
      stepAt = Date.now();
      console.log('\n' + line);
      continue;
    }
    if (!line.trim()) continue;
    const at = line.indexOf('"result":');
    if (at < 0) {
      if (/Deprecation|trace-deprecation/.test(line)) continue;
      console.log('  ' + line.slice(0, 300));
      continue;
    }
    const end = line.indexOf('"resultAnalysis"');
    const ok = (line.match(/"success":(true|false)/) || [])[1];
    let r = null;
    try {
      r = JSON.parse(line.slice(at + 9, end).replace(/,\s*$/, ''));
    } catch (e) {
      console.log('  success=' + ok + ' ' + line.slice(0, 300));
      continue;
    }
    const out = ['success=' + ok];
    if (Array.isArray(r)) out.push(JSON.stringify(r));
    else if (r && r.misaligned) {
      out.push('画板 ' + r.frames + ' · 断链 ' + r.dead.length + ' · 定时 ' + r.motion + ' · 带效果图层 ' + r.shadows + ' · 没对齐 ' + r.misaligned.length + ' · 重叠 ' + r.overlap.length);
      r.misaligned.concat(r.overlap).forEach((x) => out.push('  ! ' + x));
      r.dead.forEach((x) => out.push('  ! 断链 ' + x));
    } else if (r && r.relinked) {
      out.push('帧 ' + Object.keys(r.frames || {}).length + ' · 重连 ' + JSON.stringify(r.relinked));
      const w = r.warnings || [];
      out.push('告警 ' + w.length + (w.length ? ':' + w.slice(0, 6).join(' | ') + (w.length > 6 ? ' …' : '') : ''));
      if (r.flow) out.push('流程 ' + JSON.stringify(r.flow).slice(0, 300));
    } else if (r && r.removed) {
      out.push('删除 ' + JSON.stringify(r.removed) + ' · 分区 ' + JSON.stringify(r.sections));
    } else out.push(JSON.stringify(r).slice(0, 300));
    console.log('  ' + out.join('\n  '));
  }
});
