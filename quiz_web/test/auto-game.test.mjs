import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join as joinPath} from 'node:path';
import {once} from 'node:events';
import {createQuizServer} from '../server.mjs';

const questions = [
 {id:'b200',topicId:'b',price:200},{id:'a200',topicId:'a',price:200},
 {id:'b100',topicId:'b',price:100},{id:'a100',topicId:'a',price:100},
 {id:'oral',topicId:'oral',price:100,answerType:'oral'},
 {id:'last',topicId:'last',price:100},
];
async function fixture(t, {presenceMs=10000,onlyOral=false,answerVideo=false}={}) {
 const dir=mkdtempSync(joinPath(tmpdir(),'quiz-auto-'));
 const quizFile=joinPath(dir,'quiz.json');
 writeFileSync(quizFile,JSON.stringify({id:'automatic',version:2,title:'Квиз',
  rounds:[{id:'one',title:'Первый',prices:[100,200]},{id:'empty',title:'Пустой'},{id:'oral',title:'Устный'},{id:'last',title:'Финал'}],
  topics:[{id:'a',title:'A',roundId:'one'},{id:'b',title:'B',roundId:'one'},{id:'oral',title:'Устно',roundId:'oral'},{id:'last',title:'Финал',roundId:'last'}],
  questions:questions.filter(q=>!onlyOral||q.answerType==='oral').map(q=>({prompt:q.id,answerType:'text',answer:'Ёлка',acceptedAnswers:['Новогодняя ёлка'],...q,...(answerVideo&&q.id==='a100'?{revealVideo:'/media/answer.mp4'}:{})})),
 }));
 let server,base;
 async function startServer(){
  server=createQuizServer({quizFile,dataDir:joinPath(dir,'data'),launcherToken:'local-fixture',
   durationMs:10,autoPresenceMs:presenceMs,autoRevealMs:160,autoRevealPlaybackGraceMs:600,autoRoundResultsMs:350});
  server.listen(0,'0.0.0.0');await once(server,'listening');base='http://127.0.0.1:'+server.address().port;
 }
 async function stopServer(){
  const done=once(server,'close');server.close();server.closeAllConnections();await done;
 }
 await startServer();t.after(async()=>{await stopServer();rmSync(dir,{recursive:true,force:true});});
 async function request(path,body,headers={}){
  const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body)});
  return {status:r.status,data:await r.json()};
 }
 const control=(name,body={})=>request('/api/launcher/'+name,body,{'x-launcher-token':'local-fixture'});
 const view=async token=>(await request('/api/state',undefined,token?{'x-player-token':token}:{})).data;
 const join=async (name,token)=>(await request('/api/join',{name,token})).data;
 const send=(current,token,body={text:'  НОВОГОДНЯЯ   ЕЛКА  '})=>request('/api/answer',{questionId:current.id,attemptId:current.instanceId,...body},{'x-player-token':token});
 async function until(predicate,token){
  for(let i=0;i<240;i++){const s=await view(token);if(predicate(s))return s;await new Promise(r=>setTimeout(r,12));}
  assert.fail('Отсутствует ожидаемая фаза игры');
 }
 return {request,control,view,join,send,until,restart:async()=>{await stopServer();await startServer();}};
}
test('automatic start is local and independent of the hosted default',async t=>{
 const f=await fixture(t);assert.equal((await f.view()).mode,'hosted');
 assert.equal((await f.request('/api/launcher/mode',{mode:'automatic'})).status,403);
 assert.equal((await f.control('mode',{mode:'automatic'})).status,200);
 assert.equal((await f.view()).phase,'lobby');
 assert.equal((await f.control('auto/start')).status,409);
 const a=await f.join('А');assert.ok(a.token);
 assert.equal((await f.request('/api/host/claim',{pairingCode:'wrong'})).status,403);
 assert.equal((await f.control('auto/start')).status,200);
 assert.equal((await f.control('auto/start')).status,409);
 assert.equal((await f.control('mode',{mode:'hosted'})).status,409);
});
test('automatic mode reads the visible board down each price column, skips oral and empty rounds, then stops',async t=>{
 const f=await fixture(t);await f.control('mode',{mode:'automatic'});const p=await f.join('Имя');await f.control('auto/start');
 const want=['a100','b100','a200','b200','last'];
 for(const [i,id] of want.entries()){
  const s=await f.until(s=>s.phase==='question',p.token);assert.equal(s.current.id,id);assert.equal(s.current.answer,undefined);
  assert.equal((await f.send(s.current,p.token)).status,200);
  assert.equal((await f.send(s.current,p.token)).status,200);
  const reveal=await f.view(p.token);assert.equal(reveal.phase,'reveal');assert.equal(reveal.you.correct,true);
  if(i===3){const mid=await f.until(s=>s.phase==='intermission',p.token);assert.equal(mid.auto.break.roundId,'one');assert.deepEqual(mid.auto.break.players.map(p=>p.score),[600]);}
  if(i===4)break;
  await f.until(s=>s.current?.id!==id,p.token);
 }
 const done=await f.until(s=>s.phase==='finished',p.token);
 assert.deepEqual(done.completed,want);assert.deepEqual(done.auto.results.map(s=>s.roundId),['one','last']);
 assert.equal(done.you.score,700);assert.ok(done.rounds.every(r=>r.status==='finished'));
 assert.ok(!JSON.stringify(done).includes(p.token));
});
test('only the current roster may submit; explicitly skipping, not time, completes the roster',async t=>{
 const f=await fixture(t);await f.control('mode',{mode:'automatic'});const a=await f.join('А'),b=await f.join('Б');await f.control('auto/start');
 const initial=await f.view(a.token);const late=await f.join('В');
 assert.equal((await f.view(late.token)).you.eligible,false);assert.equal((await f.send(initial.current,late.token)).status,409);
 await f.send(initial.current,a.token);await new Promise(r=>setTimeout(r,100));
 assert.equal((await f.view()).phase,'question');
 assert.equal((await f.send(initial.current,b.token,{skip:true})).status,200);
 const reveal=await f.view(b.token);assert.equal(reveal.you.submitted,true);assert.equal(reveal.you.skipped,true);assert.equal(reveal.you.score,0);
 const next=await f.until(s=>s.current?.id==='b100',late.token);assert.equal(next.you.eligible,true);
 assert.equal((await f.send(initial.current,b.token)).status,409);
});
test('rejoins keep the same answer slot; an offline nonparticipant cannot hold up the game',async t=>{
 const f=await fixture(t,{presenceMs:250});await f.control('mode',{mode:'automatic'});const a=await f.join('А'),b=await f.join('Б');await f.control('auto/start');
 const initial=(await f.view(a.token)).current;
 await f.send(initial,a.token);
 assert.equal((await f.join('Б',b.token)).player.id,b.player.id);
 assert.equal((await f.view(a.token)).phase,'question');
 const reveal=await f.until(s=>s.phase==='reveal',a.token);assert.equal(reveal.current.id,initial.id);
 assert.equal((await f.send(initial,b.token)).status,409);
 const next=await f.until(s=>s.current?.id==='b100',b.token);assert.equal(next.you.eligible,true);
});
test('a stopped server resumes the same automatic attempt without requiring a host',async t=>{
 const f=await fixture(t);await f.control('mode',{mode:'automatic'});const a=await f.join('А'),b=await f.join('Б');await f.control('auto/start');
 const initial=(await f.view()).current;await f.send(initial,a.token);
 await f.restart();const after=await f.view(a.token);assert.equal(after.current.instanceId,initial.instanceId);
 assert.equal(after.you.submitted,true);assert.equal(after.paused,false);
 await f.send(initial,b.token,{skip:true});assert.equal((await f.view(a.token)).you.score,100);
});

