// Figma 插件 API 的最小模拟,只覆盖 hmi-builder.js 用到的部分。
// 用途:提交给 Figma 之前,在本机检查构建脚本能否跑通、枚举值是否合法、布局估算是否溢出。
// 文字宽度按字符类别估算,和 Figma 的实际渲染有出入,结论以 Figma 截图为准。
'use strict';

const ENUMS = {
  layoutMode: ['NONE', 'HORIZONTAL', 'VERTICAL'],
  primaryAxisSizingMode: ['FIXED', 'AUTO'],
  counterAxisSizingMode: ['FIXED', 'AUTO'],
  primaryAxisAlignItems: ['MIN', 'MAX', 'CENTER', 'SPACE_BETWEEN'],
  counterAxisAlignItems: ['MIN', 'MAX', 'CENTER', 'BASELINE'],
  layoutSizingHorizontal: ['FIXED', 'HUG', 'FILL'],
  layoutSizingVertical: ['FIXED', 'HUG', 'FILL'],
  strokeAlign: ['INSIDE', 'OUTSIDE', 'CENTER'],
  textAlignHorizontal: ['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED'],
  textAlignVertical: ['TOP', 'CENTER', 'BOTTOM'],
  textAutoResize: ['NONE', 'HEIGHT', 'WIDTH_AND_HEIGHT', 'TRUNCATE'],
};

const BOUND_FIELDS = [
  'fontSize', 'cornerRadius',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'counterAxisSpacing', 'itemSpacing',
];

const DEFAULT_FONTS = [
  { family: 'Noto Sans SC', style: 'Regular' },
  { family: 'Noto Sans SC', style: 'Bold' },
  { family: 'Inter', style: 'Regular' },
  { family: 'Inter', style: 'Bold' },
];

let idCounter = 1;

function enumProp(obj, prop, initial) {
  let value = initial;
  Object.defineProperty(obj, prop, {
    enumerable: true,
    get() { return value; },
    set(v) {
      if (v === null || v === undefined || !ENUMS[prop].includes(v)) {
        throw new Error(prop + ' 取值非法: ' + v);
      }
      value = v;
    },
  });
}

function isBold(style) {
  return /Bold|SemiBold|Medium|Black|Heavy/i.test(style);
}

// 单个字符的宽度估算(相对字号)
function charWidth(ch, fs) {
  const code = ch.codePointAt(0);
  if (ch === ' ') return 0.28 * fs;
  if (ch === '.' || ch === ':' || ch === '-') return 0.3 * fs;
  if (code >= 0x2e80) return 1.0 * fs;  // 汉字及全角标点
  if (ch >= '0' && ch <= '9') return 0.57 * fs;
  if (ch >= 'A' && ch <= 'Z') return 0.66 * fs;
  if (ch >= 'a' && ch <= 'z') return 0.53 * fs;
  return 0.42 * fs;  // 其余符号
}

class MockNode {
  constructor(type) {
    this.type = type;
    this.id = 'n' + idCounter++;
    this.name = type === 'FRAME' ? 'Frame' : type;
    this.parent = null;
    this.children = [];
    this.x = 0;
    this.y = 0;
    this._w = 100;
    this._h = 100;
    this.fills = [];
    this.strokes = [];
    this.strokeWeight = 1;
    this.strokeAlign = 'INSIDE';
    this.cornerRadius = 0;
    this.opacity = 1;
    this.clipsContent = type === 'FRAME';
    this._reactions = [];
    this._pluginData = {};
    this.bound = {};
    this._sizingH = 'FIXED';
    this._sizingV = 'FIXED';
    this._layoutGrow = 0;
    this.paddingTop = 0;
    this.paddingRight = 0;
    this.paddingBottom = 0;
    this.paddingLeft = 0;
    this.itemSpacing = 0;
    enumProp(this, 'layoutMode', 'NONE');
    enumProp(this, 'primaryAxisSizingMode', 'AUTO');
    enumProp(this, 'counterAxisSizingMode', 'AUTO');
    enumProp(this, 'primaryAxisAlignItems', 'MIN');
    enumProp(this, 'counterAxisAlignItems', 'MIN');
    if (type === 'TEXT') {
      this.characters = '';
      this.fontName = { family: 'Inter', style: 'Regular' };
      this.fontSize = 12;
      this.lineHeight = { unit: 'AUTO' };
      enumProp(this, 'textAlignHorizontal', 'LEFT');
      enumProp(this, 'textAlignVertical', 'TOP');
      enumProp(this, 'textAutoResize', 'WIDTH_AND_HEIGHT');
    }
  }

