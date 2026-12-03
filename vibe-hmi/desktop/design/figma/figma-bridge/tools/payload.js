// 把构建器和页面规格拼成一段可提交给 figma_execute 的代码。
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readTokens() {
  return readJson(path.join(ROOT, 'design', 'tokens.json'));
}

/* ---------------- 规格展开:改节点、部件、继承 ---------------- */

// 按 path 在 tree 里找到节点并改它。一条操作可以是:
//   普通字段          合并进节点(如 "text": "---"、"fill": "color/danger")
//   "children": [...] 替换它的全部子节点
//   "add": [...]      在它后面追加子节点(弹窗就是这么盖在页面上的)
//   "remove": true    删掉它
// path 用 " > " 分段(节点名里可能有 "/"),每段按 name 找子节点;没起名字的文本节点按 text 找;也可以写序号。
// 不写 path(或写 "")指这一帧的根。
function applySet(tree, ops, label) {
  (ops || []).forEach((op) => {
    let node = tree;
    let parent = null;
    (op.path ? op.path.split(' > ') : []).forEach((seg) => {
      const list = node.children || [];
      const hit = list.find((c) => c.name === seg || String(list.indexOf(c)) === seg || (c.type === 'text' && c.name == null && c.text === seg));
      if (!hit) throw new Error(label + ': 找不到节点 "' + seg + '"(path: ' + op.path + ')');
      parent = node;
      node = hit;
    });
    if (op.remove) {
      if (!parent) throw new Error(label + ': 不能删根节点');
      parent.children.splice(parent.children.indexOf(node), 1);
      return;
    }
    if (op.add) node.children = (node.children || []).concat(op.add);
    const fields = Object.assign({}, op);
    delete fields.path;
    delete fields.remove;
    delete fields.add;
    Object.assign(node, fields);
  });
}

const partCache = {};
// 侧栏部件:把 "菜单项/<active>" 设成选中样式
function applyActive(part, active) {
  const menu = (part.children || []).find((c) => c.name === '菜单');
  const item = menu && menu.children.find((c) => c.name === '菜单项/' + active);
  if (!item) throw new Error('侧栏部件里没有菜单项 ' + active);
  item.fill = 'color/primary/soft';
  (item.children || []).forEach((c) => {
    if (c.type === 'icon') c.color = 'color/primary';
    else if (c.type === 'text') {
      c.weight = 'bold';
      c.color = 'color/primary';
    }
  });
}

// 节点写 "part": "<名>" 时,用 design/parts/<名>.json 的内容替换它(各页共用的东西,如侧栏):
//   { "name": "侧栏", "part": "sidebar", "active": "参数", "set": [ …改部件内部的节点… ] }
// 节点自己写的字段覆盖部件的同名字段;侧栏的 "active" 指定当前菜单项。
function resolveParts(node) {
  if (Array.isArray(node)) {
    node.forEach(resolveParts);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (node.part) {
    if (!partCache[node.part]) partCache[node.part] = readJson(path.join(ROOT, 'design', 'parts', node.part + '.json'));
    const part = JSON.parse(JSON.stringify(partCache[node.part]));
    const own = Object.assign({}, node);
    delete own.part;
    delete own.set;
    delete own.active;
    if (node.active) applyActive(part, node.active);
    applySet(part, node.set, '部件 ' + node.part);
    Object.assign(part, own);
    Object.keys(node).forEach((k) => delete node[k]);
    Object.assign(node, part);
  }
  (node.children || []).forEach(resolveParts);
}

// 帧可以用 "extends": "<另一帧的名>" 继承那个帧的整棵树,再用 "set" 改节点,
// 状态帧(空、报警……)就不必把正常态的树再抄一遍:
//   { "name": "P01_首页.空", "extends": "P01_首页", "set": [
//       { "path": "主区 > 卡片/P20 > 数值位 > 数值 > 数值/P20", "text": "---" },
//       { "path": "主区 > 状态行 > 刷新提示", "remove": true } ] }
function resolveFrames(spec) {
  const byName = {};
  // 不继承别人的帧先展开部件,这样继承它们的帧可以用 set 改到部件内部
  spec.frames.forEach((frame) => {
    if (!frame.extends) {
      resolveParts(frame);
      byName[frame.name] = frame;
    }
  });
  const frames = spec.frames.map((frame) => {
    if (!frame.extends) return frame;
    const base = byName[frame.extends];
    if (!base) throw new Error(frame.name + ' 要继承的帧不存在(要写在它前面): ' + frame.extends);
    const tree = JSON.parse(JSON.stringify(base));
    Object.assign(tree, frame, { name: frame.name });
    delete tree.extends;
    delete tree.set;
    applySet(tree, frame.set, frame.name);
    byName[frame.name] = tree;
    return tree;
  });
  // 经 add 加进来的节点里可能还有部件
  frames.forEach(resolveParts);
  return Object.assign({}, spec, { frames });
}

function readPage(specPath) {
  return resolveFrames(readJson(path.resolve(process.cwd(), specPath)));
}

function readBuilder() {
  return fs.readFileSync(path.join(ROOT, 'figma-bridge', 'hmi-builder.js'), 'utf8');
}

// pageSpec: 页面规格对象;opts: { theme, section, variables, textStyles }
// 产出是一段函数体:先定义 hmiBuild,再执行并返回结果。
function makePayload(pageSpec, tokens, opts) {
  const full = Object.assign({ theme: 'light', tokens }, opts || {});
  return (
    readBuilder() +
    '\n\nconst __spec = ' + JSON.stringify(pageSpec) + ';\n' +
    'const __opts = ' + JSON.stringify(full) + ';\n' +
    'return await hmiBuild(__spec, __opts);\n'
  );
}

module.exports = { ROOT, readJson, readTokens, readPage, makePayload };
