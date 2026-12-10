import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {createQuizServer,validateQuiz} from '../server.mjs';
import {draftFromQuiz,createEditor} from '../tools/editor.mjs';
const file=new URL('../quizzes/blank/quiz.json',import.meta.url),blank=JSON.parse(readFileSync(file,'utf8'));
test('clean template is empty, supports editable matrix, rejects incomplete publish',t=>{
 const dir=mkdtempSync(join(tmpdir(),'blank-quiz-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 validateQuiz(blank);assert.equal(blank.questions.length,0);assert.throws(()=>validateQuiz({...blank,emptyTemplate:false}));
 const d=draftFromQuiz(blank);assert.equal(d.rounds.length,1);assert.equal(d.rounds[0].topics.length,5);assert.deepEqual(d.rounds[0].prices,[100,200,300,400,500]);assert.ok(d.rounds[0].topics.every(x=>x.questions.every(q=>q===null)));
 const ed=createEditor({dataDir:dir,publicDir:fileURLToPath(new URL('../public/',import.meta.url)),initialQuiz:blank,fail:msg=>{throw Error(msg);}});assert.throws(()=>ed.compile(d),/заполните вопрос/);
});
test('empty game cannot start rounds; editor publishes a complete replacement',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'blank-server-'));let server;const start=async editorMode=>{server=createQuizServer({dataDir:dir,editorMode});server.listen(0,'127.0.0.1');await once(server,'listening');return 'http://127.0.0.1:'+server.address().port;};
 const stop=async()=>{if(server){const s=server;server=null;const closed=once(s,'close');s.close();s.closeAllConnections();await closed;}};t.after(async()=>{await stop();rmSync(dir,{recursive:true,force:true});});
 let base=await start(false);let state=await(await fetch(base+'/api/state')).json();assert.equal(state.quiz.emptyTemplate,true);assert.equal(state.questions.length,0);assert.equal((await(await fetch(base+'/api/info')).json()).gameReady,false);
 const post=(path,b,headers={})=>fetch(base+path,{method:'POST',headers:{origin:base,'content-type':'application/json',...headers},body:JSON.stringify(b)});
 const host=await(await post('/api/host/claim',{pairingCode:state.host.pairingCode})).json();assert.equal((await post('/api/host/action',{action:'startRound',roundId:'round-1'},{'x-host-token':host.token})).status,409);
 await stop();base=await start(true);const {draft}=await(await fetch(base+'/api/editor/draft')).json();draft.rounds[0].topics=draft.rounds[0].topics.slice(0,1);draft.rounds[0].prices=[100];draft.rounds[0].topics[0].questions=[{id:'q',prompt:'Сколько будет 2 + 2?',answer:'4',answerType:'text',seconds:60}];assert.equal((await post('/api/editor/save',{draft})).status,200);assert.equal((await post('/api/editor/publish',{})).status,200);await stop();base=await start(false);state=await(await fetch(base+'/api/state')).json();assert.equal(state.quiz.emptyTemplate,false);assert.equal(state.questions.length,1);assert.equal((await(await fetch(base+'/api/info')).json()).gameReady,true);
});
