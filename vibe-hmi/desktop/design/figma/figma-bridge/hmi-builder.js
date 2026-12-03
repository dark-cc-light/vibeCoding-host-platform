// HMI 设计稿构建器 —— 在 Figma 插件环境内运行(经 figma-console-mcp 的 figma_execute)。
// 复制自 24_LVGL 项目的 figma-bridge/hmi-builder.js(2026-12-02),只多了一种节点类型 svg。
//
// 本文件只定义函数 hmiBuild(spec, opts),不自行执行;
// tools/payload.js 会把它与 "return await hmiBuild(<spec>, <opts>);" 拼成一段代码再提交。
// 只依赖 Figma 插件全局对象 figma,不使用任何外部模块。
//
// spec  = 页面规格:页面名 + 若干画板(800×480)的节点树;cols 是画板的列数
// opts  = { theme: 'light'|'dark', tokens: 令牌表, section: 分区名,
//           variables: 是否建变量, textStyles: 是否建文字样式 }
// 帧顶层的 after: { delay: 秒, target: 目标画板名, motion: 'smart'|'dissolve', duration: 秒 }
//   表示这一帧停留 delay 秒后自动跳走(不写 motion 为瞬间切换),两个画板互相 after 就是循环动效。
//
// 指定了 section 时,画板放进同名分区,分区里的全部画板按 cols 列排成网格
// (几个规格可以共用一个分区);新分区排在页面已有内容下面。
//
// 节点规格(未列出的字段可省略):
//   frame(默认): name, layout(vertical|horizontal|none), w/h(数字|'fill'|'hug'), grow,
//                padding(数字|令牌|[上下,左右]|[上,右,下,左]), gap,
//                align(start|center|end|spaceBetween),
//                crossAlign(start|center|end|stretch|baseline),
//                fill, stroke, strokeWeight, strokeSides(如 'bottom'), radius,
//                opacity, clip, onClick(目标画板名,或 { target, transition: 'smart' }),
//                onDoubleClick / onLongPress(同 onClick 的写法,或 true 表示只有手势、原型不连线), children
//   scroll   : 写在容器上(目前只给本地预演看):内容比容器高是有意的,Figma 里靠固定高度 + 裁切,对应 LVGL 的可滚动
//   overflow : 写在容器上(只给本地预演看):内容比容器宽/高是有意的,比如演示“一行放不下”的对照帧
//   text       : text, style(字号令牌), weight(覆盖字重), color, align, valign, w/h, grow, mono(用 tokens.font.mono 的等宽字体)
//   rect       : w, h, fill, radius
//   icon       : svg(24×24 视图盒内的路径标记), size, color
//   svg        : svg(整段标记), w, h, viewBox(默认 0 0 w h), stroke, strokeWeight, fill —— 任意大小的矢量图,画折线图用
// 颜色可写令牌('color/bg')、十六进制('#FFFFFF'),或按主题取值的 { light: '#…', dark: '#…' };数值可写令牌('space/md')或数字。