test('a set with only oral questions finishes without scoring or inventing a question',async t=>{
 const f=await fixture(t,{onlyOral:true});await f.control('mode',{mode:'automatic'});const p=await f.join('А');await f.control('auto/start');
 const done=await f.view(p.token);assert.equal(done.phase,'finished');assert.equal(done.current,null);
 assert.deepEqual(done.completed,[]);assert.deepEqual(done.auto.results,[]);assert.equal(done.you.score,0);
 assert.ok(done.rounds.every(r=>r.status==='finished'));
 assert.ok(!(await f.join('Поздний')).token);
});

test('a late join recovers an abandoned question without being allowed to answer it',async t=>{
 const f=await fixture(t,{presenceMs:250});
 await f.control('mode',{mode:'automatic'});const old=await f.join('Ушедший');await f.control('auto/start');
 const initial=(await f.view()).current;
 await new Promise(r=>setTimeout(r,350));
 assert.equal((await f.view()).phase,'question','an empty room stays on the current question');
 const late=await f.join('Новый');
 assert.equal((await f.send(initial,late.token)).status,409);
 const reveal=await f.until(s=>s.phase==='reveal',late.token);
 assert.equal(reveal.current.id,initial.id);assert.equal(reveal.current.answerCount,0);
 assert.ok(reveal.players.every(p=>p.score===0));
 const next=await f.until(s=>s.current?.id==='b100',late.token);assert.equal(next.you.eligible,true);
 assert.equal((await f.send(initial,old.token)).status,409);
});

