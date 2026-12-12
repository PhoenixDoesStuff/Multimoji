// Emoji inside text boxes and rich-text editors.
//
// <input>, <textarea> and contenteditable editors can't hold <img> tags (or the
// site's editor would break), so instead Multimoji lays an exact copy of the
// text over the field. The field's own text is made transparent (the caret and
// selection stay), and the copy draws the text with each emoji as an image.
// Each emoji image sits on the real emoji glyph, so the widths always match.
(() => {
  'use strict';
  if (self.__multimojiFields) return;

  const core = self.__multimoji;
  const EMOJI_RE = /\p{RGI_Emoji}/gv;
  const MAYBE_EMOJI_RE = /[\u00A9\u00AE\u203C-\u3299\uD83C-\uD83E]/;
  const hasEmoji = (s) => MAYBE_EMOJI_RE.test(s) && s.search(EMOJI_RE) !== -1;
  const EDITABLE = '[contenteditable]:not([contenteditable="false"])';
  const INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'tel', 'email']);
  const MAX_EDITOR_NODES = 2000;
  const FILL = '-webkit-text-fill-color';

  const TEXT_PROPS = [
    'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontStretch',
    'fontFeatureSettings', 'fontVariationSettings', 'fontKerning', 'fontOpticalSizing',
    'lineHeight', 'letterSpacing', 'wordSpacing', 'textIndent', 'textAlign', 'textTransform',
    'textRendering', 'tabSize', 'direction', 'unicodeBidi', 'writingMode', 'overflowWrap',
    'wordBreak', 'lineBreak', 'hyphens', 'whiteSpace', 'color', 'textShadow',
  ];
  const BOX_PROPS = [
    'boxSizing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
  ];
  const INNER_PROPS = [
    'display', 'verticalAlign', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
    'listStyleType', 'listStylePosition', 'textDecorationLine', 'textDecorationColor',
    'textDecorationStyle', ...BOX_PROPS,
  ];
  const REPLACED = new Set([
    'IMG', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'OBJECT', 'EMBED', 'PICTURE',
    'INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'HR',
  ]);

  let running = false;
  let raf = 0;
  const mirrors = new Map(); // field -> state

  function kindOf(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.nodeName === 'TEXTAREA') return 'textarea';
    if (el.nodeName === 'INPUT') {
      return INPUT_TYPES.has((el.getAttribute('type') || '').toLowerCase()) ? 'input' : null;
    }
    const ce = el.getAttribute('contenteditable');
    if (ce !== null && ce !== 'false') return 'editable';
    return null;
  }

  // The outermost editable element that contains `node`, if any.
  function editableRoot(node) {
    let el = node && (node.nodeType === 1 ? node : node.parentElement);
    let root = el && el.closest(EDITABLE);
    while (root && root.parentElement) {
      const up = root.parentElement.closest(EDITABLE);
      if (!up) break;
      root = up;
    }
    return root || null;
  }

  const textOf = (st) => (st.kind === 'editable' ? st.field.textContent : st.field.value);

  // ---------- public hooks (called by content.js) ----------

  function watch(el) {
    if (!running || !el || el.closest('.multimoji-ignore,.multimoji-mirror')) return;
    const kind = kindOf(el);
    if (kind === 'editable') el = editableRoot(el);
    if (kind) refresh(el, kind);
  }

  function touch(node) {
    if (!running) return;
    const root = editableRoot(node);
    if (root) watch(root);
  }

  function start() {
    running = true;
  }

  function stop() {
    running = false;
    for (const st of [...mirrors.values()]) destroy(st);
    cancelAnimationFrame(raf);
    raf = 0;
  }

  // ---------- mirrors ----------

  function refresh(field, kind) {
    let st = mirrors.get(field);
    const text = kind === 'editable' ? field.textContent : field.value;
    if (!field.isConnected || !field.parentNode || !hasEmoji(text)) {
      if (st) destroy(st);
      return;
    }
    if (!st) {
      st = create(field, kind);
      if (!st) return;
      mirrors.set(field, st);
    }
    render(st);
    loop();
  }

  function create(field, kind) {
    const el = document.createElement('div');
    el.className = 'multimoji-mirror';
    el.setAttribute('aria-hidden', 'true');
    core.ours.add(el);
    try {
      field.after(el);
    } catch {
      return null;
    }
    const st = {
      field,
      kind,
      el,
      sig: '',
      prevFill: field.style.getPropertyValue(FILL),
      prevFillPriority: field.style.getPropertyPriority(FILL),
    };
    hideText(st);
    return st;
  }

  function hideText(st) {
    if (st.field.style.getPropertyValue(FILL) !== 'transparent') {
      st.field.style.setProperty(FILL, 'transparent', 'important');
    }
  }

  function destroy(st) {
    mirrors.delete(st.field);
    st.el.remove();
    if (st.prevFill) st.field.style.setProperty(FILL, st.prevFill, st.prevFillPriority);
    else st.field.style.removeProperty(FILL);
  }

  function signature(st) {
    const f = st.field;
    return [textOf(st), f.offsetLeft, f.offsetTop, f.offsetWidth, f.offsetHeight, f.clientWidth, f.clientHeight].join('|');
  }

  function copyProps(cs, style, props) {
    for (const p of props) style[p] = cs[p];
  }

  function glyph(emoji) {
    const hit = core.settled.get(emoji);
    if (hit === undefined) {
      // Not looked up yet: draw it natively for now, redraw when the image is ready.
      core.lookup(emoji).then((h) => {
        if (h) for (const st of mirrors.values()) st.sig = '';
      });
    }
    if (!hit) return document.createTextNode(emoji);
    const span = document.createElement('span');
    span.textContent = emoji;
    span.style.cssText =
      `color:transparent!important;${FILL}:transparent!important;text-shadow:none!important;` +
      `background:url("${hit.url}") center/contain no-repeat!important;`;
    return span;
  }

  function textWithGlyphs(text) {
    const frag = document.createDocumentFragment();
    let last = 0;
    EMOJI_RE.lastIndex = 0;
    for (let m; (m = EMOJI_RE.exec(text)); ) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      frag.appendChild(glyph(m[0]));
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    return frag;
  }

  // A text-only copy of an editor's contents, with every element's look copied inline.
  function cloneEditor(src, budget) {
    if (src.nodeType === 3) return textWithGlyphs(src.data);
    if (src.nodeType !== 1 || --budget.left < 0) return null;
    const cs = getComputedStyle(src);
    if (cs.display === 'none' || cs.position === 'absolute' || cs.position === 'fixed') return null;
    const tag = src.nodeName.toUpperCase();
    if (tag === 'BR') return document.createElement('br');
    const inline = cs.display.startsWith('inline') || cs.display === 'contents';
    const el = document.createElement(inline ? 'span' : 'div');
    const s = el.style;
    copyProps(cs, s, TEXT_PROPS);
    copyProps(cs, s, INNER_PROPS);
    s.setProperty(FILL, 'currentcolor', 'important');
    s.borderStyle = 'solid';
    s.borderColor = 'transparent';
    s.background = 'none';
    if (REPLACED.has(tag)) {
      // Keep the space it takes up; the real one shows through from underneath.
      const r = src.getBoundingClientRect();
      if (s.display === 'inline') s.display = 'inline-block';
      s.width = r.width + 'px';
      s.height = r.height + 'px';
      s.visibility = 'hidden';
      return el;
    }
    for (const child of src.childNodes) {
      const c = cloneEditor(child, budget);
      if (c) el.appendChild(c);
    }
    return el;
  }

  function render(st) {
    const { field: f, el, kind } = st;
    st.sig = signature(st);
    hideText(st);
    const cs = getComputedStyle(f);
    const s = el.style;
    s.cssText = '';
    copyProps(cs, s, TEXT_PROPS);
    copyProps(cs, s, BOX_PROPS);

    const bl = parseFloat(cs.borderLeftWidth) || 0;
    const br = parseFloat(cs.borderRightWidth) || 0;
    const bt = parseFloat(cs.borderTopWidth) || 0;
    const bb = parseFloat(cs.borderBottomWidth) || 0;
    // Leave room for the field's scrollbars so lines wrap in the same places.
    const sbX = Math.max(0, f.offsetWidth - f.clientWidth - bl - br);
    const sbY = Math.max(0, f.offsetHeight - f.clientHeight - bt - bb);
    s.paddingRight = `calc(${cs.paddingRight} + ${sbX}px)`;
    s.paddingBottom = `calc(${cs.paddingBottom} + ${sbY}px)`;

    Object.assign(s, {
      position: 'absolute',
      left: f.offsetLeft + 'px',
      top: f.offsetTop + 'px',
      width: f.offsetWidth + 'px',
      height: f.offsetHeight + 'px',
      boxSizing: 'border-box',
      margin: '0',
      borderStyle: 'solid',
      borderColor: 'transparent',
      background: 'transparent',
      overflow: 'hidden',
      pointerEvents: 'none',
      userSelect: 'none',
      zIndex: cs.zIndex,
      transform: cs.transform,
      transformOrigin: cs.transformOrigin,
      opacity: cs.opacity,
      boxShadow: 'none',
      outline: 'none',
      minWidth: '0',
      maxWidth: 'none',
      minHeight: '0',
      maxHeight: 'none',
    });
    s.setProperty(FILL, 'currentcolor', 'important');

    let content;
    if (kind === 'input') {
      // Inputs are one line, centred vertically, and scroll sideways.
      const justify = { center: 'center', right: 'flex-end', end: 'flex-end' }[cs.textAlign] || 'flex-start';
      Object.assign(s, { display: 'flex', alignItems: 'center', justifyContent: justify, whiteSpace: 'pre' });
      content = document.createElement('span');
      content.style.cssText = 'flex:none;white-space:pre;';
      content.appendChild(textWithGlyphs(f.value));
    } else if (kind === 'textarea') {
      s.display = 'block';
      // A trailing newline still takes up a line in a textarea.
      content = textWithGlyphs(f.value.endsWith('\n') ? f.value + '​' : f.value);
    } else {
      s.display = 'block';
      content = document.createDocumentFragment();
      const budget = { left: MAX_EDITOR_NODES };
      for (const child of f.childNodes) {
        const c = cloneEditor(child, budget);
        if (c) content.appendChild(c);
      }
      if (budget.left < 0) return destroy(st); // too big to mirror cheaply
    }
    el.replaceChildren(content);
    syncScroll(st);
  }

  function syncScroll(st) {
    if (st.el.scrollTop !== st.field.scrollTop) st.el.scrollTop = st.field.scrollTop;
    if (st.el.scrollLeft !== st.field.scrollLeft) st.el.scrollLeft = st.field.scrollLeft;
  }

  // While any mirror is up, check every frame for typing, scrolling, resizing,
  // and values the site sets from script (those fire no events).
  function loop() {
    if (!raf && mirrors.size && running) raf = requestAnimationFrame(tick);
  }

  function tick() {
    raf = 0;
    for (const st of [...mirrors.values()]) {
      const f = st.field;
      if (!f.isConnected || !st.el.isConnected) {
        destroy(st);
        continue;
      }
      if (signature(st) !== st.sig) refresh(f, st.kind);
      else syncScroll(st);
    }
    loop();
  }

  // Typing: redraw right away so nothing flickers.
  document.addEventListener(
    'input',
    (e) => {
      const t = e.composedPath ? e.composedPath()[0] : e.target;
      watch(t);
      const st = mirrors.get(t) || mirrors.get(editableRoot(t));
      if (st) refresh(st.field, st.kind);
    },
    true
  );
  document.addEventListener('focusin', (e) => watch(e.composedPath ? e.composedPath()[0] : e.target), true);

  self.__multimojiFields = { watch, touch, start, stop, editableRoot, EDITABLE };

  // If content.js turned on before this file loaded, catch up now.
  if (core.isActive()) {
    start();
    document.querySelectorAll('input,textarea,' + EDITABLE).forEach(watch);
  }
})();
