'use strict';

// Run from the checkout with Playwright and its Chromium browser installed:
//   node tools/build-game-share-pages.cjs
// Commit the generated games/share pages and artwork alongside gallery changes.
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const gallery = path.resolve(__dirname, '../games');
const publicGallery = 'https://xcergolingo.github.io/games/';

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function sharePage({ id, title, description, imageAlt }) {
  const image = new URL('share/' + id + '/cover.jpg', publicGallery).href;
  const safeTitle = escapeHtml(title);
  const safeDescription = escapeHtml(description);
  const safeAlt = escapeHtml(imageAlt || title + ' game cover');
  // A canonical or og:url pointing at this static path would drop the lesson
  // and referral parameters when a platform follows it instead of the shared URL.
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${safeTitle} | GoLingo Games</title>
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="GoLingo Games">
  <meta property="og:title" content="${safeTitle}">
  <meta property="og:description" content="${safeDescription}">
  <meta property="og:image" content="${image}">
  <meta property="og:image:type" content="image/jpeg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${safeAlt}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${safeTitle}">
  <meta name="twitter:description" content="${safeDescription}">
  <meta name="twitter:image" content="${image}">
  <meta name="twitter:image:alt" content="${safeAlt}">
</head>
<body>
  <p><a id="open-game" href="../../#${id}">Open ${safeTitle} in GoLingo</a></p>
  <noscript>Enable JavaScript to play the shared lesson.</noscript>
  <script>
    const link = document.getElementById('open-game');
    const destination = new URL('../../', location.href);
    destination.search = location.search;
    destination.hash = location.hash || (destination.searchParams.has('share') ? '' : '${id}');
    link.href = destination.href;
    location.replace(destination.href);
  </script>
</body>
</html>
`;
}

async function generate() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined
  });
  try {
    // Render the gallery's actual cover artwork, including CSS and inline SVG
    // covers. Gallery scripts and network access are unnecessary at build time.
    const page = await browser.newPage({
      viewport: { width: 640, height: 480 }, deviceScaleFactor: 2,
      reducedMotion: 'reduce', javaScriptEnabled: false
    });
    await page.route(/^https?:/, route => route.abort());
    await page.goto(pathToFileURL(path.join(gallery, 'index.html')).href);
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.textContent = `
        body > :not(.share-render-cover) { display: none !important; }
        .game-cover { width: 600px !important; height: 315px !important; min-height: 0 !important; }
        .game-cover::after, .game-cover .cover-label, .game-cover .cover-play,
        .game-cover .duration { display: none !important; }
        .share-art { position: relative; object-fit: contain !important; object-position: center !important; }
        .game-cover .share-backdrop {
          position: absolute; inset: 0; width: 100%; height: 100%;
          object-fit: cover; transform: scale(1.12); filter: blur(12px);
        }
      `;
      document.head.append(style);
    });
    const cards = await page.locator('.game-card').all();
    if (!cards.length) throw new Error('No gallery game cards found');
    const seenIds = new Set();
    for (const card of cards) {
      const data = await card.evaluate(element => {
        const title = element.querySelector('h3').textContent.trim();
        const description = element.querySelector('.game-copy p').textContent.trim();
        const artwork = element.querySelector('.game-cover img, .game-cover > svg[role="img"]');
        const imageAlt = artwork?.getAttribute('alt') || artwork?.getAttribute('aria-label');
        return { id: element.id, title, description, imageAlt };
      });
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.id) || seenIds.has(data.id)) {
        throw new Error('Invalid or duplicate gallery game ID: ' + data.id);
      }
      seenIds.add(data.id);
      const cover = card.locator('.game-cover');
      // Move each cover outside its clipped card for a consistent landscape
      // image. Let the original responsive styles position portrait artwork.
      const artwork = await cover.elementHandle();
      await artwork.evaluate(async element => {
        element.classList.add('share-render-cover');
        document.body.prepend(element);
        const image = element.querySelector('img');
        if (image) {
          image.loading = 'eager';
          await image.decode();
          // Fit the full cover, with matching color at the edges of the wide
          // card. A cover with its own positioned layout already fills the frame.
          if (getComputedStyle(image).position !== 'absolute') {
            const backdrop = new Image();
            backdrop.className = 'share-backdrop';
            backdrop.src = image.currentSrc;
            image.before(backdrop);
            image.classList.add('share-art');
            await backdrop.decode();
          }
        }
        await document.fonts.ready;
      });
      const out = path.join(gallery, 'share', data.id);
      await fs.mkdir(out, { recursive: true });
      await artwork.screenshot({ path: path.join(out, 'cover.jpg'), quality: 87, animations: 'disabled' });
      await artwork.evaluate(element => element.remove());
      await fs.writeFile(path.join(out, 'index.html'), sharePage(data));
    }
    const ids = [...seenIds].sort();
    await fs.writeFile(path.join(gallery, 'share/catalog.js'),
      'window.GoLingoShareGames = new Set(' + JSON.stringify(ids, null, 2) + ');\n');
    console.log('Built ' + seenIds.size + ' game share pages');
  } finally {
    await browser.close();
  }
}

generate().catch(error => { console.error(error); process.exitCode = 1; });
