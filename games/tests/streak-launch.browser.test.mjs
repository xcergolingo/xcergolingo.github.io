// Browser regression test using mocked Cognito and Supabase. All game destinations
// and third-party requests are intercepted; no live account or streak is touched.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile, stat, mkdtemp} from 'node:fs/promises';
import {resolve, join, extname, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const root=resolve(fileURLToPath(new URL('../../',import.meta.url)));
const artifacts=await mkdtemp(join(tmpdir(),'golingo-streak-browser-'));
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.jpg':'image/jpeg','.png':'image/png'};
const server=createServer(async(req,res)=>{
  try{
    let file=resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
    if(!file.startsWith(root+sep))throw Error('Invalid path');
    if((await stat(file)).isDirectory())file=join(file,'index.html');
    res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'});
    res.end(await readFile(file));
  }catch{res.writeHead(404);res.end('Not found');}
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
const origin=`http://127.0.0.1:${server.address().port}`;
let browser;
const report=[];
async function fixture(options={}){
  const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const events=[];
  await context.exposeBinding('testStreakEvent',(_,value)=>{events.push(value)});
  await context.addInitScript(settings=>{
    let failures=settings.failures||0,launches=0;
    const record=done=>({streak:done?8:7,longest:25,total_days:30,done_today:done,goal_reached:false,server_day:'2026-12-19'});
    window.releaseGameAuth=()=>{
      const claims={iss:'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_m1wn7aFbx',token_use:'id',role:'authenticated',sub:'local-test-user',exp:Math.floor(Date.now()/1000)+3600};
      const payload=btoa(JSON.stringify(claims)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
      window.GoLingoCognito?.receiveNativeToken('test.'+payload+'.test');
    };
    if(settings.native!==false){
      window.GoLingoNativeGallery=true;
      window.webkit={messageHandlers:{goLingoAuth:{postMessage(){
        if(settings.manualAuth)return;
        setTimeout(()=>settings.unavailable?window.GoLingoCognito?.nativeSessionUnavailable('Local test session unavailable'):window.releaseGameAuth(),25);
      }}}};
    }
    window.supabase={createClient(_url,_key,clientOptions){return {rpc(name,args){
      const response=(data,error=null)=>({data,error});
      if(name==='golingo_get_daily_game_streak')return Promise.resolve(response([record(false)]));
      if(name==='golingo_get_game_missed_days')return Promise.resolve(response([{missed_count:1,
        missed_dates:settings.omitDates?null:['2026-12-11'],last_played_day:'2026-12-10',period_end:'2026-12-11',previous_streak:25,streak_reset:false}]));
      if(name==='golingo_public_streak_totals')return Promise.resolve(response([{active_streak_users:2,lifetime_365_users:0,current_365_users:0,silver_medal_users:0,gold_medal_users:0,diamond_medal_users:0}]));
      if(name==='golingo_get_game_engagement_counts')return Promise.resolve(response([{share_actions:0,published_lessons:0}]));
      if(name!=='golingo_mark_daily_game_launch')return Promise.resolve(response([]));
      let timer,complete;
      const pending=new Promise(resolve=>{complete=resolve;
        (async()=>{
          const authenticated=!!await clientOptions.accessToken?.();
          const call=++launches;
          await window.testStreakEvent({type:'attempt',call,game:args.p_game_id,authenticated});
          if(!authenticated){resolve(response(null,{message:'Authentication missing'}));return;}
          timer=setTimeout(async()=>{
            if(failures>0){failures--;resolve(response(null,{message:'Server unavailable'}));return;}
            await window.testStreakEvent({type:'confirmed',call});
            resolve(response([record(true)]));
          },settings.markDelay||50);
        })();
      });
      pending.abortSignal=signal=>{signal.addEventListener('abort',()=>{clearTimeout(timer);complete(response(null,{message:'aborted'}));},{once:true});return pending};
      return pending;
    }}}};
  },options);
  await context.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.isNavigationRequest()&&url.origin!==origin){
      events.push({type:'navigation'});
      return route.fulfill({contentType:'text/html',body:'<h1 id="test-destination">Local test game</h1>'});
    }
    if(url.origin!==origin)return route.abort();
    // Exercise the real auth, streak and gallery scripts. Replace unrelated
    // cloud profile setup to make the test independent of other services.
    if(url.pathname.endsWith('/cloud.js'))return route.fulfill({contentType:'text/javascript',body:`window.GoLingoCognito.initialize({},profile=>window.dispatchEvent(new CustomEvent('golingo:auth-state',{detail:{signedIn:!!profile}})));`});
    if(url.pathname.endsWith('/social.js'))return route.fulfill({contentType:'text/javascript',body:'window.GoLingoSocial={recordRecentPlay:async()=>true};'});
    if(/\/(profiles|cognito-diagnostic)\.js$/.test(url.pathname))return route.fulfill({contentType:'text/javascript',body:''});
    return route.continue();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(origin+'/games/',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('.game-favorite');
  return {context,page,events};
}
const game=page=>page.locator('#matterhorn .demo-link');
const modal=page=>page.locator('#streak-launch-dialog');
const destination=page=>page.locator('#test-destination');
const attempts=events=>events.filter(event=>event.type==='attempt');
const confirmedBeforeNavigation=events=>events.findIndex(event=>event.type==='confirmed')>=0&&events.findIndex(event=>event.type==='confirmed')<events.findIndex(event=>event.type==='navigation');
async function scenario(name,options,check){
  const f=await fixture(options);
  try{await check(f);report.push(name);console.log('PASS '+name)}finally{await f.context.close()}
}
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,args:['--no-sandbox']});
  await scenario('Missed date is visible immediately; the last recorded UTC day is shown',{},async({page})=>{
    await page.locator('#challenge-details>summary').click();
    await page.locator('#challenge-missed-list li').first().waitFor({state:'visible'});
    assert.match(await page.locator('#challenge-missed-list').innerText(),/Dec 11, 2026/);
    assert.match(await page.locator('#challenge-last-credit').innerText(),/Dec 18, 2026/);
    await page.locator('#challenge-missed').scrollIntoViewIfNeeded();
    await page.screenshot({path:join(artifacts,'missed-date-visible.png')});
  });
  await scenario('Missed date is recovered only from consistent server boundaries',{omitDates:true},async({page})=>{
    await page.locator('#challenge-details>summary').click();
    await page.locator('#challenge-missed-list li').first().waitFor({state:'visible'});
    assert.match(await page.locator('#challenge-missed-list').innerText(),/Dec 11, 2026/);
  });
  await scenario('Early tap waits for login and a server response slower than the old 2.2s timeout',{manualAuth:true,markDelay:3400},async({page,events})=>{
    await game(page).click();
    await modal(page).waitFor({state:'visible'});
    assert.equal(attempts(events).length,0);
    await page.evaluate(()=>window.releaseGameAuth());
    await page.waitForTimeout(2400);
    assert.equal(await modal(page).isVisible(),true);
    assert.equal(events.some(value=>value.type==='navigation'),false);
    await destination(page).waitFor();
    assert.equal(attempts(events).length,1);
    assert.equal(attempts(events)[0].authenticated,true);
    assert(confirmedBeforeNavigation(events));
  });
  await scenario('Server failures keep the gallery open until the learner retries successfully',{failures:2},async({page,events})=>{
    await game(page).click();
    const retry=modal(page).getByRole('button',{name:'Try again'});
    await retry.waitFor({state:'visible'});
    assert.equal(attempts(events).length,2);
    assert.equal(events.some(value=>value.type==='navigation'),false);
    await page.screenshot({path:join(artifacts,'retry-streak.png')});
    await retry.click();
    await destination(page).waitFor();
    assert.equal(attempts(events).length,3);
    assert(confirmedBeforeNavigation(events));
  });
  await scenario('Cancelling an unconfirmed launch neither navigates nor increases local launches',{failures:2},async({page,events})=>{
    await game(page).click();
    await modal(page).getByRole('button',{name:'Cancel'}).click();
    assert.equal(await modal(page).count(),0);
    assert.equal(events.some(value=>value.type==='navigation'),false);
    assert.equal(await page.evaluate(()=>Number(JSON.parse(localStorage.getItem('golingo:game-plays:v1')||'{}').matterhorn?.count||0)),0);
  });
  await scenario('Unavailable app login warns and allows an explicit uncredited launch',{unavailable:true},async({page,events})=>{
    await game(page).click();
    const play=modal(page).getByRole('button',{name:'Play without confirmed credit'});
    await play.waitFor({state:'visible'});
    assert.match(await modal(page).innerText(),/login is unavailable/);
    assert.equal(attempts(events).length,0);
    await play.click();
    await destination(page).waitFor();
    assert.equal(attempts(events).length,0);
  });
  await scenario('Regular browser games still launch without requiring an app account',{native:false},async({page,events})=>{
    await game(page).click();
    await destination(page).waitFor();
    assert.equal(attempts(events).length,0);
  });
  console.log(JSON.stringify({passed:report.length,artifacts}));
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
