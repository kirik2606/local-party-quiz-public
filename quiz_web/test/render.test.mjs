import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';
import {createAutoMedia,soundClips} from '../public/auto-media.js';
const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8').replace(/^import.*\n/,'').replace(/\ninit\(\);\s*$/,'');
function render(expression,path='/tv'){const nodes={},element=()=>({addEventListener(){},classList:{},getAttribute(){return ''}}),context={document:{querySelector:s=>nodes[s]||(nodes[s]=element()),body:{},addEventListener(){}},location:{pathname:path},localStorage:{getItem(){return null}},setInterval(){},setTimeout(){},clearTimeout(){},URLSearchParams,console,createAutoMedia,soundClips};vm.createContext(context);vm.runInContext(source,context);return vm.runInContext(`state={quiz:{badge:'Тест'},players:[],rounds:[{id:'r1',title:'Первый',status:'pending'},{id:'r2',title:'Второй',status:'pending'}]};info={joinUrl:'http://local/play'};${expression}`,context);}
test('round list renders numbered rounds without depending on score pagination state',()=>{const html=render('roundsScreen()');assert.match(html,/Первый/);assert.match(html,/Второй/);assert.match(html,/>01</);assert.match(html,/>02</);});
test('TV scoreboard limits visible rows while phone data remains intact',()=>{const html=render("state.players=Array.from({length:25},(_,i)=>({name:'Team'+i,score:100,id:String(i)}));scoreRows()");assert.ok((html.match(/class=\"score-row\"/g)||[]).length<=8);});

test('host can adjust scores from rounds and questions, viewers do not receive controls',()=>{
 const setup="state.isHost=true;state.players=[{id:'p1',name:'Команда',score:500}];";
 assert.match(render(setup+'roundsScreen()', '/host'),/data-adjust/);
 assert.match(render(setup+"state.current={id:'q',instanceId:'a',price:100,topic:'Тема',prompt:'Вопрос',options:[],answerType:'oral'};questionBody()",'/host'),/data-adjust/);
 assert.doesNotMatch(render(setup+'roundsScreen()','/tv'),/data-adjust/);
});
test('selection animation is only scheduled for a new visible board choice',()=>{
 assert.equal(render("state.current={id:'q',instanceId:'a'};state.phase='question';state.paused=false;shouldAnimateSelection(state,true,new Set())"),true);
 assert.equal(render("state.current={id:'q',instanceId:'a'};state.phase='question';state.paused=true;shouldAnimateSelection(state,true,new Set())"),false);
 assert.equal(render("state.current={id:'q',instanceId:'a'};state.phase='question';shouldAnimateSelection(state,true,new Set(['a']))"),false);
});

test('opening a media question stops background and never starts foreground; only a new host command plays',()=>{
 const r=render(`(()=>{
 const query=document.querySelector;document.querySelector=s=>s==='#question-video'?null:query(s);const calls=[];state.display={soundEnabled:true,musicEnabled:true,musicVolume:.1};state.quiz.backgroundMusic={src:'/bg.wav'};state.paused=false;state.host={required:false};
 audio.paused=true;audio.pause=()=>{audio.paused=true};audio.play=()=>{calls.push('clip');audio.paused=false;return Promise.resolve()};
 music.paused=false;music.pause=()=>{calls.push('stop-bg');music.paused=true};music.play=()=>{calls.push('bg');music.paused=false;return Promise.resolve()};reportTv=()=>{};
 state.current={id:'q',instanceId:'attempt',audio:{'1':'/clip.wav'},audioSeq:0,stage:1};updateMedia();const onOpen=calls.filter(x=>x==='clip').length;
 state.current.audioSeq=1;updateMedia();const onCommand=calls.filter(x=>x==='clip').length;
 audio.paused=true;audio.ended=true;updateMedia();const bgDuringQuestion=calls.filter(x=>x==='bg').length;
 state.paused=true;updateMedia();state.paused=false;updateMedia();const afterResume=calls.filter(x=>x==='clip').length;
 state.current=null;updateMedia();return {onOpen,onCommand,bgDuringQuestion,afterResume,bgAfterExit:calls.filter(x=>x==='bg').length};
 })()`);
 assert.equal(r.onOpen,0);assert.equal(r.onCommand,1);assert.equal(r.bgDuringQuestion,0);assert.equal(r.afterResume,1);assert.equal(r.bgAfterExit,1);
});

test('video never starts on open or reload, and a new explicit command starts it once',()=>{
 const result=render(`(()=>{
 const video=$('#question-video'),calls=[];video.paused=true;video.pause=()=>{video.paused=true};video.play=()=>{calls.push('video');return Promise.resolve()};audio.paused=true;audio.pause=()=>{};music.pause=()=>{};
 state.display={soundEnabled:true,musicEnabled:true};state.host={required:false};state.current={id:'v',instanceId:'v1',video:'/clip.mp4',videoSeq:12,audioSeq:0};
 updateMedia();const onReload=calls.length;state.current.videoSeq++;updateMedia();updateMedia();return {onReload,afterCommand:calls.length};
 })()`);assert.equal(result.onReload,0);assert.equal(result.afterCommand,1);
});

test('TV automatically prepares audio and fullscreen, without sending an activateSound override',async()=>{
 const result=await render(`(async()=>{
  state.display={soundEnabled:true,musicEnabled:true,fullscreenRequested:true,fullscreenSeq:0,musicVolume:.1};
  state.quiz.backgroundMusic={src:'/media/bg.wav'};state.host={required:false};const calls=[],reports=[];
  audio.paused=true;audio.pause=()=>{};music.pause=()=>{};audio.play=()=>{calls.push('silent');return Promise.resolve()};music.play=()=>{calls.push('background');return Promise.resolve()};
  document.documentElement={requestFullscreen(){calls.push('fullscreen');document.fullscreenElement=this;return Promise.resolve()}};
  api=async(path,body)=>{reports.push(body);return {}};await activateTvSound(true);
  return {calls,soundReady,fullscreen:tvFullscreen(),blocked:autoplayBlocked||fullscreenBlocked,override:reports.some(x=>x.activateSound)};
 })()`);
 assert.equal(result.calls.join(','),'silent,background,fullscreen');assert.equal(result.soundReady,true);assert.equal(result.fullscreen,true);assert.equal(result.blocked,false);assert.equal(result.override,false);
});
test('blocked autoplay and fullscreen are reported independently; the display needs no prompt',async()=>{
 const result=await render(`(async()=>{
  state.display={soundEnabled:true,musicEnabled:true,fullscreenRequested:true,fullscreenSeq:0};state.host={required:false};state.quiz.backgroundMusic={src:'/bg.wav'};
  let allow=false;const calls=[];audio.paused=true;audio.pause=()=>{};music.pause=()=>{};
  const start=name=>{calls.push(name);return allow?Promise.resolve():Promise.reject(Object.assign(new Error('blocked'),{name:'NotAllowedError'}))};
  audio.play=()=>start('audio');music.play=()=>start('music');
  document.documentElement={requestFullscreen(){const p=start('full');if(allow)document.fullscreenElement=this;return p}};
  reportTv=()=>{};await activateTvSound(true);const before={sound:autoplayBlocked,full:fullscreenBlocked};
  allow=true;calls.length=0;const p=activateTvSound();const immediate=calls.join(',');await p;
  return {before,immediate,after:{sound:autoplayBlocked,full:fullscreenBlocked}};
 })()`);
 assert.equal(result.before.sound,true);assert.equal(result.before.full,true);
 assert.equal(result.immediate,'audio,music,full');assert.equal(result.after.sound,false);assert.equal(result.after.full,false);
});
test('fullscreen-only fallback respects host mute and missing fullscreen API does not break TV',async()=>{
 const result=await render(`(async()=>{
  state.display={soundEnabled:false,fullscreenRequested:true,fullscreenSeq:0};state.quiz.backgroundMusic={src:'/bg.wav'};
  let calls=0;audio.play=music.play=()=>{calls++;return Promise.resolve()};reportTv=()=>{};
  await activateTvSound(true);const before={blocked:fullscreenBlocked};
  document.documentElement={requestFullscreen(){document.fullscreenElement=this;return Promise.resolve()}};
  await activateTvSound();return {before,calls,muted:!state.display.soundEnabled,fullscreen:tvFullscreen()};
 })()`);
 assert.equal(result.before.blocked,true);assert.equal(result.calls,0);assert.equal(result.muted,true);assert.equal(result.fullscreen,true);
});
test('automatic activation on an open media question never starts the clip or background',async()=>{
 const result=await render(`(async()=>{
  state.display={soundEnabled:true,musicEnabled:true,fullscreenRequested:false};state.quiz.backgroundMusic={src:'/bg.wav'};state.current={id:'q',instanceId:'i',audio:{'1':'/clip.wav'},audioSeq:4};state.host={required:false};
  const calls=[];audio.paused=true;audio.pause=()=>{};music.pause=()=>{};audio.play=()=>{calls.push(audio.src);return Promise.resolve()};music.play=()=>{calls.push('music');return Promise.resolve()};reportTv=()=>{};
  await activateTvSound(true);return calls;
 })()`);
 assert.equal(result.join(','),'/media/unlock.wav');
});

test('automatic lobby exposes the phone QR and uses the PC to start, not a hosting claim',()=>{
 const html=render("state.mode='automatic';state.phase='lobby';automaticScreen()");
 assert.match(html,/Без ведущего/);assert.match(html,/\/api\/qr\.svg/);assert.match(html,/на компьютере/i);
 assert.doesNotMatch(html,/data-claim/);
});
test('round results use the saved standings, and the final does not count down',()=>{
 const setup="state.mode='automatic';state.players=[{name:'Новый',score:4}];state.auto={break:{title:'Первый',players:[{name:'Ранее',score:100}]},results:[{players:[{name:'Ранее',score:100}]}]};";
 const during=render(setup+"state.phase='intermission';state.current=null;automaticScreen()");
 assert.match(during,/Промежуточные результаты/);assert.match(during,/Ранее/);assert.doesNotMatch(during,/Новый/);
 const final=render(setup+"state.phase='finished';automaticScreen()");
 assert.match(final,/Итоги игры/);assert.doesNotMatch(final,/data-break-timer/);
});
test('phone offers skip on an automatic media question without loading the clip',()=>{
 const setup="state.mode='automatic';state.phase='question';state.current={id:'q',instanceId:'a',price:100,topic:'Тема',prompt:'Вопрос',video:'/secret.mp4',options:[],answerType:'text'};";
 assert.match(render(setup+"state.you={eligible:true};questionBody()","/play"),/data-auto-skip/);
 assert.doesNotMatch(render(setup+"state.you={eligible:true};questionBody()","/play"),/secret\.mp4/);
 const late=render(setup+"state.you={eligible:false};questionBody()","/play");
 assert.match(late,/следующем вопросе/);assert.doesNotMatch(late,/data-auto-skip/);
});

test('TV screens provide passive QR and media status with no settings, replace, pause or activation UI',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 assert.doesNotMatch(html,/<select|id="appearance"|data-tv-activate/);
 const setup="state.host={hasOwner:true,connected:false};state.mode='hosted';setConnection=()=>{};frame();";
 const tv=render(setup+"$('#header').innerHTML+pairingScreen()");
 assert.match(tv,/на компьютере/);
 assert.doesNotMatch(tv,/<button|<select|<a|data-appearance|data-replace/);
 const media=render("state.mode='automatic';state.phase='question';state.current={id:'q',video:'/clip.mp4',topic:'Видео',prompt:'Тест',options:[]};questionBody()");
 assert.match(media,/<video/);assert.doesNotMatch(media,/<button|data-auto-media-toggle/);
});
test('TV renders live coordinator appearance and ignores old local browser settings',()=>{
 const data=render("state.display={appearance:{theme:'aurora',snow:true}};document.body.dataset={};storage.get=()=> 'theatre';appearance();document.body.dataset");
 assert.equal(data.skin,'aurora');assert.equal(data.snow,'on');
});

test('a live update arriving during a fetch is fetched again without waiting for polling',async()=>{
 const revision=await render(`(async()=>{
  let resolveFirst,calls=0;
  api=async()=>++calls===1?await new Promise(r=>resolveFirst=r):({revision:2,quiz:{title:'Квиз'},serverTime:Date.now()});
  setConnection=applyTheme=appearance=frame=stopStaleAutoMedia=patch=render=updateMedia=flushPending=()=>{};
  const first=sync();await sync();
  resolveFirst({revision:1,quiz:{title:'Квиз'},serverTime:Date.now()});
  await first;return state.revision;
 })()`);
 assert.equal(revision,2);
});

test('TV plays only explicit answer video once and reports completion scoped to the current attempt',async()=>{
 const result=await render(`(async()=>{
  state.mode='automatic';state.gameId='current-game';state.phase='reveal';state.display={soundEnabled:true,musicEnabled:false};state.host={required:false};connected=true;
  const video=$('#question-video'),calls=[],reports=[],events={};
  video.src='/answer.webm';video.currentTime=0;video.paused=true;video.ended=false;
  video.getAttribute=k=>video[k];video.play=()=>{calls.push(video.src);video.paused=false;return Promise.resolve()};video.pause=()=>{video.paused=true};
  video.addEventListener=(name,fn)=>events[name]=fn;video.removeEventListener=name=>delete events[name];
  audio.pause=()=>{};music.pause=()=>{};api=async(path,body)=>{if(path==='/api/tv/status')reports.push(body);return {}};
  state.current={id:'q',instanceId:'attempt',video:'/answer.webm',revealVideo:'/answer.webm'};
  updateMedia();await Promise.resolve();video.currentTime=9;video.paused=true;video.ended=true;events.ended();
  updateMedia();const completed=reports.find(r=>r.revealPlayback?.status==='ended')?.revealPlayback;
  state.current={id:'q2',instanceId:'next',video:'/question.webm'};stopStaleAutoMedia(state);updateMedia();
  return {calls,completed};
 })()`);
 assert.equal(result.calls.join(','),'/answer.webm');
 assert.equal(result.completed.gameId,'current-game');assert.equal(result.completed.instanceId,'attempt');assert.equal(result.completed.position,9);
});

test('hosted completion renders true final standings and keeps host-only score corrections',()=>{
 const setup="state.mode='hosted';state.phase='finished';state.players=Array.from({length:10},(_,i)=>({id:String(i),name:'Player'+i,score:100-i}));";
 const tv=render(setup+'automaticScreen()');assert.match(tv,/Итоги игры/);assert.match(tv,/Player9/);assert.doesNotMatch(tv,/следующий раунд|Промежуточные|data-adjust/);
 const host=render(setup+'automaticScreen()','/host');assert.match(host,/data-adjust/);
 assert.match(render(setup+"state.you={id:'0',name:'Player0',score:100};player()",'/play'),/Итоги игры/);
});
