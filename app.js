"use strict";
const KEY='dwt1', HB='dwt1.hb';
const PHONE=matchMedia('(pointer:coarse)').matches&&Math.min(screen.width,screen.height)<600;
/* phones lock all the time, so only ask about very long absences there */
const GAP=PHONE?2*3600e3:5*60e3;
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
let DEV='';try{DEV=localStorage.getItem('dwt1.dev')||'';if(!DEV)localStorage.setItem('dwt1.dev',DEV=uid())}catch{DEV=uid()}
const ls={get(k){try{return localStorage.getItem(k)}catch{return null}},set(k,v){try{localStorage.setItem(k,v);return true}catch{return false}}};
const pad=n=>String(n).padStart(2,'0');
const dayKey=t=>{const d=new Date(t);return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())};
const hhmm=t=>new Date(t).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const clock=ms=>{const s=Math.max(0,Math.floor(ms/1000)),h=Math.floor(s/3600);return (h?h+':':'')+pad(Math.floor(s/60)%60)+':'+pad(s%60)};
const dur=ms=>{const m=Math.round(ms/60000);return m<60?m+'m':Math.floor(m/60)+'h'+(m%60?' '+pad(m%60)+'m':'')};

const defaults=()=>({u:0,focus:45,short:10,long:20,selected:'game',
 acts:[['game','Game Development',1],['music','Music Production',2],['pixel','Pixel Art',3],['learn','Learning / Research',4],['other','Other',5]].map(([id,name,c])=>({id,name,c})),
 cats:[['cust','Customer','ext'],['shop','Shop Operations','ext'],['fam','Family','ext'],['phone','Phone / Messages','ext'],['self','Self-distraction','int'],['oth','Other','na']].map(([id,name,side])=>({id,name,side}))});

/* ---------- state and persistence ---------- */
let S={cfg:defaults(),active:{rec:null,u:0},recs:{},dirty:{},gap:null};
try{const j=JSON.parse(ls.get(KEY));if(j&&j.cfg)S=Object.assign(S,j)}catch{ls.set(KEY+'.corrupt',ls.get(KEY)||'')}
let db=null,col=null,downloads=null,desktop=null,loaded=false,localOK=true,syncErr='';
const saveLocal=()=>{localOK=ls.set(KEY,JSON.stringify(S));status()};
function touch(key){S.dirty[key]=(S.dirty[key]||0)+1;saveLocal();flush()}
function setCfg(){S.cfg.u=Date.now();touch('cfg')}
function setActive(rec){if(rec)rec={...rec,dev:DEV};S.active={rec,u:Date.now()};touch('active')}
function putRec(r){r.u=Date.now();S.recs[r.id]=r;touch('d-'+dayKey(r.start))}
const records=()=>Object.values(S.recs).filter(r=>!r.del);
const all=()=>S.active.rec?[...records().filter(r=>r.id!==S.active.rec.id),S.active.rec]:records();

function mergeDoc(id,data){
 if(!data)return false;let ch=false;
 if(id==='cfg'){if(data.u>S.cfg.u){S.cfg=structuredClone(data);ch=true}}
 else if(id==='active'){if(data.u>S.active.u){S.active=structuredClone(data);S.gap=null;ch=true}}
 else for(const r of Object.values(data.items||{}))if(!S.recs[r.id]||r.u>S.recs[r.id].u){S.recs[r.id]=structuredClone(r);ch=true}
 return ch;
}
function body(key){
 if(key==='cfg')return S.cfg;if(key==='active')return S.active;
 const day=key.slice(2),items={};for(const r of Object.values(S.recs))if(dayKey(r.start)===day)items[r.id]=r;
 return {k:day,items};
}
let flushing=false,retry=0;
async function flush(){
 if(!col||!loaded||flushing)return;flushing=true;
 try{
  let key;
  while((key=Object.keys(S.dirty)[0])){
   const v=S.dirty[key],ref=col.doc(key);
   const snap=await ref.get();if(snap.exists&&mergeDoc(key,snap.data()))render();
   await ref.set(JSON.parse(JSON.stringify(body(key))));
   if(S.dirty[key]===v)delete S.dirty[key];
   syncErr='';saveLocal();
  }
 }catch(e){syncErr=e.code||'unavailable';clearTimeout(retry);retry=setTimeout(flush,15000)}
 flushing=false;status();
}
function status(){
 const n=Object.keys(S.dirty).length;
 $('sync').textContent=!localOK&&(!col||n)?'⚠ Could not save on this device. Export a backup now.':
  col===false?'Saved on this device only. Export a backup regularly.':
  syncErr?'⚠ Account sync failed ('+syncErr+'). Saved on this device; retrying.':
  !loaded?'Loading saved records…':n?'Saving…':'All changes saved to your account.';
}
async function connect(){
 if(!window.claude?.use){col=false;loaded=true;status();return}
 claude.use('downloads').then(d=>downloads=d);
 claude.use('desktop').then(d=>{desktop=d;setupDesktop()});
 try{
  const [d,user]=await Promise.all([claude.use('db'),claude.use('user')]);
  const me=await user?.id();
  if(!d||!me){col=false;loaded=true;status();return}
  db=d;col=db.collection('data/users/'+me);
  await pull();
  watch();
 }catch(e){syncErr=e.code||'unavailable';status();setTimeout(connect,15000)}
}
let watching=false;
function watch(){
 if(watching)return;watching=true;
 const on=(id,snap)=>{if(snap.exists&&!snap.metadata?.hasPendingWrites&&mergeDoc(id,snap.data())){saveLocal();render()}};
 const fail=()=>{watching=false};
 for(const id of ['active','cfg'])col.doc(id).onSnapshot?.(s=>on(id,s),fail);
 col.where('k','>','').orderBy('k','desc').limit(14).onSnapshot?.(q=>q.docs.forEach(d=>on(d.id,d)),fail);
}
addEventListener('online',()=>{if(col&&loaded)pull().then(watch).catch(()=>{})});
async function pull(){
 let changed=false,last='';
 for(const id of ['cfg','active']){const s=await col.doc(id).get();if(s.exists)changed=mergeDoc(id,s.data())||changed;else if((id==='cfg'?S.cfg.u:S.active.u)>0)S.dirty[id]=1}
 const seen=new Set();
 for(;;){
  const q=await col.where('k','>',last).orderBy('k').limit(1000).get();
  for(const s of q.docs){seen.add(s.id);changed=mergeDoc(s.id,s.data())||changed}
  if(q.size<1000)break;last=q.docs[q.docs.length-1].data().k;
 }
 for(const r of Object.values(S.recs)){const k='d-'+dayKey(r.start);if(!seen.has(k))S.dirty[k]=1}
 loaded=true;syncErr='';saveLocal();if(changed)render();flush();
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){tick();if(col&&loaded)pull().catch(()=>{})}else saveLocal()});
addEventListener('pagehide',()=>{saveLocal();ls.set(HB,Date.now())});