async function hmiBuild(spec, opts) {
  var warnings = [];
  var theme = opts.theme || 'light';
  var tokens = opts.tokens;
  var colors = tokens.color[theme];
  if (!colors) {
    throw new Error('未知主题: ' + theme);
  }

  var pendingLinks = [];  // { node, target, smart }:画板建好后统一连原型跳转
  var tapIds = [];  // 带 onClick / onDoubleClick 的节点,供外部检查触摸目标大小
  var doubleTapIds = [];  // 带 onDoubleClick 的节点
  var longPressIds = [];  // 带 onLongPress 的节点
  var scrollIds = [];  // 标了 scroll 的可滚动容器(内容超出是有意的)
  var overflowIds = [];  // 标了 overflow 的容器(内容放不下是有意的,比如演示“放不下”的对照帧)
  var vars = { color: {}, number: {} };  // 令牌名 -> Figma 变量;建不了变量时保持为空

  // Figma 的 API 校验有时抛的是字符串而不是 Error
  function errText(e) {
    return (e && e.message) || String(e);
  }
  // onClick 的取值:目标画板名,或 { target, transition: 'smart' };没有目标就不连原型
  function queueLink(node, ref) {
    var target = typeof ref === 'string' ? ref : ref && ref.target;
    if (!target) return;
    pendingLinks.push({ node: node, target: target, smart: !!(ref && ref.transition === 'smart') });
  }

  /* ---------------- 令牌解析 ---------------- */

  function isToken(ref) {
    return typeof ref === 'string' && ref.indexOf('/') >= 0;
  }
  function tokenGroup(ref) {
    return ref.slice(0, ref.indexOf('/'));
  }
  function tokenKey(ref) {
    return ref.slice(ref.indexOf('/') + 1);
  }
  function hexToRgb(hex) {
    var h = String(hex).replace('#', '');
    if (h.length === 3) {
      h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    }
    return {
      r: parseInt(h.slice(0, 2), 16) / 255,
      g: parseInt(h.slice(2, 4), 16) / 255,
      b: parseInt(h.slice(4, 6), 16) / 255,
    };
  }
  // 数值型令牌的原始值(不依赖变量是否可用)
  function numValue(ref) {
    var group = tokenGroup(ref);
    var key = tokenKey(ref);
    if (group === 'space') return tokens.space[key];
    if (group === 'radius') return tokens.radius[key];
    if (group === 'type') return tokens.type[key].size;
    throw new Error('未知数值令牌: ' + ref);
  }
  function colorOf(ref) {
    // 写成 { light: '#…', dark: '#…' } 的颜色按当前主题取值:给还没定成令牌的对比样张用
    if (ref && typeof ref === 'object') ref = ref[theme];
    if (typeof ref !== 'string') throw new Error('颜色写法不对: ' + JSON.stringify(ref));
    if (isToken(ref)) {
      if (tokenGroup(ref) !== 'color') throw new Error('不是颜色令牌: ' + ref);
      var hex = colors[tokenKey(ref)];
      if (!hex) throw new Error('未知颜色令牌: ' + ref);
      return { hex: hex, variable: vars.color[tokenKey(ref)] || null };
    }
    return { hex: ref, variable: null };
  }
  function solidPaint(ref) {
    if (ref == null) return [];
    var c = colorOf(ref);
    var paint = { type: 'SOLID', color: hexToRgb(c.hex) };
    if (c.variable) {
      try {
        paint = figma.variables.setBoundVariableForPaint(paint, 'color', c.variable);
      } catch (e) {
        warnings.push('颜色变量绑定失败 ' + ref + ': ' + errText(e));
      }
    }
    return [paint];
  }
  // 把数值绑定到节点的某个字段;字段名随 API 版本不同,逐个尝试
  function bindNumber(node, fields, ref) {
    if (!isToken(ref)) return;
    var v = vars.number[ref];
    if (!v) return;
    for (var i = 0; i < fields.length; i++) {
      try {
        node.setBoundVariable(fields[i], v);
        return;
      } catch (e) {
        // 尝试下一个字段名
      }
    }
  }
  function resolvePadding(p) {
    var one = function (v) {
      return typeof v === 'number' ? v : numValue(v);
    };
    if (p == null) return [0, 0, 0, 0];
    if (Array.isArray(p)) {
      if (p.length === 2) return [one(p[0]), one(p[1]), one(p[0]), one(p[1])];
      return [one(p[0]), one(p[1]), one(p[2]), one(p[3])];
    }
    return [one(p), one(p), one(p), one(p)];
  }

  /* ---------------- 字体 ---------------- */

  var family = tokens.font.family;
  var weights = tokens.font.weights || { regular: 'Regular', bold: 'Bold' };
  var available = [];
  try {
    available = await figma.listAvailableFontsAsync();
  } catch (e) {
    warnings.push('读取字体列表失败: ' + errText(e));
  }
  function familyStyles(fam) {
    var s = {};
    for (var i = 0; i < available.length; i++) {
      var fn = available[i].fontName;
      if (fn.family === fam) s[fn.style] = true;
    }
    return s;
  }
  var styles = familyStyles(family);
  if (!Object.keys(styles).length) {
    warnings.push('Figma 里没有字体 ' + family + ',回退到 Inter');
    family = 'Inter';
    styles = familyStyles(family);
  }
  function pickStyle(preferred, fallbacks) {
    if (styles[preferred]) return preferred;
    for (var i = 0; i < fallbacks.length; i++) {
      if (styles[fallbacks[i]]) return fallbacks[i];
    }
    var names = Object.keys(styles);
    return names.length ? names[0] : 'Regular';
  }
  var fontOf = {
    regular: pickStyle(weights.regular, ['Regular', 'Normal', 'Medium', 'Book']),
    bold: pickStyle(weights.bold, ['Bold', 'SemiBold', 'Semibold', 'Medium', 'Regular']),
  };
  for (var wk in fontOf) {
    try {
      await figma.loadFontAsync({ family: family, style: fontOf[wk] });
    } catch (e) {
      warnings.push('加载字体失败 ' + wk + ': ' + errText(e));
    }
  }
  // 等宽字体(日志、报文用):文本节点写 "mono": true 就用它。Figma 里没有这种字体时照旧用正文字体
  var monoFamily = tokens.font.mono || null;
  if (monoFamily) {
    try {
      await figma.loadFontAsync({ family: monoFamily, style: 'Regular' });
      await figma.loadFontAsync({ family: monoFamily, style: 'Bold' });
    } catch (e) {
      warnings.push('等宽字体不可用 ' + monoFamily + ': ' + errText(e));
      monoFamily = null;
    }
  }

  /* ---------------- 页面 ---------------- */

  var pageName = spec.page || '页面';
  var pages = figma.root.children;
  var page = null;
  for (var pi = 0; pi < pages.length; pi++) {
    if (pages[pi].type === 'PAGE' && pages[pi].name === pageName) {
      page = pages[pi];
      break;
    }
  }
  if (!page) {
    page = figma.createPage();
    page.name = pageName;
  }
  if (!page.loaded) {
    await page.loadAsync();
  }

  /* ---------------- 变量(Starter 计划也可建;建不了就用原始值) ---------------- */

  if (opts.variables !== false) {
    try {
      var collections = await figma.variables.getLocalVariableCollectionsAsync();
      async function getCollection(name) {
        for (var i = 0; i < collections.length; i++) {
          if (collections[i].name === name) return collections[i];
        }
        var c = figma.variables.createVariableCollectionAsync
          ? await figma.variables.createVariableCollectionAsync(name)
          : figma.variables.createVariableCollection(name);
        collections.push(c);
        return c;
      }
      async function ensureVariable(collection, name, type, value) {
        var existing = await figma.variables.getLocalVariablesAsync(type);
        for (var i = 0; i < existing.length; i++) {
          if (existing[i].name === name && existing[i].variableCollectionId === collection.id) {
            existing[i].setValueForMode(collection.defaultModeId, value);
            return existing[i];
          }
        }
        var v = figma.variables.createVariableAsync
          ? await figma.variables.createVariableAsync(name, collection, type)
          : figma.variables.createVariable(name, collection, type);
        v.setValueForMode(collection.defaultModeId, value);
        return v;
      }

      var colorCol = await getCollection(opts.colorCollection || 'HMI/' + (theme === 'dark' ? '深色' : '浅色'));
      for (var ck in colors) {
        var rgb = hexToRgb(colors[ck]);
        vars.color[ck] = await ensureVariable(colorCol, 'color/' + ck, 'COLOR', {
          r: rgb.r,
          g: rgb.g,
          b: rgb.b,
          a: 1,
        });
      }
      var numCol = await getCollection(opts.numberCollection || 'HMI/尺寸');
      for (var sk in tokens.space) {
        vars.number['space/' + sk] = await ensureVariable(numCol, 'space/' + sk, 'FLOAT', tokens.space[sk]);
      }
      for (var rk in tokens.radius) {
        vars.number['radius/' + rk] = await ensureVariable(numCol, 'radius/' + rk, 'FLOAT', tokens.radius[rk]);
      }
      for (var tk in tokens.type) {
        vars.number['type/' + tk] = await ensureVariable(numCol, 'type/' + tk, 'FLOAT', tokens.type[tk].size);
      }
    } catch (e) {
      warnings.push('变量不可用,改用原始值: ' + errText(e));
      vars = { color: {}, number: {} };
    }
  }

  /* ---------------- 文字样式 ---------------- */

  // 每个字号角色一个样式;规格里覆盖了字重的(如 body 粗体)再加一个变体,这样每段文字都挂在样式上。
  // 样式键:角色名,或 "角色@字重"
  var textStyleKeys = {};
  for (var tr in tokens.type) textStyleKeys[tr] = true;
  spec.frames.forEach(function (frame) {
    (function collect(node) {
      if (node.type === 'text' && node.weight) textStyleKeys[(node.style || 'body') + '@' + node.weight] = true;
      (node.children || []).forEach(collect);
    })(frame);
  });

  var textStyles = {};
  if (opts.textStyles !== false) {
    try {
      var local = await figma.getLocalTextStylesAsync();
      for (var sk in textStyleKeys) {
        var cutAt = sk.indexOf('@');
        var role = cutAt < 0 ? sk : sk.slice(0, cutAt);
        var weight = cutAt < 0 ? null : sk.slice(cutAt + 1);
        var tt = tokens.type[role];
        var weightKey = weight || tt.weight;
        var styleName = 'HMI/' + role + (weight && weight !== tt.weight ? ' ' + (weight === 'bold' ? '粗' : weight) : '');
        var st = null;
        for (var si = 0; si < local.length; si++) {
          if (local[si].name === styleName) {
            st = local[si];
            break;
          }
        }
        if (!st) {
          st = figma.createTextStyle();
          local.push(st);
        }
        st.name = styleName;
        st.fontName = { family: family, style: fontOf[weightKey] || fontOf.regular };
        st.fontSize = tt.size;
        st.lineHeight = { unit: 'PIXELS', value: tt.lineHeight };
        bindNumber(st, ['fontSize'], 'type/' + role);
        textStyles[sk] = st;
      }
    } catch (e) {
      warnings.push('文字样式不可用,改用直接设置: ' + errText(e));
      textStyles = {};
    }
  }

  /* ---------------- 节点构建 ---------------- */

  var MAIN_ALIGN = { start: 'MIN', center: 'CENTER', end: 'MAX', spaceBetween: 'SPACE_BETWEEN' };
  // Figma 没有"拉伸"这个对齐取值:拉伸靠子节点自己在该轴上 fill,所以 stretch 等同于 start
  var CROSS_ALIGN = { start: 'MIN', center: 'CENTER', end: 'MAX', stretch: 'MIN', baseline: 'BASELINE' };
  var TEXT_ALIGN = { left: 'LEFT', center: 'CENTER', right: 'RIGHT' };
  var TEXT_VALIGN = { top: 'TOP', center: 'CENTER', bottom: 'BOTTOM' };

  // 自动布局的子节点不能直接 resize,所以数字尺寸在节点创建时(尚未挂到父节点)就落下去。
  function applyFixedSize(n, s) {
    var wNum = typeof s.w === 'number';
    var hNum = typeof s.h === 'number';
    if (n.type === 'TEXT') {
      if (wNum && hNum) n.textAutoResize = 'NONE';
      else if (wNum) n.textAutoResize = 'HEIGHT';
      else if (hNum) n.textAutoResize = 'NONE';
    }
    if (wNum || hNum) {
      n.resize(wNum ? s.w : n.width, hNum ? s.h : n.height);
    }
  }

  // 父节点是自动布局时,把子节点的 w/h 规格翻译成填充方式
  function setSizing(child, prop, val) {
    if (val === 'fill') {
      if (child.type === 'TEXT' && prop === 'layoutSizingHorizontal') child.textAutoResize = 'HEIGHT';
      try {
        child[prop] = 'FILL';
      } catch (e) {
        warnings.push('FILL 失败 ' + child.name + ': ' + errText(e));
      }
    } else if (val === 'hug' || val == null) {
      if (child.type === 'TEXT') return;  // 文本默认宽高自适应
      if (child.layoutMode !== 'NONE') {
        try {
          child[prop] = 'HUG';
        } catch (e) {
          warnings.push('HUG 失败 ' + child.name + ': ' + errText(e));
        }
      }
    } else if (typeof val === 'number') {
      try {
        child[prop] = 'FIXED';
      } catch (e) {
        warnings.push('FIXED 失败 ' + child.name + ': ' + errText(e));
      }
    }
  }

  function applySizing(child, s, layout) {
    if (layout === 'none') {
      if (typeof s.x === 'number') child.x = s.x;
      if (typeof s.y === 'number') child.y = s.y;
      return;
    }
    setSizing(child, 'layoutSizingHorizontal', s.w);
    setSizing(child, 'layoutSizingVertical', s.h);
    if (typeof s.grow === 'number') {
      try {
        child.layoutGrow = s.grow;
      } catch (e) {
        warnings.push('grow 失败 ' + child.name + ': ' + errText(e));
      }
    }
  }

  async function buildText(s) {
    var t = figma.createText();
    var role = s.style || 'body';
    var st = tokens.type[role];
    if (!st) throw new Error('未知字号令牌: ' + role);
    var weightKey = s.weight || st.weight;
    var styleKey = s.weight && s.weight !== st.weight ? role + '@' + s.weight : role;
    t.name = s.name || String(s.text == null ? '' : s.text).slice(0, 24);
    t.fontName = { family: family, style: fontOf[weightKey] || fontOf.regular };
    var mono = !!(s.mono && monoFamily);
    if (mono) t.fontName = { family: monoFamily, style: weightKey === 'bold' ? 'Bold' : 'Regular' };
    // {{hex:颜色令牌}} 换成当前主题里的色值(样式表上标注颜色用)
    var textValue = s.text == null ? '' : String(s.text);
    textValue = textValue.replace(/\{\{hex:([^}]+)\}\}/g, function (all, tokenRef) {
      return colorOf(tokenRef).hex.toUpperCase();
    });
    t.characters = textValue;
    if (textStyles[styleKey] && !mono) {
      try {
        await t.setTextStyleIdAsync(textStyles[styleKey].id);
      } catch (e) {
        warnings.push('文字样式失败 ' + styleKey + ': ' + errText(e));
        t.fontSize = st.size;
        t.lineHeight = { unit: 'PIXELS', value: st.lineHeight };
      }
    } else {
      t.fontSize = st.size;
      t.lineHeight = { unit: 'PIXELS', value: st.lineHeight };
    }
    t.fills = solidPaint(s.color == null ? 'color/text/primary' : s.color);
    if (s.align) t.textAlignHorizontal = TEXT_ALIGN[s.align];
    if (s.valign) t.textAlignVertical = TEXT_VALIGN[s.valign];
    return t;
  }

  function buildRect(s) {
    var r = figma.createRectangle();
    r.name = s.name || 'Rect';
    r.resize(typeof s.w === 'number' ? s.w : 100, typeof s.h === 'number' ? s.h : 100);
    r.fills = solidPaint(s.fill);
    if (s.radius != null) r.cornerRadius = typeof s.radius === 'number' ? s.radius : numValue(s.radius);
    return r;
  }

  function buildIcon(s) {
    var size = s.size || 24;
    var c = colorOf(s.color == null ? 'color/text/primary' : s.color);
    var svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size +
      '" viewBox="0 0 24 24" fill="none" stroke="' + c.hex +
      '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + hexInSvg(s.svg || '') + '</svg>';
    var n = figma.createNodeFromSvg(svg);
    n.name = s.name || 'Icon';
    // 导入的矢量默认都叫 Vector,按顺序起个名
    for (var vi = 0; vi < n.children.length; vi++) n.children[vi].name = '线条 ' + (vi + 1);
    n.fills = [];
    n.clipsContent = false;
    return n;
  }

  // svg / icon 的标记里可以写 {{hex:颜色令牌}},按当前主题换成色值(每条曲线一个颜色时用)
  function hexInSvg(markup) {
    return markup.replace(/\{\{hex:([^}]+)\}\}/g, function (all, tokenRef) {
      return colorOf(tokenRef).hex;
    });
  }
  function buildSvg(s) {
    var w = typeof s.w === 'number' ? s.w : 100;
    var h = typeof s.h === 'number' ? s.h : 100;
    var svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h +
      '" viewBox="' + (s.viewBox || '0 0 ' + w + ' ' + h) + '" fill="' + (s.fill ? colorOf(s.fill).hex : 'none') +
      '" stroke="' + (s.stroke ? colorOf(s.stroke).hex : 'none') + '" stroke-width="' + (s.strokeWeight == null ? 1 : s.strokeWeight) +
      '" stroke-linecap="round" stroke-linejoin="round">' + hexInSvg(s.svg || '') + '</svg>';
    var n = figma.createNodeFromSvg(svg);
    n.name = s.name || 'Svg';
    n.fills = [];
    n.clipsContent = false;
    return n;
  }

  async function buildFrame(s) {
    var n = figma.createFrame();
    var layout = s.layout || 'none';
    n.name = s.name || 'Frame';
    n.fills = solidPaint(s.fill);
    if (s.stroke) {
      n.strokes = solidPaint(s.stroke);
      n.strokeAlign = 'INSIDE';
      n.strokeWeight = s.strokeWeight || 1;
      if (s.strokeSides) {
        var sides = { top: 0, right: 0, bottom: 0, left: 0 };
        var list = String(s.strokeSides).split(' ');
        for (var i = 0; i < list.length; i++) sides[list[i]] = s.strokeWeight || 1;
        n.strokeTopWeight = sides.top;
        n.strokeRightWeight = sides.right;
        n.strokeBottomWeight = sides.bottom;
        n.strokeLeftWeight = sides.left;
      }
    }
    if (s.radius != null) {
      n.cornerRadius = typeof s.radius === 'number' ? s.radius : numValue(s.radius);
      bindNumber(n, ['cornerRadius'], s.radius);
    }
    if (s.opacity != null) n.opacity = s.opacity;
    n.clipsContent = s.clip == null ? true : !!s.clip;

    if (layout !== 'none') {
      n.layoutMode = layout === 'vertical' ? 'VERTICAL' : 'HORIZONTAL';
      var pad = resolvePadding(s.padding);
      n.paddingTop = pad[0];
      n.paddingRight = pad[1];
      n.paddingBottom = pad[2];
      n.paddingLeft = pad[3];
      if (isToken(s.padding)) {
        bindNumber(n, ['paddingTop'], s.padding);
        bindNumber(n, ['paddingRight'], s.padding);
        bindNumber(n, ['paddingBottom'], s.padding);
        bindNumber(n, ['paddingLeft'], s.padding);
      }
      var gapRef = s.gap == null ? 0 : s.gap;
      n.itemSpacing = typeof gapRef === 'number' ? gapRef : numValue(gapRef);
      bindNumber(n, ['counterAxisSpacing', 'itemSpacing'], gapRef);
      var mainAlign = MAIN_ALIGN[s.align || 'start'];
      var crossAlign = CROSS_ALIGN[s.crossAlign || 'start'];
      if (!mainAlign) throw new Error('未知 align: ' + s.align);
      if (!crossAlign) throw new Error('未知 crossAlign: ' + s.crossAlign);
      n.primaryAxisAlignItems = mainAlign;
      n.counterAxisAlignItems = crossAlign;
    }
    if (s.children) {
      for (var ci = 0; ci < s.children.length; ci++) {
        var cs = s.children[ci];
        var child = await buildNode(cs);
        n.appendChild(child);
        applySizing(child, cs, layout);
      }
    }
    return n;
  }

  async function buildNode(s) {
    var type = s.type || 'frame';
    var n;
    if (type === 'text') n = await buildText(s);
    else if (type === 'rect') n = buildRect(s);
    else if (type === 'icon') n = buildIcon(s);
    else if (type === 'svg') n = buildSvg(s);
    else if (type === 'frame') n = await buildFrame(s);
    else throw new Error('未知节点类型: ' + type);
    if (s.opacity != null) n.opacity = s.opacity;
    if (s.onClick) {
      queueLink(n, s.onClick);
      tapIds.push(n.id);
    }
    // onDoubleClick / onLongPress:响应双击、长按的节点。写了目标画板就在原型里连同样的跳转
    // (Figma 没有双击、长按触发器,原型里用单击代替);写 true 表示只声明这个手势,原型里不连线
    if (s.onDoubleClick || s.onLongPress) {
      if (s.onDoubleClick) doubleTapIds.push(n.id);
      if (s.onLongPress) longPressIds.push(n.id);
      queueLink(n, s.onDoubleClick);
      queueLink(n, s.onLongPress);
      tapIds.push(n.id);
    }
    if (type !== 'icon' && type !== 'svg') {
      applyFixedSize(n, s);
      // 画板自己(外面没有自动布局)的宽高写 "hug":随内容。里面卡片的 hug 由父节点的自动布局处理,不走这里
      if (s.w === 'hug' || s.h === 'hug') applyHug(n, s);
    }
    if (s.scroll) scrollIds.push(n.id);
    if (s.overflow) overflowIds.push(n.id);
    return n;
  }

  function applyHug(n, s) {
    if (n.layoutMode === 'VERTICAL') {
      if (s.h === 'hug') n.primaryAxisSizingMode = 'AUTO';
      if (s.w === 'hug') n.counterAxisSizingMode = 'AUTO';
    } else if (n.layoutMode === 'HORIZONTAL') {
      if (s.w === 'hug') n.primaryAxisSizingMode = 'AUTO';
      if (s.h === 'hug') n.counterAxisSizingMode = 'AUTO';
    }
  }

  /* ---------------- 建画板 ---------------- */

  var names = {};
  for (var fi = 0; fi < spec.frames.length; fi++) names[spec.frames[fi].name] = true;

  var GAP = 80;  // 画板之间、分区之间的间距
  var PAD = { x: 40, y: 80 };  // 画板在分区里的起点(上方留给分区标题)
  var cols = spec.cols || 2;

  function bottomOf(n) {
    return n.y + n.height;
  }

  // 分区不能互相压着。按页面里的先后次序看:后面的分区如果和前面的分区横向占同一段,
  // 又在纵向叠上了(或者离得比间距还近),就挪到它下面。并排的分区(浅色、深色)横向不重叠,不动。
  // 挪动之后可能又压到再下一个,所以反复看,直到不再有挪动。
  // 注意不能写成"把前一个分区的底当成后面所有分区的下限":那样并排的深色分区会被推到下一行
  // (2026-11-27 就这样把文件页、工具页、系统页的深色分区推歪过)。
  function settleSections(page) {
    var moves = 0;
    for (var pass = 0; pass < 30; pass++) {
      var moved = false;
      var secs = [];
      for (var si = 0; si < page.children.length; si++) {
        if (page.children[si].type === 'SECTION') secs.push(page.children[si]);
      }
      for (var a = 0; a < secs.length; a++) {
        for (var b = a + 1; b < secs.length; b++) {
          var A = secs[a];
          var B = secs[b];
          var sameBand = B.x < A.x + A.width && B.x + B.width > A.x;
          var tooHigh = B.y < A.y + A.height + GAP && B.y + B.height > A.y;
          if (sameBand && tooHigh) {
            B.y = A.y + A.height + GAP;
            moved = true;
            moves++;
          }
        }
      }
      if (!moved) break;
    }
    return moves;
  }

  var container = page;
  var section = null;
  if (opts.section) {
    for (var sci = 0; sci < page.children.length; sci++) {
      if (page.children[sci].type === 'SECTION' && page.children[sci].name === opts.section) {
        section = page.children[sci];
        break;
      }
    }
    if (!section) {
      section = figma.createSection();
      section.name = opts.section;
      page.appendChild(section);
      // 新分区排在页面已有内容的下面,不压到别人
      var below = 0;
      for (var pi2 = 0; pi2 < page.children.length; pi2++) {
        if (page.children[pi2] !== section) below = Math.max(below, bottomOf(page.children[pi2]));
      }
      section.x = 0;
      section.y = below ? below + GAP : 0;
    }
    container = section;
  }

  // 清掉同名旧画板,保证可以重复生成;记住它们原来的次序,新画板放回原位
  var staleSlot = {};
  var stale = [];
  for (var oi = 0; oi < container.children.length; oi++) {
    var old = container.children[oi];
    if (old.type === 'FRAME' && names[old.name]) {
      if (staleSlot[old.name] == null) staleSlot[old.name] = oi;
      stale.push(old);
    }
  }
  for (var ri = 0; ri < stale.length; ri++) stale[ri].remove();

  var frameIds = {};
  var built = [];
  var newCount = 0;  // 到现在为止插进了几个新画板(它们都在后面那些旧位置的前面)
  var cursor = -1;  // 最近放进去的画板在容器里的序号
  for (var i2 = 0; i2 < spec.frames.length; i2++) {
    var fs = spec.frames[i2];
    var node = await buildNode(fs);
    var at;
    if (staleSlot[fs.name] == null) {
      // 新加的画板按规格里的次序放:紧跟在规格里前一个画板的后面;前面还没有画板,就放到后面第一个有旧位置的画板前面;
      // 都没有就放最后
      at = cursor >= 0 ? cursor + 1 : -1;
      for (var nj = i2 + 1; at < 0 && nj < spec.frames.length; nj++) {
        if (staleSlot[spec.frames[nj].name] != null) at = staleSlot[spec.frames[nj].name] + newCount;
      }
      newCount++;
    } else {
      // 旧位置的序号是按上次的排法数的:前面每插进来一个新画板,它就往后挪一格
      at = staleSlot[fs.name] + newCount;
    }
    at = Math.min(at < 0 ? container.children.length : at, container.children.length);
    container.insertChild(at, node);
    cursor = at;
    frameIds[fs.name] = node.id;
    built.push(node);
    // after:这一帧停留 delay 秒后自动跳到目标画板(原型里的"延迟后"触发);两个画板互相跳就是循环动效
    if (fs.after) {
      pendingLinks.push({
        node: node,
        target: fs.after.target,
        delay: fs.after.delay,
        motion: fs.after.motion || null,
        duration: fs.after.duration || 0,
      });
    }
  }

  if (section) {
    // 分区里的坐标相对分区自身。分区里的全部画板按 cols 列排成网格,
    // 这样几个规格文件共用一个分区时画板也不会叠在一起
    var kids = section.children;
    var stepX = 0;
    var stepY = 0;
    for (var ki = 0; ki < kids.length; ki++) {
      stepX = Math.max(stepX, kids[ki].width);
      stepY = Math.max(stepY, kids[ki].height);
    }
    stepX += GAP;
    stepY += GAP;
    for (var kj = 0; kj < kids.length; kj++) {
      kids[kj].x = PAD.x + (kj % cols) * stepX;
      kids[kj].y = PAD.y + Math.floor(kj / cols) * stepY;
    }
    var usedCols = Math.min(cols, kids.length);
    var rows = Math.ceil(kids.length / cols);
    section.resizeWithoutConstraints(PAD.x + usedCols * stepX, PAD.y + rows * stepY);

    // 分区变高、变宽后,把它现在压到的后面的分区往下推
    settleSections(page);
  } else {
    // 不用分区时,这一批画板排在页面已有内容的下面
    var beneath = 0;
    for (var qj = 0; qj < page.children.length; qj++) {
      var other = page.children[qj];
      if (!names[other.name]) beneath = Math.max(beneath, bottomOf(other));
    }
    var batchX = 0;
    var batchY = beneath ? beneath + GAP : 0;
    var spanX = 0;
    var spanY = 0;
    for (var bi = 0; bi < built.length; bi++) {
      spanX = Math.max(spanX, built[bi].width);
      spanY = Math.max(spanY, built[bi].height);
    }
    spanX += GAP;
    spanY += GAP;
    for (var bj = 0; bj < built.length; bj++) {
      built[bj].x = batchX + (bj % cols) * spanX;
      built[bj].y = batchY + Math.floor(bj / cols) * spanY;
    }
  }

  /* ---------------- 原型跳转 ---------------- */

  // 节点所在的顶层画板(直接挂在页面或分区下的那一个)
  function topLevelOf(node) {
    var n = node;
    while (n.parent && n.parent.type !== 'PAGE' && n.parent.type !== 'SECTION') n = n.parent;
    return n;
  }

  var index = {};  // 画板名 -> 画板列表(同名画板会分属浅色、深色两个分区)
  function indexFrames(parent) {
    for (var ii = 0; ii < parent.children.length; ii++) {
      var ch = parent.children[ii];
      if (ch.type === 'FRAME') {
        if (!index[ch.name]) index[ch.name] = [];
        index[ch.name].push(ch);
      } else if (ch.type === 'SECTION') {
        indexFrames(ch);
      }
    }
  }
  indexFrames(page);

  // 一条跳转"怎么去":o = { timed, delay, smart, motion, duration }
  function makeReactions(dest, o) {
    var transition = null;
    if (!o.timed) {
      // smart:智能动画只对名字相同、内容变了的图层做过渡,适合"原地切换"的交互;其余用整体淡入淡出
      transition = o.smart
        ? { type: 'SMART_ANIMATE', duration: 0.2, easing: { type: 'EASE_OUT' } }
        : { type: 'DISSOLVE', duration: 0.2, easing: { type: 'EASE_OUT' } };
    } else if (o.motion) {
      // after 链接(循环动效)用"延迟后"触发:不写 motion 就是瞬间切换(硬闪),写了就做渐变过渡(呼吸)
      transition = {
        type: o.motion === 'smart' ? 'SMART_ANIMATE' : 'DISSOLVE',
        duration: o.duration,
        // 缓入缓出的枚举名是 EASE_IN_AND_OUT(不是 EASE_IN_OUT,写错了 Figma 会拒绝整条跳转)
        easing: { type: 'EASE_IN_AND_OUT' },
      };
    }
    return [
      {
        trigger: o.timed ? { type: 'AFTER_TIMEOUT', timeout: o.delay } : { type: 'ON_CLICK' },
        // 动作要写成数组 actions;旧的 action 字段 Figma 会拒绝
        actions: [
          {
            type: 'NODE',
            destinationId: dest.id,
            navigation: 'NAVIGATE',
            transition: transition,
            preserveScrollPosition: false,
          },
        ],
      },
    ];
  }

  // 同名画板有多个时(分属浅色、深色两个分区),优先取来源节点所在分区里的那一个
  function resolveTarget(target, node) {
    var candidates = index[target] || [];
    var home = topLevelOf(node).parent;
    for (var ci = 0; ci < candidates.length; ci++) {
      if (candidates[ci].parent === home) return candidates[ci];
    }
    return candidates[0] || null;
  }

  // 桥接插件跑在 dynamic-page 文档访问模式下,reactions 只能经 setReactionsAsync 写
  async function applyLink(node, rec) {
    var dest = resolveTarget(rec.target, node);
    if (!dest) return 'missing';
    // 指向自己所在画板的链接(比如当前页的页签)不设:Figma 不允许跳到自身,点了也不该有反应
    if (topLevelOf(node) === dest) return 'self';
    var reactions = makeReactions(dest, rec);
    if (node.setReactionsAsync) await node.setReactionsAsync(reactions);
    else node.reactions = reactions;
    return 'linked';
  }

  // 画板是"删旧建新"重建的,id 每次都变,别的画板里指向它的跳转会因此断掉。
  // 所以每条跳转都把"去哪、怎么去"记在节点上(hmiLink),每次构建收尾时把本页全部跳转按记录重连一遍。
  var linkStats = { linked: 0, self: 0, missing: 0, failed: 0 };
  var missingTargets = {};
  for (var li = 0; li < pendingLinks.length; li++) {
    var link = pendingLinks[li];
    var rec = {
      target: link.target,
      timed: link.delay != null,
      delay: link.delay || 0,
      smart: !!link.smart,
      motion: link.motion || null,
      duration: link.duration || 0,
    };
    try {
      if (link.node.setPluginDataAsync) await link.node.setPluginDataAsync('hmiLink', JSON.stringify(rec));
      else link.node.setPluginData('hmiLink', JSON.stringify(rec));
    } catch (e) {
      warnings.push('跳转记录写入失败 ' + link.target + ': ' + errText(e));
    }
  }

  async function relink(node) {
    var data = '';
    try {
      data = node.getPluginData('hmiLink');
    } catch (e) {
      data = '';
    }
    if (data) {
      try {
        var rec = JSON.parse(data);
        var state = await applyLink(node, rec);
        if (state === 'missing') missingTargets[rec.target] = true;
        else linkStats[state]++;
      } catch (e) {
        linkStats.failed++;
        warnings.push('原型跳转设置失败 ' + rec.target + ': ' + errText(e));
      }
    }
    if ('children' in node) {
      for (var ri2 = 0; ri2 < node.children.length; ri2++) await relink(node.children[ri2]);
    }
  }
  var allFrames = [];
  for (var fk in index) allFrames = allFrames.concat(index[fk]);
  for (var fi2 = 0; fi2 < allFrames.length; fi2++) await relink(allFrames[fi2]);
  for (var mk in missingTargets) warnings.push('跳转目标不存在,暂不连线: ' + mk);

  /* ---------------- 流程图(原型流程页) ---------------- */

  // 一条折线加箭头:算出包围盒,交给 createNodeFromSvg。
  // 这个插件环境没有连线 API(createConnector 不存在),箭头只能这样画。
  function arrowSvg(pts, hex) {
    var m = 8;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      minX = Math.min(minX, pts[i][0]);
      minY = Math.min(minY, pts[i][1]);
      maxX = Math.max(maxX, pts[i][0]);
      maxY = Math.max(maxY, pts[i][1]);
    }
    var w = Math.max(1, maxX - minX) + 2 * m;
    var h = Math.max(1, maxY - minY) + 2 * m;
    var last = pts[pts.length - 1];
    var prev = pts[pts.length - 2];
    var ang = Math.atan2(last[1] - prev[1], last[0] - prev[0]);
    var head = 11;
    var half = 5.5;
    // 线画到箭头底,箭头尖正好落在端点上
    var bx = last[0] - Math.cos(ang) * head * 0.9;
    var by = last[1] - Math.sin(ang) * head * 0.9;
    var d = '';
    for (var j = 0; j < pts.length - 1; j++) d += (j ? ' L' : 'M') + (pts[j][0] - minX + m) + ' ' + (pts[j][1] - minY + m);
    d += ' L' + (bx - minX + m) + ' ' + (by - minY + m);
    var tx = last[0] - minX + m, ty = last[1] - minY + m;
    var ax = tx - Math.cos(ang) * head, ay = ty - Math.sin(ang) * head;
    var nx = -Math.sin(ang) * half, ny = Math.cos(ang) * half;
    return {
      x: minX - m,
      y: minY - m,
      svg:
        '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" fill="none">' +
        '<path d="' + d + '" stroke="' + hex + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
        '<path d="M' + tx + ' ' + ty + ' L' + (ax + nx) + ' ' + (ay + ny) + ' L' + (ax - nx) + ' ' + (ay - ny) + ' Z" fill="' + hex + '"/></svg>',
    };
  }

  // 折线按长度的中点(放标签用)
  function pathMidpoint(pts) {
    var total = 0;
    var segs = [];
    for (var i = 1; i < pts.length; i++) {
      var len = Math.abs(pts[i][0] - pts[i - 1][0]) + Math.abs(pts[i][1] - pts[i - 1][1]);
      segs.push(len);
      total += len;
    }
    var want = total / 2;
    for (var j = 0; j < segs.length; j++) {
      if (want <= segs[j] || j === segs.length - 1) {
        var t = segs[j] ? want / segs[j] : 0;
        return [pts[j][0] + (pts[j + 1][0] - pts[j][0]) * t, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * t];
      }
      want -= segs[j];
    }
    return pts[0];
  }

  // 从 A 连到 B 的折线:同一列走竖线,同一行走横线,其余走"横—竖—横"的折线(竖段落在两列之间的空当里)。
  // port / toPort 是出点、入点在卡片侧边上的位置(0 上 1 下)
  function routeEdge(A, B, eg) {
    var port = eg.port == null ? 0.5 : eg.port;
    var toPort = eg.toPort == null ? 0.5 : eg.toPort;
    var aCy = A.y + A.h * port;
    var bCy = B.y + B.h * toPort;
    var aCx = A.x + A.w / 2;
    var bCx = B.x + B.w / 2;
    if (Math.abs(B.x - A.x) < 1) {
      return B.y > A.y ? [[aCx, A.y + A.h], [bCx, B.y]] : [[aCx, A.y], [bCx, B.y + B.h]];
    }
    var right = B.x > A.x;
    var sx = right ? A.x + A.w : A.x;
    var ex = right ? B.x : B.x + B.w;
    if (Math.abs(aCy - bCy) < 1) return [[sx, aCy], [ex, bCy]];
    var midX = (sx + ex) / 2;
    return [[sx, aCy], [midX, aCy], [midX, bCy], [ex, bCy]];
  }

  // 把别的页面上的画板按比例复制过来排成网格,再用带箭头的连线表示跳转
  async function buildFlow(cfg) {
    var section = null;
    for (var fi3 = 0; fi3 < page.children.length; fi3++) {
      if (page.children[fi3].type === 'SECTION' && page.children[fi3].name === cfg.section) section = page.children[fi3];
    }
    if (!section) {
      section = figma.createSection();
      section.name = cfg.section;
      page.appendChild(section);
      // 新分区排在页面已有内容的下面,不压到别的分区(一个流程图可以拆成几张)
      section.x = 0;
      section.y = 0;
      for (var sj = 0; sj < page.children.length; sj++) {
        if (page.children[sj] !== section) section.y = Math.max(section.y, bottomOf(page.children[sj]) + GAP);
      }
    }
    // 流程图每次整张重画
    for (var ci4 = section.children.length - 1; ci4 >= 0; ci4--) section.children[ci4].remove();

    // 源画板:在 cfg.source 页上找,同名画板有浅色、深色两份时取名字以 cfg.theme 结尾的分区里的
    var srcPage = null;
    for (var pi4 = 0; pi4 < figma.root.children.length; pi4++) {
      if (figma.root.children[pi4].name === cfg.source) srcPage = figma.root.children[pi4];
    }
    if (!srcPage) throw new Error('找不到流程图的源页面: ' + cfg.source);
    if (!srcPage.loaded) await srcPage.loadAsync();
    var sources = {};
    (function collect(parent, preferred) {
      for (var gi = 0; gi < parent.children.length; gi++) {
        var ch = parent.children[gi];
        if (ch.type === 'SECTION') collect(ch, ch.name.slice(-cfg.theme.length) === cfg.theme);
        else if (ch.type === 'FRAME' && (preferred || !sources[ch.name])) sources[ch.name] = ch;
      }
    })(srcPage, false);

    var title = await buildText({ name: '标题', text: cfg.title || '原型流程', style: 'title', color: 'color/text/primary' });
    section.appendChild(title);
    title.x = PAD.x;
    title.y = 32;
    var note = await buildText({ name: '说明', text: cfg.note || '', style: 'caption', color: 'color/text/secondary' });
    section.appendChild(note);
    note.x = PAD.x;
    note.y = 32 + tokens.type.title.lineHeight + 4;
    var top = note.y + tokens.type.caption.lineHeight + 24;

    var stepX = cfg.step[0];
    var stepY = cfg.step[1];
    var copies = {};
    var rects = {};
    var missing = [];
    var cols = 0;
    var rows = 0;
    for (var ni = 0; ni < cfg.nodes.length; ni++) {
      var nd = cfg.nodes[ni];
      var src = sources[nd.frame];
      if (!src) {
        missing.push(nd.frame);
        continue;
      }
      var copy = src.clone();
      section.appendChild(copy);
      copy.rescale(cfg.scale);
      copy.x = PAD.x + nd.at[0] * stepX;
      copy.y = top + nd.at[1] * stepY;
      // 缩略图只是示意:去掉里面的原型跳转和跳转记录
      var strip = [copy];
      while (strip.length) {
        var sn = strip.pop();
        try {
          if (sn.reactions && sn.reactions.length) await sn.setReactionsAsync([]);
          if (sn.setPluginDataAsync) await sn.setPluginDataAsync('hmiLink', '');
          else sn.setPluginData('hmiLink', '');
        } catch (e) {
          // 个别节点清不掉也不影响流程图
        }
        if ('children' in sn) {
          for (var sk = 0; sk < sn.children.length; sk++) strip.push(sn.children[sk]);
        }
      }
      copies[nd.frame] = copy;
      rects[nd.frame] = { x: copy.x, y: copy.y, w: copy.width, h: copy.height };
      cols = Math.max(cols, nd.at[0] + 1);
      rows = Math.max(rows, nd.at[1] + 1);
    }

    var lineHex = colorOf(cfg.line || 'color/text/secondary').hex;
    var edges = 0;
    for (var ei = 0; ei < (cfg.edges || []).length; ei++) {
      var eg = cfg.edges[ei];
      if (!rects[eg.from] || !rects[eg.to]) {
        missing.push(eg.from + ' → ' + eg.to);
        continue;
      }
      var pts = routeEdge(rects[eg.from], rects[eg.to], eg);
      var arrow = arrowSvg(pts, lineHex);
      var lineNode = figma.createNodeFromSvg(arrow.svg);
      lineNode.name = '连线/' + eg.from + ' → ' + eg.to;
      section.appendChild(lineNode);
      lineNode.x = arrow.x;
      lineNode.y = arrow.y;
      edges++;
      if (eg.label) {
        var mid = pathMidpoint(pts);
        var labelNode = await buildFrame({
          name: '标签/' + eg.label,
          layout: 'horizontal',
          padding: [2, 8],
          radius: 4,
          fill: 'color/bg',
          children: [{ type: 'text', name: '文字', text: eg.label, style: 'caption', color: 'color/text/secondary' }],
        });
        section.appendChild(labelNode);
        // 直接放在分区里(外面没有自动布局)的图层,宽高要自己设成随内容:不然高度停在新建时的 100
        try {
          labelNode.primaryAxisSizingMode = 'AUTO';
          labelNode.counterAxisSizingMode = 'AUTO';
        } catch (e) {
          warnings.push('流程图标签尺寸设置失败 ' + eg.label + ': ' + errText(e));
        }
        labelNode.x = Math.round(mid[0] - labelNode.width / 2);
        labelNode.y = Math.round(mid[1] - labelNode.height / 2);
      }
    }
    section.resizeWithoutConstraints(PAD.x * 2 + cols * stepX, top + rows * stepY + 40);
    // 这张图变高后,把排在它后面、被它压到的分区往下推
    settleSections(page);
    return { section: cfg.section, copies: Object.keys(copies).length, edges: edges, missing: missing };
  }

  // flow 可以是一张图,也可以是一组(一个原型流程页上放几张分区)
  var flowResult = null;
  if (spec.flow) {
    var flowList = Array.isArray(spec.flow) ? spec.flow : [spec.flow];
    flowResult = [];
    for (var fj2 = 0; fj2 < flowList.length; fj2++) flowResult.push(await buildFlow(flowList[fj2]));
    if (!Array.isArray(spec.flow)) flowResult = flowResult[0];
  }

  return {
    ok: true,
    page: page.name,
    section: opts.section || null,
    frames: frameIds,
    // relinked 是收尾时重连的本页全部跳转数(含别的分区、别的页面里指向本次重建画板的那些)
    links: linkStats.linked,
    relinked: linkStats,
    taps: tapIds,
    doubleTaps: doubleTapIds,
    longPresses: longPressIds,
    scrolls: scrollIds,
    overflows: overflowIds,
    flow: flowResult,
    warnings: warnings,
  };
}
