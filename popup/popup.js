'use strict';

const api = globalThis.browser ?? chrome;
const { SETS, DEFAULTS, getSet, candidates } = self.Multimoji;
const PREVIEW = ['😀', '😂', '🥺', '❤️', '👍', '🔥', '🎉', '🐸'];

const $ = (id) => document.getElementById(id);
let settings = null;
let host = null;

// ---------- storage ----------

async function load() {
  settings = Object.assign({}, DEFAULTS, await api.storage.sync.get(DEFAULTS));
  // Add any sets introduced by an update to the end of the list.
  const known = settings.order.filter((id) => getSet(id));
  settings.order = [...known, ...SETS.map((s) => s.id).filter((id) => !known.includes(id))];
  settings.chain = settings.chain.filter((id) => getSet(id));
}

let statusTimer = 0;
async function save(patch) {
  Object.assign(settings, patch);
  await api.storage.sync.set(patch);
  $('status').textContent = 'Saved';
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => ($('status').textContent = ''), 1200);
}

// The chain is the switched-on sets, in list order.
function chainFromOrder(order, on) {
  return order.filter((id) => on.has(id));
}

// ---------- active tab ----------

async function findHost() {
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    const url = new URL(tab.url);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.hostname;
  } catch {}
  return null;
}

// ---------- rendering ----------

function previewImg(set, emoji) {
  const img = document.createElement('img');
  const urls = candidates(set, emoji);
  let i = 0;
  img.alt = emoji;
  img.onerror = () => {
    if (++i < urls.length) img.src = urls[i];
    else img.remove();
  };
  img.src = urls[0];
  return img;
}

function renderSets() {
  const list = $('sets');
  list.textContent = '';
  const on = new Set(settings.chain);
  let rank = 0;

  for (const id of settings.order) {
    const set = getSet(id);
    const li = document.createElement('li');
    li.className = 'set' + (on.has(id) ? ' on' : '');
    li.dataset.id = id;
    li.draggable = true;
    li.tabIndex = 0;
    li.title = 'Drag, or press Alt+↑ / Alt+↓, to reorder';

    const grip = document.createElement('span');
    grip.className = 'grip';
    grip.textContent = '⋮⋮';

    const badge = document.createElement('span');
    badge.className = 'rank';
    badge.textContent = on.has(id) ? String(++rank) : '–';

    const info = document.createElement('div');
    info.className = 'info';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = set.name;
    if (id === 'discord') {
      const d = document.createElement('span');
      d.className = 'badge';
      d.textContent = 'Default';
      name.appendChild(d);
    }
    const note = document.createElement('div');
    note.className = 'note';
    note.textContent = set.note;
    const preview = document.createElement('div');
    preview.className = 'preview';
    PREVIEW.forEach((e) => preview.appendChild(previewImg(set, e)));
    info.append(name, note, preview);

    const sw = document.createElement('label');
    sw.className = 'switch';
    sw.title = on.has(id) ? 'Turn off ' + set.name : 'Turn on ' + set.name;
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = on.has(id);
    box.setAttribute('aria-label', set.name);
    box.addEventListener('change', () => {
      const next = new Set(settings.chain);
      box.checked ? next.add(id) : next.delete(id);
      save({ chain: chainFromOrder(settings.order, next) }).then(render);
    });
    const track = document.createElement('span');
    track.className = 'track';
    sw.append(box, track);

    li.append(grip, badge, info, sw);
    li.addEventListener('keydown', (e) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const from = settings.order.indexOf(id);
      const to = from + (e.key === 'ArrowUp' ? -1 : 1);
      if (to < 0 || to >= settings.order.length) return;
      move(id, to).then(() => list.querySelector(`[data-id="${id}"]`)?.focus());
    });
    list.appendChild(li);
  }
}

function renderSite() {
  const section = $('site-section');
  if (!host) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  $('site-host').textContent = host;
  const select = $('site-mode');
  select.textContent = '';
  const add = (value, label) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    select.appendChild(o);
  };
  add('', 'Use my sets');
  SETS.forEach((s) => add(s.id, 'Always ' + s.name));
  add('off', 'Off on this site');
  select.value = settings.sites[host] || '';
}

