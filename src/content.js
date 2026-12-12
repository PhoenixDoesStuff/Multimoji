// Replaces emoji on the page with images from the chosen emoji sets.
(() => {
  'use strict';
  if (window.__multimojiLoaded) return;
  window.__multimojiLoaded = true;

  const api = globalThis.browser ?? chrome;
  const { DEFAULTS, chainFor } = self.Multimoji;

  const EMOJI_RE = /\p{RGI_Emoji}/gv;
  const ONLY_EMOJI_RE = /^\p{RGI_Emoji}$/v;
  // Every RGI emoji contains at least one of these code units; a cheap pre-check.
  const MAYBE_EMOJI_RE = /[\u00A9\u00AE\u203C-\u3299\uD83C-\uD83E]/;
  // Places that can't hold an <img>. Text boxes and editors are handled by fields.js.
  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'IFRAME', 'CANVAS',
    'SVG', 'MATH', 'TEMPLATE', 'TITLE',
  ]);
  const EDITABLE = '[contenteditable]:not([contenteditable="false"])';
  const SKIP_SELECTOR =
    'script,style,noscript,textarea,input,select,option,svg,math,template,' +
    EDITABLE + ',.multimoji-ignore,.multimoji-mirror';
  const EMOJI_IMG_HINT = /emoji|twemoji|emoticon/i;
  // Same as content.css, for shadow roots (page stylesheets don't reach inside them).
  const IMG_CSS =
    'img.multimoji{display:inline!important;width:1.2em!important;height:1.2em!important;' +
    'min-width:0!important;max-width:none!important;min-height:0!important;max-height:none!important;' +
    'margin:0 .05em!important;padding:0!important;border:0!important;background:none!important;' +
    'box-shadow:none!important;vertical-align:-.22em!important;object-fit:contain!important;float:none!important}';

  let chain = [];
  let swapImages = true;
  let generation = 0;
  let lookups = new Map(); // emoji -> Promise<{url,set}|null>
  let settled = new Map(); // emoji -> {url,set}|null, once known

  const ours = new WeakSet(); // nodes Multimoji inserted
  const tracked = new Map(); // original text node -> { original, data, added: Node[] }
  const swapped = new Map(); // site <img> -> { src, srcset, url }
  const shadowRoots = new Set(); // open/closed shadow roots being watched

  // ---------- lookups ----------

  function lookup(emoji) {
    let p = lookups.get(emoji);
    if (!p) {
      const known = settled;
      p = Promise.resolve()
        .then(() => api.runtime.sendMessage({ type: 'resolve', chain, emoji }))
        .catch(() => null) // e.g. the extension was reloaded
        .then((hit) => {
          known.set(emoji, hit || null);
          return hit || null;
        });
      lookups.set(emoji, p);
    }
    return p;
  }

  // Shared with fields.js, which loads after this file.
  self.__multimoji = {
    lookup,
    ours,
    isActive: () => chain.length > 0,
    get settled() {
      return settled;
    },
  };
  const fields = () => self.__multimojiFields;

  // ---------- text ----------

  function makeImg(emoji, hit) {
    const img = document.createElement('img');
    img.className = 'multimoji';
    img.src = hit.url;
    img.alt = emoji;
    img.title = emoji;
    img.draggable = false;
    img.dataset.multimojiSet = hit.set;
    ours.add(img);
    return img;
  }

  function isSkipped(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el) return true;
    if (document.designMode === 'on') return true;
    return !!el.closest(SKIP_SELECTOR);
  }

  async function processText(node) {
    const text = node.data;
    if (!MAYBE_EMOJI_RE.test(text) || tracked.has(node)) return;
    const found = text.match(EMOJI_RE);
    if (!found) return;

    const gen = generation;
    const unique = [...new Set(found)];
    const hits = new Map();
    (await Promise.all(unique.map(lookup))).forEach((hit, i) => hits.set(unique[i], hit));

    // The page may have moved on while we waited.
    if (gen !== generation || !node.isConnected || node.data !== text || tracked.has(node)) return;
    if (![...hits.values()].some(Boolean)) return;

    // Split into [text, img, text, img, ...]. Emoji no set has stay as text.
    const pieces = [];
    let buf = '';
    let last = 0;
    EMOJI_RE.lastIndex = 0;
    for (let m; (m = EMOJI_RE.exec(text)); ) {
      buf += text.slice(last, m.index);
      last = m.index + m[0].length;
      const hit = hits.get(m[0]);
      if (hit) {
        pieces.push(buf, makeImg(m[0], hit));
        buf = '';
      } else {
        buf += m[0];
      }
    }
    pieces.push(buf + text.slice(last));

    // Keep the site's own text node in place (frameworks like React hold on to
    // it) and put the rest after it.
    const added = [];
    const frag = document.createDocumentFragment();
    for (let i = 1; i < pieces.length; i++) {
      let piece = pieces[i];
      if (typeof piece === 'string') {
        if (!piece) continue;
        piece = document.createTextNode(piece);
        ours.add(piece);
      }
      frag.appendChild(piece);
      added.push(piece);
    }
    tracked.set(node, { original: text, data: pieces[0], added });
    node.data = pieces[0];
    node.after(frag);
  }

  function removeAdded(entry) {
    for (const n of entry.added) n.remove();
  }

  // ---------- site emoji images ----------

  function processImg(img) {
    if (!swapImages || ours.has(img) || swapped.has(img)) return;
    const alt = img.getAttribute('alt');
    if (!alt || alt.length > 40 || !ONLY_EMOJI_RE.test(alt)) return;
    const src = img.getAttribute('src') || '';
    if (!EMOJI_IMG_HINT.test(src + ' ' + img.className)) return;
    const gen = generation;
    lookup(alt).then((hit) => {
      if (!hit || gen !== generation || swapped.has(img) || img.getAttribute('alt') !== alt) return;
      swapped.set(img, { src: img.getAttribute('src'), srcset: img.getAttribute('srcset'), url: hit.url });
      img.removeAttribute('srcset');
      img.src = hit.url;
      img.dataset.multimojiSet = hit.set;
    });
  }

  function restoreImg(img, entry) {
    if (img.getAttribute('src') === entry.url) {
      if (entry.src != null) img.setAttribute('src', entry.src);
      if (entry.srcset != null) img.setAttribute('srcset', entry.srcset);
    }
    delete img.dataset.multimojiSet;
  }

  // ---------- scanning ----------

  // Text boxes and editors get an overlay (fields.js) instead of <img> tags.
  function watchField(el) {
    const f = fields();
    if (f) f.watch(el);
  }

  // Shadow DOM: web components keep their text in a separate tree.
  function shadowOf(el) {
    if (el.shadowRoot) return el.shadowRoot;
    try {
      if (api.dom && api.dom.openOrClosedShadowRoot) return api.dom.openOrClosedShadowRoot(el); // Chrome
      if (el.openOrClosedShadowRoot) return el.openOrClosedShadowRoot; // Firefox
    } catch {}
    return null;
  }

  let shadowSheet = null;
  function addShadowRoot(sr) {
    if (shadowRoots.has(sr)) return;
    shadowRoots.add(sr);
    try {
      if (!shadowSheet) {
        shadowSheet = new CSSStyleSheet();
        shadowSheet.replaceSync(IMG_CSS);
      }
      if (!sr.adoptedStyleSheets.includes(shadowSheet)) {
        sr.adoptedStyleSheets = [...sr.adoptedStyleSheets, shadowSheet];
      }
    } catch {
      const style = document.createElement('style');
      style.textContent = IMG_CSS;
      ours.add(style);
      sr.appendChild(style);
    }
    observer.observe(sr, OBSERVE);
    scan(sr);
  }

  function scan(root) {
    if (!root.isConnected || ours.has(root)) return;
    if (root.nodeType === 3) {
      if (!isSkipped(root)) processText(root);
      else if (root.parentElement && root.parentElement.closest(EDITABLE)) fields()?.touch(root);
      return;
    }
    if (root.nodeType === 1) {
      if (root.nodeName === 'INPUT' || root.nodeName === 'TEXTAREA') return watchField(root);
      if (root.closest(EDITABLE)) watchField(fields()?.editableRoot(root) || root);
      else if (isSkipped(root)) return;
      if (root.nodeName === 'IMG') return processImg(root);
      const sr = shadowOf(root);
      if (sr) addShadowRoot(sr);
    } else if (root.nodeType !== 11) {
      return; // only elements and shadow roots / fragments below here
    }

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 3) {
          if (!MAYBE_EMOJI_RE.test(n.data)) return NodeFilter.FILTER_SKIP;
          // Text inside an editor is drawn by its overlay, not replaced.
          return n.parentElement && n.parentElement.closest(EDITABLE)
            ? NodeFilter.FILTER_SKIP
            : NodeFilter.FILTER_ACCEPT;
        }
        const tag = n.nodeName.toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA') {
          watchField(n);
          return NodeFilter.FILTER_REJECT;
        }
        if (SKIP_TAGS.has(tag)) return NodeFilter.FILTER_REJECT;
        if (n.classList.contains('multimoji-ignore') || n.classList.contains('multimoji-mirror')) {
          return NodeFilter.FILTER_REJECT;
        }
        const ce = n.getAttribute('contenteditable');
        if (ce !== null && ce !== 'false') watchField(n);
        if (tag === 'IMG') processImg(n);
        const sr = shadowOf(n);
        if (sr) addShadowRoot(sr);
        return NodeFilter.FILTER_SKIP;
      },
    });
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    texts.forEach(processText);
  }

  const pending = new Set();
  let flushTimer = 0;

  function schedule(node) {
    pending.add(node);
    if (!flushTimer) flushTimer = setTimeout(flush, 40);
  }

  function flush() {
    flushTimer = 0;
    const nodes = [...pending];
    pending.clear();
    nodes.forEach(scan);
    if (tracked.size > 5000) prune();
  }

  function prune() {
    for (const [node, entry] of tracked) {
      if (!node.isConnected) {
        removeAdded(entry);
        tracked.delete(node);
      }
    }
    for (const img of swapped.keys()) if (!img.isConnected) swapped.delete(img);
  }

  const OBSERVE = {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['src', 'alt'],
  };

  const inMirror = (n) => {
    const el = n.nodeType === 1 ? n : n.parentElement;
    return !!(el && el.closest('.multimoji-mirror'));
  };

  const observer = new MutationObserver((records) => {
    const editors = new Set();
    for (const r of records) {
      if (ours.has(r.target) || inMirror(r.target)) continue;
      // Edits inside a rich-text editor: redraw its overlay before the next paint.
      if (r.type !== 'attributes') {
        const el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
        if (el && el.closest(EDITABLE)) editors.add(r.target);
      }
      if (r.type === 'childList') {
        for (const n of r.addedNodes) if (!ours.has(n)) schedule(n);
        for (const n of r.removedNodes) {
          const entry = tracked.get(n);
          if (entry) {
            removeAdded(entry); // the site removed its text, so take our pieces with it
            tracked.delete(n);
          }
        }
      } else if (r.type === 'characterData') {
        const entry = tracked.get(r.target);
        if (entry) {
          if (r.target.data === entry.data) continue; // our own edit
          removeAdded(entry);
          tracked.delete(r.target);
        }
        schedule(r.target);
      } else if (r.type === 'attributes' && r.target.nodeName === 'IMG') {
        const img = r.target;
        const entry = swapped.get(img);
        if (entry && img.getAttribute('src') === entry.url) continue; // our own edit
        swapped.delete(img);
        schedule(img);
      }
    }
    const f = fields();
    if (f) editors.forEach((n) => f.touch(n));
  });

  function start() {
    if (!document.body) return;
    fields()?.start();
    observer.observe(document.body, OBSERVE);
    scan(document.body);
  }

  function stop() {
    observer.disconnect();
    fields()?.stop();
    clearTimeout(flushTimer);
    flushTimer = 0;
    pending.clear();
    for (const [node, entry] of tracked) {
      removeAdded(entry);
      if (node.data === entry.data) node.data = entry.original;
    }
    tracked.clear();
    for (const [img, entry] of swapped) restoreImg(img, entry);
    swapped.clear();
    shadowRoots.clear(); // observe() is re-attached on the next scan
  }

  // ---------- copy: put the real emoji on the clipboard ----------

  document.addEventListener('copy', (e) => {
    const sel = document.getSelection();
    if (!sel || !sel.rangeCount || !e.clipboardData) return;
    const frag = sel.getRangeAt(0).cloneContents();
    const imgs = frag.querySelectorAll('img.multimoji');
    if (!imgs.length) return;
    imgs.forEach((img) => img.replaceWith(img.alt));
    const box = document.createElement('div');
    box.className = 'multimoji-ignore';
    box.style.cssText = 'position:fixed;left:-99999px;top:0;white-space:pre-wrap';
    box.appendChild(frag);
    document.documentElement.appendChild(box);
    e.clipboardData.setData('text/plain', box.innerText);
    e.clipboardData.setData('text/html', box.innerHTML);
    box.remove();
    e.preventDefault();
  });

  // ---------- settings ----------

  async function apply() {
    let settings;
    try {
      settings = await api.storage.sync.get(DEFAULTS);
    } catch {
      return;
    }
    const next = chainFor(settings, location.hostname);
    const nextSwap = settings.swapImages !== false;
    if (next.join() === chain.join() && nextSwap === swapImages && generation) return;
    stop();
    generation++;
    lookups = new Map();
    chain = next;
    swapImages = nextSwap;
    if (chain.length) start();
  }

  api.storage.onChanged.addListener((_changes, area) => {
    if (area === 'sync') apply();
  });

  apply();
})();
