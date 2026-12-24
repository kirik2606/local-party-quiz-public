import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {request as httpRequest} from 'node:http';
import {createQuizServer} from '../server.mjs';

async function fixture(t,heartbeatTimeoutMs=10000){
 const dir=mkdtempSync(join(tmpdir(),'quiz-v2-')),quizFile=join(dir,'quiz.json'),publicDir=join(dir,'public');mkdirSync(publicDir);
 writeFileSync(quizFile,JSON.stringify({id:'v2-fixture',version:2,title:'V2',rounds:[{id:'r1',title:'Раунд 1'},{id:'r2',title:'Раунд 2'}],topics:[{id:'t1',title:'Тема 1',roundId:'r1'},{id:'t2',title:'Тема 2',roundId:'r2'}],questions:[
  {id:'text',topicId:'t1',price:100,prompt:'Введите',video:'/clip.mp4',answerType:'text',answer:'Ёлка',acceptedAnswers:['Новогодняя ёлка']},
  {id:'oral',topicId:'t1',price:200,prompt:'Устно',answerType:'oral',answer:'Снег'},
  {id:'choice',topicId:'t2',price:300,prompt:'Выберите',options:[{id:'a',label:'Верно'},{id:'b',label:'Нет'}],correctOptionId:'a',answer:'Верно'}
 ]}));
 let server,base;
 async function start(){server=createQuizServer({quizFile,dataDir:join(dir,'data'),publicDir,heartbeatTimeoutMs,durationMs:5000});server.listen(0,'127.0.0.1');await once(server,'listening');base='http://127.0.0.1:'+server.address().port;}
 async function stop(){const done=once(server,'close');server.close();server.closeAllConnections();await done;}
 await start();t.after(async()=>{await stop();rmSync(dir,{force:true,recursive:true});});
 async function req(path,b,token,role='host',extraHeaders={}){const r=await fetch(base+path,{method:b===undefined?'GET':'POST',headers:{'content-type':'application/json',...extraHeaders,...(token?{['x-'+role+'-token']:token}:{})},body:b===undefined?undefined:JSON.stringify(b)});return {status:r.status,data:await r.json()};}
 const state=async(token,role='host')=>(await req('/api/state',undefined,token,role)).data;
 const pairingCode=(await state()).host.pairingCode;
 const claim=async token=>req('/api/host/claim',{pairingCode,...(token?{token}:{})});
 const first=await claim();assert.equal(first.status,200);const host=first.data.token;
 return {req,state,claim,pairingCode,host,url:()=>base,act:(action,b={})=>req('/api/host/action',{action,...b},host),join:async name=>(await req('/api/join',{name})).data,restart:async()=>{await stop();await start();}};
}
test('v2 exclusive owner cannot be replaced by another claim or PIN login',async t=>{
 const f=await fixture(t);assert.equal((await f.claim()).status,409);
 assert.equal((await f.claim(f.host)).data.token,f.host);
 const state=await f.state();assert.equal(state.host.hasOwner,true);assert.equal(state.host.connected,true);assert.equal(state.paused,false);
 assert.equal(JSON.stringify(state).includes(f.host),false);
 assert.equal((await f.req('/api/host/replace',{pairingCode:f.pairingCode})).status,409);
});
test('v2 host lease loss freezes timer, rejects new answers, and previous owner resumes',async t=>{
 // Keep the simulated lease short, but allow real HTTP and disk I/O on shared CI runners.
 const f=await fixture(t,500),p=await f.join('Игрок');
 await f.act('startRound',{roundId:'r1'});await f.act('open',{questionId:'text'});
 await new Promise(r=>setTimeout(r,650));const paused=await f.state();
 assert.equal(paused.paused,true);assert.ok(paused.current.remainingMs>4200&&paused.current.remainingMs<=5000);
 await new Promise(r=>setTimeout(r,100));assert.equal((await f.state()).current.remainingMs,paused.current.remainingMs);
 assert.equal((await f.req('/api/answer',{questionId:'text',text:'Ёлка'},p.token,'player')).status,409);
 assert.equal((await f.claim()).status,409);
 const resumed=await f.req('/api/host/heartbeat',{},f.host);assert.equal(resumed.status,200);assert.equal(resumed.data.paused,false);
 const remaining=resumed.data.current.closesAt-resumed.data.serverTime;
 assert.ok(remaining>paused.current.remainingMs-250&&remaining<=paused.current.remainingMs);
});
test('explicit TV replacement accepts one new owner and revokes previous owner',async t=>{
 const f=await fixture(t,500);await new Promise(r=>setTimeout(r,650));await f.state();
 assert.equal((await f.req('/api/host/replace',{pairingCode:f.pairingCode})).status,200);
 const results=await Promise.all([f.claim(),f.claim()]);assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
 assert.equal((await f.req('/api/host/heartbeat',{},f.host)).status,403);
 const newHost=results.find(x=>x.status===200).data.token;assert.equal((await f.req('/api/host/heartbeat',{},newHost)).data.paused,false);
});
test('rounds gate questions and preserve scores on early and natural completion',async t=>{
 const f=await fixture(t);assert.equal((await f.state()).phase,'rounds');
 assert.equal((await f.act('open',{questionId:'text'})).status,409);
 await f.act('startRound',{roundId:'r1'});assert.equal((await f.act('open',{questionId:'choice'})).status,409);
 await f.act('endRound');assert.equal((await f.state()).phase,'rounds');
 await f.act('startRound',{roundId:'r2'});await f.act('open',{questionId:'choice'});await f.act('reveal');await f.act('board');
 const state=await f.state();assert.equal(state.phase,'rounds');assert.equal(state.rounds[0].status,'interrupted');assert.equal(state.rounds[1].status,'finished');
 assert.equal((await f.act('startRound',{roundId:'r1'})).status,200);
});
test('text answers normalize case whitespace and ё, retries never double score',async t=>{
 const f=await fixture(t),p=await f.join('Текст');await f.act('startRound',{roundId:'r1'});await f.act('open',{questionId:'text'});
 const q=(await f.state()).current;
 assert.equal((await f.req('/api/answer',{questionId:q.id,attemptId:'stale',text:'ёлка'},p.token,'player')).status,409);
 const b={questionId:q.id,attemptId:q.instanceId,text:'  НОВОГОДНЯЯ   ЕЛКА  '};
 assert.equal((await f.req('/api/answer',b,p.token,'player')).status,200);assert.equal((await f.req('/api/answer',b,p.token,'player')).status,200);
 const before=await f.state(p.token,'player');assert.equal(before.current.answer,undefined);
 await f.act('reveal');await f.act('reveal');const result=await f.state(p.token,'player');assert.equal(result.you.score,100);assert.equal(result.you.correct,true);
});
test('oral grading before reveal is pending and grading changes are idempotent',async t=>{
 const f=await fixture(t),p=await f.join('Устно');await f.act('startRound',{roundId:'r1'});await f.act('open',{questionId:'oral'});
 assert.equal((await f.req('/api/answer',{questionId:'oral',text:'Снег'},p.token,'player')).status,409);
 await f.act('award',{playerId:p.player.id,correct:true});assert.equal((await f.state(p.token,'player')).you.score,0);
 await f.act('reveal');await f.act('award',{playerId:p.player.id,correct:true});assert.equal((await f.state(p.token,'player')).you.score,200);
 await f.act('award',{playerId:p.player.id,correct:false});assert.equal((await f.state(p.token,'player')).you.score,0);
 await f.act('award',{playerId:p.player.id,correct:true});assert.equal((await f.state(p.token,'player')).you.score,200);
});
test('restart pauses v2 until original host heartbeat and display intent is public',async t=>{
 const f=await fixture(t);await f.act('sound',{enabled:true});await f.act('music',{enabled:true,volume:0.12});await f.act('fullscreen',{enabled:true});
 await f.restart();const paused=await f.state();assert.equal(paused.paused,true);assert.equal(paused.display.soundEnabled,true);assert.equal(paused.display.fullscreenSeq,1);
 assert.equal((await f.claim()).status,409);await f.req('/api/host/heartbeat',{},f.host);assert.equal((await f.state()).paused,false);
 assert.equal((await f.req('/api/tv/status',{soundReady:true,fullscreen:false,autoplayBlocked:true})).status,200);
 assert.equal((await f.state()).tvStatus.autoplayBlocked,true);
});
test('heartbeat checkpoint preserves elapsed question time over restart',async t=>{
 const f=await fixture(t);await f.act('startRound',{roundId:'r1'});await f.act('open',{questionId:'text'});
 await new Promise(r=>setTimeout(r,220));
 const heartbeat=await f.req('/api/host/heartbeat',{},f.host);
 const before=heartbeat.data.current.closesAt-heartbeat.data.serverTime;
 await f.restart();const after=await f.state();
 assert.equal(after.paused,true);
 assert.ok(Math.abs(after.current.remainingMs-before)<70,`timer drift: before ${before}, after ${after.current.remainingMs}`);
});
test('pending oral judgement disappears on cancel without awarding points',async t=>{
 const f=await fixture(t),p=await f.join('Устно');await f.act('startRound',{roundId:'r1'});await f.act('open',{questionId:'oral'});
 await f.act('award',{playerId:p.player.id,correct:true});await f.act('board');
 assert.equal((await f.state(p.token,'player')).you.score,0);assert.deepEqual((await f.state()).completed,[]);
 await f.act('open',{questionId:'oral'});await f.act('reveal');assert.equal((await f.state(p.token,'player')).you.score,0);
});
test('stale host action cannot award another newly opened oral question attempt',async t=>{
 const f=await fixture(t),p=await f.join('Устно');await f.act('startRound',{roundId:'r1'});await f.act('open',{questionId:'oral'});
 const old=(await f.state()).current;await f.act('board');await f.act('open',{questionId:'oral'});
 assert.equal((await f.act('award',{playerId:p.player.id,correct:true,questionId:'oral',attemptId:old.instanceId})).status,409);
 await f.act('reveal');assert.equal((await f.state(p.token,'player')).you.score,0);
});
test('valid player cookie recovers identity despite a stale localStorage token',async t=>{
 const f=await fixture(t);const first=await f.req('/api/join',{name:'Повтор'});
 const recovered=await f.req('/api/join',{name:'Повтор',token:'stale'},undefined,'player',{cookie:'nyq_player='+first.data.token});
 assert.equal(recovered.status,200);assert.equal(recovered.data.player.id,first.data.player.id);
 assert.equal((await f.state()).players.length,1);
});
test('Cyrillic input survives network chunks split inside a UTF-8 character',async t=>{
 const f=await fixture(t),bytes=Buffer.from(JSON.stringify({name:'Ёлочная команда'}));
 const split=bytes.indexOf(0xd0)+1;
 const response=await new Promise((resolve,reject)=>{
  const req=httpRequest(f.url()+'/api/join',{method:'POST',headers:{'content-type':'application/json','content-length':bytes.length}},res=>{
   const parts=[];res.on('data',part=>parts.push(part));res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(Buffer.concat(parts).toString('utf8'))}));
  });req.on('error',reject);req.write(bytes.subarray(0,split));setTimeout(()=>req.end(bytes.subarray(split)),25);
 });
 assert.equal(response.status,200);assert.equal(response.data.player.name,'Ёлочная команда');
});
test('malformed non-object requests produce a controlled client error',async t=>{
 const f=await fixture(t);assert.equal((await f.req('/api/join',null)).status,400);
});