  get inAutoLayout() {
    return !!this.parent && this.parent.layoutMode !== 'NONE';
  }

  get layoutSizingHorizontal() { return this._sizingH; }
  set layoutSizingHorizontal(v) {
    if (!ENUMS.layoutSizingHorizontal.includes(v)) throw new Error('layoutSizingHorizontal 取值非法: ' + v);
    if (!this.inAutoLayout) throw new Error('只有自动布局的子节点才能设置 layoutSizingHorizontal: ' + this.name);
    if (this.type === 'TEXT' && v === 'FILL') this.textAutoResize = 'HEIGHT';
    this._sizingH = v;
  }

  get layoutSizingVertical() { return this._sizingV; }
  set layoutSizingVertical(v) {
    if (!ENUMS.layoutSizingVertical.includes(v)) throw new Error('layoutSizingVertical 取值非法: ' + v);
    if (!this.inAutoLayout) throw new Error('只有自动布局的子节点才能设置 layoutSizingVertical: ' + this.name);
    if (this.type === 'TEXT' && v === 'FILL') this.textAutoResize = 'NONE';
    this._sizingV = v;
  }

  get layoutGrow() { return this._layoutGrow; }
  set layoutGrow(v) {
    if (typeof v !== 'number' || v < 0) throw new Error('layoutGrow 取值非法: ' + v);
    this._layoutGrow = v;
  }

  get width() {
    if (this.type === 'TEXT' && this.textAutoResize === 'WIDTH_AND_HEIGHT') return this.textWidth();
    return this._w;
  }

  get height() {
    if (this.type === 'TEXT' && this.textAutoResize !== 'NONE') return this.textHeight(this.width);
    return this._h;
  }

  textWidth() {
    let w = 0;
    for (const ch of this.characters) w += charWidth(ch, this.fontSize);
    return w * (isBold(this.fontName.style) ? 1.04 : 1);
  }

  lineHeightPx() {
    return this.lineHeight.unit === 'PIXELS' ? this.lineHeight.value : this.fontSize * 1.4;
  }

  textHeight(width) {
    const lines = Math.max(1, Math.ceil((this.textWidth() - 0.01) / Math.max(1, width)));
    return lines * this.lineHeightPx();
  }

  resize(w, h) {
    if (!(w > 0) || !(h > 0)) throw new Error('resize 尺寸必须为正: ' + w + 'x' + h);
    if (this.inAutoLayout) throw new Error('自动布局的子节点不能直接 resize: ' + this.name);
    if (this.type === 'TEXT') {
      if (this.textAutoResize === 'WIDTH_AND_HEIGHT') this.textAutoResize = 'NONE';
      this._w = w;
      this._h = this.textAutoResize === 'HEIGHT' ? this.textHeight(w) : h;
      return;
    }
    this._w = w;
    this._h = h;
    if (this.layoutMode !== 'NONE') {
      this.primaryAxisSizingMode = 'FIXED';
      this.counterAxisSizingMode = 'FIXED';
    }
  }

  resizeWithoutConstraints(w, h) {
    this._w = w;
    this._h = h;
  }

  appendChild(child) {
    if (child.parent) {
      const i = child.parent.children.indexOf(child);
      if (i >= 0) child.parent.children.splice(i, 1);
    }
    this.children.push(child);
    child.parent = this;
    return child;
  }

  setPluginData(key, value) {
    this._pluginData[key] = String(value);
  }

  getPluginData(key) {
    return this._pluginData[key] || '';
  }

  async setPluginDataAsync(key, value) {
    this.setPluginData(key, value);
  }

