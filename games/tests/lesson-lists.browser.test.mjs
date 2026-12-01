// Browser regression coverage for real gallery lesson browsing and cloud loading.
// Run: node games/tests/lesson-lists.browser.test.mjs
// Requires Playwright/Chromium. All network traffic is local or intercepted;
// the Supabase adapter below operates only on an isolated in-memory fixture.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile, stat, mkdtemp, writeFile} from 'node:fs/promises';
import {resolve, extname, join, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const artifacts = await mkdtemp(join(tmpdir(), 'golingo-lesson-lists-'));
const historyPrefix = 'golingo:game-lesson-history:v1:';
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
  : value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
  : JSON.stringify(value);
function lesson(number, group) {
  return {primaryLanguage:'en', learningLanguage:'ja', words:Array.from({length:4}, (_, index) => ({
    id:group + '-' + number + '-' + index, word:group + ' word ' + number + '.' + index,
    translation:'Meaning ' + number + '.' + index, sentence:'Sentence ' + number + '.' + index,
    sentenceTranslation:'Translation ' + number + '.' + index
  }))};
}
const publicRows = Array.from({length:207}, (_, index) => ({
  id:'00000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
  user_id:'public-author', game_id:index < 180 ? 'lagoon' : 'matterhorn',
  title:'Public lesson ' + (index + 1), lesson_json:lesson(index + 1, 'public'),
  last_played_at:'2026-11-30T10:00:00.000Z', is_public:true
}));
publicRows[206].lesson_json.words[3].word = 'wordaftertwohundred';
publicRows[206].lesson_json.words[3].sentenceTranslation = 'Café Zèbre 遠くの虹 aftertwohundred';
function savedRows(count, group) {
  return Array.from({length:count}, (_, index) => {
    const value = lesson(index + 1, group);
    return {lesson:value, fingerprint:canonical(value), label:group + ' lesson ' + (index + 1), lastPlayed:1800000000000 - index * 1000};
  });
}
const anonymous = savedRows(8, 'anonymous');
anonymous[7].lesson.words[3].word = 'privatewordbeyondthree';
anonymous[7].lesson.words[3].sentenceTranslation = 'Crème Brûlée 你好 latetranslation';
anonymous[7].fingerprint = canonical(anonymous[7].lesson);
const otherGame = savedRows(4, 'secondgame');
const accountA = savedRows(5, 'accountAsentinel');
const accountB = savedRows(2, 'accountBsentinel');
const seeds = {
  [historyPrefix + 'lagoon']:anonymous,
  [historyPrefix + 'matterhorn']:otherGame,
  [historyPrefix + 'lagoon:cognito:account-A']:accountA,
  [historyPrefix + 'lagoon:cognito:account-B']:accountB
};

// This is served as the intercepted Supabase UMD script. It deliberately models
// filtering, stable ordering and range/cap behavior rather than returning one
// canned array, so truncation and skipped-page regressions remain observable.
const mockSupabase = `(() => {
  const state = window.__lessonFixture;
  const clone = value => JSON.parse(JSON.stringify(value));
  class Query {
    constructor(isPublic, table) { this.isPublic=isPublic; this.table=table; this.filters=[]; this.orders=[]; this.action='select'; }
    select() { return this; }
    eq(key,value) { this.filters.push(['eq',key,value]); return this; }
    lt(key,value) { this.filters.push(['lt',key,value]); return this; }
    in(key,value) { this.filters.push(['in',key,value]); return this; }
    order(key,options={}) { this.orders.push([key,options.ascending!==false]); return this; }
    range(first,last) { this.bounds=[first,last]; return this; }
    limit(count) { this.maximum=count; return this; }
    maybeSingle() { this.single=true; return this; }
    upsert(value,options) { this.action='upsert'; this.value=value; this.options=options; return this; }
    update(value) { this.action='update'; this.value=value; return this; }
    delete() { this.action='delete'; return this; }
    then(resolve,reject) { return Promise.resolve().then(()=>this.execute()).then(resolve,reject); }
    execute() {
      const log={public:this.isPublic,table:this.table,action:this.action,filters:clone(this.filters),orders:clone(this.orders),range:this.bounds||null};
      state.requests.push(log);
      if(this.table!=='golingo_game_lessons') throw Error('Unexpected table '+this.table);
      if(this.isPublic && this.action!=='select') throw Error('Public fixture cannot mutate');
      if(this.isPublic && this.bounds && state.failAtOffset!==null && this.bounds[0]>=state.failAtOffset)
        return {data:null,error:{message:'Fixture later-page failure'}};
      const matches=row=>this.filters.every(([kind,key,value])=>kind==='eq'?row[key]===value:kind==='in'?value.includes(row[key]):row[key]<value);
      if(this.action==='upsert') {
        const value=clone(this.value);
        const found=state.rows.find(row=>row.user_id===value.user_id&&row.game_id===value.game_id&&row.fingerprint===value.fingerprint);
        if(!found) state.rows.push({...value,id:'10000000-0000-4000-8000-'+String(++state.serial).padStart(12,'0')});
        return {data:[],error:null};
      }
      let rows=state.rows.filter(row=>(this.isPublic?row.is_public:row.user_id===state.user?.id)&&matches(row));
      if(this.action==='update') rows.forEach(row=>Object.assign(row,clone(this.value)));
      if(this.action==='delete') state.rows=state.rows.filter(row=>!rows.includes(row));
      rows.sort((a,b)=>{for(const [key,ascending] of this.orders){const d=a[key]<b[key]?-1:a[key]>b[key]?1:0;if(d)return ascending?d:-d;}return 0;});
      if(this.bounds) rows=rows.slice(this.bounds[0],this.bounds[1]+1);
      if(this.maximum!==undefined) rows=rows.slice(0,this.maximum);
      if(this.isPublic) rows=rows.slice(0,state.serverCap);
      return {data:this.single?clone(rows[0]||null):clone(rows),error:null};
    }
  }
  window.supabase={createClient:(_url,_key,options)=>({from:table=>new Query(!options.accessToken,table)})};
})();`;

const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.mp4':'video/mp4'};
const server = createServer(async (request,response) => {
  try {
    let path=resolve(root,'.'+decodeURIComponent(new URL(request.url,'http://localhost').pathname));
    if(path!==root&&!path.startsWith(root+sep)) throw Error('Invalid path');
    if((await stat(path)).isDirectory()) path=join(path,'index.html');
    const body=await readFile(path);
    response.writeHead(200,{'content-type':mime[extname(path)]||'application/octet-stream','cache-control':'no-store'});
    response.end(body);
  } catch { response.writeHead(404); response.end('Not found'); }
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const base='http://127.0.0.1:'+server.address().port;
const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||undefined;
let browser;
const results=[];
const screenshots=[];

async function setup(width=390,height=844) {
  const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'});
  await context.addInitScript(({seeds,publicRows})=>{
    if(!localStorage.getItem('golingo:lesson-test-seeded')) {
      for(const [key,value] of Object.entries(seeds))localStorage.setItem(key,JSON.stringify(value));
      localStorage.setItem('golingo:lesson-test-seeded','true');
    }
    const state=window.__lessonFixture={rows:publicRows,requests:[],serverCap:200,failAtOffset:null,serial:0,user:null};
    let authCallback;
    window.GoLingoCognito={
      initialize:async(_config,callback)=>{authCallback=callback;},getUser:()=>state.user,
      nativeAvailable:()=>false,getToken:async()=>null,requestNativeToken(){},
      signOut:()=>{state.user=null;authCallback?.(null);}
    };
    window.__setTestAccount=id=>{state.user=id?{id,email:id+'@example.invalid'}:null;authCallback?.(state.user);};
  },{seeds,publicRows});
  const blocked=[];
  await context.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.hostname==='cdn.jsdelivr.net'&&url.pathname.includes('@supabase/supabase-js'))
      return route.fulfill({contentType:'text/javascript',body:mockSupabase});
    if(request.isNavigationRequest()&&(url.origin!==base||!['/games/','/games/index.html'].includes(url.pathname)))
      return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Isolated game destination</title><h1 id="test-destination">Launch received</h1>'});
    if(url.origin!==base){blocked.push(request.url());return route.abort();}
    if(url.pathname==='/games/cloud-config.json')return route.fulfill({json:{url:'https://fixture.supabase.co',anonKey:'fixture-anonymous-key-with-no-credentials',cognito:{enabled:true}}});
    if(/^\/games\/(cognito-auth|cognito-diagnostic|social|streak|profiles)\.js$/.test(url.pathname))
      return route.fulfill({contentType:'text/javascript',body:'/* Unrelated integration isolated for this test. */'});
    return route.continue();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/games/',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#golingo-cloud')?.dataset.ready==='true'&&document.querySelector('#community-count')?.textContent==='Showing 3 of 207 published lessons');
  return {context,page,errors,blocked};
}
const played='#lagoon .game-history';
const playedRows=played+' .game-history-entry';
const perCommunity='#lagoon .game-community';
const perCommunityRows=perCommunity+' .game-community-list > li:not(.lesson-list-empty)';
const communityRows='#cloud-community-list > .community-entry';
async function rows(page,selector,expected,message) { assert.equal(await page.locator(selector).count(),expected,message); }
async function openPanel(page,selector) { if(!await page.locator(selector).evaluate(node=>node.open))await page.locator(selector+' > summary').click(); }
async function waitRefresh(page) { await page.waitForFunction(()=>document.querySelector('#cloud-community-list').getAttribute('aria-busy')==='false'); }
async function screenshot(page,name,selector) {
  const path=join(artifacts,name+'.png');
  if(selector)await page.locator(selector).screenshot({path});else await page.screenshot({path});
  screenshots.push(path);
}
async function checkNoOverflow(page,label) {
  const dimensions=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:innerWidth}));
  assert(dimensions.scroll<=dimensions.width+1,label+' must not overflow horizontally: '+JSON.stringify(dimensions));
}

