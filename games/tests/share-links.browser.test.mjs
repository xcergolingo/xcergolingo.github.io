// Run with Playwright and Chromium: node games/tests/share-links.browser.test.mjs
// The browser sees repository files at the production origin. No request leaves this test.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)('playwright');
const games = new URL('../', import.meta.url);
const site = 'https://xcergolingo.github.io';
const id = '00000000-0000-4000-8000-000000000001';
const ref = '00000000-0000-4000-8000-000000000002';
const lesson = {
  primaryLanguage: 'en', learningLanguage: 'ja',
  words: [{id: 'word1', word: '水', translation: 'water', sentence: '水を飲みます。'}]
};
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined
});
try {
  const gallery = await readFile(new URL('index.html', games), 'utf8');
  const inspect = await browser.newPage();
  // Parse raw HTML without executing page scripts, just as a card crawler does.
  const catalog = await inspect.evaluate(html => {
    const document = new DOMParser().parseFromString(html, 'text/html');
    return [...document.querySelectorAll('.game-card[id]')].map(card =>
      ({id: card.id, title: card.querySelector('h3').textContent.trim()}));
  }, gallery);
  assert(catalog.some(game => game.id === 'pogo-penguin'));
  const images = new Map();
  for (const game of catalog) {
    const path = 'share/' + game.id + '/';
    const source = await readFile(new URL(path + 'index.html', games), 'utf8');
    const meta = await inspect.evaluate(html => {
      const document = new DOMParser().parseFromString(html, 'text/html');
      return Object.fromEntries([...document.head.querySelectorAll('meta[content]')].map(tag =>
        [tag.getAttribute('property') || tag.name, tag.content]));
    }, source);
    assert(meta['og:title']?.includes(game.title), game.id + ': wrong Open Graph title');
    assert.equal(meta['twitter:title'], meta['og:title'], game.id);
    assert.equal(meta['twitter:card'], 'summary_large_image', game.id);
    assert.equal(meta['og:image'], meta['twitter:image'], game.id);
    const image = new URL(meta['twitter:image']);
    assert.equal(image.origin, site);
    assert.equal(image.pathname, '/games/' + path + 'cover.jpg');
    const bytes = await readFile(new URL(image.pathname.slice('/games/'.length), games));
    assert(bytes.length > 0 && bytes.length < 5e6, game.id + ': invalid card image size');
    const dimensions = await inspect.evaluate(async jpeg => {
      const img = new Image();
      img.src = 'data:image/jpeg;base64,' + jpeg;
      await img.decode();
      return [img.naturalWidth, img.naturalHeight];
    }, bytes.toString('base64'));
    assert.deepEqual(dimensions, [1200, 630], game.id + ': cover image dimensions');
    images.set(game.id, image.href);
  }
  assert.notEqual(images.get('pogo-penguin'), images.get('lagoon'), 'Penguin should have its own artwork');
  console.log('Verified static card HTML and public raster images for ' + catalog.length + ' games');

  const context = await browser.newContext();
  // A published fixture operates entirely in memory, with public-only lookup by ID.
  await context.addInitScript(({id, ref, lesson}) => {
    const row = {id, game_id: 'pogo-penguin', title: 'Water', lesson_json: lesson, is_public: true};
    window.supabase = {createClient: () => ({from: () => {
      const filters = {};
      const query = {
        select() { return this; }, order() { return this; }, in() { return this; },
        eq(key, value) { filters[key] = value; return this; },
        range(start) { return {data: start === 0 ? [row] : []}; },
        maybeSingle() { return {data: filters.id === id && filters.is_public === true ? row : null}; }
      };
      return query;
    }})};
    Object.defineProperty(navigator, 'canShare', {value: data => data.files?.[0]?.type === 'image/jpeg'});
    Object.defineProperty(navigator, 'share', {value: async data => {
      window.sentShare = {text: data.text, image: data.files?.[0]?.name};
    }});
    window.GoLingoCognito = {initialize: async () => {}, getUser: () => null};
    window.GoLingoProfiles = {decorateUrl(value) {
      const link = new URL(value);
      link.searchParams.set('ref', ref);
      return link.href;
    }};
  }, {id, ref, lesson});
  const arrivals = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    const emptyScript = {contentType: 'text/javascript', body: ''};
    if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('@supabase/supabase-js')) {
      return route.fulfill(emptyScript);
    }
    if (url.origin !== site || !url.pathname.startsWith('/games/')) return route.abort();
    let path = url.pathname.slice('/games/'.length);
    if (path === 'pogo-penguin/' && route.request().isNavigationRequest()) {
      return route.fulfill({contentType: 'text/html', body: '<title>Test game</title>'});
    }
    if (path === '') {
      arrivals.push(url.href);
      path = 'index.html';
    } else if (path.endsWith('/')) path += 'index.html';
    if (path === 'cloud-config.json') return route.fulfill({json: {
      url:'https://test.supabase.co', anonKey:'fixture-only-anonymous-client-key', cognito:{enabled:true}
    }});
    if (['cognito-auth.js','cognito-diagnostic.js','streak.js','social.js','profiles.js'].includes(path)) {
      return route.fulfill(emptyScript);
    }
    const file = new URL(path, games);
    if (!existsSync(file)) return route.abort();
    return route.fulfill({path: decodeURIComponent(file.pathname)});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  await page.goto(site + '/games/');
  const action = page.locator('#cloud-community-list .cloud-share-action').first();
  await action.waitFor({state: 'attached'});
  await action.evaluate(element => element.click()); // community panel starts collapsed
  const link = new URL(await page.locator('.golingo-share-dialog input').inputValue());
  assert.equal(link.origin, site);
  assert.equal(link.pathname, '/games/share/pogo-penguin/');
  assert.equal(link.searchParams.get('share'), id);
  assert.equal(link.searchParams.get('ref'), ref);

  const modal = page.locator('.golingo-share-dialog');
  assert.equal(await modal.locator('img').getAttribute('src'), images.get('pogo-penguin'));
  await modal.getByRole('button', {name: 'Share with image', exact: true}).click();
  const sent = await page.evaluate(() => window.sentShare);
  assert(sent.text.includes(link.href));
  assert.match(sent.image, /pogo-penguin.*\.jpg$/);

  const legacy = new URL('/games/' + link.search, site);
  for (const start of [link, legacy]) {
    arrivals.length = 0;
    await page.goto(start.href, {waitUntil: 'commit'});
    await page.waitForURL(url => url.pathname === '/games/pogo-penguin/');
    const arrival = new URL(arrivals[0]);
    assert.equal(arrival.searchParams.get('share'), id);
    assert.equal(arrival.searchParams.get('ref'), ref);
    const dest = new URL(page.url());
    const payload = new URLSearchParams(dest.hash.slice(1)).get('data') || dest.searchParams.get('data');
    assert.deepEqual(JSON.parse(payload), lesson);
  }
  console.log('Verified community Share, referrals, and new and legacy links launching the exact lesson');
} finally {
  await browser.close();
}
