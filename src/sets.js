// Shared emoji set definitions, used by the content script, background and popup.
(function (root) {
  'use strict';

  // Each set maps an emoji's codepoints to an image URL on a public CDN.
  // `upper` = filenames use uppercase hex. Versions are pinned so images never change under you.
  const SETS = [
    {
      id: 'discord',
      name: 'Discord',
      note: 'Twemoji 17, the set Discord ships',
      base: 'https://cdn.jsdelivr.net/gh/jdecked/twemoji@17.0.3/assets/svg/',
      ext: 'svg',
    },
    {
      id: 'twitter',
      name: 'Twitter / X',
      note: 'Original Twemoji 14 from Twitter',
      base: 'https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg/',
      ext: 'svg',
    },
    {
      id: 'apple',
      name: 'Apple',
      note: 'iOS / macOS',
      base: 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple@16.0.0/img/apple/64/',
      ext: 'png',
    },
    {
      id: 'google',
      name: 'Google / Android',
      note: 'Noto Color Emoji',
      base: 'https://cdn.jsdelivr.net/npm/emoji-datasource-google@16.0.0/img/google/64/',
      ext: 'png',
    },
    {
      id: 'facebook',
      name: 'Facebook',
      note: 'Meta / Messenger',
      base: 'https://cdn.jsdelivr.net/npm/emoji-datasource-facebook@16.0.0/img/facebook/64/',
      ext: 'png',
    },
    {
      id: 'fluent3d',
      name: 'Microsoft 3D',
      note: 'Fluent Emoji 3D (Teams)',
      base: 'https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/',
      ext: 'webp',
    },
    {
      id: 'fluentflat',
      name: 'Microsoft Flat',
      note: 'Fluent Emoji Flat',
      base: 'https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-flat@1.1.0/assets/',
      ext: 'svg',
    },
    {
      id: 'openmoji',
      name: 'OpenMoji',
      note: 'Open-source, hand-drawn style',
      base: 'https://cdn.jsdelivr.net/npm/openmoji@17.0.0/color/svg/',
      ext: 'svg',
      upper: true,
    },
  ];

  const DEFAULTS = {
    enabled: true,
    // Every set in the order shown in the popup.
    order: SETS.map((s) => s.id),
    // The sets that are switched on, top to bottom. The first one that has an emoji wins.
    chain: ['discord'],
    // Per-site override: hostname -> set id, or 'off'.
    sites: {},
    // Also restyle emoji images a site already draws (Twitter, Discord, Facebook...).
    swapImages: true,
  };

  const byId = new Map(SETS.map((s) => [s.id, s]));

  function getSet(id) {
    return byId.get(id) || null;
  }

  function codepoints(emoji) {
    return Array.from(emoji, (c) => c.codePointAt(0).toString(16));
  }

  // CDNs disagree on whether U+FE0F is part of the filename and whether hex is
  // padded to 4 digits, so try each spelling in turn.
  function candidates(set, emoji) {
    const cps = codepoints(emoji);
    const noVs = cps.filter((c) => c !== 'fe0f');
    const pad = (list) => list.map((c) => c.padStart(4, '0'));
    const names = [cps, noVs, pad(cps), pad(noVs)].map((l) => l.join('-'));
    return [...new Set(names)].map(
      (n) => set.base + (set.upper ? n.toUpperCase() : n) + '.' + set.ext
    );
  }

  // Sets to try for a page, in order, or [] when Multimoji is off there.
  function chainFor(settings, hostname) {
    const s = Object.assign({}, DEFAULTS, settings);
    if (!s.enabled) return [];
    const site = hostname ? s.sites[hostname] : undefined;
    if (site === 'off') return [];
    const chain = s.chain.filter((id) => byId.has(id));
    if (site && byId.has(site)) return [site, ...chain.filter((id) => id !== site)];
    return chain;
  }

  root.Multimoji = { SETS, DEFAULTS, getSet, candidates, chainFor };
})(typeof self !== 'undefined' ? self : this);
