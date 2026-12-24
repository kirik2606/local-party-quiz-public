const localSource=src=>typeof src==='string'&&src.startsWith('/')&&!src.startsWith('//')&&!/[\\\u0000-\u001f]/.test(src);
export function soundClips(audio={}){
 return Object.entries(audio).filter(([seconds,src])=>Number(seconds)>0&&localSource(src))
  .map(([seconds,src])=>({seconds:Number(seconds),src})).sort((a,b)=>a.seconds-b.seconds);
}

// Only the TV owns playback. A new question or a reveal invalidates all old callbacks.
export function createAutoMedia({
 wait=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id),report=()=>{},update=()=>{},
}={}){
 let active=null;
 const gapMs=15000;
 const notify=()=>update(active?{
  kind:active.kind,needsSound:active.needsSound,paused:active.paused,
  seconds:active.clips[active.index]?.seconds,gap:active.gap,finished:active.finished,failed:active.failed,firstFinished:active.firstFinished,firstFailed:active.firstFailed,
 }:null);
 function stop(){
  if(!active)return;
  const previous=active;active=null;
  if(previous.timer!=null)cancel(previous.timer);
  previous.element.removeEventListener('ended',previous.onEnded);
  previous.element.removeEventListener('error',previous.onError);
  previous.element.pause();notify();
 }
 function queue(c){
  if(active!==c||c.gap)return;
  c.gap=true;schedule(c);notify();
 }
 function schedule(c){
  if(c.paused||c.timer!=null)return;
  c.timer=wait(()=>{
   if(active!==c||c.paused)return;
   c.timer=null;c.gap=false;c.index=Math.min(c.index+1,c.clips.length-1);play(c,true);
  },gapMs);
 }
 function play(c,fromStart=false){
  if(active!==c||c.paused||c.finished||c.failed)return;
  const {element,kind}=c,{src}=c.clips[c.index],attempt=++c.attempt;
  if(element.getAttribute('src')!==src)element.src=src;
  if(fromStart){try{element.currentTime=0;}catch{}}
  element.muted=kind==='video'&&(c.soundEnabled===false||c.forceMuted);
  c.needsSound=element.muted&&c.soundEnabled!==false;notify();
  function failed(error){
   if(active!==c||c.attempt!==attempt||c.paused||error?.name==='AbortError')return;
   if(error?.name==='NotAllowedError'){
    if(kind==='video'&&!element.muted){c.forceMuted=true;play(c);return;}
    c.needsSound=true;if(c.once)c.failed=true;notify();report();
   }else c.onError();
  }
  try{
   Promise.resolve(element.play()).then(()=>{
    if(active!==c||c.attempt!==attempt||c.paused)return;
    c.needsSound=element.muted&&c.soundEnabled!==false;notify();report();
   },failed);
  }catch(error){failed(error);}
 }
 function sync(config,paused=false){
  if(!config?.clips.length||!config.element){stop();return;}
  if(active?.key===config.key&&active.element===config.element){
   const changed=active.soundEnabled!==config.soundEnabled;
   active.soundEnabled=config.soundEnabled;
   if(changed)active.forceMuted=false;
   const wasPaused=active.paused;setPaused(paused);
   if(changed&&!paused&&!wasPaused&&!active.gap&&!active.finished&&!active.failed)play(active);
   return;
  }
  stop();
  const c={...config,paused,index:0,timer:null,gap:false,needsSound:false,attempt:0,forceMuted:false,finished:false,failed:false,firstFinished:false,firstFailed:false};
  c.onEnded=()=>{if(active!==c||c.finished||c.failed)return;if(c.once){c.finished=true;c.attempt++;notify();report();}else{c.firstFinished=true;queue(c);report();}};
  c.onError=()=>{if(active!==c||c.gap||c.finished||c.failed)return;if(c.once){c.failed=true;c.attempt++;notify();report('Не удалось воспроизвести видео ответа. Игра продолжится автоматически.');}else{c.firstFailed=true;queue(c);report('Не удалось воспроизвести фрагмент. Можно ответить или пропустить вопрос.');}};
  active=c;c.element.addEventListener('ended',c.onEnded);c.element.addEventListener('error',c.onError);
  if(!paused)play(c,true);else notify();
 }
 function setPaused(paused){
  const c=active;if(!c||c.paused===paused)return;
  c.paused=paused;
  if(paused){
   c.attempt++;
   if(c.timer!=null){cancel(c.timer);c.timer=null;}
   c.element.pause();
  }else if(c.gap)schedule(c);
  else if(!c.finished&&!c.failed)play(c);
  notify();
 }
 return {sync,stop,setPaused};
}
