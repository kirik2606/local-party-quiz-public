import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createQuizServer} from '../server.mjs';

// Independent acceptance fixtures deliberately do not import production
// normalizers, pricing helpers or state builders to derive expected results.
async function fixture(t,options={}) {
  const root=mkdtempSync(join(tmpdir(),'quiz-v2-acceptance-'));
  const publicDir=join(root,'public'),quizFile=join(root,'quiz.json');mkdirSync(publicDir);
  writeFileSync(join(publicDir,'test.mp4'),Buffer.from('0123456789'));
  writeFileSync(quizFile,JSON.stringify({id:'acceptance-v2',version:2,title:'Независимый тест',
    rounds:[{id:'r1',title:'Первый тур'},{id:'r2',title:'Второй тур'}],
    topics:[{id:'t1',title:'Первая тема',roundId:'r1'},{id:'t2',title:'Вторая тема',roundId:'r2'}],
    questions:[
      {id:'choice',topicId:'t1',price:100,answerType:'choice',prompt:'Нажмите правый вариант',options:[{id:'right',label:'Правый'},{id:'left',label:'Левый'}],correctOptionId:'right',answer:'Правый',revealImage:'/private-reveal.jpg'},
      {id:'typed',topicId:'t1',price:200,answerType:'text',prompt:'Напишите ответ',answer:'Ёлочный шар',acceptedAnswers:['Новогодний шар']},
      {id:'spoken',topicId:'t2',price:300,answerType:'oral',prompt:'Ответьте ведущему',answer:'Устная разгадка'}
    ]}));
  let server,base;
  const start=async()=>{server=createQuizServer({quizFile,dataDir:join(root,'data'),publicDir,hostPin:'456789',...options});server.listen(0,'127.0.0.1');await once(server,'listening');base='http://127.0.0.1:'+server.address().port;};
  const stop=async()=>{if(server?.listening){const done=once(server,'close');server.close();server.closeAllConnections();await done;}};
  t.after(async()=>{await stop();rmSync(root,{recursive:true,force:true});});
  await start();
  const request=async(path,body,token,role='host')=>{
    const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...(token?{['x-'+role+'-token']:token}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    const data=await response.json();return{status:response.status,data,headers:response.headers};
  };
  const state=async(token,role='host')=>(await request('/api/state',undefined,token,role)).data;
  const claim=async(token)=>request('/api/host/claim',{pairingCode:(await state()).host.pairingCode,token},token);
  const host=async()=>{const r=await claim();assert.equal(r.status,200);assert.ok(r.data.token);return r.data.token;};
  const action=async(token,action,rest={})=>request('/api/host/action',{action,...rest},token);
  const ok=async(promise)=>{const r=await promise;assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
  const joinPlayer=async name=>ok(request('/api/join',{name}));
  return{root,request,state,claim,host,action,ok,joinPlayer,url:()=>base,restart:async()=>{await stop();await start();}};
}

test('v2: simultaneous first host claims produce exactly one controller',async t=>{
  const f=await fixture(t);const results=await Promise.all([f.claim(),f.claim()]);
  assert.equal(results.filter(r=>r.status===200).length,1);
  assert.equal(results.filter(r=>r.status===409||r.status===403).length,1);
  const owner=results.find(r=>r.status===200).data.token;
  assert.equal((await f.claim(owner)).status,200);
  const publicState=await f.state();
  assert.equal(publicState.host.hasOwner,true);
  assert.equal(JSON.stringify(publicState).includes(owner),false,'host bearer must not occur in public state or QR');
});

test('v2: stable option IDs preserve independent simultaneous answers',async t=>{
  const f=await fixture(t);const h=await f.host(),a=await f.joinPlayer('А'),b=await f.joinPlayer('Б');
  await f.ok(f.action(h,'startRound',{roundId:'r1'}));await f.ok(f.action(h,'open',{questionId:'choice'}));
  const before=await f.state(a.token,'player');
  assert.deepEqual(before.current.options.map(o=>o.id),['right','left']);
  assert.equal(before.current.correctOptionId,undefined);assert.equal(before.current.answer,undefined);
  assert.equal(JSON.stringify(before).includes('private-reveal'),false);
  await Promise.all([
    f.ok(f.request('/api/answer',{questionId:'choice',attemptId:before.current.instanceId,optionId:'left'},a.token,'player')),
    f.ok(f.request('/api/answer',{questionId:'choice',attemptId:before.current.instanceId,optionId:'right'},b.token,'player'))
  ]);
  assert.equal((await f.state(a.token,'player')).you.submission,'left');
  assert.deepEqual((await f.state(b.token,'player')).current.options.map(o=>o.id),['right','left']);
  await f.ok(f.action(h,'reveal'));await f.ok(f.action(h,'reveal'));
  assert.equal((await f.state(a.token,'player')).you.score,0);assert.equal((await f.state(b.token,'player')).you.score,100);
});

test('v2: text answers normalize case, whitespace and explicit synonyms',async t=>{
  const f=await fixture(t);const h=await f.host(),a=await f.joinPlayer('А'),b=await f.joinPlayer('Б');
  await f.ok(f.action(h,'startRound',{roundId:'r1'}));await f.ok(f.action(h,'open',{questionId:'typed'}));
  const current=(await f.state()).current;
  await f.ok(f.request('/api/answer',{questionId:'typed',attemptId:current.instanceId,text:'  ЕЛОЧНЫЙ   ШАР '},a.token,'player'));
  await f.ok(f.request('/api/answer',{questionId:'typed',attemptId:current.instanceId,text:'НОВОГОДНИЙ ШАР'},b.token,'player'));
  await f.ok(f.action(h,'reveal'));
  assert.equal((await f.state(a.token,'player')).you.score,200);assert.equal((await f.state(b.token,'player')).you.score,200);
});

test('v2: early round end and completion of all cells return to intermediate results',async t=>{
  const f=await fixture(t),h=await f.host();
  await f.ok(f.action(h,'startRound',{roundId:'r1'}));await f.ok(f.action(h,'endRound'));
  assert.equal((await f.state()).phase,'rounds');
  await f.ok(f.action(h,'startRound',{roundId:'r2'}));await f.ok(f.action(h,'open',{questionId:'spoken'}));
  await f.ok(f.action(h,'reveal'));await f.ok(f.action(h,'board'));
  const done=await f.state();assert.equal(done.phase,'rounds');
  assert.equal((await f.action(h,'startRound',{roundId:'r2'})).status,409,'completed round must not silently reopen');
});

test('v2: static routes serve seekable MP4 without exposing private manifest/state',async t=>{
  const f=await fixture(t);
  const media=await fetch(f.url()+'/test.mp4',{headers:{range:'bytes=3-6'}});
  assert.equal(media.status,206);assert.match(media.headers.get('content-type'),/video\/mp4/);assert.equal(await media.text(),'3456');
  for(const path of ['/quiz.json','/data/state.json','/%2e%2e%2fquiz.json','/%2e%2e%5cquiz.json'])assert.equal((await fetch(f.url()+path)).status,404,path);
});

test('v2: host loss freezes the question and owner return preserves remaining time',async t=>{
  const f=await fixture(t,{heartbeatTimeoutMs:350,durationMs:6000});
  const h=await f.host(),p=await f.joinPlayer('Возвращаюсь');
  await f.ok(f.action(h,'startRound',{roundId:'r1'}));await f.ok(f.action(h,'open',{questionId:'choice'}));
  const attempt=(await f.state()).current.instanceId;
  await new Promise(r=>setTimeout(r,500));
  const paused=await f.state();assert.equal(paused.paused,true);assert.equal(paused.host.connected,false);
  assert.ok(paused.current.remainingMs>5000&&paused.current.remainingMs<=6000);
  assert.equal((await f.request('/api/answer',{questionId:'choice',attemptId:attempt,optionId:'right'},p.token,'player')).status,409);
  assert.equal((await f.claim()).status,409,'previous host alone may reconnect without replacement permission');
  await new Promise(r=>setTimeout(r,600));
  assert.equal((await f.state()).current.remainingMs,paused.current.remainingMs,'time must not drain during the pause');
  await f.ok(f.request('/api/host/heartbeat',{},h));
  const resumed=await f.state();assert.equal(resumed.paused,false);
  const left=resumed.current.closesAt-resumed.serverTime;
  assert.ok(left<=paused.current.remainingMs&&left>=paused.current.remainingMs-100,'resume must use frozen time, not reset the whole question');
  await f.ok(f.request('/api/answer',{questionId:'choice',attemptId:attempt,optionId:'right'},p.token,'player'));
  await f.restart();assert.equal((await f.state()).paused,true);
  await f.ok(f.request('/api/host/heartbeat',{},h));
  const restored=await f.state(p.token,'player');assert.equal(restored.you.submission,'right');assert.equal(restored.players.length,1);
  await f.ok(f.action(h,'reveal'));assert.equal((await f.state(p.token,'player')).you.score,100);
});

test('v2: explicit replacement survives old heartbeats and admits exactly one new owner',async t=>{
  const f=await fixture(t,{heartbeatTimeoutMs:350});const old=await f.host();
  await new Promise(r=>setTimeout(r,500));const lost=await f.state();assert.equal(lost.paused,true);
  await f.ok(f.request('/api/host/replace',{pairingCode:lost.host.pairingCode}));
  await f.ok(f.request('/api/host/heartbeat',{},old));
  assert.equal((await f.state()).host.replacementArmed,true,'a stale phone must not cancel the explicit replacement window');
  const races=await Promise.all([f.claim(),f.claim()]);
  assert.equal(races.filter(r=>r.status===200).length,1);
  const owner=races.find(r=>r.status===200).data.token;assert.notEqual(owner,old);
  assert.equal((await f.request('/api/host/heartbeat',{},old)).status,403);
  assert.equal((await f.action(old,'startRound',{roundId:'r1'})).status,403);
  await f.ok(f.action(owner,'startRound',{roundId:'r1'}));
});

test('v2: stale or missing attempt IDs cannot answer a reopened question',async t=>{
  const f=await fixture(t),h=await f.host(),p=await f.joinPlayer('Участник');
  await f.ok(f.action(h,'startRound',{roundId:'r1'}));await f.ok(f.action(h,'open',{questionId:'choice'}));
  const old=(await f.state()).current.instanceId;
  await f.ok(f.action(h,'board'));await f.ok(f.action(h,'open',{questionId:'choice'}));
  const current=(await f.state()).current.instanceId;assert.notEqual(current,old);
  assert.equal((await f.request('/api/answer',{questionId:'choice',attemptId:old,optionId:'right'},p.token,'player')).status,409);
  assert.equal((await f.request('/api/answer',{questionId:'choice',optionId:'right'},p.token,'player')).status,409);
  await f.ok(f.request('/api/answer',{questionId:'choice',attemptId:current,optionId:'left'},p.token,'player'));
  assert.equal((await f.state(p.token,'player')).you.submission,'left');
});

test('v2: oral awards are per-player and repeated decisions do not multiply points',async t=>{
  const f=await fixture(t),h=await f.host(),a=await f.joinPlayer('А'),b=await f.joinPlayer('Б');
  await f.ok(f.action(h,'startRound',{roundId:'r2'}));await f.ok(f.action(h,'open',{questionId:'spoken'}));
  const attempt=(await f.state()).current.instanceId;
  assert.equal((await f.request('/api/answer',{questionId:'spoken',attemptId:attempt,text:'Устная разгадка'},a.token,'player')).status,409);
  await f.ok(f.action(h,'award',{playerId:a.player.id,correct:true}));
  await f.ok(f.action(h,'award',{playerId:a.player.id,correct:true}));
  await f.ok(f.action(h,'award',{playerId:b.player.id,correct:false}));
  await f.ok(f.action(h,'reveal'));await f.ok(f.action(h,'reveal'));
  assert.equal((await f.state(a.token,'player')).you.score,300);assert.equal((await f.state(b.token,'player')).you.score,0);
  await f.ok(f.action(h,'award',{playerId:a.player.id,correct:false}));
  await f.ok(f.action(h,'award',{playerId:a.player.id,correct:false}));
  assert.equal((await f.state(a.token,'player')).you.score,0);
  await f.ok(f.action(h,'board'));assert.equal((await f.action(h,'award',{playerId:a.player.id,correct:true})).status,409);
});
