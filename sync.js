/* GitHub sync: a private repository holds data/config.json and one file of records per month.
   Everything merges by id and last-changed time, so two devices never overwrite each other's records. */
const GH='dwt1.gh';
let gh=null;try{gh=JSON.parse(ls.get(GH))}catch{}
let ghMsg='',ghAt=0,ghBusy=false,ghAgain=false,draft={repo:'',token:''},lastSig='';
const canon=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(n=>[n,x[n]])):x);
const sig=()=>canon([S.cfg,S.active,S.recs]);
const b64=t=>{const u=new TextEncoder().encode(t);let s='';for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode(...u.subarray(i,i+32768));return btoa(s)};
async function api(path,opt={},auth=gh){
 const r=await fetch('https://api.github.com/repos/'+auth.repo+path,{...opt,cache:'no-store',headers:{Authorization:'Bearer '+auth.token,Accept:opt.raw?'application/vnd.github.raw+json':'application/vnd.github+json'}});
 if(!r.ok){const e=new Error(r.status===401?'the token was rejected or has expired':r.status===403?'the token lacks Contents read and write access':r.status===404?'repository or file not found':'GitHub error '+r.status);e.status=r.status;throw e}
 return r;
}
function mergeCfg(c){
 if(!c)return;const newer=c.u>S.cfg.u?c:S.cfg,older=newer===c?S.cfg:c,out=structuredClone(newer);
 for(const k of['acts','cats'])for(const x of older[k])if(!out[k].some(y=>y.id===x.id))out[k].push(structuredClone(x));
 S.cfg=out;
}
const mergeRecs=items=>{for(const r of Object.values(items||{}))if(!S.recs[r.id]||r.u>S.recs[r.id].u)S.recs[r.id]=r};
/* If two devices each had a session running, the older one is saved to history, not dropped. */
function mergeActive(a){
 if(!a)return;const mine=S.active,theirsWins=a.u>mine.u,win=theirsWins?a:mine,lose=theirsWins?mine:a,old=lose.rec;
 if(theirsWins){S.active=a;S.gap=null}
 if(old&&old.id!==win.rec?.id&&!S.recs[old.id])putRec(closeAt(old,Math.min(win.rec?.start??win.u,Date.now())));
}
function localFiles(){
 const f={};
 for(const r of Object.values(S.recs)){const n=dayKey(r.start).slice(0,7)+'.json';(f[n]||(f[n]={items:{}})).items[r.id]=r}
 f['config.json']={cfg:S.cfg,active:S.active};return f;
}
async function syncOnce(){
 let list=[];try{list=await(await api('/contents/data')).json()}catch(e){if(e.status!==404)throw e;await api('')}
 const remote={};
 for(const x of list)if(/^(config|\d{4}-\d{2})\.json$/.test(x.name))remote[x.name]={sha:x.sha,data:await(await api('/contents/data/'+x.name,{raw:true})).json()};
 const before=sig();
 for(const [n,v] of Object.entries(remote))if(n!=='config.json')mergeRecs(v.data.items);
 const c=remote['config.json']?.data;if(c){mergeCfg(c.cfg);mergeActive(c.active)}
 if(sig()!==before){saveLocal();render()}
 lastSig=sig();
 for(const [n,data] of Object.entries(localFiles())){
  const text=canon(data);if(remote[n]&&canon(remote[n].data)===text)continue;
  await api('/contents/data/'+n,{method:'PUT',body:JSON.stringify({message:'Sync '+n,content:b64(text),sha:remote[n]?.sha})});
 }
}
async function sync(){
 if(!gh)return;if(ghBusy){ghAgain=true;return}
 ghBusy=true;status();
 try{
  try{await syncOnce()}catch(e){if(e.status!==409&&e.status!==422)throw e;await syncOnce()}
  ghMsg='';ghAt=Date.now();
 }catch(e){ghMsg=e instanceof TypeError?'offline or GitHub unreachable':e.message;lastSig=sig()}
 ghBusy=false;status();if(ghAgain){ghAgain=false;sync()}
}
status=function(){
 $('sync').textContent=!localOK?'⚠ Could not save on this device. Export a backup now.':
  !gh?'Saved on this device. Connect GitHub in Settings to sync.':ghBusy?'Syncing…':
  ghMsg?'⚠ Saved on this device, not synced: '+ghMsg+'.':ghAt?'Synced with GitHub at '+hhmm(ghAt)+'.':'Saved on this device.';
};
const baseSettings=settingsView;
settingsView=function(){
 return`<div class="card"><h2>Sync with GitHub</h2>${gh?`<p>Connected to <b>${esc(gh.repo)}</b></p><div class="row"><button id="ghNow">Sync now</button><button id="ghOff">Disconnect</button></div>`:
 `<form id="ghForm"><label>Private repository<input id="ghRepo" placeholder="yourname/deep-work-data" value="${esc(draft.repo)}" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
 <label>Access token<input id="ghToken" type="password" placeholder="github_pat_…" value="${esc(draft.token)}" autocomplete="off" required></label><button class="go">Connect and sync</button></form>`}<p id="ghErr" role="status"></p></div>`+baseSettings();
};
document.addEventListener('input',e=>{if(e.target.id==='ghRepo')draft.repo=e.target.value;if(e.target.id==='ghToken')draft.token=e.target.value});
document.addEventListener('submit',async e=>{
 if(e.target.id!=='ghForm')return;e.preventDefault();
 const auth={repo:draft.repo.trim().replace(/^https:\/\/github\.com\//,'').replace(/\/$/,''),token:draft.token.trim()};
 const say=t=>{if($('ghErr'))$('ghErr').textContent=t};say('Connecting…');
 try{
  if(!/^[\w.-]+\/[\w.-]+$/.test(auth.repo))throw new Error('write the repository as yourname/repository');
  const info=await(await api('',{},auth)).json();
  if(!info.private)throw new Error('that repository is public. Use a private one');
  gh=auth;ls.set(GH,JSON.stringify(gh));draft={repo:'',token:''};
  /* on first connect, settings already in the repository take priority */
  if(S.cfg.u)S.cfg.u=1;
  render();sync();
 }catch(err){say('Could not connect: '+err.message+'.')}
});
document.addEventListener('click',e=>{
 if(e.target.id==='ghNow')sync();
 if(e.target.id==='ghOff'){gh=null;ghMsg='';try{localStorage.removeItem(GH)}catch{}status();render()}
});
setInterval(()=>{if(gh&&!ghBusy&&sig()!==lastSig)sync()},4000);
setInterval(()=>{if(document.visibilityState==='visible')sync()},60000);
document.addEventListener('visibilitychange',()=>sync());
addEventListener('online',()=>sync());
status();sync();