test('answer-only video is hidden until reveal and waits for TV completion beyond text reveal time',async t=>{
 const f=await fixture(t,{answerVideo:true});await f.control('mode',{mode:'automatic'});const p=await f.join('А');await f.control('auto/start');
 const initial=(await f.view()).current;assert.equal(initial.video,undefined);assert.equal(initial.revealVideo,undefined);
 await f.send(initial,p.token);const reveal=await f.view();assert.equal(reveal.current.revealVideo,'/media/answer.mp4');
 const report=(status,position,instanceId=initial.instanceId)=>f.request('/api/tv/status',{revealPlayback:{gameId:reveal.gameId,instanceId,status,position}});
 await report('playing',0);await new Promise(r=>setTimeout(r,240));assert.equal((await f.view()).phase,'reveal');
 await report('ended',20,'old-attempt');await report('playing',4);assert.equal((await f.view()).current.id,initial.id);
 await report('ended',8);assert.equal((await f.until(s=>s.phase==='question')).current.id,'b100');
 assert.equal((await f.view(p.token)).you.score,100);
});
test('answer video with no usable TV is bounded and advances; ordinary questions stay on standard timing',async t=>{
 const f=await fixture(t,{answerVideo:true});await f.control('mode',{mode:'automatic'});const p=await f.join('А');await f.control('auto/start');
 const initial=(await f.view()).current;await f.send(initial,p.token);
 const reveal=await f.view();await new Promise(r=>setTimeout(r,240));assert.equal((await f.view()).phase,'reveal');
 const next=await f.until(s=>s.current?.id==='b100');assert.equal(next.phase,'question');
 assert.equal((await f.send(next.current,p.token)).status,200);
 const normal=await f.view();assert.equal(normal.current.revealVideo,undefined);assert.ok(normal.auto.nextAt-normal.serverTime<=160);
});

test('stale or stalled playback reports cannot indefinitely hold a revealed answer',async t=>{
 const f=await fixture(t,{answerVideo:true});await f.control('mode',{mode:'automatic'});const p=await f.join('А');await f.control('auto/start');
 const initial=(await f.view()).current;await f.send(initial,p.token);
 const reveal=await f.view();const report=(position,gameId=reveal.gameId)=>f.request('/api/tv/status',{revealPlayback:{gameId,instanceId:initial.instanceId,status:'playing',position}});
 await report(2);const baseline=(await f.view()).auto.nextAt;await new Promise(r=>setTimeout(r,200));
 await report(2);await report(4,'old-game');await report(-1);assert.equal((await f.view()).auto.nextAt,baseline);
 await report(3);assert.ok((await f.view()).auto.nextAt>baseline);
 assert.equal((await f.until(s=>s.current?.id==='b100')).phase,'question');
});