/* a second window on the same computer: merge, never overwrite */
addEventListener('storage',e=>{if(e.key!==KEY||!e.newValue)return;try{const j=JSON.parse(e.newValue);mergeDoc('cfg',j.cfg);mergeDoc('active',j.active);mergeDoc('d-',{items:j.recs});render()}catch{}});

/* ---------- session engine: everything is timestamps ---------- */
const openSeg=r=>r.seg[r.seg.length-1];
const mode=()=>{const r=S.active.rec;if(!r)return'idle';if(r.t==='b')return'brk';return{f:'focus',i:'int',p:'pause',b:'brk'}[openSeg(r).k]};
const focusMs=(r,now=Date.now())=>r.seg.reduce((a,g)=>a+(g.k==='f'?(g.e??now)-g.s:0),0);
function switchSeg(k){
 const r=structuredClone(S.active.rec),now=Date.now(),g=openSeg(r);
 if(g.k===k)return;g.e=now;r.seg.push({k,s:now,e:null});setActive(r);render();
}
function start(){
 if(S.active.rec)finish();
 const now=Date.now(),open=$('open')?.checked;
 setActive({id:uid(),t:'s',act:S.cfg.selected,project:$('project')?.value.trim()||'',task:$('task')?.value.trim()||'',note:'',target:open?null:S.cfg.focus*60e3,start:now,end:null,seg:[{k:'f',s:now,e:null}]});
 S.gap=null;hideToast();render();
}
function closeAt(r,t){
 r=structuredClone(r);t=Math.max(t,r.start);r.end=t;
 if(r.seg){r.seg=r.seg.filter(g=>g.s<t||g.s===r.start);for(const g of r.seg)if(g.e===null||g.e>t)g.e=t}
 return r;
}
function finish(t=Date.now()){
 const r=S.active.rec;if(!r)return;
 putRec(closeAt(r,t));setActive(null);S.gap=null;saveLocal();render();
}
let undo=null,undoTimer=0;
function stop(){
 const r=S.active.rec;if(!r)return;
 undo=structuredClone(r);const used=r.t==='b'?now_(r):focusMs(r);finish();
 $('toasttext').textContent=(undo.t==='b'?'Break ended · ':'Session saved · ')+dur(used);
 $('toast').style.display='flex';clearTimeout(undoTimer);undoTimer=setTimeout(hideToast,10000);
}
function hideToast(){$('toast').style.display='none';undo=null}
function undoStop(){
 if(!undo||S.active.rec)return hideToast();
 putRec({id:undo.id,start:undo.start,del:true});setActive(undo);hideToast();render();
}
function startBreak(kind){
 finish();const now=Date.now();
 setActive({id:uid(),t:'b',kind,target:S.cfg[kind]*60e3,start:now,end:null});render();
}
function adjust(min){const r=structuredClone(S.active.rec);if(r.target==null)r.target=(r.t==='b'?now_(r):focusMs(r));r.target=Math.max(60e3,r.target+min*60e3);setActive(r);render()}
const now_=r=>Date.now()-r.start;
const interrupt=()=>{const m=mode();if(m==='int')switchSeg('f');else if(m==='focus'||m==='pause')switchSeg('i')};

/* Time the app could not observe (sleep, closed, frozen) */
let lastTick=+ls.get(HB)||0;
function checkGap(now){
 const r=S.active.rec;
 if(r&&(!r.dev||r.dev===DEV)&&lastTick&&now-lastTick>GAP&&mode()!=='pause'){
  const from=Math.max(lastTick,r.seg?openSeg(r).s:r.start);
  if(now-from>GAP){S.gap={id:r.id,from:S.gap&&S.gap.id===r.id?S.gap.from:from,to:now};saveLocal();render()}
 }
 lastTick=now;ls.set(HB,now);
}
function resolveGap(how){
 const g=S.gap,r0=S.active.rec;S.gap=null;
 if(!r0||!g||r0.id!==g.id){saveLocal();render();return}
 if(how==='end')return finish(g.from);
 if(how==='due')return finish(Math.min(g.to,Math.max(g.from,r0.start+r0.target)));
 if(how!=='keep'){
  const r=structuredClone(r0),out=[];
  for(const s of r.seg){
   const e=s.e??Date.now(),a=Math.max(s.s,g.from),b=Math.min(e,g.to);
   if(a>=b){out.push(s);continue}
   if(s.s<a)out.push({...s,e:a});
   out.push({k:how,s:a,e:(b===e&&s.e===null&&b===g.to)?g.to:b});
   if(e>b)out.push({...s,s:b,e:s.e});
  }
  if(out[out.length-1].e!==null){const k=openSeg(r0).k;out.push({k,s:out[out.length-1].e,e:null})}
  r.seg=out;setActive(r);
 }
 saveLocal();render();
}

/* ---------- aggregation ---------- */
const clip=(s,e,a,b)=>Math.max(0,Math.min(e,b)-Math.max(s,a));
function range(view,anchor){
 const d=new Date(anchor),y=d.getFullYear(),m=d.getMonth();
 if(view==='year')return[+new Date(y,0,1),+new Date(y+1,0,1),String(y)];
 if(view==='month')return[+new Date(y,m,1),+new Date(y,m+1,1),d.toLocaleDateString('en',{month:'long',year:'numeric'})];
 const n=d.getDate()-(view==='week'?(d.getDay()+6)%7:0),a=new Date(y,m,n),b=new Date(y,m,n+(view==='week'?7:1));
 const f=x=>x.toLocaleDateString('en',{day:'numeric',month:'short'});
 return[+a,+b,view==='week'?f(a)+' – '+f(new Date(y,m,n+6))+', '+new Date(y,m,n+6).getFullYear():f(a)];
}
function stats(a,b){
 const now=Date.now(),o={f:0,i:0,b:0,n:0,ext:0,int:0,na:0,acts:{},cats:{},stretch:[]};
 const side=c=>S.cfg.cats.find(x=>x.id===c)?.side||'na';
 for(const r of all()){
  if(r.t==='b'){o.b+=clip(r.start,r.end??now,a,b);continue}
  let st=0,sStart=0;const close=()=>{if(st&&sStart>=a&&sStart<b)o.stretch.push(st);st=0};
  for(const g of r.seg){
   const e=g.e??now,v=clip(g.s,e,a,b);
   if(g.k==='f'){o.f+=v;if(v)o.acts[r.act]=(o.acts[r.act]||0)+v;if(!st)sStart=g.s;st+=e-g.s}
   else if(g.k==='i'){close();o.i+=v;o[side(g.c)]+=v;const c=g.c||'';o.cats[c]=(o.cats[c]||0)+v;if(g.s>=a&&g.s<b)o.n++}
   else if(g.k==='b'){close();o.b+=v}
  }
  close();
 }
 o.avg=o.stretch.length?o.stretch.reduce((x,y)=>x+y,0)/o.stretch.length:0;
 o.ratio=o.f+o.i+o.b?o.f/(o.f+o.i+o.b):null;
 return o;
}

