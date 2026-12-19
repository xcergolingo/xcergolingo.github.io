'use strict';
// GoLingo 365-day streak beta: one authenticated, server-timestamped game
// GALLERY LAUNCH per UTC day. This does not verify gameplay or grant cash.
(async () => {
  const days=document.getElementById('challenge-days');
  const message=document.getElementById('challenge-message');
  const progress=document.getElementById('challenge-progress');
  const fill=document.getElementById('challenge-fill');
  const milestone=document.getElementById('challenge-milestone');
  const missedBox=document.getElementById('challenge-missed');
  const missedSummary=document.getElementById('challenge-missed-summary');
  const missedList=document.getElementById('challenge-missed-list');
  const lastCredit=document.getElementById('challenge-last-credit');
  const resetNote=document.getElementById('challenge-reset-note');
  if(!days||!message||!progress||!fill||!milestone||!missedBox||!missedSummary||!missedList)return;
  let db=null,initialized=false,knownOwner=null,active=false,lastError='',refreshing=false,streakRevision=0;
  const user=()=>window.GoLingoCognito?.getUser?.()||null;
  const welcome=document.getElementById('challenge-welcome');
  const downloadJoin=document.getElementById('challenge-download');
  function refreshJoinView(){
    const signed=!!user()?.id;
    if(welcome)welcome.hidden=!signed;
    if(downloadJoin)downloadJoin.hidden=signed;
  }
  const sharesEl=document.getElementById('challenge-shares');
  const publishedEl=document.getElementById('challenge-published');
  const engagementStatus=document.getElementById('challenge-engagement-status');
  const shareGamesButton=document.getElementById('challenge-share-games');
  let engagementOwner=null;
  function resetEngagement(){
    engagementOwner=null;
    if(sharesEl)sharesEl.textContent='—';
    if(publishedEl)publishedEl.textContent='—';
    if(engagementStatus)engagementStatus.textContent='Sign in inside the GoLingo iPhone app to view your cloud activity counts.';
  }
  async function refreshEngagement(){
    if(!initialized||!db||!user()?.id){resetEngagement();return}
    const owner=user().id;
    try{
      const {data,error}=await db.rpc('golingo_get_game_engagement_counts');
      if(error)throw error;
      if(user()?.id!==owner)return;
      const result=Array.isArray(data)?data[0]:data;
      if(!result)throw Error('No activity counts found');
      engagementOwner=owner;
      sharesEl.textContent=(Number(result.share_actions)||0).toLocaleString();
      publishedEl.textContent=(Number(result.published_lessons)||0).toLocaleString();
      engagementStatus.textContent='Cloud account totals · share actions count copies and Share sheet completions, not confirmed recipients.';
    }catch(error){
      if(user()?.id!==owner)return;
      sharesEl.textContent='—';publishedEl.textContent='—';
      engagementStatus.textContent='Account counters need Supabase setup. Run game-campaign-engagement.sql.';
    }
  }
  async function recordShare(target,action){
    if(!canTrack())return false;
    if(typeof target!=='string'||!/^(gallery|game:[a-z0-9-]{1,90}|lesson:[0-9a-f-]{36})$/i.test(target))return false;
    if(!['copy','share'].includes(action))return false;
    try{
      const {error}=await db.rpc('golingo_record_game_share_action',{p_target:target,p_action:action});
      if(error)throw error;
      await refreshEngagement();
      return true;
    }catch(error){return false}
  }
  function recordEventAfterShare(action) {
    // Never infer that sharing actually reached a recipient.
    recordShare('gallery',action);
  }
  if(shareGamesButton)shareGamesButton.addEventListener('click',()=>{
    const url=window.GoLingoProfiles?.decorateUrl?.('https://xcergolingo.github.io/games/')||'https://xcergolingo.github.io/games/';
    const text='Explore GoLingo language-learning games! '+url;
    if(navigator.share) {
      // Keep native share synchronous with the user's tap.
      navigator.share({title:'GoLingo Games',text,url}).then(()=>{
        recordEventAfterShare('share');
      }).catch(async error=>{
        if(error?.name!=='AbortError') {
          if(engagementStatus)engagementStatus.textContent='Sharing unavailable. You can copy the link instead.';
        }
      });
    }else if(navigator.clipboard?.writeText){
      navigator.clipboard.writeText(url).then(()=>{
        recordEventAfterShare('copy');
        if(engagementStatus)engagementStatus.textContent='Games link copied. Share it with friends!';
      }).catch(()=>{
        if(engagementStatus)engagementStatus.textContent='Copy this URL to share: '+url;
      });
    }else{
      if(engagementStatus)engagementStatus.textContent='Copy this URL to share: '+url;
    }
  });

  const publicStats={
    active:document.getElementById('streak-active-users'),
    ever:document.getElementById('streak-365-users'),
    current:document.getElementById('streak-current-365'),
    silver:document.getElementById('streak-silver-count'),
    gold:document.getElementById('streak-gold-count'),
    diamond:document.getElementById('streak-diamond-count'),
    status:document.getElementById('streak-public-status')
  };
  const earnedMedal=document.getElementById('challenge-earned-medal');
  let publicDb=null;
  function renderMedal(longest){
    if(!earnedMedal)return;
    const tier=longest>=1095?['💎','Diamond']:longest>=730?['🥇','Gold']:longest>=365?['🥈','Silver']:null;
    earnedMedal.hidden=!tier;
    if(tier)earnedMedal.textContent=tier[0]+' '+tier[1]+' medal earned · Best streak '+longest+' days';
  }
  async function refreshPublicTotals(){
    if(!publicDb)return;
    try{
      const {data,error}=await publicDb.rpc('golingo_public_streak_totals');
      if(error)throw error;
      const row=Array.isArray(data)?data[0]:data;
      if(!row)throw Error('No totals returned');
      for(const [field,name] of [['active','active_streak_users'],['ever','lifetime_365_users'],['current','current_365_users'],['silver','silver_medal_users'],['gold','gold_medal_users'],['diamond','diamond_medal_users']]){
        const number=Number(row[name]);
        publicStats[field].textContent=Number.isSafeInteger(number)&&number>=0?number.toLocaleString():'—';
      }
      publicStats.status.textContent='Live counts of recorded GoLingo gallery-launch streaks (UTC). Medal counts show each user’s highest earned tier.';
    }catch(error){
      publicStats.status.textContent='Public streak totals are awaiting database setup.';
    }
  }

  const utcDayPattern=/^\d{4}-\d{2}-\d{2}$/;
  const dayMilliseconds=24*60*60*1000;
  function utcDay(value){
    if(typeof value!=='string'||!utcDayPattern.test(value))return null;
    const date=new Date(value+'T00:00:00Z');
    return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===value?date:null;
  }
  function shiftDay(value,offset){
    const date=utcDay(value);
    return date?new Date(date.getTime()+offset*dayMilliseconds).toISOString().slice(0,10):null;
  }
  function friendlyDate(value){
    const date=utcDay(value);
    return date?new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).format(date):String(value);
  }
  function showLastCredit(value){
    if(!lastCredit)return;
    lastCredit.hidden=!utcDay(value);
    lastCredit.textContent=lastCredit.hidden?'':'Last recorded launch (UTC): '+friendlyDate(value);
  }
  function updateCutoff(serverDay){
    if(!resetNote)return;
    const nextDay=utcDay(shiftDay(serverDay,1));
    resetNote.textContent=nextDay
      ?'One launch per UTC day · next day begins '+new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(nextDay)+' (UTC midnight).'
      :'One launch per UTC day · consecutive days · account-based';
  }
  function missedDates(status,count){
    const dates=Array.isArray(status.missed_dates)?[...new Set(status.missed_dates.filter(value=>utcDay(value)))]:[];
    if(dates.length)return dates.sort().reverse();
    // Recover the list from the server's verified date boundaries if an older
    // response omits the array. Do not guess when the dates do not agree.
    const last=utcDay(status.last_played_day),end=utcDay(status.period_end);
    if(!last||!end||(end.getTime()-last.getTime())/dayMilliseconds!==count)return [];
    return Array.from({length:Math.min(count,31)},(_,i)=>shiftDay(status.period_end,-i));
  }
  function renderMissing(status){
    const count=Number(status?.missed_count)||0;
    if(!Number.isSafeInteger(count)||count<=0){
      missedBox.hidden=true;missedList.replaceChildren();return;
    }
    missedBox.hidden=false;
    missedSummary.textContent=status.streak_reset
      ? 'Streak reset: '+count+' missed day'+(count===1?'':'s')+'. Your previous streak was '+(Number(status.previous_streak)||0)+' days.'
      : 'Previous streak break: '+count+' missed day'+(count===1?'':'s')+'. Your current streak restarted at Day 1.';
    if(status.streak_reset)showLastCredit(status.last_played_day);
    const dates=missedDates(status,count);
    missedList.replaceChildren();
    for(const date of dates){
      const element=document.createElement('li');
      element.textContent=friendlyDate(date);
      missedList.append(element);
    }
    if(!dates.length){
      const element=document.createElement('li');
      element.textContent='Exact dates are temporarily unavailable. Refresh the gallery to try again.';
      missedList.append(element);
    }else if(count>dates.length){
      const element=document.createElement('li');
      element.textContent='… and '+(count-dates.length)+' earlier missed days';
      missedList.append(element);
    }
  }
  async function refreshMissing(owner){
    const revision=streakRevision;
    try{
      const {data,error}=await db.rpc('golingo_get_game_missed_days');
      if(error)throw error;
      if(owner!==user()?.id||revision!==streakRevision)return;
      const value=Array.isArray(data)?data[0]:data;
      renderMissing(value||null);
    }catch(error){
      if(owner!==user()?.id||revision!==streakRevision)return;
      missedBox.hidden=false;
      missedSummary.textContent='Missed-day history is unavailable. Refresh the gallery to try again.';
      missedList.replaceChildren();
    }
  }
  function render(record){
    const streak=Number(record?.streak)||0;
    const longest=Number(record?.longest)||0;
    const total=Number(record?.total_days)||0;
    const serverDay=record?.server_day;
    showLastCredit(record?.done_today?serverDay:streak?shiftDay(serverDay,-1):null);
    updateCutoff(serverDay);
    days.textContent=streak.toLocaleString();
    const width=Math.min(100,(streak/365)*100);
    progress.setAttribute('aria-valuenow',String(Math.min(365,streak)));
    fill.style.width=width+'%';
    milestone.hidden=!record?.goal_reached;
    renderMedal(longest);
    if(record?.goal_reached){
      message.textContent='Milestone completed! '+longest+' consecutive recorded launch days at your longest streak. This is not cash-prize approval.';
    }else if(record?.done_today){
      message.textContent='Today recorded ✓ · '+streak+' consecutive day'+(streak===1?'':'s')+
        ' · '+Math.max(0,365-streak)+' to reach your streak milestone.';
    }else if(streak){
      message.textContent=streak+' consecutive days · Open a game from the gallery today to keep your streak.';
    }else if(total){
      message.textContent='Start a new streak today. Your longest recorded streak was '+longest+' days.';
    }else {
      message.textContent='Open a game from the GoLingo gallery to record your first streak day.';
    }
  }
  function signedOut(){
    knownOwner=null;
    days.textContent='—';
    progress.setAttribute('aria-valuenow','0');
    fill.style.width='0%';
    milestone.hidden=true;
    renderMedal(0);
    showLastCredit(null);
    updateCutoff(null);
    renderMissing(null);
    resetEngagement();
    refreshJoinView();
    const inApp=window.GoLingoNativeGallery===true||window.GoLingoCognito?.nativeAvailable?.();
    message.textContent=inApp
      ?'Connect your GoLingo account to record your daily streak. If you are already signed in, tap Connect to try again.'
      :'Download or open GoLingo for iPhone. Sign in inside the app, then open Online Games to record your daily streak. Browser play does not qualify for the proposed reward campaign.';
  }
  function setupMissing(error){
    lastError=String(error?.message||error);
    message.textContent=lastError.includes('Could not find the function')||
      lastError.includes('PGRST202')?
      'Daily streak tracking is pending Supabase setup. Existing games still work.':
      'Streak unavailable: '+lastError;
  }
  async function refresh(){
    if(!initialized||refreshing)return;
    const current=user();
    if(!current){signedOut();return}
    const owner=current.id;
    const revision=streakRevision;
    refreshJoinView();
    refreshing=true;
    try{
      const {data,error}=await db.rpc('golingo_get_daily_game_streak');
      if(error)throw error;
      if(owner!==user()?.id||revision!==streakRevision)return;
      knownOwner=owner;
      const item=Array.isArray(data)?data[0]:data;
      render(item||null);
      await refreshMissing(owner);
      await refreshEngagement();
    }catch(error){if(owner===user()?.id&&revision===streakRevision)setupMissing(error)}
    finally{refreshing=false}
  }
  const pause=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds));
  async function waitForTracking(expectedOwner,timeout=7000){
    const deadline=Date.now()+timeout;
    let requested=false;
    while(Date.now()<deadline){
      const current=user()?.id||null;
      if(expectedOwner&&current&&current!==expectedOwner)throw Error('Your GoLingo account changed. Try again.');
      if(canTrack())return current;
      const auth=window.GoLingoCognito;
      if(!requested&&auth?.nativeAvailable?.()){
        requested=auth.requestNativeToken?.()===true;
      }
      const reason=auth?.authStatus?.().reason;
      if(requested&&['app-session-unavailable','missing-role','wrong-token'].includes(reason)){
        throw Error('Your GoLingo login is unavailable. Sign in with your GoLingo email and password in the app to record your streak.');
      }
      await pause(150);
    }
    if(!user()?.id)throw Error('Your GoLingo login could not be confirmed. Try again or sign in inside the app.');
    throw Error('The daily streak service could not connect. Try again.');
  }
  async function launchRequest(gameId){
    const controller=new AbortController();
    let timer;
    const timeout=new Promise((_,reject)=>{
      timer=setTimeout(()=>{
        controller.abort();
        reject(Error('Streak request timed out'));
      },5000);
    });
    try{
      let request=db.rpc('golingo_mark_daily_game_launch',{p_game_id:gameId});
      if(typeof request.abortSignal==='function')request=request.abortSignal(controller.signal);
      const {data,error}=await Promise.race([request,timeout]);
      if(error)throw error;
      return Array.isArray(data)?data[0]:data;
    }finally{clearTimeout(timer)}
  }
  async function recordLaunch(gameId){
    if(typeof gameId!=='string'||!/^[a-z0-9-]{1,90}$/.test(gameId))throw Error('Invalid game.');
    const owner=await waitForTracking(user()?.id||null);
    for(let attempt=0;attempt<2;attempt++){
      if(attempt){
        window.GoLingoCognito?.requestNativeToken?.();
        await pause(300);
        await waitForTracking(owner,3000);
      }
      try{
        const item=await launchRequest(gameId);
        if(owner!==user()?.id)throw Error('Account changed');
        if(!item?.done_today||!utcDay(item.server_day))throw Error('No credited day returned');
        // The server confirmed today. Other counters must not delay navigation.
        streakRevision++;
        knownOwner=owner;
        try{
          render(item);
          refreshMissing(owner);
          refreshPublicTotals();
          refreshEngagement();
        }catch(error){console.warn('Streak display refresh failed',error?.name||'Error');}
        return item;
      }catch(error){
        if(user()?.id&&owner!==user()?.id)throw Error('Your GoLingo account changed. Try again.');
        // Retrying is safe: the server permits only one recorded launch per account and UTC day.
      }
    }
    message.textContent='Today’s launch could not be confirmed. Retry before playing to protect your streak.';
    throw Error('The streak server did not confirm today’s launch. Try again.');
  }
  function canTrack(){
    return initialized&&!!db&&!!user()?.id&&!!window.GoLingoCognito?.getToken?.();
  }
  window.GoLingoStreak={canTrack,recordLaunch,refresh,refreshEngagement,recordShare};
  refreshJoinView();
  window.addEventListener('golingo:community-changed',()=>{if(initialized)refreshEngagement()});
  window.addEventListener('golingo:auth-state',()=>{refreshJoinView();if(initialized)refresh()});
  window.addEventListener('pageshow',()=>{if(initialized)refresh()});
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&initialized){refresh();refreshPublicTotals()}
  });
  // Native Cognito bridge can finish after other gallery scripts initialize.
  let lastSeen=null;
  setInterval(()=>{
    const current=user()?.id||null;
    if(current!==lastSeen){
      lastSeen=current;
      if(initialized)refresh();
      else if(!current)signedOut();
    }
  },3500);
  try{
    const response=await fetch('cloud-config.json',{cache:'no-store'});
    if(!response.ok)throw Error('Cloud configuration missing');
    const config=await response.json();
    for(let i=0;i<70&&!window.supabase?.createClient;i++)
      await new Promise(resolve=>setTimeout(resolve,120));
    if(!window.supabase?.createClient)throw Error('Supabase client unavailable');
    db=window.supabase.createClient(config.url,config.anonKey,{
      accessToken:async()=>window.GoLingoCognito?.getToken?.()||null,
      auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}
    });
    publicDb=window.supabase.createClient(config.url,config.anonKey,{
      auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}
    });
    initialized=true;
    await Promise.all([refresh(),refreshPublicTotals()]);
  }catch(error){setupMissing(error)}
})();
