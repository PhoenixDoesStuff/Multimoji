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
  const MAYBE_EMOJI_RE = /[©®‼-㊙\uD83C-\uD83E]/;
  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'CODE', 'KBD',
    'SAMP', 'VAR', 'IFRAME', 'CANVAS', 'SVG', 'MATH', 'TEMPLATE', 'TITLE',
  ]);
  const SKIP_SELECTOR =
    'script,style,noscript,textarea,input,select,option,code,kbd,samp,var,svg,math,template,' +
    '[contenteditable]:not([contenteditable="false"]),.multimoji-ignore';
  const EMOJI_IMG_HINT = /emoji|twemoji|emoticon/i;

  let chain = [];
  let swapImages = true;
  let generation = 0;
  let lookups = new Map(); // emoji -> Promise<{url,set}|null>

  const ours = new WeakSet(); // nodes Multimoji inserted
  const tracked = new Map(); // original text node -> { original, data, added: Node[] }
  const swapped = new Map(); // site <img> -> { src, srcset, url }

  // ---------- lookups ----------

  function lookup(emoji) {
    let p = lookups.get(emoji);
    if (!p) {
      p = Promise.resolve()
        .then(() => api.runtime.sendMessage({ type: 'resolve', chain, emoji }))
        .catch(() => null); // e.g. the extension was reloaded
      lookups.set(emoji, p);
    }
    return p;
  }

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

  function scan(root) {
    if (!root.isConnected || ours.has(root)) return;
    if (root.nodeType === 3) {
      if (!isSkipped(root)) processText(root);
      return;
    }
    if (root.nodeType !== 1 || isSkipped(root)) return;
    if (root.nodeName === 'IMG') return processImg(root);

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 3) {
          return MAYBE_EMOJI_RE.test(n.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        }
        if (SKIP_TAGS.has(n.nodeName.toUpperCase())) return NodeFilter.FILTER_REJECT;
        const ce = n.getAttribute('contenteditable');
        if (ce !== null && ce !== 'false') return NodeFilter.FILTER_REJECT;
        if (n.classList.contains('multimoji-ignore')) return NodeFilter.FILTER_REJECT;
        if (n.nodeName === 'IMG') processImg(n);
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

  const observer = new MutationObserver((records) => {
    for (const r of records) {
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
        if (!ours.has(r.target)) schedule(r.target);
      } else if (r.type === 'attributes' && r.target.nodeName === 'IMG' && !ours.has(r.target)) {
        const img = r.target;
        const entry = swapped.get(img);
        if (entry && img.getAttribute('src') === entry.url) continue; // our own edit
        swapped.delete(img);
        schedule(img);
      }
    }
  });

  function start() {
    if (!document.body) return;
    scan(document.body);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['src', 'alt'],
    });
  }

  function stop() {
    observer.disconnect();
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