/* ---------- views ---------- */
let tab='timer',view='week',anchor=Date.now(),histAct='',histN=40;
const act=id=>S.cfg.acts.find(x=>x.id===id)||{name:'Unknown activity',c:0};
const actName=id=>act(id).name+(act(id).del?' (deleted)':'');
const catName=id=>S.cfg.cats.find(x=>x.id===id)?.name||'Uncategorized';
const dot=id=>`<span class="dot" style="background:var(--s${act(id).c})"></span>`;
const catSelect=(cur,attrs)=>`<select ${attrs}><option value="">Uncategorized</option>${S.cfg.cats.filter(c=>!c.del||c.id===cur).map(c=>`<option value="${esc(c.id)}"${c.id===cur?' selected':''}>${esc(c.name)}</option>`).join('')}</select>`;

function render(){
 const focused=document.activeElement,keep=focused&&focused.id&&$('main').contains(focused)&&/INPUT|TEXTAREA/.test(focused.tagName)?[focused.id,focused.value,focused.selectionStart]:null;
 const typed={project:$('project')?.value,task:$('task')?.value,open:$('open')?.checked};
 $('nav').innerHTML=[['timer','Timer'],['stats','Analytics'],['history','History'],['settings','Settings']].map(([k,l])=>`<button data-a="tab" data-v="${k}" class="${tab===k?'on':''}">${l}</button>`).join('');
 $('warn').innerHTML=gapHtml()+(tab!=='timer'&&S.active.rec?`<div class="card row"><b id="mini"></b><button data-a="tab" data-v="timer">Open timer</button>${mode()==='focus'?'<button class="stop" data-a="int">Interrupt</button>':mode()==='int'?'<button class="go" data-a="resume">Resume</button>':''}</div>`:'');
 $('main').innerHTML={timer:timerView,stats:statsView,history:historyView,settings:settingsView}[tab]();
 if(tab==='timer'&&!S.active.rec){if(typed.project!=null)$('project').value=typed.project;if(typed.task!=null)$('task').value=typed.task;if(typed.open)$('open').checked=true}
 if(keep&&$(keep[0])){const el=$(keep[0]);el.value=keep[1];el.focus();try{el.setSelectionRange(keep[2],keep[2])}catch{}}
 paint();updateDesktop();
}
function gapHtml(){
 const g=S.gap,r=S.active.rec;if(!g||!r||g.id!==r.id)return'';
 const k=r.t==='b'?'brk':openSeg(r).k;
 let opts=`<button data-a="gap" data-v="keep">${k==='f'?'I was focusing':k==='i'?'Still an interruption':'Still on break'}</button>`;
 if(k==='f')opts+=`<button data-a="gap" data-v="i">It was an interruption</button><button data-a="gap" data-v="b">It was a break</button><button data-a="gap" data-v="p">Don't count it</button>`;
 if(r.t==='b'&&r.start+r.target>g.from)opts+=`<button data-a="gap" data-v="due">Break ended when due</button>`;
 opts+=`<button data-a="gap" data-v="end">End it at ${hhmm(g.from)}</button>`;
 return`<div class="card banner"><h2>What happened from ${hhmm(g.from)} to ${hhmm(g.to)}? (${dur(g.to-g.from)})</h2><p class="mute">The app was closed or the computer was asleep. This time counts as before until you choose.</p><div class="row">${opts}</div></div>`;
}
function timerView(){
 const r=S.active.rec,m=mode(),c=S.cfg;
 const chips=c.acts.filter(a=>!a.del).map(a=>`<button data-a="sel" data-v="${esc(a.id)}" class="${c.selected===a.id?'on':''}" aria-pressed="${c.selected===a.id}">${dot(a.id)}${esc(a.name)}</button>`).join('');
 const today=stats(...range('day',Date.now()).slice(0,2));
 const list=k=>[...new Set(all().filter(x=>x[k]).map(x=>x[k]))].map(v=>`<option value="${esc(v)}">`).join('');
 let p='';
 const adj='<button data-a="adj" data-v="-5">−5 min</button><button data-a="adj" data-v="5">+5 min</button>';
 if(!r){
  const done=records().filter(x=>x.t==='s'&&dayKey(x.start)===dayKey(Date.now())).length;
  const lng=done>0&&done%4===0;
  p=`<div class="state">Ready · ${esc(act(c.selected).name)}</div><div class="clock">${clock(c.focus*60e3)}</div>
  <div class="row primary"><button class="go big" data-a="start">▶ Start focus</button></div>
  <div class="row"><input id="project" list="pl" placeholder="Project (optional)" aria-label="Project"><input id="task" list="tl" placeholder="Task (optional)" aria-label="Task"></div>
  <datalist id="pl">${list('project')}</datalist><datalist id="tl">${list('task')}</datalist>
  <div class="row"><span><input type="checkbox" id="open"> <label for="open" style="display:inline">Open-ended (count up)</label></span></div>
  <div class="row"><button data-a="brk" data-v="short" class="${done&&!lng?'on':''}">Short break ${c.short}m</button><button data-a="brk" data-v="long" class="${lng?'on':''}">Long break ${c.long}m</button></div>`;
 }else if(r.t==='b'){
  p=`<div class="state">${r.kind==='long'?'Long':'Short'} break</div><div class="clock" id="clk"></div><div class="mute" id="sub"></div>
  <div class="row primary"><button class="go big" data-a="start">▶ Start focus</button><button class="big" data-a="finish">■ End break</button></div>
  <div class="row">${adj}</div>`;
 }else{
  const ints=r.seg.map((g,i)=>[g,i]).filter(x=>x[0].k==='i');
  p=`<div class="state">${{focus:'● Focusing',int:'■ Interrupted',pause:'❚❚ Paused',brk:'Away on break'}[m]} · ${esc(actName(r.act))}</div>
  <div class="clock" id="clk"></div><div class="mute" id="sub"></div>
  <div class="row primary">${m==='focus'?'<button class="stop big" data-a="int">Interrupt</button>':'<button class="go big" data-a="resume">Resume</button>'}<button class="big" data-a="finish">■ Stop</button></div>
  <div class="row">${m==='focus'?'<button data-a="pause">Pause</button>':''}${m==='pause'?'<button data-a="int">Interrupt</button>':''}${adj}<button data-a="openT">${r.target==null?'Set target':'Open-ended'}</button></div>
  <div class="row"><button data-a="brk" data-v="short">Stop + short break</button><button data-a="brk" data-v="long">Stop + long break</button></div>
  ${r.act!==c.selected?`<div class="row mute">This session stays on ${esc(actName(r.act))}.<button data-a="move">Move it to ${esc(act(c.selected).name)}</button></div>`:''}
  <div class="row"><input id="a-project" data-f="project" value="${esc(r.project)}" placeholder="Project" aria-label="Project"><input id="a-task" data-f="task" value="${esc(r.task)}" placeholder="Task" aria-label="Task"></div>
  <div class="row"><textarea id="a-note" data-f="note" rows="2" cols="44" placeholder="Session notes" aria-label="Session notes">${esc(r.note)}</textarea></div>
  ${ints.length?`<div style="text-align:left;margin-top:14px"><h2>Interruptions in this session</h2>${ints.reverse().map(([g,i])=>`<div class="row" style="justify-content:flex-start;margin-top:6px"><span>${hhmm(g.s)} · ${g.e?dur(g.e-g.s):'now'}</span>${catSelect(g.c,`id="ic${i}" data-i="${i}" data-f="c" aria-label="Category"`)}<input id="in${i}" data-i="${i}" data-f="n" value="${esc(g.n)}" placeholder="Note" aria-label="Note"></div>`).join('')}</div>`:''}`;
 }
 const st=(l,v)=>`<div class="stat"><span>${l}</span><b>${v}</b></div>`;
 const recent=all().filter(x=>x.t==='s').sort((a,b)=>b.start-a.start).slice(0,4);
 return`<div class="row acts" role="group" aria-label="Activity">${chips}<button data-a="edit-acts">Edit…</button></div>
 <div class="cols"><section class="card timer" data-s="${m}">${p}</section>
 <aside><div class="row" style="margin-bottom:14px">${alarmButton()}</div><div class="card"><h2>Today</h2>${st('Deep work',dur(today.f))}${st('Interruptions',today.n+' · '+dur(today.i))}${st('Breaks',dur(today.b))}</div>
 <div class="card"><h2>Recent sessions</h2>${recent.map(x=>`<div class="stat"><span>${dot(x.act)} ${esc(x.task||x.project||actName(x.act))}</span><b>${dur(focusMs(x))}</b></div>`).join('')||'<span class="mute">Your sessions will appear here.</span>'}</div>
 <p class="small mute">Keys: <b>S</b> start or stop · <b>I</b> interrupt or resume · <b>Space</b> start or pause</p></aside></div>`;
}
function statsView(){
 const [a,b,label]=range(view,anchor),s=stats(a,b);
 const W=range('week',anchor),M=range('month',anchor),Y=range('year',anchor),wa=stats(W[0],W[1]).acts,ma=stats(M[0],M[1]).acts,ya=stats(Y[0],Y[1]).acts;
 const ids=[...new Set([...S.cfg.acts.filter(x=>!x.del).map(x=>x.id),...Object.keys(ya),...Object.keys(wa),...Object.keys(ma)])];
 const cur=range(view,Date.now())[0]===a;
 const h=v=>v?dur(v):'–';
 const tile=(l,v)=>`<div class="card"><span class="mute small">${l}</span><b>${v}</b></div>`;
 const buckets=[];
 const d=new Date(a);
 while(+d<b){const s0=+d,x=new Date(d);
  if(view==='year')d.setMonth(d.getMonth()+1);else d.setDate(d.getDate()+1);
  buckets.push({s0,acts:stats(s0,+d).acts,short:view==='year'?x.toLocaleDateString('en',{month:'short'}):view==='week'?x.toLocaleDateString('en',{weekday:'short'}):x.getDate(),long:x.toLocaleDateString('en',view==='year'?{month:'long',year:'numeric'}:{weekday:'short',day:'numeric',month:'short'})});
 }
 const tot=k=>Object.values(k.acts).reduce((x,y)=>x+y,0),peak=Math.max(1,...buckets.map(tot));
 const bars=buckets.map(k=>`<div class="col" tabindex="0" data-tip="${esc(k.long+' · '+dur(tot(k))+Object.entries(k.acts).map(([i,v])=>'\n'+actName(i)+': '+dur(v)).join(''))}">${ids.filter(i=>k.acts[i]).map(i=>`<i style="height:${k.acts[i]/peak*92}%;background:var(--s${act(i).c})"></i>`).join('')}</div>`).join('');
 const shares=ids.filter(i=>s.acts[i]).sort((x,y)=>s.acts[y]-s.acts[x]).map(i=>`<div class="share"><span>${dot(i)} ${esc(actName(i))}</span><div class="track"><i style="width:${s.acts[i]/s.f*100}%;background:var(--s${act(i).c})"></i></div><span>${dur(s.acts[i])} · ${Math.round(s.acts[i]/s.f*100)}%</span></div>`).join('');
 const io=s.i||1;
 return`<div class="row" style="margin-bottom:12px">${['week','month','year'].map(v=>`<button data-a="view" data-v="${v}" class="${view===v?'on':''}">${{week:'Weekly',month:'Monthly',year:'Yearly'}[v]}</button>`).join('')}
 <button data-a="nav" data-v="-1" aria-label="Previous period">‹</button><b>${label}</b><button data-a="nav" data-v="1" aria-label="Next period" ${cur?'disabled':''}>›</button>${cur?'':'<button data-a="nav" data-v="0">Current</button>'}</div>
 <div class="tiles">${tile('Deep work',dur(s.f))}${tile('Interruption time',dur(s.i))}${tile('Break time',dur(s.b))}${tile('Interruptions',s.n)}${tile('Avg. uninterrupted focus',s.avg?dur(s.avg):'–')}${tile('Deep work ratio',s.ratio==null?'–':Math.round(s.ratio*100)+'%')}</div>
 <p class="small mute">Ratio = focus ÷ (focus + interruptions + breaks). Paused time is not counted anywhere.</p>
 <div class="card"><h2>Activity time</h2><div class="scroll"><table><tr><th>Activity</th><th>${cur?'This week':'Week of '+new Date(W[0]).toLocaleDateString('en',{day:'numeric',month:'short'})}</th><th>${cur?'This month':M[2]}</th><th>${cur?'This year':Y[2]}</th></tr>
 ${ids.map(i=>`<tr><td>${dot(i)} ${esc(actName(i))}</td><td>${h(wa[i])}</td><td>${h(ma[i])}</td><td>${h(ya[i])}</td></tr>`).join('')}
 <tr>${['Total',...[wa,ma,ya].map(o=>h(Object.values(o).reduce((x,y)=>x+y,0)))].map(v=>`<td><b>${v}</b></td>`).join('')}</tr></table></div></div>
 <div class="card"><h2>Focus by ${view==='year'?'month':'day'}</h2>${s.f?`<div class="chart"><span class="peak">Tallest bar: ${dur(peak)}</span>${bars}</div><div class="xl">${buckets.map((k,i)=>`<span>${view==='month'&&i%5?'':k.short}</span>`).join('')}</div>`:'<p class="mute">No focus time in this period.</p>'}</div>
 <div class="card"><h2>Distribution and comparison</h2>${shares||'<p class="mute">No focus time in this period.</p>'}</div>
 <div class="card"><h2>External vs internal interruptions</h2>${s.i?`<div class="track"><i style="width:${s.ext/io*100}%;background:var(--s2)"></i><i style="width:${s.int/io*100}%;background:var(--s7)"></i><i style="width:${s.na/io*100}%;background:var(--s0)"></i></div>
 <p><span class="dot" style="background:var(--s2)"></span> External ${dur(s.ext)} &nbsp; <span class="dot" style="background:var(--s7)"></span> Internal ${dur(s.int)} &nbsp; <span class="dot" style="background:var(--s0)"></span> Unassigned ${dur(s.na)}</p>
 ${Object.entries(s.cats).sort((x,y)=>y[1]-x[1]).map(([c,v])=>`<div class="stat"><span>${esc(catName(c))}</span><b>${dur(v)}</b></div>`).join('')}`:'<p class="mute">No interruptions in this period.</p>'}</div>`;
}
function historyView(){
 const list=records().filter(r=>!histAct||r.act===histAct).sort((a,b)=>b.start-a.start);
 let day='';
 const rows=list.slice(0,histN).map(r=>{
  const d=new Date(r.start).toLocaleDateString('en',{weekday:'long',day:'numeric',month:'long',year:'numeric'}),head=d!==day?`<h2 style="margin-top:16px">${day=d}</h2>`:'';
  const ints=r.seg?r.seg.filter(g=>g.k==='i'):[];
  const main=r.t==='b'?`<span class="mute">${r.kind==='long'?'Long':'Short'} break · ${dur(r.end-r.start)}</span>`:`${dot(r.act)} <b>${esc(actName(r.act))}</b> · ${dur(focusMs(r))} focus${ints.length?` · ${ints.length} interruption${ints.length>1?'s':''} (${dur(ints.reduce((x,g)=>x+g.e-g.s,0))})`:''}<div class="mute small">${esc([r.project,r.task,r.note].filter(Boolean).join(' · '))}</div>`;
  return head+`<div class="item"><div>${hhmm(r.start)}–${hhmm(r.end)} &nbsp; ${main}</div><button data-a="rec" data-v="${esc(r.id)}">Edit</button></div>`}).join('');
 return`<div class="card"><div class="row"><select id="hf" data-f="hist" aria-label="Filter by activity"><option value="">All activities and breaks</option>${S.cfg.acts.map(a=>`<option value="${esc(a.id)}"${histAct===a.id?' selected':''}>${esc(actName(a.id))}</option>`).join('')}</select></div>${rows||'<p class="mute">Finished sessions and breaks will appear here.</p>'}${list.length>histN?'<p><button data-a="more">Show older</button></p>':''}</div>`;
}
function settingsView(){
 const c=S.cfg,num=(k,l)=>`<label>${l} (minutes)<input type="number" min="1" max="600" id="s-${k}" data-f="set" data-k="${k}" value="${c[k]}"></label>`;
 return`<div class="card"><h2>Timer</h2><div class="row">${num('focus','Focus')}${num('short','Short break')}${num('long','Long break')}</div></div>
 <div class="card"><h2>Alarm</h2><div class="row">${alarmButton()}<button data-a="test">Test alarm</button></div><label style="margin-top:10px;max-width:320px">Alarm volume on this device: ${volume()}%<input type="range" min="0" max="100" step="5" id="vol" data-f="vol" value="${volume()}"></label><p class="mute">Rings when a focus target or break reaches zero. Keep the app open with the volume up. On a phone, the screen stays on while a timer runs so the alarm can ring. It cannot ring if you lock the phone or switch apps.</p></div>
 <div class="card"><h2>Activities and categories</h2><div class="row"><button data-a="edit-acts">Edit activities</button><button data-a="edit-cats">Edit interruption categories</button></div></div>
 <div class="card"><h2>Your data</h2><p class="mute">Export a backup now and then. Importing merges a backup into what is already here.</p><div class="row"><button data-a="json">Export backup (JSON)</button><button data-a="csv">Export sessions (CSV)</button><label style="margin:0">Import backup<input type="file" id="imp" data-f="imp" accept=".json,application/json"></label></div><p id="msg" role="status"></p></div>`;
}