try {
  browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox']});
  const {context,page,errors}=await setup();
  try {
    assert.equal(await page.locator(played).evaluate(node=>node.open),false);
    assert.equal(await page.locator(perCommunity).evaluate(node=>node.open),false);
    await openPanel(page,played);
    await rows(page,playedRows,3,'Played lessons initially show three');
    await page.locator(played+' .lesson-list-more').click();await rows(page,playedRows,6);
    await page.locator(played+' .lesson-list-all').click();await rows(page,playedRows,8);
    await page.locator(played+' .lesson-list-less').click();await rows(page,playedRows,3);
    for(const query of ['privatewordbeyondthree',' CREME  BRULEE ','你好','latetranslation']) {
      await page.locator(played+' .lesson-list-search').fill(query);
      await rows(page,playedRows,1,'Search scans full saved lessons: '+query);
      assert.equal(await page.locator(playedRows+' .game-history-play').textContent(),'anonymous lesson 8');
    }
    await page.locator(played+' .lesson-list-search').fill('missing-sentinel');
    await rows(page,playedRows,0);
    assert.match(await page.locator(played+' .lesson-list-empty').textContent(),/No matching/);
    await page.locator(played+' .lesson-list-clear').click();await rows(page,playedRows,3);
    assert.equal(await page.locator(played+' .lesson-list-search').evaluate(node=>node===document.activeElement),true);
    await openPanel(page,'#matterhorn .game-history');
    await page.locator('#matterhorn .game-history .lesson-list-all').click();
    await page.locator(played+' .lesson-list-search').fill('latetranslation');
    await rows(page,'#matterhorn .game-history .game-history-entry',4,'Per-game played controls remain independent');
    await rows(page,communityRows,3,'Private search does not alter community');
    results.push('Played three/more/all/reset, full-content multilingual search, independent game panels');

    await openPanel(page,'#golingo-cloud');
    await rows(page,communityRows,3);
    await page.locator('#community-more').click();await rows(page,communityRows,6);
    await page.locator('#community-all').click();await rows(page,communityRows,207);
    await page.locator('#community-less').click();await rows(page,communityRows,3);
    for(const query of ['wordaftertwohundred','cafe zebre','遠くの虹','aftertwohundred']) {
      await page.locator('#community-search').fill(query);await rows(page,communityRows,1,'Community searches beyond row 200: '+query);
      assert.match(await page.locator(communityRows).textContent(),/Public lesson 207/);
    }
    await page.locator('#community-search').fill('public');
    await page.locator('#community-all').click();await rows(page,communityRows,207);
    await openPanel(page,perCommunity);
    await rows(page,perCommunityRows,3);
    await page.locator(perCommunity+' .lesson-list-more').click();await rows(page,perCommunityRows,6);
    await page.locator(perCommunity+' .lesson-list-all').click();await rows(page,perCommunityRows,180,'Per-game public list has no 25-row cap');
    await page.locator(perCommunity+' .lesson-list-search').fill('public');
    await page.locator(perCommunity+' .lesson-list-all').click();
    await page.evaluate(()=>{window.__lessonFixture.requests=[];window.__lessonFixture.serverCap=73;});
    await page.locator('#cloud-community-refresh').click();await waitRefresh(page);
    await rows(page,communityRows,207);await rows(page,perCommunityRows,180);
    assert.equal(await page.locator('#community-search').inputValue(),'public');
    assert.equal(await page.locator(perCommunity+' .lesson-list-search').inputValue(),'public');
    assert.equal(await page.locator(perCommunity).evaluate(node=>node.open),true);
    const publicRequests=await page.evaluate(()=>window.__lessonFixture.requests.filter(request=>request.public));
    assert.deepEqual(publicRequests.map(request=>request.range?.[0]),[0,73,146,207],'Advance by actual returned rows when server cap is below 200');
    for(const request of publicRequests){
      assert(request.filters.some(([kind,key,value])=>kind==='eq'&&key==='is_public'&&value===true),'Public filter required');
      assert.deepEqual(request.orders,[['last_played_at',false],['id',true]],'Stable ordering required');
    }
    assert.equal(await page.locator(perCommunity+' .lesson-list-search').count(),1,'Refresh must not duplicate controls');
    await page.evaluate(()=>{window.__lessonFixture.failAtOffset=73;});
    await page.locator('#cloud-community-refresh').click();await waitRefresh(page);
    assert.match(await page.locator('#community-count').textContent(),/refresh failed/i);
    await rows(page,communityRows,207,'Later-page failure retains complete prior public snapshot');
    await rows(page,perCommunityRows,180);
    await page.evaluate(()=>{window.__lessonFixture.failAtOffset=null;window.__lessonFixture.serverCap=200;});
    await page.locator('#cloud-community-refresh').click();await waitRefresh(page);
    results.push('Public pagination beyond 200, capped responses, multilingual search, per-game >25, refresh state and failure snapshot');

    await page.locator('#community-less').click();
    await page.locator(perCommunity+' .lesson-list-less').click();
    await page.locator(played+' .lesson-list-clear').click();
    await page.locator(played+' .lesson-list-all').click();
    await page.locator(played+' .lesson-list-search').fill('anonymous');
    await page.locator(played+' .lesson-list-all').click();
    await page.evaluate(()=>window.__setTestAccount('account-A'));
    await page.waitForFunction(()=>document.querySelector('#cloud-status').textContent.startsWith('Cloud sync complete · 5 '));
    await rows(page,playedRows,3);
    assert.equal(await page.locator(played+' .lesson-list-search').inputValue(),'','Owner changes reset search');
    assert.match(await page.locator(playedRows).first().textContent(),/accountAsentinel/);
    await page.locator(played+' .lesson-list-all').click();await rows(page,playedRows,5);
    await page.evaluate(()=>window.__setTestAccount('account-B'));
    await page.waitForFunction(()=>document.querySelector('#cloud-account-label').textContent==='account-B@example.invalid'&&document.querySelector('#cloud-status').textContent.startsWith('Cloud sync complete · 2 '));
    await rows(page,playedRows,2);
    assert(!/accountAsentinel|anonymous/.test(await page.locator(played+' .game-history-list').textContent()));
    await page.locator(played+' .lesson-list-search').fill('accountAsentinel');await rows(page,playedRows,0);
    await page.evaluate(()=>window.__setTestAccount(null));
    await rows(page,playedRows,3);
    assert.equal(await page.locator(played+' .lesson-list-search').inputValue(),'');
    assert(!/accountAsentinel|accountBsentinel/.test(await page.locator(played+' .game-history-list').textContent()));
    await page.locator(played+' .lesson-list-all').click();await rows(page,playedRows,8);
    const beforeDelete=await page.locator(playedRows+' .game-history-play').allTextContents();
    await page.locator(playedRows).last().locator('.game-history-remove').click();
    await rows(page,playedRows,7);
    assert(!(await page.locator(playedRows+' .game-history-play').allTextContents()).includes(beforeDelete.at(-1)));
    assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).length,historyPrefix+'lagoon'),7);
    assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).length,historyPrefix+'lagoon:cognito:account-A'),5,'Anonymous delete does not change account history');
    results.push('Account A/B/anonymous isolation, owner-state resets, anonymous deletion preserves other histories');

    await page.locator(played+' .lesson-list-less').click();
    await checkNoOverflow(page,'390px');
    await screenshot(page,'played-lessons-mobile',played);
    await screenshot(page,'community-lessons-mobile',perCommunity);
    await screenshot(page,'community-discovery-mobile','#cloud-community');
    await page.locator(playedRows+' .game-history-play').first().click();
    await page.waitForSelector('#test-destination');
    const replay=JSON.parse(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('golingoLesson'));
    assert.deepEqual(replay,anonymous[0].lesson,'Replay preserves the complete original lesson payload');
    assert.deepEqual(errors,[],'No application exceptions');
    results.push('Saved-lesson replay keeps full payload and real navigation handoff');
  } finally { await context.close(); }

  for(const [width,height] of [[320,700],[1280,900]]) {
    const {context,page,errors}=await setup(width,height);
    try {
      await openPanel(page,played);await openPanel(page,perCommunity);await openPanel(page,'#golingo-cloud');
      await checkNoOverflow(page,width+'px');
      for(const selector of [played+' .lesson-list-search',played+' .lesson-list-more',played+' .lesson-list-all',perCommunity+' .lesson-list-search','#community-search']) {
        const box=await page.locator(selector).boundingBox();
        assert(box&&box.height>=42,'Usable control height: '+selector+' at '+width);
        if(width<600&&selector.includes('search'))assert((await page.locator(selector).evaluate(node=>parseFloat(getComputedStyle(node).fontSize)))>=16,'Avoid iOS focus zoom');
      }
      await screenshot(page,'lesson-controls-'+width,played);
      assert.deepEqual(errors,[]);
      results.push(width+'px controls and overflow');
    } finally { await context.close(); }
  }
  const report={passed:true,results,screenshots,artifacts};
  await writeFile(join(artifacts,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
} catch(error) {
  await writeFile(join(artifacts,'failure.json'),JSON.stringify({passed:false,message:error.message,stack:error.stack,results,screenshots},null,2));
  console.error('Lesson browser test artifacts: '+artifacts);
  throw error;
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
