/* offline, protected storage, screen stays on while timing */
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
navigator.storage?.persist?.();
let wake=null,waking=false;
async function keepAwake(){
 const want=PHONE&&!!S.active.rec&&document.visibilityState==='visible';
 if(waking)return;waking=true;
 try{if(want&&(!wake||wake.released))wake=await navigator.wakeLock?.request('screen');else if(!want&&wake){await wake.release();wake=null}}catch{}
 waking=false;
}
setInterval(keepAwake,1000);
addEventListener('beforeinstallprompt',e=>{e.preventDefault();const b=document.createElement('button');b.textContent='Install app';b.onclick=()=>{e.prompt();b.remove()};$('deskbar').appendChild(b)});