function render() {
  $('enabled').checked = settings.enabled;
  $('main').classList.toggle('off', !settings.enabled);
  $('swap-images').checked = settings.swapImages !== false;
  renderSite();
  renderSets();
}

// ---------- reordering ----------

async function move(id, toIndex) {
  const order = settings.order.filter((x) => x !== id);
  order.splice(toIndex, 0, id);
  await save({ order, chain: chainFromOrder(order, new Set(settings.chain)) });
  render();
}

function setupDrag() {
  const list = $('sets');
  let dragId = null;
  const clearMarks = () =>
    list.querySelectorAll('.drop-before,.drop-after').forEach((el) => el.classList.remove('drop-before', 'drop-after'));

  list.addEventListener('dragstart', (e) => {
    const li = e.target.closest('.set');
    if (!li) return;
    dragId = li.dataset.id;
    li.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
  });
  list.addEventListener('dragend', (e) => {
    e.target.closest('.set')?.classList.remove('dragging');
    clearMarks();
    dragId = null;
  });
  list.addEventListener('dragover', (e) => {
    const li = e.target.closest('.set');
    if (!dragId || !li) return;
    e.preventDefault();
    clearMarks();
    if (li.dataset.id === dragId) return;
    const after = e.clientY > li.getBoundingClientRect().top + li.offsetHeight / 2;
    li.classList.add(after ? 'drop-after' : 'drop-before');
  });
  list.addEventListener('drop', (e) => {
    const li = e.target.closest('.set');
    if (!dragId || !li) return;
    e.preventDefault();
    const target = li.dataset.id;
    const after = li.classList.contains('drop-after');
    clearMarks();
    if (target === dragId) return;
    const without = settings.order.filter((x) => x !== dragId);
    move(dragId, without.indexOf(target) + (after ? 1 : 0));
  });
}

// ---------- updates ----------

function timeAgo(ms) {
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return min + ' min ago';
  const h = Math.round(min / 60);
  return h < 24 ? h + ' h ago' : Math.round(h / 24) + ' d ago';
}

function renderUpdate(state) {
  const box = $('update');
  const current = api.runtime.getManifest().version;
  $('version').textContent = 'v' + current;
  box.classList.remove('available', 'error');
  $('update-actions').hidden = true;
  $('update-help').hidden = true;
  if (!state) return;
  let text;
  if (state.error === 'not-found') {
    box.classList.add('error');
    text = "Can't see the GitHub repo. It needs to be public for update checks.";
  } else if (state.error) {
    box.classList.add('error');
    text = "Couldn't reach GitHub. Try again later.";
  } else if (state.available) {
    box.classList.add('available');
    text = 'Version ' + state.latest + ' is available';
    $('get-update').href = state.zip;
    $('open-repo').href = state.repo + '/commits/main';
    $('update-actions').hidden = false;
    $('update-help').hidden = false;
  } else {
    text = 'Up to date · checked ' + timeAgo(state.checkedAt);
  }
  $('update-status').textContent = text;
}

async function checkNow() {
  const btn = $('check');
  btn.disabled = true;
  $('update-status').textContent = 'Checking GitHub…';
  let state = null;
  try {
    state = await api.runtime.sendMessage({ type: 'check-updates' });
  } catch {}
  renderUpdate(state || { error: 'offline' });
  btn.disabled = false;
}

// ---------- wiring ----------

async function init() {
  [host] = await Promise.all([findHost(), load()]);
  render();
  setupDrag();
  const { update } = await api.storage.local.get('update');
  renderUpdate(update);
  $('check').addEventListener('click', checkNow);

  $('enabled').addEventListener('change', (e) => save({ enabled: e.target.checked }).then(render));
  $('swap-images').addEventListener('change', (e) => save({ swapImages: e.target.checked }));
  $('site-mode').addEventListener('change', (e) => {
    const sites = Object.assign({}, settings.sites);
    if (e.target.value) sites[host] = e.target.value;
    else delete sites[host];
    save({ sites });
  });
  $('reset').addEventListener('click', () =>
    save({ enabled: true, order: DEFAULTS.order, chain: DEFAULTS.chain, swapImages: true }).then(render)
  );
}

init();
