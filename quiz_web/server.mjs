import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, statSync, createReadStream } from 'node:fs';
import { resolve, dirname, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, randomInt, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import {qrSvg} from './tools/qr_svg.mjs';
import {createEditor,PALETTES,ARCHIVE_LIMIT,MEDIA_LIMITS} from './tools/editor.mjs';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
const ROOT=dirname(fileURLToPath(import.meta.url));
export function lanAddresses(){
 // Restricted desktops/containers may disallow interface discovery.
 let interfaces;try{interfaces=networkInterfaces();}catch(e){if(e.code==='ERR_SYSTEM_ERROR')return [];throw e;}
 return Object.entries(interfaces).filter(([name])=>!/(tun|vpn|vethernet|virtual|loopback)/i.test(name)).flatMap(([,items])=>items.filter(x=>x.family==='IPv4'&&!x.internal).map(x=>x.address));
}
function fail(message,status=400){const e=new Error(message);e.status=status;throw e;}
export function normalizeAnswer(value){return String(value??'').normalize('NFC').toLocaleLowerCase('ru').replaceAll('ё','е').trim().replace(/\s+/g,' ');}
const answerType=q=>q.answerType||'choice';
const displayThemes=['default','winter','theatre','aurora'];
const isDisplayAppearance=a=>!!a&&displayThemes.includes(a.theme)&&typeof a.snow==='boolean';
export function validateQuiz(q){
 if(!q.id||!q.title||!Array.isArray(q.topics)||!Array.isArray(q.questions)||(!q.questions.length&&q.emptyTemplate!==true))fail('Неверный формат набора вопросов');
 const rounds=q.rounds||[{id:'default',title:'Тур'}],ids=new Set(),cells=new Set();
 if(q.emptyTemplate===true&&(q.questions.length||!q.rounds?.length||!q.topics.length||rounds.some(r=>!Array.isArray(r.prices)||!r.prices.length||r.prices.length>10||new Set(r.prices).size!==r.prices.length||r.prices.some(p=>!Number.isSafeInteger(p)||p<=0))))fail('Некорректный пустой шаблон');
 if(new Set(rounds.map(r=>r.id)).size!==rounds.length||rounds.some(r=>!r.id||!r.title))fail('Неверные раунды');
 if(new Set(q.topics.map(t=>t.id)).size!==q.topics.length)fail('Повтор темы');
 if(q.topics.some(t=>!t.id||!t.title||(q.rounds&&!rounds.some(r=>r.id===t.roundId))))fail('Неверная тема или раунд');
 for(const question of q.questions){
  const cell=question.topicId+':'+question.price,type=answerType(question);
  if(!question.id||ids.has(question.id)||cells.has(cell)||!q.topics.some(t=>t.id===question.topicId))fail('Повтор вопроса или неизвестная тема');
  if(!Number.isSafeInteger(question.price)||question.price<=0||(!question.prompt&&!question.questionImage&&!question.video&&!question.questionVideo&&!question.audio)||!['choice','text','oral'].includes(type))fail('Неверный вопрос');
  if(type==='choice'){
   if(!Array.isArray(question.options)||question.options.length<2||question.options.some(o=>!o.id||!o.label))fail('Неверные варианты ответа');
   const choices=question.options.map(o=>o.id);if(new Set(choices).size!==choices.length||!choices.includes(question.correctOptionId))fail('Неверный правильный ответ');
  }
  if(type==='text'&&!normalizeAnswer(question.answer)&&!question.acceptedAnswers?.length)fail('Нет правильного текстового ответа');
  ids.add(question.id);cells.add(cell);
 }
}
export function createQuizServer(options={}){
 const quizFile=resolve(options.quizFile||process.env.QUIZ_FILE||resolve(ROOT,'quizzes/blank/quiz.json'));
 const publicDir=resolve(options.publicDir||resolve(ROOT,'public')),dataDir=resolve(options.dataDir||process.env.QUIZ_DATA_DIR||resolve(ROOT,'data'));
 const editorMode=options.editorMode??(process.env.QUIZ_EDITOR_ONLY==='1');
 const initialQuiz=JSON.parse(readFileSync(quizFile,'utf8'));
 const editor=createEditor({dataDir,publicDir,initialQuiz,fail});
 let quiz=editor.loadPublished();const savedAppearance=editor.loadAppearance();if(savedAppearance)Object.assign(quiz,savedAppearance);validateQuiz(quiz);
 let v2=options.hostRequired??(Number(quiz.version)>=2||!!quiz.rounds);
 let rounds=quiz.rounds||[{id:'default',title:'Тур'}],questionById=new Map(quiz.questions.map(q=>[q.id,q]));
 const qRound=q=>quiz.topics.find(t=>t.id===q.topicId)?.roundId||'default';
 const stateFile=resolve(dataDir,'state.json'),configFile=resolve(dataDir,'config.json');mkdirSync(dataDir,{recursive:true});
 const config=existsSync(configFile)?JSON.parse(readFileSync(configFile,'utf8')):{hostPin:options.hostPin||String(randomInt(100000,1000000))};
 config.pairingCode ||= randomUUID();writeFileSync(configFile,JSON.stringify(config,null,2));
 let state=existsSync(stateFile)?JSON.parse(readFileSync(stateFile,'utf8')):{quizId:quiz.id,gameId:randomUUID(),revision:0,players:[],hostTokens:[],completed:[],active:null};
 if(state.quizId!==quiz.id)fail('Для другого квиза укажите отдельную QUIZ_DATA_DIR');
 if(state.active&&!questionById.has(state.active.questionId))fail('Открытого вопроса больше нет в наборе. Верните прежний набор или используйте новый каталог данных.');
 state.mode ||= 'hosted';
 const automatic=()=>state.mode==='automatic',newAuto=()=>({phase:'lobby',results:[],nextAt:null,missed:{}});
 if(automatic()){state.auto ||= newAuto();state.auto.missed ||= {};}
 state.interruptedRounds ||= [];state.finishedRounds ||= [];state.roundId ??= (v2||automatic())?null:'default';state.hostOwner ||= null;state.replacementArmed ||= false;
 for(const id of automatic()?[]:[...state.finishedRounds])if(quiz.questions.some(q=>qRound(q)===id&&!state.completed.includes(q.id))){state.finishedRounds=state.finishedRounds.filter(x=>x!==id);if(!state.interruptedRounds.includes(id))state.interruptedRounds.push(id);}
 const hostedFinished=()=>v2&&!automatic()&&!state.roundId&&!state.active&&quiz.questions.length>0&&rounds.every(r=>state.finishedRounds.includes(r.id));
 state.display={soundEnabled:true,musicEnabled:true,musicVolume:quiz.backgroundMusic?.volume??0.08,fullscreenRequested:true,fullscreenSeq:0,videoSeq:0,...state.display};
 if(!isDisplayAppearance(state.display.appearance))state.display.appearance={theme:'default',snow:false};
 if(!state.audioPolicyVersion){state.display.soundEnabled=true;state.audioPolicyVersion=1;}
 if(!state.fullscreenPolicyVersion){if(!state.display.fullscreenSeq)state.display.fullscreenRequested=true;state.fullscreenPolicyVersion=1;}
 state.tvStatus ||= {soundReady:false,fullscreen:false,autoplayBlocked:false};
 const heartbeatMs=options.heartbeatTimeoutMs??15000;
 const presenceMs=options.autoPresenceMs??15000,revealMs=options.autoRevealMs??6500,roundResultsMs=options.autoRoundResultsMs??18000;
 // A TV must keep demonstrating playback progress. An absent, blocked or stalled TV cannot stall the quiz.
 const revealPlaybackGraceMs=options.autoRevealPlaybackGraceMs??15000, revealPlaybackMaxMs=60*60*1000;
 if(v2&&!automatic()&&!hostedFinished()){if(state.active?.phase==='question'&&state.active.remainingMs==null)state.active.remainingMs=Math.max(0,state.active.closesAt-Math.min(Date.now(),state.hostOwner?.lastSeen||Date.now()));state.paused=true;if(state.hostOwner)state.hostOwner.lastSeen=0;}else state.paused=false;
 const mediaGraceMs=options.autoQuestionMediaGraceMs??15000,mediaMaxMs=60*60*1000;
 const duration=q=>options.durationMs??(q.seconds||45)*1000;
 const clients=new Set(),playerSeen=new Map(),actualSeen=new Map(),seenBeforeDeadline=new Map();let tvSeen=0;
 const hasQuestionMedia=q=>!!(q.video||q.questionVideo||q.audio&&Object.keys(q.audio).length);
 function startAutomaticClock(a,q,now){
  if(hasQuestionMedia(q)&&(!q.audio||q.video||q.questionVideo||state.display.soundEnabled)){
   a.closesAt=null;a.questionPlayback={waitUntil:now+mediaGraceMs,maxUntil:now+mediaMaxMs,position:-1};
  }else a.closesAt=now+duration(q);
 }
 // Upgrade of a persisted attempt from releases where automatic questions had no deadline.
 if(automatic()&&state.active?.phase==='question'&&state.active.closesAt==null&&!state.active.questionPlayback&&!state.active.autoAwaitingResume){
  startAutomaticClock(state.active,questionById.get(state.active.questionId),Date.now());
 }
 function markSeen(id,now=Date.now()){
  playerSeen.set(id,now);actualSeen.set(id,now);
  const a=state.active;
  if(automatic()&&a?.phase==='question'&&(a.closesAt==null||now<=a.closesAt))seenBeforeDeadline.set(id,now);
 }
 function seedSeen(a,now){
  seenBeforeDeadline.clear();
  for(const id of a.roster){const seen=actualSeen.get(id);if(seen!=null&&now-seen<presenceMs)seenBeforeDeadline.set(id,seen);}
 }
 // Give the room a reconnect grace period after restarting the PC/server.
 if(automatic()&&state.active?.phase==='question'){
  const now=Date.now();for(const id of state.active.roster)playerSeen.set(id,now);
 }
 const online=(id,now=Date.now())=>now-(playerSeen.get(id)??-Infinity)<presenceMs;
 const sortedPlayers=()=>state.players.map(publicPlayer).sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name,'ru'));
 const liveRoster=(a,now)=>a.roster.filter(id=>online(id,now));
 const autoWaiting=id=>(state.auto?.missed?.[id]||0)<2;
 const waitingRoster=(a,now)=>liveRoster(a,now).filter(id=>a.resumedFromIdle||autoWaiting(id));

 const persist=()=>{writeFileSync(stateFile+'.tmp',JSON.stringify(state,null,2));renameSync(stateFile+'.tmp',stateFile);};
 const changed=()=>{state.revision++;persist();for(const res of clients)res.write('data: '+state.revision+'\n\n');};persist();
 function pause(){if(state.paused)return;if(state.active?.phase==='question')state.active.remainingMs=Math.max(0,state.active.closesAt-(state.hostOwner.lastSeen+heartbeatMs));state.paused=true;changed();}
 function resume(){if(!state.paused)return;state.paused=false;if(state.active?.phase==='question'){state.active.closesAt=Date.now()+(state.active.remainingMs??0);delete state.active.remainingMs;}changed();}
 function expire(){
  if(automatic()){advanceAutomatic(Date.now());return;}
  if(hostedFinished()){if(state.paused){state.paused=false;changed();}return;}
  if(v2&&(state.replacementArmed||!state.hostOwner||Date.now()-state.hostOwner.lastSeen>heartbeatMs)){pause();return;}
  if(!state.paused&&state.active?.phase==='question'&&Date.now()>=state.active.closesAt){state.active.phase='locked';changed();}
 }
 const interval=setInterval(expire,Math.min(500,heartbeatMs,presenceMs));interval.unref();
 const publicPlayer=p=>({id:p.id,name:p.name,score:p.score});
 const isHost=req=>!automatic()&&(v2?!!state.hostOwner&&req.headers['x-host-token']===state.hostOwner.token:state.hostTokens.includes(req.headers['x-host-token']));
 function touchHost(){if(v2){state.hostOwner.lastSeen=Date.now();if(!state.replacementArmed)resume();persist();}}
 function claim(b){
  if(v2&&state.hostOwner&&b.token===state.hostOwner.token){touchHost();return state.hostOwner.token;}
  if(v2&&state.hostOwner&&!state.replacementArmed)fail('Пульт принадлежит предыдущему ведущему. Разрешите смену устройства на телевизоре.',409);
  const token=randomUUID();
  if(v2){state.hostOwner={token,lastSeen:Date.now()};state.hostTokens=[];state.replacementArmed=false;resume();}
  else state.hostTokens.push(token);
  changed();return token;
 }
 function urls(){const port=server.address()?.port||Number(process.env.PORT||8787),lan=process.env.QUIZ_LAN_HOST||lanAddresses()[0]||'127.0.0.1';const base=`http://${lan}:${port}`;return {joinUrl:base+'/play',hostUrl:base+'/host',tvUrl:base+'/tv',claimUrl:base+'/host?pairingCode='+encodeURIComponent(config.pairingCode)};}
 function openQuestion(q,now=Date.now()){
  const stages=Object.keys(q.audio||{'1':null}).map(Number).filter(Number.isFinite).sort((a,b)=>a-b);
  state.active={questionId:q.id,instanceId:randomUUID(),phase:'question',answers:{},awards:{},results:{},stage:stages[0]||1,audioSeq:0,videoSeq:0,closesAt:automatic()?null:now+(options.durationMs??(q.seconds||45)*1000)};
  if(automatic()){
   const a=state.active;a.roster=state.players.map(p=>p.id);seedSeen(a,now);
   startAutomaticClock(a,q,now);
  }
 }
 function revealQuestion(a){
  if(a.phase==='reveal')return;
  const q=questionById.get(a.questionId),type=answerType(q);a.results||={};
  for(const p of state.players){
   const value=a.answers[p.id];
   const correct=type==='choice'?value===q.correctOptionId:type==='text'&&value!=null?[q.answer,...q.acceptedAnswers||[],...q.accepted||[]].filter(x=>x!=null).some(x=>normalizeAnswer(x)===normalizeAnswer(value)):false;
   if(type!=='oral'){a.results[p.id]=correct;if(correct)p.score+=q.price;}else if(a.awards?.[p.id])p.score+=q.price;
  }
  if(!state.completed.includes(q.id))state.completed.push(q.id);a.phase='reveal';
 }
 // Match the visible board: each price column top-to-bottom, in configured order.
 function automaticQuestions(round){
  const questions=quiz.questions.filter(q=>qRound(q)===round.id&&answerType(q)!=='oral');
  const topics=quiz.topics.filter(t=>(t.roundId||'default')===round.id);
  const prices=[...new Set([...(round.prices||[]),...[...new Set(questions.map(q=>q.price))].sort((a,b)=>a-b)])];
  const cells=new Map(questions.map(q=>[q.topicId+':'+q.price,q]));
  return prices.flatMap(price=>topics.map(t=>cells.get(t.id+':'+price)).filter(Boolean));
 }
 function nextAutomatic(now){
  const auto=state.auto;state.active=null;auto.nextAt=null;
  if(state.roundId){
   const round=rounds.find(r=>r.id===state.roundId),next=automaticQuestions(round).find(q=>!state.completed.includes(q.id));
   if(next){openQuestion(next,now);return;}
   auto.results.push({roundId:round.id,title:round.title,players:sortedPlayers()});
   state.finishedRounds.push(round.id);state.roundId=null;
   // Do not show empty or oral-only rounds as played, or add a redundant break before the final.
   if(rounds.some(r=>!state.finishedRounds.includes(r.id)&&automaticQuestions(r).length)){
    auto.phase='intermission';auto.nextAt=now+roundResultsMs;return;
   }
  }
  for(const round of rounds.filter(r=>!state.finishedRounds.includes(r.id))){
   const q=automaticQuestions(round)[0];
   if(q){state.roundId=round.id;auto.phase='playing';openQuestion(q,now);return;}
   state.finishedRounds.push(round.id);
  }
  auto.phase='finished';
 }
 function advanceAutomatic(now){
  const a=state.active,auto=state.auto;
  if(a?.phase==='question'){
   if(a.autoAwaitingResume)return;
   const present=liveRoster(a,now),waiting=waitingRoster(a,now),roomOnline=state.players.some(p=>online(p.id,now));
   const hasAnswers=Object.keys(a.answers).length>0;
   const ready=hasAnswers&&(present.length?waiting.length>0&&waiting.every(id=>Object.hasOwn(a.answers,id)):roomOnline);
   if(a.closesAt==null&&a.questionPlayback&&now>=Math.min(a.questionPlayback.waitUntil,a.questionPlayback.maxUntil)){
    finishQuestionMedia(a,now);changed();
   }
   const expired=a.closesAt!=null&&now>=a.closesAt;
   // Do not play through an unattended room or penalize anyone when nobody engaged.
   if(expired&&!hasAnswers){
    a.autoAwaitingResume=true;a.closesAt=null;changed();return;
   }
   if(ready||(expired&&roomOnline)){
    // Only unanswered eligible players actually seen online near the deadline
    // count as missed. Startup presence grace and disconnected players do not.
    for(const id of a.roster){
     if(Object.hasOwn(a.answers,id)){delete auto.missed[id];continue;}
     if(!autoWaiting(id))continue;
     const seen=seenBeforeDeadline.get(id);
     if(expired&&seen!=null&&a.closesAt-seen<presenceMs&&seen<=a.closesAt)auto.missed[id]=(auto.missed[id]||0)+1;
     else delete auto.missed[id];
    }
    a.expectedCount=new Set([...waiting,...Object.keys(a.answers)]).size;revealQuestion(a);auto.nextAt=now+revealMs;
    if(questionById.get(a.questionId)?.revealVideo){
     a.revealPlayback={minUntil:now+revealMs,maxUntil:now+Math.max(revealMs,revealPlaybackMaxMs),position:-1,finished:false};
     auto.nextAt=Math.max(auto.nextAt,now+revealPlaybackGraceMs);
    }
    changed();
   }
   return;
  }
  if(auto.nextAt!=null&&now>=auto.nextAt){nextAutomatic(now);changed();}
 }
 function finishQuestionMedia(a,now){
  if(!a.questionPlayback)return;
  delete a.questionPlayback;a.closesAt=now+duration(questionById.get(a.questionId));
 }
 // Media starts its answering deadline after the first clip. Missing or stalled TV
 // cannot prevent this: only fresh forward progress extends the bounded grace.
 function reportQuestionPlayback(report,now){
  const a=state.active,p=a?.questionPlayback;
  if(!automatic()||a?.phase!=='question'||!p||report?.gameId!==state.gameId||report.instanceId!==a.instanceId)return false;
  if(report.status==='ended'||report.status==='failed'){finishQuestionMedia(a,now);return true;}
  if(report.status!=='playing'||typeof report.position!=='number'||!Number.isFinite(report.position)||report.position<0||report.position<=p.position)return false;
  p.position=report.position;p.waitUntil=Math.min(p.maxUntil,now+mediaGraceMs);return true;
 }
 // Reports are scoped to the current revealed attempt, never to the question or an old TV callback.
 function reportRevealPlayback(report,now){
  const a=state.active,playback=a?.revealPlayback;
  if(!automatic()||a?.phase!=='reveal'||!playback||playback.finished||
     report?.gameId!==state.gameId||report.instanceId!==a.instanceId)return false;
  if(report.status==='ended'){
   playback.finished=true;state.auto.nextAt=Math.max(now,playback.minUntil);return true;
  }
  if(report.status!=='playing'||typeof report.position!=='number'||!Number.isFinite(report.position)||report.position<0||report.position<=playback.position)return false;
  playback.position=report.position;
  state.auto.nextAt=Math.max(playback.minUntil,Math.min(playback.maxUntil,now+revealPlaybackGraceMs));return true;
 }
 function view(req){
  expire();const host=isHost(req),player=state.players.find(p=>p.token===req.headers['x-player-token']);
  const a=state.active,q=a&&questionById.get(a.questionId),revealed=a?.phase==='reveal';let current=null;
  const isAuto=automatic(),eligible=!isAuto||!!(player&&(a?.autoAwaitingResume||a?.roster.includes(player.id))),submitted=!!(a&&player&&Object.hasOwn(a.answers,player.id));
  if(q){
   const topic=quiz.topics.find(t=>t.id===q.topicId);
   current={id:q.id,instanceId:a.instanceId,topic:topic.title,topicId:q.topicId,price:q.price,prompt:q.prompt||'',options:q.options||[],kind:q.kind||'image',answerType:answerType(q),image:revealed?(q.revealImage||q.questionImage):q.questionImage,video:revealed?(q.revealVideo||q.video||q.questionVideo):(q.video||q.questionVideo),revealVideo:revealed?q.revealVideo:undefined,audio:q.audio,audioLabel:q.audioLabel||(q.audio&&Object.keys(q.audio).length===1?'Повторить фрагмент':undefined),stage:a.stage,audioSeq:a.audioSeq,videoSeq:a.videoSeq??0,closesAt:a.closesAt,remainingMs:a.remainingMs,answerCount:Object.keys(a.answers).length};
   if(isAuto){current.autoAwaitingResume=!!a.autoAwaitingResume;current.expectedCount=revealed?a.expectedCount:new Set([...waitingRoster(a),...Object.keys(a.answers)]).size;}
   if(host||revealed)Object.assign(current,{answer:q.answer,detail:q.detail||'',correctOptionId:q.correctOptionId,awards:answerType(q)==='oral'?a.awards:undefined});
  }
  const connected=!isAuto&&(!v2||!!state.hostOwner&&!state.paused&&!state.replacementArmed&&Date.now()-state.hostOwner.lastSeen<=heartbeatMs);
  return {version:v2?2:1,mode:state.mode,auto:isAuto?{nextAt:state.auto.nextAt,break:state.auto.phase==='intermission'?state.auto.results.at(-1):null,results:state.auto.results,online:state.players.filter(p=>online(p.id)).length}:undefined,revision:state.revision,serverTime:Date.now(),gameId:state.gameId,quiz:{id:quiz.id,title:quiz.title,subtitle:quiz.subtitle,badge:quiz.badge,isDemo:quiz.isDemo,emptyTemplate:quiz.emptyTemplate===true,theme:quiz.theme,backgroundMusic:quiz.backgroundMusic},topics:quiz.topics,questions:quiz.questions.map(q=>({id:q.id,topicId:q.topicId,roundId:qRound(q),price:q.price})),completed:state.completed,phase:a?.phase||(isAuto?state.auto.phase:(hostedFinished()?'finished':v2&&!state.roundId?'rounds':'board')),paused:state.paused,
   rounds:rounds.map(r=>({...r,status:state.finishedRounds.includes(r.id)?'finished':state.roundId===r.id?'active':state.interruptedRounds.includes(r.id)?'interrupted':'pending'})),roundId:state.roundId,currentRound:rounds.find(r=>r.id===state.roundId)||null,
   host:{required:v2&&!isAuto,connected,hasOwner:!!state.hostOwner,claimed:!!state.hostOwner,replacementArmed:state.replacementArmed,replacementAllowed:state.replacementArmed,pairingCode:isAuto?undefined:config.pairingCode,claimUrl:isAuto?undefined:urls().claimUrl},display:state.display,tvStatus:{...state.tvStatus,connected:tvSeen>0&&Date.now()-tvSeen<15000},current,
   players:sortedPlayers(),
   you:player?{...publicPlayer(player),eligible,autoWaiting:isAuto?autoWaiting(player.id):undefined,submitted,skipped:submitted&&a.answers[player.id]===null,submission:a?.answers[player.id]??null,correct:revealed?(a.results?.[player.id]??a.awards?.[player.id]??null):null,awarded:revealed&&(a.results?.[player.id]||a.awards?.[player.id])?q.price:0}:null,
   isHost:host,hostAnswers:host&&a?Object.entries(a.answers).map(([id,value])=>({playerId:id,optionId:answerType(q)==='choice'?value:undefined,text:answerType(q)==='text'?value:undefined})):undefined};
 }
 const reply=(res,status,data,headers={})=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...headers});res.end(JSON.stringify(data));};
 async function rawBody(req,limit){const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>limit)fail('Слишком большой запрос',413);chunks.push(chunk);}return Buffer.concat(chunks);}
 async function body(req,limit=8192){const bytes=await rawBody(req,limit);try{const parsed=JSON.parse(bytes.toString('utf8')||'{}');if(!parsed||Array.isArray(parsed)||typeof parsed!=='object')fail('Нужен объект запроса');return parsed;}catch{fail('Не удалось прочитать запрос');}}
 function canChangeMode(){
  return !state.active&&!state.hostOwner&&!state.hostTokens.length&&!state.completed.length&&!state.finishedRounds.length&&!state.interruptedRounds.length
   &&(automatic()?state.auto.phase==='lobby':(!v2||!state.roundId))&&!state.players.some(p=>p.score!==0);
 }
 function finishRound(){if(state.roundId){const complete=quiz.questions.filter(q=>qRound(q)===state.roundId).every(q=>state.completed.includes(q.id));const list=complete?state.finishedRounds:state.interruptedRounds;if(!list.includes(state.roundId))list.push(state.roundId);}state.roundId=null;state.active=null;}
 function hostAction(b){
  expire();const a=state.active;
  if(b.action!=='open'&&((b.questionId&&b.questionId!==a?.questionId)||(b.attemptId&&b.attemptId!==a?.instanceId)))fail('Этот вопрос уже сменился',409);
  switch(b.action){
   case 'startRound':case 'start-round':{if(!quiz.questions.length)fail('Сначала подготовьте игру в редакторе',409);const r=rounds.find(r=>r.id===b.roundId);if(!r)fail('Раунд не найден',404);if(state.roundId||a)fail('Сначала завершите текущий раунд',409);if(state.finishedRounds.includes(r.id))fail('Этот раунд уже завершён',409);state.interruptedRounds=state.interruptedRounds.filter(id=>id!==r.id);state.roundId=r.id;break;}
   case 'endRound':case 'end-round':if(!state.roundId)fail('Нет активного раунда',409);finishRound();break;
   case 'open':{
    const q=questionById.get(b.questionId);if(!q)fail('Вопрос не найден',404);
    if(v2&&(!state.roundId||qRound(q)!==state.roundId))fail('Сначала запустите нужный раунд',409);
    if(state.completed.includes(q.id))fail('Этот вопрос уже разыгран',409);if(a)fail('Сначала вернитесь к табло',409);
    openQuestion(q);break;
   }
   case 'lock':if(!a)fail('Нет открытого вопроса',409);if(a.phase==='question')a.phase='locked';break;
   case 'extend':if(!a||a.phase==='reveal')fail('Нет открытого вопроса',409);a.phase='question';a.closesAt=Math.max(Date.now(),a.closesAt)+30000;break;
   case 'reveal':{
    if(!a)fail('Нет открытого вопроса',409);if(a.phase==='reveal')return;
    revealQuestion(a);break;
   }
   case 'award':{
    if(!a||answerType(questionById.get(a.questionId))!=='oral')fail('Нет вопроса с устным ответом',409);
    const p=state.players.find(p=>p.id===b.playerId);if(!p||typeof b.correct!=='boolean')fail('Неверная оценка');
    a.awards||={};const before=a.awards[p.id]===true,after=b.correct;
    if(a.phase==='reveal'&&before!==after)p.score+=(after?1:-1)*questionById.get(a.questionId).price;a.awards[p.id]=after;break;
   }
   case 'board':state.active=null;if(v2&&state.roundId&&quiz.questions.filter(q=>qRound(q)===state.roundId).every(q=>state.completed.includes(q.id)))finishRound();break;
   case 'stage':if(!a||a.phase==='reveal'||!questionById.get(a.questionId).audio?.[String(b.stage)])fail('Подсказка недоступна',409);a.stage=Number(b.stage);a.audioSeq++;break;
   case 'play':if(!a||!questionById.get(a.questionId).audio)fail('В вопросе нет звука',409);a.audioSeq++;break;
   case 'playvideo':if(!a||!(questionById.get(a.questionId).video||questionById.get(a.questionId).questionVideo||(a.phase==='reveal'&&questionById.get(a.questionId).revealVideo)))fail('В вопросе нет видео',409);a.videoSeq=(a.videoSeq||0)+1;state.display.videoSeq++;break;
   case 'sound':state.display.soundEnabled=!!b.enabled;break;
   case 'music':state.display.musicEnabled=!!b.enabled;if(b.volume!=null){if(!Number.isFinite(b.volume)||b.volume<0||b.volume>1)fail('Неверная громкость');state.display.musicVolume=b.volume;}break;
   case 'fullscreen':state.display.fullscreenRequested=b.enabled!==false;state.display.fullscreenSeq++;break;
   case 'adjust':{const p=state.players.find(p=>p.id===b.playerId);if(!p||!Number.isInteger(b.delta)||Math.abs(b.delta)>10000)fail('Неверная корректировка');p.score+=b.delta;break;}
   case 'reset':state.gameId=randomUUID();state.completed=[];state.active=null;state.finishedRounds=[];state.interruptedRounds=[];state.roundId=v2?null:'default';for(const p of state.players)p.score=0;break;
   default:fail('Неизвестная команда');
  }
  changed();
 }
 const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.wav':'audio/wav','.mp3':'audio/mpeg','.mp4':'video/mp4','.webm':'video/webm','.ogg':'audio/ogg','.m4a':'audio/mp4','.ico':'image/x-icon','.gif':'image/gif','.webp':'image/webp'};
 const server=http.createServer(async(req,res)=>{
  try{
   res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');
   const url=new URL(req.url,'http://localhost'),path=url.pathname;
   const editorRoute=path==='/editor'||path.startsWith('/editor.')||path.startsWith('/api/editor/');
   if(editorRoute&&!editorMode)fail('Остановите игровой сервер, чтобы редактировать игру',409);
   if(editorMode&&!editorRoute&&!['/api/info','/api/launcher/status','/api/launcher/reset','/api/launcher/appearance'].includes(path)&&!path.startsWith('/media/')&&!path.startsWith('/editor-media/'))fail('Игровой сервер выключен. Запустите игру из приложения Windows.',409);
   if(editorRoute){
    const local=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    const localHost=/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host||'');
    if(!local||!localHost)fail('Редактор доступен только на компьютере с сервером',403);
    if(req.method==='POST'&&req.headers.origin!==('http://'+req.headers.host))fail('Недопустимый источник редактора',403);
    if(path.startsWith('/api/editor/')){
     const route=path.slice(12);
     if(req.method==='GET'){
      if(route==='ping')return reply(res,200,{ok:true});
      if(route==='draft')return reply(res,200,{draft:editor.get(),palettes:PALETTES,liveAppearance:{theme:quiz.theme,backgroundMusic:quiz.backgroundMusic||null}});
      if(route==='archive-info'){const plan=editor.archivePlan(editor.get());return reply(res,200,{bytes:plan.length,limit:ARCHIVE_LIMIT});}
      if(route==='export'){const plan=editor.archivePlan(editor.get());res.writeHead(200,{'content-type':'application/octet-stream','content-disposition':'attachment; filename="game.quiz"','content-length':plan.length,'cache-control':'no-store'});await pipeline(Readable.from(plan.stream()),res);return;}
     }
     if(req.method==='POST'){
      if(route==='upload'){const kind=url.searchParams.get('kind'),limit=MEDIA_LIMITS[kind];if(!Object.hasOwn(MEDIA_LIMITS,kind))fail('Укажите тип медиа');if(Number(req.headers['content-length']||0)>limit)fail('Файл превышает лимит для этого типа медиа',413);return reply(res,200,{src:await editor.uploadStream(url.searchParams.get('name')||'',req,kind)});}
      if(route==='import'){if(Number(req.headers['content-length']||0)>ARCHIVE_LIMIT)fail('Архив превышает 1 ГБ',413);return reply(res,200,{draft:await editor.importArchive(req)});}
      const b=await body(req,12*1024*1024);
      if(route==='save')return reply(res,200,{draft:editor.save(b.draft)});
      if(route==='appearance'){
       const appearance=editor.appearance(b.appearance,true);
       const draft=editor.get();draft.appearance=appearance;editor.save(draft);
       editor.writeAppearance(appearance);Object.assign(quiz,appearance);state.display.musicVolume=appearance.backgroundMusic?.volume??.1;changed();
       return reply(res,200,{appearance});
      }
      if(route==='publish'){
       if(state.active||(state.roundId&&v2)||state.completed.length||state.finishedRounds.length||state.interruptedRounds.length||state.players.some(p=>p.score!==0))fail('Сначала завершите и сбросьте текущую сессию в приложении Windows. Черновик сохранён отдельно.',409);
       const next=editor.compile(editor.get());validateQuiz(next);
       editor.writeAppearance({theme:next.theme,backgroundMusic:next.backgroundMusic||null});
       editor.writePublished(next);quiz=next;v2=options.hostRequired??true;rounds=quiz.rounds;questionById=new Map(quiz.questions.map(q=>[q.id,q]));
       state.gameId=randomUUID();state.roundId=(v2||automatic())?null:'default';state.display.musicVolume=quiz.backgroundMusic?.volume??.1;state.paused=!!v2&&!automatic();changed();
       return reply(res,200,{ok:true,title:quiz.title});
      }
     }
     fail('Маршрут редактора не найден',404);
    }
   }
   if(req.method==='GET'&&path==='/api/qr.svg'){
    const text=url.searchParams.get('text');if(!text||text.length>700)fail('Неверные данные QR');
    const svg=await qrSvg(text);res.writeHead(200,{'content-type':'image/svg+xml; charset=utf-8','cache-control':'no-store'});return res.end(svg);
   }
   if(req.method==='GET'&&path==='/api/info'){
    const u=urls(),qrFile=resolve(publicDir,'qr.json'),qrUrl=existsSync(qrFile)&&JSON.parse(readFileSync(qrFile,'utf8')).url===u.joinUrl?'/qr.svg':null;
    return reply(res,200,{title:quiz.title,editorMode,gameReady:quiz.questions.length>0,mode:state.mode,...u,qrUrl,hostQrUrl:'/api/qr.svg?text='+encodeURIComponent(u.claimUrl),joinQrUrl:'/api/qr.svg?text='+encodeURIComponent(u.joinUrl)});
   }
   if(req.method==='GET'&&path==='/api/state'){const p=state.players.find(p=>p.token===req.headers['x-player-token']);if(p)markSeen(p.id);return reply(res,200,view(req));}
   if(req.method==='GET'&&path==='/api/launcher/status'){
    const secret=options.launcherToken??process.env.QUIZ_LAUNCHER_TOKEN,incoming=String(req.headers['x-launcher-token']||'');
    if(!secret||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||Buffer.byteLength(incoming)!==Buffer.byteLength(secret)||!timingSafeEqual(Buffer.from(incoming),Buffer.from(secret)))fail('Только локальное приложение',403);
    const v=view(req),now=Date.now();
    return reply(res,200,{title:quiz.title,mode:state.mode,canChangeMode:canChangeMode(),phase:v.phase,paused:v.paused,hostConnected:v.host.connected,tvConnected:tvSeen>0&&now-tvSeen<15000,tvStatus:v.tvStatus,display:v.display,round:v.currentRound?.title||null,question:v.current?{prompt:v.current.prompt,topic:v.current.topic,price:v.current.price,answered:v.current.answerCount,expected:v.current.expectedCount,seconds:v.current.closesAt==null?null:v.paused?Math.ceil((v.current.remainingMs||0)/1000):Math.max(0,Math.ceil((v.current.closesAt-now)/1000))}:null,totalQuestions:automatic()?quiz.questions.filter(q=>answerType(q)!=='oral').length:quiz.questions.length,completedQuestions:state.completed.length,totalRounds:rounds.length,finishedRounds:state.finishedRounds.length,players:v.players.map(p=>({...p,online:online(p.id,now)}))});
   }
   if(req.method==='GET'&&path==='/api/events'){
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache','connection':'keep-alive'});res.write('retry: 1200\ndata: '+state.revision+'\n\n');clients.add(res);
    const pulse=setInterval(()=>res.write(': keep-alive\n\n'),15000);res.on('close',()=>{clients.delete(res);clearInterval(pulse);});return;
   }
   if(req.method==='POST'){
    const origin=req.headers.origin;if(origin&&new URL(origin).host!==req.headers.host)fail('Недопустимый источник запроса',403);const b=await body(req);if(!automatic()||!['/api/answer','/api/join'].includes(path))expire();
    if(path.startsWith('/api/launcher/')){
     const secret=options.launcherToken??process.env.QUIZ_LAUNCHER_TOKEN;
     if(!secret)fail('Маршрут не найден',404);
     const incoming=String(req.headers['x-launcher-token']||'');
     if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||Buffer.byteLength(incoming)!==Buffer.byteLength(secret)||!timingSafeEqual(Buffer.from(incoming),Buffer.from(secret)))fail('Только локальное приложение',403);
     if(path==='/api/launcher/appearance'){
      if(!isDisplayAppearance(b))fail('Выберите один из доступных фонов и укажите состояние снежинок');
      const current=state.display.appearance;
      if(current.theme!==b.theme||current.snow!==b.snow){
       state.display.appearance={theme:b.theme,snow:b.snow};changed();
      }
      return reply(res,200,{appearance:state.display.appearance});
     }
     if(path==='/api/launcher/mode'){
      if(!['automatic','hosted'].includes(b.mode))fail('Неизвестный режим игры');
      if(b.mode===state.mode)return reply(res,200,{mode:state.mode});
      if(!canChangeMode())fail('Сначала завершите и сбросьте текущую сессию',409);
      state.mode=b.mode;state.auto=automatic()?newAuto():null;
      state.roundId=(v2||automatic())?null:'default';state.paused=!!v2&&!automatic();
      changed();return reply(res,200,{mode:state.mode});
     }
     if(path==='/api/launcher/auto/start'){
      if(!automatic()||state.auto.phase!=='lobby')fail('Автоигру можно запустить только из лобби',409);
      if(!quiz.questions.length)fail('Сначала подготовьте игру в редакторе',409);
      if(!state.players.some(p=>online(p.id)))fail('Дождитесь подключения хотя бы одного игрока',409);
      state.auto.phase='playing';nextAutomatic(Date.now());changed();return reply(res,200,{ok:true});
     }
     if(path==='/api/launcher/reset'){
      state.gameId=randomUUID();state.players=[];playerSeen.clear();actualSeen.clear();seenBeforeDeadline.clear();state.hostOwner=null;state.hostTokens=[];state.active=null;state.completed=[];state.finishedRounds=[];state.interruptedRounds=[];state.roundId=(v2||automatic())?null:'default';state.paused=!!v2&&!automatic();state.auto=automatic()?newAuto():null;state.replacementArmed=false;
      state.tvStatus={soundReady:false,fullscreen:false,autoplayBlocked:false,fullscreenBlocked:false};tvSeen=0;state.display.soundEnabled=true;state.display.fullscreenRequested=true;state.display.fullscreenSeq++;
      config.pairingCode=randomUUID();writeFileSync(configFile,JSON.stringify(config,null,2));changed();return reply(res,200,{ok:true,pairingCode:config.pairingCode});
     }
     if(path==='/api/launcher/replace'){
      if(automatic())fail('Автоигра не использует ведущего',409);
      if(state.active?.phase==='question'&&!state.paused)state.active.remainingMs=Math.max(0,state.active.closesAt-Date.now());
      state.paused=!!v2;state.replacementArmed=true;changed();return reply(res,200,{ok:true});
     }
     fail('Маршрут не найден',404);
    }
    if(path==='/api/join'){
     const cookie=req.headers.cookie?.match(/(?:^|;\s*)nyq_player=([a-zA-Z0-9-]+)/)?.[1];let p=state.players.find(p=>p.token===b.token)||state.players.find(p=>p.token===cookie);
     if(!p){if((automatic()&&state.auto.phase==='finished')||hostedFinished())fail('Игра уже закончилась',409);if(!automatic()&&v2&&(!state.hostOwner||state.paused))fail('Дождитесь подключения ведущего',409);const name=String(b.name||'').trim().slice(0,36);if(!name)fail('Введите имя игрока или команды');p={id:randomUUID(),token:randomUUID(),name,score:0};state.players.push(p);changed();}
     markSeen(p.id);return reply(res,200,{token:p.token,player:publicPlayer(p)},{'set-cookie':`nyq_player=${p.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000`});
    }
    if(automatic()&&path.startsWith('/api/host/'))fail('Автоигра не использует ведущего',403);
    if(path==='/api/host/claim'){
     if(b.pairingCode!==config.pairingCode)fail('Отсканируйте QR-код на телевизоре',403);return reply(res,200,{token:claim(b)});
    }
    if(path==='/api/host/replace'){
     if(b.pairingCode!==config.pairingCode)fail('Неверный код телевизора',403);
     if(!v2||!state.hostOwner||!state.paused)fail('Смена ведущего доступна при потере связи',409);
     state.replacementArmed=true;changed();return reply(res,200,{replacementArmed:true});
    }
    if(path==='/api/host/login'){
     if(String(b.pin)!==config.hostPin)fail('Неверный код ведущего',403);return reply(res,200,{token:claim({token:b.token||req.headers['x-host-token']})});
    }
    if(path==='/api/host/heartbeat'){
     if(!isHost(req))fail('Войдите как ведущий',403);touchHost();return reply(res,200,view(req));
    }
    if(path==='/api/tv/status'){tvSeen=Date.now();
     const next={soundReady:!!b.soundReady,fullscreen:!!b.fullscreen,autoplayBlocked:!!b.autoplayBlocked,fullscreenBlocked:!!b.fullscreenBlocked,videoPlaying:!!b.videoPlaying};
     const now=Date.now();const questionChanged=reportQuestionPlayback(b.questionPlayback,now),playbackChanged=reportRevealPlayback(b.revealPlayback,now);
     if(questionChanged||playbackChanged||Object.keys(next).some(k=>state.tvStatus[k]!==next[k])){state.tvStatus=next;changed();}return reply(res,200,{ok:true});
    }
    if(path==='/api/host/action'){
     if(!isHost(req))fail('Войдите как ведущий',403);if(v2&&state.replacementArmed)fail('На телевизоре выбрана смена ведущего. Подключите новое устройство.',409);touchHost();hostAction(b);return reply(res,200,view(req));
    }
    if(path==='/api/answer'){
     const p=state.players.find(p=>p.token===req.headers['x-player-token']);if(!p)fail('Сначала подключитесь к игре',403);
     markSeen(p.id);expire();
     const a=state.active;if(!a||a.questionId!==b.questionId||((v2||automatic()||b.attemptId)&&b.attemptId!==a.instanceId))fail('Этот вопрос уже закрыт',409);
     const q=questionById.get(a.questionId),type=answerType(q);if(type==='oral')fail('Этот ответ оценивает ведущий',409);
     const skip=automatic()&&b.skip===true;
     const value=skip?null:type==='text'?String(b.text??'').trim():b.optionId;
     const accepted=()=>reply(res,200,{accepted:true,skipped:skip,optionId:!skip&&type==='choice'?value:undefined,text:!skip&&type==='text'?value:undefined});
     if(Object.hasOwn(a.answers,p.id)){if(a.answers[p.id]!==value)fail('Ответ уже принят. Изменить его нельзя',409);return accepted();}
     if(state.paused)fail('Игра на паузе: ведущий переподключается',409);if(a.phase!=='question')fail('Приём ответов завершён',409);
     if(automatic()&&!a.autoAwaitingResume&&!a.roster.includes(p.id))fail('Вы подключились после открытия вопроса. Следующий вопрос будет доступен.',409);
     if(!skip){if(type==='choice'&&!q.options.some(o=>o.id===value))fail('Неизвестный вариант');if(type==='text'&&(!value||value.length>300))fail('Введите ответ до 300 символов');}
     if(automatic()&&a.autoAwaitingResume){
      delete a.autoAwaitingResume;a.resumedFromIdle=true;a.roster=state.players.map(player=>player.id);
      const now=Date.now();a.closesAt=now+duration(q);seedSeen(a,now);
     }
     a.answers[p.id]=value;if(automatic())delete state.auto.missed[p.id];const revision=state.revision;if(automatic())advanceAutomatic(Date.now());if(state.revision===revision)changed();return accepted();
    }
    fail('Маршрут не найден',404);
   }
      if(!['GET','HEAD'].includes(req.method))fail('Метод не поддерживается',405);
      let relative=path==='/editor'?'editor.html':['/','/play','/host','/tv'].includes(path)?'index.html':decodeURIComponent(path).replace(/^\/+/, '');
      const isEditorMedia=relative.startsWith('editor-media/');
      const filename=isEditorMedia?editor.mediaFile(relative.slice(13)):resolve(publicDir,relative);
      if(!filename||(!isEditorMedia&&!filename.startsWith(publicDir+sep))||!existsSync(filename)||!statSync(filename).isFile())fail('Файл не найден',404);
      const size=statSync(filename).size,headers={'content-type':mime[extname(filename).toLowerCase()]||'application/octet-stream','accept-ranges':'bytes','cache-control':(relative.startsWith('media/')||isEditorMedia)?'public, max-age=3600':'no-cache'};
      let start=0,end=size-1,status=200;
      if(req.headers.range) {
        const match=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
        if(!match||(!match[1]&&!match[2]))return reply(res,416,{error:'Неверный диапазон'},{'content-range':`bytes */${size}`});
        if(!match[1])start=Math.max(0,size-Number(match[2]));else{start=Number(match[1]);if(match[2])end=Math.min(Number(match[2]),size-1);}
        if(start>end||start>=size)return reply(res,416,{error:'Неверный диапазон'},{'content-range':`bytes */${size}`});
        status=206;headers['content-range']=`bytes ${start}-${end}/${size}`;
      }
      headers['content-length']=end-start+1;res.writeHead(status,headers);
      if(req.method==='HEAD')res.end();else createReadStream(filename,{start,end}).pipe(res);
    }catch(e){if(!res.headersSent)reply(res,e.status||500,{error:e.status?e.message:'Ошибка сервера'});else res.end();if(!e.status)console.error(e);}
  });
  server.on('close',()=>{clearInterval(interval);for(const res of clients)res.end();});
  return server;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const port=Number(process.env.PORT||8787),server=createQuizServer();
  server.listen(port,process.env.QUIZ_EDITOR_ONLY==='1'?'127.0.0.1':'0.0.0.0',()=>{
    const pin=JSON.parse(readFileSync(resolve(process.env.QUIZ_DATA_DIR||resolve(ROOT,'data'),'config.json'),'utf8')).hostPin;
    if(process.env.QUIZ_EDITOR_ONLY==='1'){console.log(`Editor: http://127.0.0.1:${port}/editor`);return;}
    console.log(`Quiz is running: http://localhost:${port}\nHost PIN: ${pin}`);
    for(const address of lanAddresses())console.log(`Phones: http://${address}:${port}/play\nHost: http://${address}:${port}/host\nTV: http://${address}:${port}/tv`);
  });
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{server.close();server.closeAllConnections();});
}