test('interrupted round resumes remaining cells after restart without resetting scores',async t=>{
 const f=await fixture(t),p=await f.join('Команда');await f.act('startRound',{roundId:'r1'});await f.act('open',{questionId:'text'});await f.act('reveal');await f.act('board');await f.act('adjust',{playerId:p.player.id,delta:350});await f.act('endRound');
 assert.equal((await f.state()).rounds[0].status,'interrupted');await f.restart();await f.req('/api/host/heartbeat',{},f.host);
 assert.equal((await f.act('startRound',{roundId:'r1'})).status,200);assert.deepEqual((await f.state()).completed,['text']);assert.equal((await f.state()).players[0].score,350);
 await f.act('open',{questionId:'oral'});await f.act('adjust',{playerId:p.player.id,delta:-100});await f.act('reveal');await f.act('board');const done=await f.state();assert.equal(done.rounds[0].status,'finished');assert.equal(done.players[0].score,250);assert.equal((await f.act('startRound',{roundId:'r1'})).status,409);
});
test('TV telemetry cannot change master sound; the host retains the mute control',async t=>{
 const f=await fixture(t);await f.act('sound',{enabled:false});await f.req('/api/tv/status',{soundReady:true,activateSound:true});assert.equal((await f.state()).display.soundEnabled,false);
 await f.act('sound',{enabled:true});assert.equal((await f.state()).display.soundEnabled,true);
 await f.act('sound',{enabled:false});await f.req('/api/tv/status',{soundReady:true});assert.equal((await f.state()).display.soundEnabled,false);
});