/* ---------- dialogs ---------- */
let dlgKind='',armed='';
function listDialog(kind){
 dlgKind=kind;const isA=kind==='acts',items=S.cfg[kind].filter(x=>!x.del);
 const side=(v,id)=>`<select data-f="side" data-id="${esc(id)}" aria-label="Type">${[['ext','External'],['int','Internal'],['na','Unassigned']].map(([k,l])=>`<option value="${k}"${v===k?' selected':''}>${l}</option>`).join('')}</select>`;
 $('dlg').innerHTML=`<h2>${isA?'Activities':'Interruption categories'}</h2>${items.map(x=>`<div class="item"><input data-f="name" data-id="${esc(x.id)}" value="${esc(x.name)}" aria-label="Name" style="flex:1">${isA?'':side(x.side,x.id)}<button data-a="del" data-v="${esc(x.id)}">${armed===x.id?'Press again to delete':'Delete'}</button></div>`).join('')}
 <div class="row" style="margin-top:12px"><input id="new" placeholder="New ${isA?'activity':'category'}" aria-label="New name"><button data-a="add">Add</button><button data-a="close" class="on">Done</button></div>
 <p class="small mute">Deleting keeps past records and their name in history.</p>`;
 if(!$('dlg').open)$('dlg').showModal();
}
const local=t=>{const d=new Date(t);return dayKey(t)+'T'+pad(d.getHours())+':'+pad(d.getMinutes())};
function recDialog(id){
 const r=S.recs[id];dlgKind=id;
 const ints=r.seg?r.seg.map((g,i)=>[g,i]).filter(x=>x[0].k==='i'):[];
 $('dlg').innerHTML=`<h2>Edit ${r.t==='b'?'break':'session'} from ${new Date(r.start).toLocaleString()}</h2>
 ${r.t==='s'?`<label>Activity<select id="e-act">${S.cfg.acts.filter(a=>!a.del||a.id===r.act).map(a=>`<option value="${esc(a.id)}"${a.id===r.act?' selected':''}>${esc(a.name)}</option>`).join('')}</select></label>
 <label>Project<input id="e-project" value="${esc(r.project)}"></label><label>Task<input id="e-task" value="${esc(r.task)}"></label><label>Notes<textarea id="e-note">${esc(r.note)}</textarea></label>`:''}
 <label>End time (move earlier if you forgot to stop)<input type="datetime-local" id="e-end" value="${local(r.end)}" data-orig="${local(r.end)}"></label>
 ${ints.map(([g,i])=>`<div class="row" style="margin-bottom:8px"><span>${hhmm(g.s)} · ${dur(g.e-g.s)}</span>${catSelect(g.c,`id="e-c${i}" aria-label="Category"`)}<input id="e-n${i}" value="${esc(g.n)}" placeholder="Note" aria-label="Note"></div>`).join('')}
 <div class="row"><button class="go" data-a="saverec">Save</button><button data-a="close">Cancel</button><button data-a="delrec">${armed===id?'Press again to delete':'Delete'}</button></div><p id="e-err" role="alert"></p>`;
 if(!$('dlg').open)$('dlg').showModal();
}
function saveRec(){
 let r=structuredClone(S.recs[dlgKind]);
 if(r.seg)r.seg.forEach((g,i)=>{if(g.k==='i'&&$('e-c'+i)){g.c=$('e-c'+i).value;g.n=$('e-n'+i).value}});
 if(r.t==='s'){r.act=$('e-act').value;for(const k of['project','task','note'])r[k]=$('e-'+k).value}
 const el=$('e-end');
 if(el.value!==el.dataset.orig){
  const t=+new Date(el.value);
  if(!(t>r.start&&t<=Date.now())){$('e-err').textContent='End time must be after the start and not in the future.';return}
  if(t<r.end)r=closeAt(r,t);else{if(r.seg)openSeg(r).e=t;r.end=t}
 }
 putRec(r);$('dlg').close();render();
}

