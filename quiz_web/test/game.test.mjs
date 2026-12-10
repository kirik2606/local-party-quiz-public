import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import { createQuizServer } from '../server.mjs';

// These tests catch lost identities, early cell removal, duplicate scoring,
// late answers and disclosure of answers to players. All requests hit real HTTP.
async function fixture(t, durationMs = 45000) {
  const dir = mkdtempSync(join(tmpdir(), 'local-quiz-'));
  const quizFile = join(dir, 'quiz.json');
  const publicDir = join(dir, 'public'); mkdirSync(publicDir);
  writeFileSync(join(publicDir, 'clip.wav'), Buffer.from('0123456789'));
  writeFileSync(quizFile, JSON.stringify({id:'fixture', title:'Тест', topics:[{id:'one',title:'Тема'}], questions:[
    {id:'q1',topicId:'one',price:100,prompt:'Первый?',options:[{id:'a',label:'Да'},{id:'b',label:'Нет'}],correctOptionId:'a',answer:'Да'},
    {id:'q2',topicId:'one',price:500,prompt:'Второй?',options:[{id:'a',label:'Нет'},{id:'b',label:'Да'}],correctOptionId:'b',answer:'Да'}
  ]}));
  let server, base;
  const start = async () => {
    server = createQuizServer({dataDir:join(dir,'data'),quizFile,publicDir,hostPin:'246810',durationMs});
    server.listen(0,'127.0.0.1'); await once(server,'listening');
    base='http://127.0.0.1:'+server.address().port;
  };
  const stop = async () => { const done=once(server,'close'); server.close(); server.closeAllConnections(); await done; };
  await start();
  t.after(async()=>{await stop();rmSync(dir,{recursive:true,force:true});});
  const request = async (path, body, token, role='host') => {
    const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...(token?{['x-'+role+'-token']:token}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:response.status, data:await response.json(),headers:response.headers};
  };
  const login=await request('/api/host/login',{pin:'246810'});
  assert.equal(login.status,200,'host must be able to sign in');
  const host=login.data.token;
  return {request, action:(action,extra={})=>request('/api/host/action',{action,...extra},host),
    join:name=>request('/api/join',{name}), state:token=>request('/api/state',undefined,token,'player'),host,
    restart:async()=>{await stop();await start();},url:()=>base};
}

test('rejoining and server restart preserve one player, submitted answer and score',async t=>{
  const f=await fixture(t);const p=(await f.join('Команда А')).data;
  await f.action('open',{questionId:'q1'});
  assert.equal((await f.request('/api/answer',{questionId:'q1',optionId:'a'},p.token,'player')).status,200);
  const rejoin=await f.request('/api/join',{name:'Команда А',token:p.token});
  assert.equal(rejoin.data.player.id,p.player.id);
  assert.equal((await f.state(p.token)).data.you.submission,'a');
  await f.restart();
  assert.equal((await f.state(p.token)).data.you.submission,'a');
  await f.action('reveal');
  const state=(await f.state(p.token)).data;
  assert.equal(state.players.length,1);assert.equal(state.you.score,100);
});
test('cells disappear only after reveal and arbitrary order is remembered',async t=>{
  const f=await fixture(t);await f.action('open',{questionId:'q2'});
  assert.deepEqual((await f.state()).data.completed,[]);
  await f.action('board');assert.deepEqual((await f.state()).data.completed,[]);
  await f.action('open',{questionId:'q2'});await f.action('reveal');await f.action('board');
  await f.action('open',{questionId:'q1'});
  assert.deepEqual((await f.state()).data.completed,['q2']);
  await f.action('reveal');await f.action('board');
  assert.deepEqual((await f.state()).data.completed,['q2','q1']);
  assert.equal((await f.action('open',{questionId:'q2'})).status,409);
});
test('duplicate answer retries and duplicate reveal never award points twice',async t=>{
  const f=await fixture(t);const p=(await f.join('Один')).data;
  await f.action('open',{questionId:'q1'});
  const answer=()=>f.request('/api/answer',{questionId:'q1',optionId:'a'},p.token,'player');
  assert.equal((await answer()).status,200);assert.equal((await answer()).status,200);
  assert.equal((await f.request('/api/answer',{questionId:'q1',optionId:'b'},p.token,'player')).status,409);
  await f.action('reveal');await f.action('reveal');
  assert.equal((await f.state(p.token)).data.you.score,100);
});
test('server deadline rejects late answers even without an open display',async t=>{
  const f=await fixture(t,30);const p=(await f.join('Поздний')).data;
  await f.action('open',{questionId:'q1'});await new Promise(r=>setTimeout(r,60));
  assert.equal((await f.request('/api/answer',{questionId:'q1',optionId:'a'},p.token,'player')).status,409);
  assert.equal((await f.state()).data.phase,'locked');
});
test('players cannot read correct answers or operate the host panel',async t=>{
  const f=await fixture(t);const p=(await f.join('Игрок')).data;
  assert.equal((await f.request('/api/host/action',{action:'open',questionId:'q1'},p.token)).status,403);
  await f.action('open',{questionId:'q1'});
  const current=(await f.state(p.token)).data.current;
  assert.equal(current.answer,undefined);assert.equal(current.correctOptionId,undefined);
  assert.equal((await f.request('/api/host/login',{pin:'wrong'})).status,403);
  await f.action('reveal');assert.equal((await f.state(p.token)).data.current.correctOptionId,'a');
});
test('simultaneous players score independently and reset keeps identities',async t=>{
  const f=await fixture(t);const a=(await f.join('А')).data,b=(await f.join('Б')).data;
  await f.action('open',{questionId:'q2'});
  await Promise.all([f.request('/api/answer',{questionId:'q2',optionId:'b'},a.token,'player'),f.request('/api/answer',{questionId:'q2',optionId:'a'},b.token,'player')]);
  await f.action('reveal');
  assert.equal((await f.state(a.token)).data.you.score,500);assert.equal((await f.state(b.token)).data.you.score,0);
  await f.action('reset');
  const state=(await f.state(a.token)).data;
  assert.equal(state.you.id,a.player.id);assert.equal(state.you.score,0);assert.deepEqual(state.completed,[]);
});
test('media support seeking and do not expose files outside public directory',async t=>{
  const f=await fixture(t);
  const r=await fetch(f.url()+'/clip.wav',{headers:{range:'bytes=2-5'}});
  assert.equal(r.status,206);assert.equal(await r.text(),'2345');
  assert.equal((await fetch(f.url()+'/%2e%2e%2fquiz.json')).status,404);
});
test('cookie fallback recovers the same participant when localStorage token is absent',async t=>{
  const f=await fixture(t);const first=await f.join('Возвращаюсь');
  const cookie=first.headers.get('set-cookie').split(';')[0];
  const r=await fetch(f.url()+'/api/join',{method:'POST',headers:{'content-type':'application/json',cookie},body:'{}'});
  assert.equal(r.status,200);assert.equal((await r.json()).player.id,first.data.player.id);
  assert.equal((await f.state()).data.players.length,1);
});
test('LAN discovery command exits without accidentally starting a server',()=>{
  const output=execFileSync(process.execPath,[fileURLToPath(new URL('../tools/print_lan.mjs',import.meta.url))],{timeout:3000,encoding:'utf8'});
  assert.match(output.trim(),/^\d{1,3}(\.\d{1,3}){3}$/);
});
