// Runs the real gallery and cloud code in a parsed DOM with in-memory services.
// No browser layout or rendering is verified here.
// npm install --prefix /tmp/golingo-gallery-dom-tests linkedom --ignore-scripts
// GALLERY_TEST_DEPENDENCIES=/tmp/golingo-gallery-dom-tests node games/tests/lesson-lists.dom.test.mjs
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const dependencyRequire=process.env.GALLERY_TEST_DEPENDENCIES
  ? createRequire(join(resolve(process.env.GALLERY_TEST_DEPENDENCIES),'package.json')) : require;
const {parseHTML}=dependencyRequire('linkedom');
const root=fileURLToPath(new URL('../../',import.meta.url));
const browserTest=await readFile(root+'games/tests/lesson-lists.browser.test.mjs','utf8');
const fixtureScope={};
vm.runInNewContext(browserTest.slice(browserTest.indexOf('const historyPrefix'),browserTest.indexOf('const mime'))+';globalThis.fixtures={publicRows,seeds,mockSupabase,anonymous,accountA,accountB,historyPrefix};',fixtureScope);
const fixture=JSON.parse(JSON.stringify(fixtureScope.fixtures));
const {window,document}=parseHTML(await readFile(root+'games/index.html','utf8'));
const location=new URL('https://fixture.invalid/games/');
Object.defineProperty(document,'activeElement',{value:null,writable:true,configurable:true});
const data=new Map(Object.entries(fixture.seeds).map(([key,value])=>[key,JSON.stringify(value)]));
const localStorage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,String(value)),removeItem:key=>data.delete(key)};
const sessionData=new Map();
const sessionStorage={getItem:key=>sessionData.get(key)??null,setItem:(key,value)=>sessionData.set(key,String(value)),removeItem:key=>sessionData.delete(key)};
function node(selector){const value=document.querySelector(selector);assert(value,'Missing '+selector);return value;}
function event(element,type,properties={}){const value=new window.Event(type,{bubbles:true,cancelable:true});Object.assign(value,{button:0},properties);element.dispatchEvent(value);}
function decorate(element){
  element.focus=()=>{document.activeElement=element;};
  element.click=()=>event(element,'click');
  element.scrollIntoView=()=>{};
  if(element.localName==='select'){
    let selected=element.querySelector('option')?.getAttribute('value')||'';
    Object.defineProperty(element,'value',{get:()=>selected,set:value=>{selected=String(value);},configurable:true});
    element.add=option=>element.append(option);
  }
  if(element.localName==='a')Object.defineProperty(element,'href',{get:()=>new URL(element.getAttribute('href')||'',location).href,set:value=>element.setAttribute('href',String(value)),configurable:true});
  if(element.localName==='video'){element.paused=true;element.pause=()=>{element.paused=true;};element.play=()=>{element.paused=false;return Promise.resolve();};element.load=()=>{};}
  if(element.localName==='dialog'){element.showModal=()=>{element.open=true;};element.close=()=>{element.open=false;event(element,'close');};}
  return element;
}
document.querySelectorAll('*').forEach(decorate);
const create=document.createElement.bind(document);document.createElement=(...args)=>decorate(create(...args));
function Option(text,value){const element=document.createElement('option');element.textContent=text;element.value=value;return element;}
window.matchMedia=()=>({matches:true,addEventListener(){}});
window.location=location;
const state=window.__lessonFixture={rows:fixture.publicRows,requests:[],serverCap:200,failAtOffset:null,serial:0,user:null};
let authCallback;
window.GoLingoCognito={initialize:async(_config,callback)=>{authCallback=callback;},getUser:()=>state.user,nativeAvailable:()=>false,getToken:async()=>null,requestNativeToken(){},signOut:()=>{state.user=null;authCallback?.(null);}};
function account(id){state.user=id?{id,email:id+'@example.invalid'}:null;authCallback?.(state.user);}
const scope=vm.createContext({window,document,location,URL,URLSearchParams,Option,localStorage,sessionStorage,navigator:{},history:{replaceState(){}},crypto:webcrypto,TextEncoder,Intl,Event:window.Event,CustomEvent:window.CustomEvent,console,setTimeout,clearTimeout,setInterval:(...args)=>{const id=setInterval(...args);id.unref();return id;},clearInterval,fetch:async()=>({ok:true,json:async()=>({url:'https://fixture.supabase.co',anonKey:'fixture-anonymous-key-with-no-credentials',cognito:{enabled:true}})})});
vm.runInContext(fixture.mockSupabase,scope);
const append=document.head.append.bind(document.head);
document.head.append=(...nodes)=>{append(...nodes);for(const element of nodes)if(element.localName==='script'&&element.src.includes('@supabase/supabase-js'))queueMicrotask(()=>element.onload());};
vm.runInContext(await readFile(root+'games/app.js','utf8'),scope,{filename:'games/app.js'});
const cloud=vm.runInContext(await readFile(root+'games/cloud.js','utf8'),scope,{filename:'games/cloud.js'});
await cloud;
assert.equal(node('#golingo-cloud').dataset.ready,'true',node('#cloud-status').textContent);
function count(selector,expected){assert.equal(document.querySelectorAll(selector).length,expected,selector);}
function click(selector){node(selector).click();}
function input(selector,value){node(selector).value=value;event(node(selector),'input');}
async function waitUntil(predicate,label){for(let i=0;i<1000;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,2));}throw Error('Timeout: '+label+'; '+node('#cloud-status').textContent);}
async function refresh(){click('#cloud-community-refresh');await waitUntil(()=>node('#cloud-community-list').getAttribute('aria-busy')==='false','community refresh');}
const played='#lagoon .game-history',playedRows=played+' .game-history-entry',pub='#lagoon .game-community',pubRows=pub+' .game-community-list > li:not(.lesson-list-empty)',allRows='#cloud-community-list > .community-entry';
const results=[];
count(playedRows,3);click(played+' .lesson-list-more');count(playedRows,6);click(played+' .lesson-list-all');count(playedRows,8);click(played+' .lesson-list-less');count(playedRows,3);
for(const query of ['privatewordbeyondthree',' CREME  BRULEE ','你好','latetranslation']){input(played+' .lesson-list-search',query);count(playedRows,1);assert.equal(node(playedRows+' .game-history-play').textContent,'anonymous lesson 8');}
input(played+' .lesson-list-search','unfindable');count(playedRows,0);assert.match(node(played+' .lesson-list-empty').textContent,/No matching/);
click(played+' .lesson-list-clear');count(playedRows,3);assert.equal(document.activeElement,node(played+' .lesson-list-search'));
click('#matterhorn .game-history .lesson-list-all');input(played+' .lesson-list-search','latetranslation');count('#matterhorn .game-history .game-history-entry',4);count(allRows,3);
results.push('Played default3/more/all/first3; full-content accents/CJK search; no-match, clear and list independence');
count(allRows,3);click('#community-more');count(allRows,6);click('#community-all');count(allRows,207);click('#community-less');count(allRows,3);
for(const query of ['wordaftertwohundred','cafe zebre','遠くの虹','aftertwohundred']){input('#community-search',query);count(allRows,1);assert.match(node(allRows).textContent,/Public lesson 207/);}
input('#community-search','public');click('#community-all');count(allRows,207);
count(pubRows,3);click(pub+' .lesson-list-more');count(pubRows,6);click(pub+' .lesson-list-all');count(pubRows,180);
input(pub+' .lesson-list-search','public');click(pub+' .lesson-list-all');node(pub).open=true;node(pub+' .lesson-list-search').focus();
state.requests=[];state.serverCap=73;await refresh();count(allRows,207);count(pubRows,180);assert.equal(node(pub).open,true);assert.equal(node(pub+' .lesson-list-search').value,'public');assert.equal(node('#community-search').value,'public');assert.equal(document.activeElement,node(pub+' .lesson-list-search'));count(pub+' .lesson-list-search',1);
const requests=state.requests.filter(row=>row.public);assert.deepEqual(JSON.parse(JSON.stringify(requests.map(row=>row.range[0]))),[0,73,146,207]);
for(const row of requests){assert(row.filters.some(([type,key,value])=>type==='eq'&&key==='is_public'&&value===true));assert.deepEqual(JSON.parse(JSON.stringify(row.orders)),[['last_played_at',false],['id',true]]);}
state.failAtOffset=73;await refresh();assert.match(node('#community-count').textContent,/refresh failed/i);count(allRows,207);count(pubRows,180);state.failAtOffset=null;state.serverCap=200;await refresh();
results.push('207 public rows, full-content late search, per-game180, 73-row server cap, refresh state/focus, snapshot retained after later-page error');
click(played+' .lesson-list-clear');click(played+' .lesson-list-all');account('account-A');await waitUntil(()=>node('#cloud-status').textContent.startsWith('Cloud sync complete · 5 '),'account A sync');count(playedRows,3);assert.equal(node(played+' .lesson-list-search').value,'');click(played+' .lesson-list-all');count(playedRows,5);
account('account-B');await waitUntil(()=>node('#cloud-status').textContent.startsWith('Cloud sync complete · 2 '),'account B sync');count(playedRows,2);assert(!/accountAsentinel|anonymous/.test(node(played+' .game-history-list').textContent));input(played+' .lesson-list-search','accountAsentinel');count(playedRows,0);
account(null);count(playedRows,3);assert.equal(node(played+' .lesson-list-search').value,'');assert(!/accountAsentinel|accountBsentinel/.test(node(played+' .game-history-list').textContent));click(played+' .lesson-list-all');count(playedRows,8);
node(played+' .game-history-list').lastElementChild.querySelector('.game-history-remove').click();await waitUntil(()=>document.querySelectorAll(playedRows).length===7,'local deletion');assert.equal(JSON.parse(localStorage.getItem(fixture.historyPrefix+'lagoon')).length,7);assert.equal(JSON.parse(localStorage.getItem(fixture.historyPrefix+'lagoon:cognito:account-A')).length,5);
results.push('Account A/B/anonymous privacy and reset; local deletion keeps other accounts intact');
click(playedRows+' .game-history-play');const url=new URL(node('#lagoon .demo-link').href);assert.deepEqual(JSON.parse(new URLSearchParams(url.hash.slice(1)).get('golingoLesson')),fixture.anonymous[0].lesson);
results.push('Replay hands off complete original lesson payload through actual launch handler');
const report={passed:true,kind:'DOM behavior tests; no browser rendering or layout verification',results};await writeFile(join(tmpdir(),'golingo-lesson-lists-dom-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
