import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {request as httpRequest} from 'node:http';
import {createQuizServer,lanAddresses} from '../server.mjs';

async function fixture(t,launcherToken='launcher-test-secret'){
 const dir=mkdtempSync(join(tmpdir(),'quiz-launcher-')),quizFile=join(dir,'quiz.json'),publicDir=join(dir,'public'),dataDir=join(dir,'data');mkdirSync(publicDir);
 writeFileSync(join(publicDir,'keep.txt'),'keep media');
 writeFileSync(quizFile,JSON.stringify({id:'launcher-fixture',version:2,title:'Launcher',rounds:[{id:'r',title:'Раунд'}],topics:[{id:'t',title:'Тема',roundId:'r'}],questions:[
  {id:'q',topicId:'t',price:100,prompt:'Вопрос',options:[{id:'a',label:'Верно'},{id:'b',label:'Нет'}],correctOptionId:'a',answer:'Верно'},
  {id:'oral',topicId:'t',price:200,prompt:'Устно',answerType:'oral',answer:'Снег'}
 ]}));
 const server=createQuizServer({quizFile,dataDir,publicDir,launcherToken,durationMs:5000});server.listen(0,'0.0.0.0');await once(server,'listening');
 t.after(async()=>{const done=once(server,'close');server.close();server.closeAllConnections();await done;rmSync(dir,{recursive:true,force:true});});
 const port=server.address().port,base='http://127.0.0.1:'+port;
 async function req(path,body,headers={}){const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};}
 const state=async()=>(await req('/api/state')).data;
 const admin=action=>req('/api/launcher/'+action,{}, {'x-launcher-token':launcherToken});
 async function setup(){const s=await state(),claim=await req('/api/host/claim',{pairingCode:s.host.pairingCode});const host=claim.data.token;
  const action=(action,extra={})=>req('/api/host/action',{action,...extra},{'x-host-token':host});
  const player=(await req('/api/join',{name:'Команда'})).data;
  await action('startRound',{roundId:'r'});await action('open',{questionId:'q'});
  const q=(await state()).current;
  await req('/api/answer',{questionId:q.id,attemptId:q.instanceId,optionId:'a'},{'x-player-token':player.token});await action('reveal');await action('board');await action('open',{questionId:'oral'});
  return {host,player,action};
 }
 return {req,state,admin,setup,port,dataDir,publicDir,quizFile};
}
test('launcher routes are disabled without a secret and reject missing or incorrect secrets',async t=>{
 const disabled=await fixture(t,'');assert.equal((await disabled.req('/api/launcher/reset',{})).status,404);
 const enabled=await fixture(t);
 assert.equal((await enabled.req('/api/launcher/reset',{})).status,403);
 assert.equal((await enabled.req('/api/launcher/reset',{}, {'x-launcher-token':'wrong'})).status,403);
 assert.equal((await enabled.req('/api/launcher/reset',{}, {'x-launcher-token':'launcher-test-secreu'})).status,403);
 assert.equal((await enabled.admin('reset')).status,200);
});
test('launcher reset revokes identities and starts fresh without deleting quiz or media',async t=>{
 const f=await fixture(t),{host,player}=await f.setup(),before=await f.state();
 const pin=JSON.parse(readFileSync(join(f.dataDir,'config.json'),'utf8')).hostPin;
 assert.equal(before.players[0].score,100);assert.equal(before.current.id,'oral');
 const reset=await f.admin('reset');assert.equal(reset.status,200);
 const after=await f.state();assert.notEqual(after.gameId,before.gameId);assert.equal(after.phase,'rounds');assert.equal(after.paused,true);assert.equal(after.host.hasOwner,false);assert.equal(after.players.length,0);assert.deepEqual(after.completed,[]);assert.equal(after.current,null);assert.ok(after.rounds.every(r=>r.status==='pending'));
 assert.notEqual(after.host.pairingCode,before.host.pairingCode);assert.equal(reset.data.pairingCode,after.host.pairingCode);
 assert.equal((await f.req('/api/host/heartbeat',{}, {'x-host-token':host})).status,403);
 assert.equal((await f.req('/api/answer',{questionId:'oral'}, {'x-player-token':player.token})).status,403);
 assert.equal((await f.req('/api/host/claim',{pairingCode:before.host.pairingCode,token:host})).status,403);
 assert.equal(JSON.parse(readFileSync(join(f.dataDir,'config.json'),'utf8')).hostPin,pin);assert.ok(existsSync(f.quizFile));assert.equal(readFileSync(join(f.publicDir,'keep.txt'),'utf8'),'keep media');
 assert.equal((await f.req('/api/host/claim',{pairingCode:after.host.pairingCode})).status,200);
});
test('launcher replacement pauses immediately and preserves score and question until one new claim',async t=>{
 const f=await fixture(t),{host,action}=await f.setup(),before=await f.state();
 await new Promise(r=>setTimeout(r,110));assert.equal((await f.admin('replace')).status,200);
 const paused=await f.state();assert.equal(paused.gameId,before.gameId);assert.equal(paused.players[0].score,100);assert.equal(paused.current.instanceId,before.current.instanceId);assert.equal(paused.paused,true);assert.equal(paused.host.replacementArmed,true);
 assert.ok(paused.current.remainingMs<5000&&paused.current.remainingMs>4000,`remaining ${paused.current.remainingMs}`);
 await f.req('/api/host/heartbeat',{}, {'x-host-token':host});assert.equal((await f.state()).paused,true);assert.equal((await action('reveal')).status,409);
 const claims=await Promise.all([f.req('/api/host/claim',{pairingCode:paused.host.pairingCode}),f.req('/api/host/claim',{pairingCode:paused.host.pairingCode})]);assert.deepEqual(claims.map(c=>c.status).sort(),[200,409]);
 const resumed=await f.state();assert.equal(resumed.paused,false);assert.equal(resumed.players[0].score,100);assert.equal(resumed.current.instanceId,before.current.instanceId);assert.equal((await f.req('/api/host/heartbeat',{}, {'x-host-token':host})).status,403);
});
test('LAN clients cannot use launcher routes by spoofing the HTTP Host header',async t=>{
 const ip=lanAddresses()[0];if(!ip||ip.startsWith('127.'))return t.skip('No LAN IPv4 interface');
 const f=await fixture(t),before=await f.state();
 const response=await new Promise((resolve,reject)=>{
  const req=httpRequest({host:ip,port:f.port,path:'/api/launcher/reset',method:'POST',headers:{Host:'127.0.0.1:'+f.port,'x-launcher-token':'launcher-test-secret','content-type':'application/json'}},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(Buffer.concat(chunks).toString('utf8'))}));});req.on('error',reject);req.end('{}');
 });
 assert.equal(response.status,403);assert.equal((await f.state()).gameId,before.gameId);
});