  // 复制节点(流程图把别的页面上的画板复制过来),子节点也复制,id 换新
  clone() {
    const copy = new MockNode(this.type);
    const state = {};
    Object.keys(this).forEach((k) => { state[k] = this[k]; });
    Object.assign(copy, state);
    copy.id = 'n' + idCounter++;
    copy.parent = null;
    copy.children = [];
    this.children.forEach((c) => copy.appendChild(c.clone()));
    return copy;
  }

  rescale(s) {
    this._w *= s;
    this._h *= s;
    if (this.type === 'TEXT') {
      this.fontSize *= s;
      if (this.lineHeight.unit === 'PIXELS') this.lineHeight = { unit: 'PIXELS', value: this.lineHeight.value * s };
    }
    for (const k of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing', 'strokeWeight', 'cornerRadius']) this[k] *= s;
    this.children.forEach((c) => c.rescale(s));
  }

  insertChild(index, child) {
    if (child.parent) {
      const i = child.parent.children.indexOf(child);
      if (i >= 0) child.parent.children.splice(i, 1);
    }
    if (!(index >= 0 && index <= this.children.length)) throw new Error('insertChild 下标越界: ' + index);
    this.children.splice(index, 0, child);
    child.parent = this;
    return child;
  }

  remove() {
    if (!this.parent) return;
    const i = this.parent.children.indexOf(this);
    if (i >= 0) this.parent.children.splice(i, 1);
    this.parent = null;
  }

  setBoundVariable(field, variable) {
    if (!BOUND_FIELDS.includes(field)) throw new Error('不支持绑定变量的字段: ' + field);
    this.bound[field] = variable.id;
    return [{ type: 'VARIABLE_ALIAS', id: variable.id }];
  }

  async setTextStyleIdAsync(id) {
    const st = allTextStyles.find((s) => s.id === id);
    if (!st) throw new Error('找不到文字样式: ' + id);
    this.fontName = Object.assign({}, st.fontName);
    this.fontSize = st.fontSize;
    this.lineHeight = Object.assign({}, st.lineHeight);
    this.textStyleId = id;
  }
}

let allTextStyles = [];

// Figma 认的缓动类型(插件 API 的 Easing.type)
const EASING_TYPES = ['LINEAR', 'EASE_IN', 'EASE_OUT', 'EASE_IN_AND_OUT', 'EASE_IN_BACK', 'EASE_OUT_BACK', 'EASE_IN_AND_OUT_BACK', 'GENTLE', 'QUICK', 'BOUNCY', 'SLOW'];

// 原型跳转:照 Figma 的规矩检查(桥接插件跑在 dynamic-page 文档访问模式下)
function checkReactions(node, list, allNodes) {
  const topLevel = (n) => {
    let c = n;
    while (c.parent && c.parent.type !== 'PAGE' && c.parent.type !== 'SECTION') c = c.parent;
    return c;
  };
  list.forEach((r, i) => {
    const click = r.trigger && r.trigger.type === 'ON_CLICK';
    const timed = r.trigger && r.trigger.type === 'AFTER_TIMEOUT' && typeof r.trigger.timeout === 'number' && r.trigger.timeout > 0;
    if (!click && !timed) throw new Error('reactions 结构非法: trigger');
    // Figma 对过时的 action 字段抛的是字符串,不是 Error
    if (r.action !== undefined) throw 'Please update the `actions` field instead of the `action` field in order to prevent data loss.';
    (r.actions || []).forEach((a) => {
      if (a.type !== 'NODE' || a.navigation !== 'NAVIGATE') throw new Error('reactions 结构非法: action');
      // 过渡的写法:拼写错了(比如把缓入缓出写成 EASE_IN_OUT)Figma 会拒绝整条跳转
      if (a.transition != null) {
        if (!EASING_TYPES.includes(a.transition.easing.type)) throw new Error('reactions 的缓动类型写错了: ' + a.transition.easing.type);
        if (!['DISSOLVE', 'SMART_ANIMATE'].includes(a.transition.type)) throw new Error('reactions 的过渡类型写错了: ' + a.transition.type);
        if (typeof a.transition.duration !== 'number') throw new Error('reactions 的过渡时长要是秒数');
      }
      const dest = allNodes.get(a.destinationId);
      if (!dest || dest.type !== 'FRAME' || dest === topLevel(node)) {
        throw new Error('Reaction at index ' + i + ' was invalid (destination ' + a.destinationId + ' was rejected — for NAVIGATE actions, destinations must be a different top-level frame on the same page)');
      }
    });
  });
}

function createMock(options) {
  const flags = Object.assign({ noVariables: false, noNoto: false }, options || {});
  idCounter = 1;
  allTextStyles = [];
  const fonts = flags.noNoto ? DEFAULT_FONTS.filter((f) => f.family !== 'Noto Sans SC') : DEFAULT_FONTS;
  const allNodes = new Map();

  const root = { type: 'DOCUMENT', children: [] };
  const firstPage = new MockNode('PAGE');
  firstPage.name = 'Page 1';
  firstPage.loaded = true;
  firstPage.loadAsync = async function () { this.loaded = true; };
  root.children.push(firstPage);

  function track(node) {
    allNodes.set(node.id, node);
    return node;
  }

  const variableStore = { collections: [], byType: { COLOR: [], FLOAT: [] } };
  let varCounter = 1;

  const figma = {
    root,
    currentPage: firstPage,
    createPage() {
      const p = track(new MockNode('PAGE'));
      p.loaded = false;
      p.loadAsync = async function () { this.loaded = true; };
      root.children.push(p);
      return p;
    },
    createSection() {
      const s = track(new MockNode('SECTION'));
      s.name = 'Section';
      // Figma 新建分区默认 496×496
      s._w = 496;
      s._h = 496;
      firstPage.appendChild(s);
      return s;
    },
    createFrame() {
      const f = track(new MockNode('FRAME'));
      firstPage.appendChild(f);
      return f;
    },
    createRectangle() {
      const r = track(new MockNode('RECTANGLE'));
      firstPage.appendChild(r);
      return r;
    },
    createText() {
      const t = track(new MockNode('TEXT'));
      firstPage.appendChild(t);
      return t;
    },
    createNodeFromSvg(svg) {
      const m = /width="(\d+)"[^>]*height="(\d+)"/.exec(svg);
      const f = track(new MockNode('FRAME'));
      f._w = m ? Number(m[1]) : 24;
      f._h = m ? Number(m[2]) : 24;
      f.clipsContent = false;
      firstPage.appendChild(f);
      return f;
    },
    async listAvailableFontsAsync() {
      return fonts.map((f) => ({ fontName: Object.assign({}, f) }));
    },
    async loadFontAsync(font) {
      if (!fonts.some((f) => f.family === font.family && f.style === font.style)) {
        throw new Error('字体不可用: ' + font.family + ' ' + font.style);
      }
    },
    async getLocalTextStylesAsync() {
      return allTextStyles.slice();
    },
    createTextStyle() {
      const st = {
        id: 's' + idCounter++,
        name: 'Style',
        bound: {},
        setBoundVariable(field, variable) {
          if (!BOUND_FIELDS.includes(field)) throw new Error('不支持绑定变量的字段: ' + field);
          this.bound[field] = variable.id;
          return [{ type: 'VARIABLE_ALIAS', id: variable.id }];
        },
      };
      allTextStyles.push(st);
      return st;
    },
    variables: {
      // 插件 API 只有同步的创建方法(2026-11 在 Figma 126 里核实过),所以这里不提供 *Async 版本
      async getLocalVariableCollectionsAsync() {
        return variableStore.collections.slice();
      },
      createVariableCollection(name) {
        if (flags.noVariables) throw new Error('当前计划不允许创建变量');
        const c = { id: 'c' + varCounter++, name, defaultModeId: '1:0' };
        variableStore.collections.push(c);
        return c;
      },
      async getLocalVariablesAsync(type) {
        return variableStore.byType[type].slice();
      },
      createVariable(name, collection, type) {
        if (flags.noVariables) throw new Error('当前计划不允许创建变量');
        const v = {
          id: 'v' + varCounter++,
          name,
          variableCollectionId: collection.id,
          resolvedType: type,
          values: {},
          setValueForMode(modeId, value) { this.values[modeId] = value; },
        };
        variableStore.byType[type].push(v);
        return v;
      },
      setBoundVariableForPaint(paint, field, variable) {
        return Object.assign({}, paint, { boundVariables: { [field]: { type: 'VARIABLE_ALIAS', id: variable.id } } });
      },
    },
  };

  // reactions 与真实环境一致(桥接插件跑在 dynamic-page 文档访问模式下):只读,只能经 setReactionsAsync 写
  Object.defineProperty(MockNode.prototype, 'reactions', {
    get() { return this._reactions || []; },
    set() {
      throw new Error('in set_reactions: Cannot call with documentAccess: dynamic-page. Use node.setReactionsAsync instead.');
    },
    configurable: true,
  });
  MockNode.prototype.setReactionsAsync = async function (list) {
    checkReactions(this, list, allNodes);
    this._reactions = list;
  };

  return { figma, root, variableStore, fonts, nodes: allNodes };
}

/* ---------------- 布局估算 ---------------- */

function round(v) {
  return Math.round(v * 10) / 10;
}

// 某个轴上的填充方式
function effective(node, axis) {
  if (node.type === 'TEXT') {
    if (node.textAutoResize === 'WIDTH_AND_HEIGHT') return 'HUG';
    if (axis === 'h' && node.textAutoResize === 'HEIGHT') return 'HUG';
    const s = axis === 'w' ? node._sizingH : node._sizingV;
    return node.inAutoLayout ? s : 'FIXED';
  }
  if (node.inAutoLayout) {
    const s = axis === 'w' ? node._sizingH : node._sizingV;
    if (s === 'FILL') return 'FILL';
    return node.layoutMode !== 'NONE' && s === 'HUG' ? 'HUG' : 'FIXED';
  }
  if (node.layoutMode !== 'NONE') {
    const isMain = (axis === 'h') === (node.layoutMode === 'VERTICAL');
    const mode = isMain ? node.primaryAxisSizingMode : node.counterAxisSizingMode;
    return mode === 'AUTO' ? 'HUG' : 'FIXED';
  }
  return 'FIXED';
}

// 不填充时,子节点在该轴上占用的尺寸:固定用自身尺寸,自适应用内容尺寸
function naturalSize(c, axis) {
  const mode = effective(c, axis);
  if (c.type === 'TEXT') {
    if (mode === 'HUG') {
      return axis === 'w' ? c.textWidth() : (c.textAutoResize === 'WIDTH_AND_HEIGHT' ? c.lineHeightPx() : c.textHeight(c._w));
    }
    return axis === 'w' ? c._w : c._h;
  }
  if (mode === 'HUG') return intrinsic(c, axis);
  return axis === 'w' ? c._w : c._h;
}

// 自适应(hug)时该轴需要的尺寸;填充的子节点不参与父节点的自适应计算
function intrinsic(node, axis) {
  if (node.type === 'TEXT') return axis === 'w' ? node.textWidth() : node.lineHeightPx();
  if (node.layoutMode === 'NONE') return axis === 'w' ? node._w : node._h;
  const isV = node.layoutMode === 'VERTICAL';
  const mainAxis = isV ? 'h' : 'w';
  const pad = axis === 'w' ? node.paddingLeft + node.paddingRight : node.paddingTop + node.paddingBottom;
  let acc = 0;
  let max = 0;
  node.children.forEach((c, i) => {
    if (effective(c, axis) === 'FILL') return;
    const s = naturalSize(c, axis);
    if (axis === mainAxis) acc += s + (i ? node.itemSpacing : 0);
    else max = Math.max(max, s);
  });
  return (axis === mainAxis ? acc : max) + pad;
}

function pathOf(node) {
  const names = [];
  for (let n = node; n && n.type !== 'PAGE' && n.type !== 'DOCUMENT'; n = n.parent) names.unshift(n.name);
  return names.join(' / ');
}

// 按自动布局规则给每个节点分配位置和尺寸,并记录溢出、换行、触摸目标过小等问题
function layout(node, x, y, w, h, issues) {
  node._x = x;
  node._y = y;
  node._ow = w;
  node._oh = h;
  if (node.type === 'TEXT') {
    const lines = Math.max(1, Math.ceil((node.textWidth() - 0.01) / Math.max(1, w)));
    if (lines > 1) {
      issues.push({ level: 'warn', path: pathOf(node), msg: '文字会换行成 ' + lines + ' 行: "' + node.characters + '"' });
    }
    if (node.textHeight(w) > h + 0.5) {
      issues.push({ level: 'error', path: pathOf(node), msg: '文字放不下: 需要 ' + round(node.textHeight(w)) + 'px 高,只有 ' + round(h) + 'px' });
    }
    return;
  }
  if (node.layoutMode === 'NONE' || !node.children.length) {
    // 不用自动布局的容器(例如把页面、遮罩、弹窗叠在一起的根):子节点按各自的 x/y 和尺寸摆放,照样往下检查。
    // 子节点自己写着 hug 的(比如滚动窗口里放胶囊的“轨道”)按内容算宽度
    if (node.layoutMode === 'NONE') {
      node.children.forEach((c) => {
        layout(c, x + c.x, y + c.y, effective(c, 'w') === 'HUG' ? intrinsic(c, 'w') : c.width,
          effective(c, 'h') === 'HUG' ? intrinsic(c, 'h') : c.height, issues);
      });
    }
    return;
  }
  const isV = node.layoutMode === 'VERTICAL';
  const mainAxis = isV ? 'h' : 'w';
  const padStart = isV ? node.paddingTop : node.paddingLeft;
  const padEnd = isV ? node.paddingBottom : node.paddingRight;
  const padCrossStart = isV ? node.paddingLeft : node.paddingTop;
  const padCrossEnd = isV ? node.paddingRight : node.paddingBottom;
  const contentMain = (isV ? h : w) - padStart - padEnd;
  const contentCross = (isV ? w : h) - padCrossStart - padCrossEnd;

  // 先定宽度(文字换行取决于宽度),再定高度
  const info = node.children.map((c) => {
    const wMode = effective(c, 'w');
    const hMode = effective(c, 'h');
    let w;
    if (wMode === 'FILL') w = isV ? contentCross : c.type === 'TEXT' ? c.textWidth() : 0;
    else w = naturalSize(c, 'w');
    let h;
    if (hMode === 'FILL') h = isV ? 0 : contentCross;
    else if (c.type === 'TEXT') h = hMode === 'FIXED' ? c._h : c.textHeight(w);
    else h = naturalSize(c, 'h');
    return { c, w, h, wMode, hMode };
  });
  info.forEach((it) => {
    it.mainMode = isV ? it.hMode : it.wMode;
    it.main = isV ? it.h : it.w;
  });
  const needMain = info.reduce((acc, it, i) => acc + it.main + (i ? node.itemSpacing : 0), 0);
  const fills = info.filter((it) => it.mainMode === 'FILL');
  const free = contentMain - needMain;
  if (fills.length && free > 0) {
    info.forEach((it) => { if (it.mainMode === 'FILL') it.main += free / fills.length; });
  }
  if (free < -0.5) {
    // 标了 scroll 的容器,内容超出是有意的(可滚动);标了 overflow 的容器,放不下是有意的(演示用)。都只提示不报错
    issues.push({
      level: node.scroll || node.overflow ? 'info' : 'error',
      path: pathOf(node),
      msg: (node.scroll ? '可滚动,内容超出: ' : node.overflow ? '有意放不下: ' : '主轴放不下: ') + round(needMain) + 'px,可用 ' + round(contentMain) + 'px',
    });
  }
  info.forEach((it) => {
    it.crossMode = isV ? it.wMode : it.hMode;
    it.cross = isV ? it.w : it.h;
    if (it.crossMode !== 'FILL' && it.cross > contentCross + 0.5) {
      issues.push({ level: 'error', path: pathOf(it.c), msg: '交叉轴放不下: 尺寸 ' + round(it.cross) + 'px,可用 ' + round(contentCross) + 'px' });
    }
    it.cw = isV ? it.cross : it.main;
    it.ch = isV ? it.main : it.cross;
  });

  let offset = 0;
  let gapExtra = 0;
  if (!fills.length) {
    const align = node.primaryAxisAlignItems;
    if (align === 'CENTER') offset = Math.max(0, free) / 2;
    else if (align === 'MAX') offset = Math.max(0, free);
    else if (align === 'SPACE_BETWEEN' && info.length > 1) gapExtra = Math.max(0, free) / (info.length - 1);
  }
  let cursor = padStart + offset;
  info.forEach((it) => {
    let crossPos = padCrossStart;
    const ca = node.counterAxisAlignItems;
    if (ca === 'CENTER' || ca === 'BASELINE') crossPos += (contentCross - it.cross) / 2;
    else if (ca === 'MAX') crossPos += contentCross - it.cross;
    const cw = it.cw;
    const ch = it.ch;
    if (it.c.type === 'TEXT' && it.hMode !== 'FIXED' && !isV) {
      // 高度自适应的文字:按最终宽度重算行数
      const realH = it.c.textHeight(cw);
      if (realH > ch + 0.5) {
        issues.push({ level: 'error', path: pathOf(it.c), msg: '文字换行后放不下: 需要 ' + round(realH) + 'px 高,只有 ' + round(ch) + 'px' });
      }
    }
    layout(it.c, x + (isV ? crossPos : cursor), y + (isV ? cursor : crossPos), cw, ch, issues);
    cursor += it.main + node.itemSpacing + gapExtra;
  });
}

// 画布层面的检查:同一页里顶层的画板、分区不能互相重叠(分区里子节点坐标相对分区)
function analyzeCanvas(root) {
  const issues = [];
  root.children.forEach((page) => {
    const boxes = page.children
      .filter((n) => n.type === 'FRAME' || n.type === 'SECTION')
      .map((n) => ({ name: page.name + ' / ' + n.name, x: n.x, y: n.y, w: n.width, h: n.height }));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) {
          issues.push({ level: 'error', path: a.name + ' × ' + b.name, msg: '顶层内容重叠' });
        }
      }
    }
    // 分区外的画板压到分区里的画板,也顺带查一下
    page.children.filter((n) => n.type === 'SECTION').forEach((section) => {
      section.children.forEach((kid) => {
        if (kid.x < 0 || kid.y < 0 || kid.x + kid.width > section.width + 0.5 || kid.y + kid.height > section.height + 0.5) {
          issues.push({ level: 'error', path: page.name + ' / ' + section.name + ' / ' + kid.name, msg: '画板超出分区范围' });
        }
      });
    });
  });
  return issues;
}

