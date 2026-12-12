# Multimoji

A browser extension that shows emoji on every website in the style you choose. It uses Discord's emoji by default.

**Sets:** Discord · Twitter / X · Apple · Google / Android · Facebook · Microsoft 3D · Microsoft Flat · OpenMoji

## Features

- **Use more than one set.** Turn on as many sets as you like and drag them into order. Each emoji comes from the top set; if that set doesn't have it (newer emoji, for example), the next set down is used, and then your system font.
- **Per-site override.** From the popup, set the site you're on to always use one set, or switch Multimoji off there.
- **Works on live pages.** Emoji in chats, feeds and other content that loads after the page are replaced as they appear.
- **Restyles emoji images too.** Sites that already draw emoji as images (Twitter, Discord, Facebook…) get your set as well. You can turn this off.
- **Copy and paste keeps real emoji.** Copying text gives you the actual emoji characters, not images.
- **Leaves typing alone.** Text boxes, editors, and code blocks are never changed.

## Install

### Chrome, Edge, Brave, Opera
1. Download this repo (**Code → Download ZIP**) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the `Multimoji` folder (the one with `manifest.json`).

### Firefox (121+)
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick `manifest.json`.
3. If emoji don't change, open `about:addons` → Multimoji → **Permissions** and allow access to websites.

## How it works

- `src/content.js` finds emoji in page text with the `\p{RGI_Emoji}` regex and swaps them for `<img>` tags. It watches the page with a `MutationObserver` for new content. The site's own text nodes are kept in place, so frameworks like React keep working.
- `src/background.js` fetches each image from jsDelivr and hands it back as a data URL, so a site's Content-Security-Policy can't block it. Images are cached.
- `src/sets.js` defines the sets and the URL rules for each one.
- `popup/` is the settings popup. Settings are stored in `storage.sync`, so they follow you between browsers you're signed in to.

### Adding a set
Add an entry to `SETS` in `src/sets.js` with a `base` URL and file `ext`. Filenames are the emoji's codepoints in hex joined by `-` (for example `1f468-200d-1f4bb`); set `upper: true` if the CDN uses uppercase hex.

## Development

- `node tools/make-icons.js` redraws the icons in `icons/`.
- `test/index.html` runs the real content script and popup on a normal page, using a stand-in for the extension APIs. Serve the folder with any static server, for example `npx http-server . -p 5322`, then open `http://localhost:5322/test/`.

## Credits and licenses

Multimoji doesn't include any emoji artwork. It loads images from public CDNs, and each set belongs to its owner:

- Discord / Twitter: [Twemoji](https://github.com/jdecked/twemoji), CC-BY 4.0
- Apple, Google, Facebook: from [emoji-datasource](https://github.com/iamcal/emoji-data); the artwork © Apple, Google and Meta
- Microsoft: [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) (MIT), via [@lobehub/fluent-emoji](https://github.com/lobehub/lobe-ui)
- [OpenMoji](https://openmoji.org), CC BY-SA 4.0

Discord's emoji are based on Twemoji, so the Discord and Twitter / X sets look alike. Discord uses the newer, maintained Twemoji 17 (with more emoji); Twitter / X uses Twitter's original Twemoji 14.

The extension's code is under the MIT License (see `LICENSE`).
