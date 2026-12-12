// Test-only stand-in for the extension APIs, so the real scripts can run on a plain page.
// storage lives in localStorage; frames on the same origin see each other's changes.
(function () {
  'use strict';
  const KEY = 'multimoji-test-settings';
  const read = () => JSON.parse(localStorage.getItem(KEY) || '{}');
  const messageListeners = [];
  const changeListeners = [];
  const fire = (changes) => changeListeners.forEach((f) => f(changes, 'sync'));

  window.addEventListener('storage', (e) => {
    if (e.key === KEY) fire({});
  });

  window.chrome = {
    runtime: {
      onMessage: { addListener: (f) => messageListeners.push(f) },
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      getManifest: () => ({ version: '1.1.0' }),
      getURL: (p) => new URL('../' + p, location.href).href,
      reload: () => location.reload(),
      sendMessage: (msg) =>
        new Promise((resolve) => {
          for (const f of window.parent.__mmMessageListeners || messageListeners) {
            if (f(msg, {}, resolve) === true) return;
          }
          resolve(undefined);
        }),
    },
    storage: {
      sync: {
        get: async (defaults) => Object.assign({}, defaults || {}, read()),
        set: async (patch) => {
          localStorage.setItem(KEY, JSON.stringify(Object.assign(read(), patch)));
          fire(patch);
        },
      },
      local: {
        get: async (k) => ({ [k]: JSON.parse(localStorage.getItem('mm-local-' + k) || 'null') || undefined }),
        set: async (o) => Object.entries(o).forEach(([k, v]) => localStorage.setItem('mm-local-' + k, JSON.stringify(v))),
      },
      onChanged: { addListener: (f) => changeListeners.push(f) },
    },
    alarms: { create() {}, onAlarm: { addListener() {} } },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    tabs: { query: async () => [{ url: 'https://example.com/' }] },
  };
  window.__mmMessageListeners = messageListeners;
})();