function printCanvas(root) {
  const out = [];
  root.children.forEach((page) => {
    out.push(page.name + ':');
    page.children.forEach((n) => {
      out.push('  ' + n.type + ' ' + n.name + '  [' + round(n.width) + '×' + round(n.height) + ' @' + round(n.x) + ',' + round(n.y) + ']');
      if (n.type === 'SECTION') {
        n.children.forEach((kid) => out.push('      ' + kid.name + '  [' + round(kid.width) + '×' + round(kid.height) + ' @' + round(kid.x) + ',' + round(kid.y) + ']'));
      }
    });
  });
  return out.join('\n');
}

function analyzeFrame(frame) {
  const issues = [];
  layout(frame, frame.x, frame.y, frame.width, frame.height, issues);
  return issues;
}

function printTree(node, depth, maxDepth, out) {
  const label = node.type === 'TEXT' ? ' "' + node.characters + '"' : '';
  out.push('  '.repeat(depth) + node.name + label + '  [' + round(node._ow) + '×' + round(node._oh) + ' @' + round(node._x) + ',' + round(node._y) + ']');
  if (depth >= maxDepth) return;
  node.children.forEach((c) => printTree(c, depth + 1, maxDepth, out));
}

module.exports = { createMock, analyzeFrame, analyzeCanvas, printCanvas, printTree, MockNode, intrinsic };
