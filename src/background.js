// Fetches emoji images for content scripts. Doing it here (not in the page)
// means a site's Content-Security-Policy can't block the CDN.
'use strict';

if (typeof importScripts === 'function' && !self.Multimoji) importScripts('sets.js');

const api = globalThis.browser ?? chrome;
const { DEFAULTS, getSet, candidates } = self.Multimoji;

const MAX_MEMO = 4000;
const memo = new Map(); // "set|emoji" -> Promise<dataURL|null>

function toDataURL(type, buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return `data:${type};base64,${btoa(bin)}`;
}

async function fetchFromSet(setId, emoji) {
  const set = getSet(setId);
  if (!set) return null;
  let networkError = false;
  for (const url of candidates(set, emoji)) {
    try {
      const res = await fetch(url, { cache: 'force-cache' });
      const type = (res.headers.get('content-type') || '').split(';')[0];
      if (res.ok && type.startsWith('image/')) return toDataURL(type, await res.arrayBuffer());
    } catch {
      networkError = true;
    }
  }
  // Don't remember a miss that was really just a dropped connection.
  if (networkError) memo.delete(setId + '|' + emoji);
  return null;
}

function resolve(setId, emoji) {
  const key = setId + '|' + emoji;
  let p = memo.get(key);
  if (!p) {
    if (memo.size >= MAX_MEMO) memo.delete(memo.keys().next().value);
    p = fetchFromSet(setId, emoji);
    memo.set(key, p);
  }
  return p;
}

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'resolve' || typeof msg.emoji !== 'string' || !Array.isArray(msg.chain)) {
    return false;
  }
  (async () => {
    for (const id of msg.chain) {
      const url = await resolve(id, msg.emoji);
      if (url) return { url, set: id };
    }
    return null;
  })().then(sendResponse, () => sendResponse(null));
  return true; // keep the channel open for the async reply
});

api.runtime.onInstalled.addListener(async () => {
  const current = await api.storage.sync.get(null);
  const fill = {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in current)) fill[k] = v;
  if (Object.keys(fill).length) await api.storage.sync.set(fill);
});

// ---------- updates ----------
//
// Multimoji is installed from GitHub, not a store, so it checks the repo itself:
// the version in manifest.json on the main branch is the latest release.
// - Every 6 hours (and on demand from the popup) it compares that with the
//   installed version and puts a NEW badge on the toolbar icon if it's newer.
// - Every minute it compares the manifest on disk with the one that's running.
//   When update.ps1 (or git pull) has replaced the files, it reloads itself so
//   the update takes effect without a trip to the extensions page.

const REPO = 'PhoenixDoesStuff/Multimoji';
const REMOTE_MANIFEST = `https://raw.githubusercontent.com/${REPO}/main/manifest.json`;
const REPO_URL = `https://github.com/${REPO}`;
const ZIP_URL = `https://github.com/${REPO}/archive/refs/heads/main.zip`;

function isNewer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0;
  }
  return false;
}

async function setBadge(state) {
  const on = !!(state && state.available);
  await api.action.setBadgeText({ text: on ? 'NEW' : '' });
  if (on) await api.action.setBadgeBackgroundColor({ color: '#23a55a' });
}

async function checkForUpdates() {
  const current = api.runtime.getManifest().version;
  let state;
  try {
    const res = await fetch(`${REMOTE_MANIFEST}?t=${Date.now()}`, { cache: 'no-store' });
    if (res.status === 404) throw new Error('not-found');
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const latest = (await res.json()).version;
    state = { current, latest, available: isNewer(latest, current), checkedAt: Date.now() };
  } catch (e) {
    state = { current, error: e.message === 'not-found' ? 'not-found' : 'offline', checkedAt: Date.now() };
  }
  state.repo = REPO_URL;
  state.zip = ZIP_URL;
  await api.storage.local.set({ update: state });
  await setBadge(state);
  return state;
}

// Reload when the files on disk are a different version than the one running.
async function reloadIfFilesChanged() {
  try {
    const res = await fetch(api.runtime.getURL('manifest.json'), { cache: 'no-store' });
    const onDisk = (await res.json()).version;
    if (onDisk && onDisk !== api.runtime.getManifest().version) api.runtime.reload();
  } catch {}
}

function scheduleAlarms() {
  api.alarms.create('update-check', { delayInMinutes: 1, periodInMinutes: 360 });
  api.alarms.create('files-check', { delayInMinutes: 1, periodInMinutes: 1 });
}

api.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'update-check') checkForUpdates();
  if (alarm.name === 'files-check') reloadIfFilesChanged();
});

api.runtime.onInstalled.addListener(() => {
  scheduleAlarms();
  checkForUpdates();
});
api.runtime.onStartup.addListener(() => {
  scheduleAlarms();
  checkForUpdates();
});

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'check-updates') {
    checkForUpdates().then(sendResponse, () => sendResponse(null));
    return true;
  }
  return false;
});