test('PC appearance settings apply live, are launcher-only, and persist across reset and restart',async t=>{
 const f=await fixture(t),secret={'x-launcher-token':'launcher-test-secret'};
 const initial=await f.state();
 assert.deepEqual(initial.display.appearance,{theme:'default',snow:false});
 assert.equal((await f.req('/api/launcher/appearance',{theme:'winter',snow:true})).status,403);
 assert.equal((await f.req('/api/launcher/appearance',{theme:'/themes/untrusted.css',snow:true},secret)).status,400);
 assert.equal((await f.req('/api/launcher/appearance',{theme:'winter',snow:'true'},secret)).status,400);
 const ac=new AbortController(); t.after(()=>ac.abort());
 const events=await fetch('http://127.0.0.1:'+f.port+'/api/events',{signal:ac.signal});
 const reader=events.body.getReader(),decoded=new TextDecoder();
 assert.match(decoded.decode((await reader.read()).value),/data: /);
 assert.equal((await f.req('/api/launcher/appearance',{theme:'winter',snow:true},secret)).status,200);
 assert.match(decoded.decode((await reader.read()).value),/data: /);await reader.cancel();
 const updated=await f.state();
 assert.deepEqual(updated.display.appearance,{theme:'winter',snow:true});
 assert.equal(updated.gameId,initial.gameId);
 await f.admin('reset');
 assert.deepEqual((await f.state()).display.appearance,{theme:'winter',snow:true});
 const server=createQuizServer({quizFile:f.quizFile,dataDir:f.dataDir,publicDir:f.publicDir,launcherToken:'launcher-test-secret'});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const fresh=await fetch('http://127.0.0.1:'+server.address().port+'/api/state').then(r=>r.json());
  assert.deepEqual(fresh.display.appearance,{theme:'winter',snow:true});
 }finally{const closed=once(server,'close');server.close();server.closeAllConnections();await closed;}
});