test('opening a question issues no video play command',async t=>{
 const f=await fixture(t);await f.act('startRound',{roundId:'r1'});await f.act('open',{questionId:'text'});const q=(await f.state()).current;assert.equal(q.audioSeq,0);assert.equal(q.videoSeq,0);
});

test('video play commands belong to the current attempt and are never issued by open',async t=>{
 const f=await fixture(t);await f.act('startRound',{roundId:'r1'});await f.act('open',{questionId:'text'});assert.equal((await f.state()).current.videoSeq,0);await f.act('playvideo');assert.equal((await f.state()).current.videoSeq,1);await f.act('board');await f.act('open',{questionId:'text'});assert.equal((await f.state()).current.videoSeq,0);
});

test('TV defaults request sound and fullscreen; status is independent and host settings survive restart',async t=>{
 const f=await fixture(t);let state=await f.state();
 assert.equal(state.display.soundEnabled,true);assert.equal(state.display.fullscreenRequested,true);assert.equal(state.tvStatus.connected,false);
 assert.equal((await f.req('/api/tv/status',{soundReady:true,fullscreen:false,autoplayBlocked:false,fullscreenBlocked:true})).status,200);
 state=await f.state();assert.equal(state.tvStatus.connected,true);assert.equal(state.tvStatus.soundReady,true);assert.equal(state.tvStatus.fullscreenBlocked,true);assert.equal(state.tvStatus.fullscreen,false);
 await f.act('sound',{enabled:false});await f.act('fullscreen',{enabled:false});await f.restart();state=await f.state();
 assert.equal(state.display.soundEnabled,false);assert.equal(state.display.fullscreenRequested,false);assert.equal(state.tvStatus.connected,false);
});

test('after all hosted rounds are completed the final phase persists and does not require the old host for viewing',async t=>{
 const f=await fixture(t),p=await f.join('Финал');
 for(const [round,ids] of [['r1',['text','oral']],['r2',['choice']]]){
  assert.equal((await f.act('startRound',{roundId:round})).status,200);
  for(const id of ids){assert.equal((await f.act('open',{questionId:id})).status,200);await f.act('reveal');await f.act('board');}
 }
 const done=await f.state();assert.equal(done.phase,'finished');assert.equal(done.current,null);assert.ok(done.rounds.every(r=>r.status==='finished'));
 await f.restart();const reloaded=await f.state();assert.equal(reloaded.phase,'finished');assert.equal(reloaded.paused,false);
 assert.equal(reloaded.players[0].id,p.player.id);
});
