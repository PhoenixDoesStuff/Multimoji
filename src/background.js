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
