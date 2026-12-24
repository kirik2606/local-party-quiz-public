import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createQuizServer} from '../server.mjs';

// Short concurrency regression, not a throughput/capacity benchmark. It catches
// duplicate participants/scores, dropped broadcasts and damaged persisted state.
test('50 simultaneous participants retain identities and scores across 400 answer retries, 200 rejoins and SSE', {timeout:20000},async t=>{
  const started=Date.now(),root=mkdtempSync(join(tmpdir(),'quiz-concurrency-'));
  const quizFile=join(root,'quiz.json'),publicDir=join(root,'public'),dataDir=join(root,'data');
  mkdirSync(publicDir);
  writeFileSync(quizFile,JSON.stringify({id:'stress',version:2,title:'Concurrent fixture',
    rounds:[{id:'r',title:'Round'}],topics:[{id:'t',title:'Topic',roundId:'r'}],
    questions:[100,200,300,400].map((price,i)=>({id:'q'+i,topicId:'t',price,prompt:'Question '+i,answerType:'choice',answer:'Yes',correctOptionId:'yes',options:[{id:'no',label:'No'},{id:'yes',label:'Yes'}]}))}));
  const server=createQuizServer({quizFile,dataDir,publicDir,heartbeatTimeoutMs:10000,durationMs:20000});
  let heartbeatTimer,readTimer,heartbeatError,readError,samples=0,requests=0;
  const streams=[];
  t.after(async()=>{
    clearInterval(heartbeatTimer);clearInterval(readTimer);
    for(const stream of streams)stream.abort.abort();
    const closing=once(server,'close');server.close();server.closeAllConnections();await closing;
    await Promise.allSettled(streams.map(s=>s.done));rmSync(root,{recursive:true,force:true});
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  async function request(path,body,token,role='host',expected=200){
    requests++;
    const res=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...(token?{['x-'+role+'-token']:token}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    const data=await res.json();assert.equal(res.status,expected,JSON.stringify({path,data}));return data;
  }
  const initial=await request('/api/state');
  const host=(await request('/api/host/claim',{pairingCode:initial.host.pairingCode})).token;
  heartbeatTimer=setInterval(()=>request('/api/host/heartbeat',{},host).catch(e=>heartbeatError=e),500);
  readTimer=setInterval(()=>{try{JSON.parse(readFileSync(join(dataDir,'state.json'),'utf8'));samples++;}catch(e){readError=e}},10);
  for(let i=0;i<3;i++){
    const abort=new AbortController(),revisions=[];
    const res=await fetch(base+'/api/events',{signal:abort.signal});assert.equal(res.status,200);
    const reader=res.body.getReader(),decoder=new TextDecoder();let buffer='';
    const done=(async()=>{try{for(;;){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});let newline;while((newline=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,newline);buffer=buffer.slice(newline+1);if(/^data: \d+$/.test(line))revisions.push(Number(line.slice(6)));}}}catch(e){if(!abort.signal.aborted)throw e}})();
    streams.push({abort,revisions,done});
  }
  const participants=await Promise.all(Array.from({length:50},(_,i)=>request('/api/join',{name:'Participant '+i})));
  assert.equal(new Set(participants.map(p=>p.player.id)).size,50);
  await request('/api/host/action',{action:'startRound',roundId:'r'},host);
  for(let qi=0;qi<4;qi++){
    await request('/api/host/action',{action:'open',questionId:'q'+qi},host);
    const view=await request('/api/state'),attemptId=view.current.instanceId;
    // Duplicate requests race one another, rather than waiting for the first ACK.
    await Promise.all(participants.flatMap((p,index)=>{
      const body={questionId:'q'+qi,attemptId,optionId:(index+qi)%2===0?'yes':'no'};
      return [request('/api/answer',body,p.token,'player'),request('/api/answer',body,p.token,'player')];
    }));
    await Promise.all(participants.map(async p=>{
      const rejoined=await request('/api/join',{token:p.token,name:p.player.name});
      assert.equal(rejoined.player.id,p.player.id);
    }));
    const answered=await request('/api/state');assert.equal(answered.current.answerCount,50);assert.equal(answered.players.length,50);
    await Promise.all([request('/api/host/action',{action:'reveal'},host),request('/api/host/action',{action:'reveal'},host)]);
    await request('/api/host/action',{action:'board'},host);
    const persisted=JSON.parse(readFileSync(join(dataDir,'state.json'),'utf8'));
    assert.equal(persisted.players.length,50);assert.equal(persisted.completed.length,qi+1);
  }
  const final=await request('/api/state');assert.equal(final.phase,'finished');assert.equal(final.completed.length,4);assert.equal(final.paused,false);
  for(const [index,p] of participants.entries()){
    const score=final.players.find(x=>x.id===p.player.id).score;
    assert.equal(score,index%2===0?400:600,'correct prices sum once per participant');
  }
  const deadline=Date.now()+2000;
  while(streams.some(s=>s.revisions.at(-1)!==final.revision)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
  for(const stream of streams){
    assert.equal(stream.revisions.at(-1),final.revision,'each display receives the final broadcast');
    assert.ok(stream.revisions.length>=200,'stream observes mutations rather than only the initial snapshot');
    for(let i=1;i<stream.revisions.length;i++)assert.ok(stream.revisions[i]>stream.revisions[i-1],'broadcast revision never moves backwards or repeats');
  }
  assert.equal(heartbeatError,undefined);assert.equal(readError,undefined);assert.ok(samples>0);
  const persisted=JSON.parse(readFileSync(join(dataDir,'state.json'),'utf8'));
  for(const [index,p] of participants.entries())assert.equal(persisted.players.find(x=>x.id===p.player.id).score,index%2===0?400:600);
  t.diagnostic(`${requests} HTTP requests; 50 participants; 400 answer requests; 200 rejoins; 3 SSE displays; ${samples} valid on-disk samples; ${Date.now()-started} ms.`);
});