/* ---------- export / import ---------- */
async function save(filename,data){
 const msg=t=>{if($('msg'))$('msg').textContent=t};
 try{
  if(downloads)await downloads.save({filename,data});
  else{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data]));a.download=filename;a.click()}
  msg('Export requested: '+filename);
 }catch{msg('The export was cancelled or blocked. Try again.')}
}
const cell=v=>{v=String(v??'');if(/^[=+\-@]/.test(v))v="'"+v;return'"'+v.replace(/"/g,'""')+'"'};
function csv(){
 const rows=[['type','start','end','activity','project','task','focus_min','interruption_min','interruptions','break_min','paused_min','notes','interruption_details']];
 const sum=(r,k)=>(r.seg.reduce((a,g)=>a+(g.k===k?g.e-g.s:0),0)/60000).toFixed(2);
 for(const r of records().sort((a,b)=>a.start-b.start))rows.push(r.t==='b'?['break',new Date(r.start).toISOString(),new Date(r.end).toISOString(),r.kind,'','',0,0,0,((r.end-r.start)/60000).toFixed(2),0,'','']:
  ['focus',new Date(r.start).toISOString(),new Date(r.end).toISOString(),actName(r.act),r.project,r.task,sum(r,'f'),sum(r,'i'),r.seg.filter(g=>g.k==='i').length,sum(r,'b'),sum(r,'p'),r.note,r.seg.filter(g=>g.k==='i').map(g=>catName(g.c)+(g.n?': '+g.n:'')+' ('+((g.e-g.s)/60000).toFixed(1)+'m)').join('; ')]);
 return rows.map(x=>x.map(cell).join(',')).join('\n');
}
async function importFile(file){
 try{
  const j=JSON.parse(await file.text());
  if(j.app!=='deep-work-tracker')throw 0;
  const okSeg=g=>g&&'fipb'.includes(g.k)&&Number.isFinite(g.s)&&Number.isFinite(g.e);
  let n=0;
  for(const r of j.records){
   if(!r||typeof r.id!=='string'||!Number.isFinite(r.start)||!Number.isFinite(r.end)||!(r.t==='b'||(r.t==='s'&&Array.isArray(r.seg)&&r.seg.length&&r.seg.every(okSeg))))continue;
   if(!S.recs[r.id]||r.u>S.recs[r.id].u){S.recs[r.id]=r;touch('d-'+dayKey(r.start));n++}
  }
  for(const k of['acts','cats'])for(const x of j.config?.[k]||[])if(x&&typeof x.id==='string'&&!S.cfg[k].some(y=>y.id===x.id)){S.cfg[k].push({id:x.id,name:String(x.name),c:(x.c|0)%9,side:['ext','int','na'].includes(x.side)?x.side:'na',del:!!x.del});setCfg()}
  render();$('msg').textContent=`Imported ${n} new or newer records.`;
 }catch{$('msg').textContent='That file is not a Deep Work Tracker backup.'}
}

/* ---------- events ---------- */
document.addEventListener('click',e=>{
 const el=e.target.closest('[data-a]');if(!el)return;const a=el.dataset.a,v=el.dataset.v;
 const needsLoad=['sel','edit-acts','edit-cats'].includes(a)&&!loaded&&!S.cfg.u;
 if(needsLoad){$('sync').textContent='Still loading your saved activities. Try again in a moment.';return}
 if(a==='tab'){tab=v;render()}
 else if(a==='sel'){S.cfg.selected=v;setCfg();render()}
 else if(a==='start')start();
 else if(a==='int')interrupt();
 else if(a==='resume')switchSeg('f');
 else if(a==='pause')switchSeg('p');
 else if(a==='finish')stop();
 else if(a==='undo')undoStop();
 else if(a==='mute'){silence();ringing=false;$('alarm').innerHTML=''}
 else if(a==='test'){unlock();beeps(0,3)}
 else if(a==='sound'){ls.set('dwt1.mute',alarmOn()?'1':'');silence();ringing=false;$('alarm').innerHTML='';render()}
 else if(a==='brk')startBreak(v);
 else if(a==='adj')adjust(+v);
 else if(a==='openT'){const r=structuredClone(S.active.rec);r.target=r.target==null?focusMs(r)+S.cfg.focus*60e3:null;setActive(r);render()}
 else if(a==='move'){const r=structuredClone(S.active.rec);r.act=S.cfg.selected;setActive(r);render()}
 else if(a==='gap')resolveGap(v);
 else if(a==='view'){view=v;anchor=Date.now();render()}
 else if(a==='nav'){if(v==='0')anchor=Date.now();else{const [s,en]=range(view,anchor);anchor=v==='1'?en+36e5*12:s-36e5*12}render()}
 else if(a==='more'){histN+=60;render()}
 else if(a==='edit-acts'){armed='';listDialog('acts')}
 else if(a==='edit-cats'){armed='';listDialog('cats')}
 else if(a==='close'){$('dlg').close();render()}
 else if(a==='add'){
  const name=$('new').value.trim();if(!name)return;
  if(dlgKind==='acts'){const used=S.cfg.acts.filter(x=>!x.del).map(x=>x.c),c=[1,2,3,4,5,6,7,8].find(n=>!used.includes(n))||0;const id=uid();S.cfg.acts.push({id,name,c});S.cfg.selected=id}
  else S.cfg.cats.push({id:uid(),name,side:'ext'});
  setCfg();listDialog(dlgKind);render();
 }
 else if(a==='del'){
  if(armed!==v){armed=v;listDialog(dlgKind);return}
  const list=S.cfg[dlgKind];if(dlgKind==='acts'&&list.filter(x=>!x.del).length<2)return;
  list.find(x=>x.id===v).del=true;if(S.cfg.selected===v)S.cfg.selected=list.find(x=>!x.del).id;
  setCfg();listDialog(dlgKind);render();
 }
 else if(a==='rec'){armed='';recDialog(v)}
 else if(a==='saverec')saveRec();
 else if(a==='delrec'){
  if(armed!==dlgKind){armed=dlgKind;el.textContent='Press again to delete';return}
  const r=S.recs[dlgKind];putRec({id:r.id,start:r.start,del:true});$('dlg').close();render();
 }
 else if(a==='json')save('deep-work-backup-'+dayKey(Date.now())+'.json',JSON.stringify({app:'deep-work-tracker',exported:new Date().toISOString(),config:S.cfg,records:records()},null,1));
 else if(a==='csv')save('deep-work-sessions-'+dayKey(Date.now())+'.csv',csv());
});
document.addEventListener('change',e=>{
 const el=e.target,f=el.dataset.f;if(!f)return;
 if(f==='hist'){histAct=el.value;render()}
 else if(f==='set'){const v=Math.round(+el.value);if(v>=1&&v<=600){S.cfg[el.dataset.k]=v;setCfg()}else el.value=S.cfg[el.dataset.k]}
 else if(f==='vol'){ls.set('dwt1.vol',el.value);silence();unlock();beeps(0,1);el.blur();render()}
 else if(f==='imp'){if(el.files[0])importFile(el.files[0])}
 else if(f==='name'||f==='side'){const x=S.cfg[dlgKind].find(y=>y.id===el.dataset.id);if(f==='name'){if(el.value.trim())x.name=el.value.trim()}else x.side=el.value;setCfg()}
});
/* save text as it is typed, so closing the app loses nothing */
document.addEventListener('input',e=>{
 const el=e.target,f=el.dataset.f;
 if(!S.active.rec||!['project','task','note','c','n'].includes(f)||$('dlg').contains(el))return;
 const r=structuredClone(S.active.rec);
 if(el.dataset.i!=null)r.seg[+el.dataset.i][f]=el.value;else r[f]=el.value;
 S.active={rec:r,u:Date.now()};S.dirty.active=(S.dirty.active||0)+1;saveLocal();
 clearTimeout(typeTimer);typeTimer=setTimeout(flush,1200);
});
let typeTimer=0;
$('dlg').addEventListener('close',()=>render());
document.addEventListener('keydown',e=>{
 if(e.repeat||e.ctrlKey||e.metaKey||e.altKey||$('dlg').open||/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName))return;
 if(e.key.toLowerCase()==='i')interrupt();
 else if(e.key.toLowerCase()==='s')toggle();
 else if(e.code==='Space'){e.preventDefault();const m=mode();if(m==='idle'){tab='timer';render();start()}else if(m==='focus')switchSeg('p');else if(m!=='brk')switchSeg('f')}
});
const tip=$('tip');
function showTip(e){const c=e.target.closest?.('[data-tip]');if(!c){tip.style.display='none';return}tip.textContent=c.dataset.tip;tip.style.display='block';const b=c.getBoundingClientRect();tip.style.left=Math.max(8,Math.min(innerWidth-tip.offsetWidth-8,e.clientX??b.left))+'px';tip.style.top=Math.max(8,(e.clientY??b.top)-tip.offsetHeight-12)+'px'}
document.addEventListener('mousemove',showTip);document.addEventListener('focusin',showTip);

/* ---------- alarm ---------- */
let ac=null,nodes=[],armed_=null,ringing=false;
const alarmOn=()=>!ls.get('dwt1.mute');
const volume=()=>{const v=ls.get('dwt1.vol');return v===null?80:+v};
const alarmButton=()=>`<button data-a="sound" aria-pressed="${alarmOn()}">${alarmOn()?'🔔 Alarm on':'🔕 Alarm off'}</button>`;
function unlock(){
 try{
  if(navigator.audioSession)navigator.audioSession.type='playback';
  ac=ac||new (window.AudioContext||window.webkitAudioContext)();
  if(ac.state!=='running')ac.resume().catch(()=>{});
 }catch{}
}
addEventListener('pointerdown',unlock,true);addEventListener('keydown',unlock,true);addEventListener('click',unlock,true);
function beeps(delay,groups){
 const level=volume()/100;if(!ac||!level)return;const t0=ac.currentTime+delay;
 for(let g=0;g<groups;g++)for(let i=0;i<3;i++){
  const o=ac.createOscillator(),v=ac.createGain(),t=t0+g*1.6+i*.25;
  o.type='square';o.frequency.value=i===2?2093:1568;v.gain.setValueAtTime(0,t);v.gain.linearRampToValueAtTime(level,t+.02);v.gain.setValueAtTime(level,t+.16);v.gain.linearRampToValueAtTime(0,t+.18);
  o.connect(v).connect(ac.destination);o.start(t);o.stop(t+.2);nodes.push(o);
 }
}
function silence(){for(const o of nodes)try{o.stop()}catch{}nodes=[];armed_=null;try{navigator.vibrate?.(0)}catch{}}
/* The beeps are queued on the audio clock ahead of time, so a throttled background window still rings on time. */
function arm(r,m,now){
 const running=r&&r.target!=null&&(m==='focus'||m==='brk'&&r.t==='b');
 const key=running?r.id+':'+r.target:'';
 const left=running?r.target-(r.t==='b'?now-r.start:focusMs(r,now)):0;
 const done=ls.get('dwt1.rang');
 if(ringing&&ringing!==key){ringing=false;silence();$('alarm').innerHTML=''}
 if(!running||done===key){if(armed_&&armed_.key!==key)silence();return}
 if(!alarmOn()){if(left<=0)ls.set('dwt1.rang',key);return}
 if(left>0){
  if(!ac||ac.state!=='running'){if(armed_)silence();return}
  if(armed_&&armed_.key===key&&Math.abs(left/1000-(armed_.at-ac.currentTime))<1.5)return;
  silence();beeps(left/1000,20);armed_={key,at:ac.currentTime+left/1000};return;
 }
 ls.set('dwt1.rang',key);
 if(-left>10*60e3)return;
 ringing=key;
 if(!(armed_&&armed_.key===key))beeps(0,20);
 try{navigator.vibrate?.([400,200,400,200,400])}catch{}
 const text=r.t==='b'?'Break time is up.':'Focus target reached. Your session keeps running.';
 notify(text);
 $('alarm').innerHTML=`<div class="card alarm row"><b>⏰ ${text}</b><button class="stop" data-a="mute">Stop alarm</button></div>`;
}
function toggle(){if(mode()==='idle'||mode()==='brk'){tab='timer';render();start()}else stop()}

/* ---------- ticking ---------- */
function paint(){
 const r=S.active.rec,m=mode();
 let t='',sub='',title='Deep Work Tracker';
 if(r){
  const now=Date.now(),used=r.t==='b'?now-r.start:focusMs(r,now),over=r.target!=null&&used>=r.target;
  t=r.target==null?clock(used):over?'+'+clock(used-r.target):clock(r.target-used+999);
  if(m==='int'||(m==='brk'&&r.seg)){const g=openSeg(r);t=clock(now-g.s);sub=`Focus so far ${clock(used)}. ${m==='int'?'Interruption':'Break'} time is running.`}
  else sub=r.target==null?'Open-ended, counting up':over?`Target of ${dur(r.target)} reached. ${r.t==='b'?'End the break when ready.':'Keep going or stop.'}`:`${dur(used)} of ${dur(r.target)}`;
  if(m==='pause')sub='Paused. '+sub;
  title=t+' · '+{focus:'Focus',int:'Interrupted',pause:'Paused',brk:'Break'}[m];
 }
 if($('clk'))$('clk').textContent=t;if($('sub'))$('sub').textContent=sub;if($('mini'))$('mini').textContent=title;
 document.title=title;
 arm(r,m,Date.now());
}
let lastDay=dayKey(Date.now()),n=0;
function tick(){
 const now=Date.now();checkGap(now);paint();
 if(dayKey(now)!==lastDay){lastDay=dayKey(now);render()}
 if(++n%20===0)updateDesktop();
}

/* ---------- desktop app extras ---------- */
function icon(){const c=document.createElement('canvas');c.width=c.height=256;const x=c.getContext('2d');x.fillStyle='#1d6fd0';x.beginPath();x.arc(128,128,112,0,7);x.fill();x.strokeStyle='#fff';x.lineWidth=20;x.lineCap='round';x.beginPath();x.moveTo(128,66);x.lineTo(128,128);x.lineTo(172,150);x.stroke();return c.toDataURL('image/png')}
let trayOn=false,keysOn=false;
async function setupDesktop(){
 if(!desktop)return;const bar=$('deskbar');
 const button=(label,fn)=>{const b=document.createElement('button');b.textContent=label;b.onclick=fn;bar.appendChild(b);return b};
 if(!desktop.fs&&!desktop.globalShortcut){
  if(await desktop.install?.state()==='available')button('Install as desktop app',()=>desktop.install.request().catch(()=>{}));
  return;
 }
 desktop.app.dock.setIcon(icon()).catch(()=>{});
 const enable=async()=>{
  try{keysOn=await desktop.globalShortcut.register('Alt+Shift+I',()=>interrupt())}catch{keysOn=false}
  try{await desktop.globalShortcut.register('Alt+Shift+S',()=>toggle())}catch{}
  try{trayOn=true;await updateDesktop()}catch{trayOn=false}
  try{await desktop.permissions.request(['notifications'])}catch{}
  b.textContent=keysOn?'Alt+Shift+S starts or stops · Alt+Shift+I interrupts':'Global shortcut unavailable';
 };
 const b=button('Turn on global shortcut and menu bar timer',enable);
 try{const p=await desktop.permissions.state();if(p.shortcuts==='granted')enable()}catch{}
}
async function updateDesktop(){
 if(!trayOn||!desktop?.tray)return;
 const m=mode(),r=S.active.rec;
 try{await desktop.tray.set({icon:icon(),iconIsTemplate:false,title:r?{focus:'Focus ',int:'Interrupted ',pause:'Paused ',brk:'Break '}[m]+dur(r.t==='b'?now_(r):focusMs(r)):'Idle',
  menu:[{label:m==='int'?'Resume':'Interrupt',enabled:m==='int'||m==='focus'||m==='pause',click:interrupt},{label:m==='idle'||m==='brk'?'Start focus':'Stop',click:toggle},{label:'Show tracker',click:()=>desktop.window.show()}]})}catch{trayOn=false}
}
function notify(body){desktop?.notification?.show({body}).catch(()=>{})}

checkGap(Date.now());render();setInterval(tick,500);connect();
