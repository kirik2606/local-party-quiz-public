// Real browser smoke on an isolated local game. The silent video is synthetic
// (9 seconds of black frames, no audio). It is never in the release.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,cpSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createQuizServer} from '../server.mjs';

const dir=mkdtempSync(join(tmpdir(),'quiz-reveal-browser-'));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,timeout=20000){
 const deadline=Date.now()+timeout;
 while(Date.now()<deadline){const result=await fn();if(result)return result;await sleep(100);}
 throw Error('Browser smoke timed out');
}
let server,chrome,ws;
try{
 const publicDir=join(dir,'public'),dataDir=join(dir,'data'),quizFile=join(dir,'quiz.json');
 cpSync(resolve(import.meta.dirname,'../public'),publicDir,{recursive:true});
 mkdirSync(join(publicDir,'media'),{recursive:true});
 writeFileSync(join(publicDir,'media','reveal-test.webm'),Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAOAEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggNq7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNEiYhAwZQAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WIvG4CBwRr3zucgQAitZyDdW5kiIEAhoVWX1ZQOYOBASPjg4QdzWUA4JCwgaC6gVqagQJVsIRVuYEBElTDZ0B/c3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2MS43LjEwM3Nz2mPAi2PFiLxuAgcEa987Z8ilRaOHRU5DT0RFUkSHmExhdmM2MS4xOS4xMDEgbGlidnB4LXZwOWfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDkuMDAwMDAwMDAwAB9DtnVBEeeBAKOmgQAAgIJJg0IACfAFlgA4JBwYQgAAMGAAAGc///9ZrxE7uM+GT4CjlYEB9ACGAECSnABJQAADIAAAWfmG4KOVgQPoAIYAQJKcAErAAAMgAABZ+Ybgo5WBBdwAhgBAkpwAScAAAyAAAFn5huCjlYEH0ACGAECSnABIoAADIAAAWfmG4KOVgQnEAIYAQJKcAEeAAAMgAABZ+Ybgo5WBC7gAhgBAkpwARuAAAyAAAFn5huCjlYENrACGAECSnABGQAADIAAAWfmG4KOVgQ+gAIYAQJKcAEXAAAMgAABZ+Ybgo5WBEZQAhgBAkpwARUAAAyAAAFn5huCjlYETiACGAMCSnABCgAADIAAAWfmG4B9DtnVApeeCFXyjlYEAAACGAECSnABE4AADIAAAWfmG4KOVgQH0AIYAQJKcAERgAAMgAABZ+Ybgo5WBA+gAhgBAkpwARAAAAyAAAFn5huCjlYEF3ACGAECSnABDoAADIAAAWfmG4KOVgQfQAIYAQJKcAENAAAMgAABZ+Ybgo5WBCcQAhgBAkpwAQwAAAyAAAFn5huCjlYELuACGAECSnABCwAADIAAAWfmG4BxTu2uRu4+zgQC3iveBAfGCAajwgQM=','base64'));
 writeFileSync(quizFile,JSON.stringify({id:'reveal-smoke',version:2,title:'Synthetic quiz',
  rounds:[{id:'r',title:'Round',prices:[100,200]}],topics:[{id:'t',title:'Topic',roundId:'r'}],
  questions:[{id:'q1',topicId:'t',price:100,prompt:'Question 1',answerType:'text',answer:'ok',revealVideo:'/media/reveal-test.webm'},
   {id:'q2',topicId:'t',price:200,prompt:'Question 2',answerType:'text',answer:'ok'}]}));
 server=createQuizServer({quizFile,publicDir,dataDir,launcherToken:'fixture'});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const request=async(path,body,headers={})=>{
  const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body)});
  assert.equal(r.status,200,path);return r.json();
 };
 const control=(name,body={})=>request('/api/launcher/'+name,body,{'x-launcher-token':'fixture'});
 await control('mode',{mode:'automatic'});const player=await request('/api/join',{name:'Synthetic'});
 const profile=join(dir,'chrome');
 chrome=spawn(process.env.CHROME_BIN||'google-chrome',['--headless','--no-sandbox','--disable-dev-shm-usage','--no-first-run','--no-default-browser-check','--autoplay-policy=no-user-gesture-required','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
 chrome.on('error',e=>console.error(e.message));
 const file=join(profile,'DevToolsActivePort');
 await until(()=>existsSync(file)||chrome.exitCode!==null);
 assert.ok(existsSync(file),'Chrome did not start');
 const port=Number(readFileSync(file,'utf8').split('\n')[0]);
 const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);
 await once(ws,'open');
 let id=0;const pending=new Map(),errors=[];
 ws.addEventListener('message',e=>{
  const msg=JSON.parse(e.data);
  if(msg.method==='Runtime.exceptionThrown')errors.push(msg.params.exceptionDetails.text);
  const p=pending.get(msg.id);if(p){pending.delete(msg.id);clearTimeout(p.timer);if(msg.error)p.reject(Error(msg.error.message));else p.resolve(msg.result);}
 });
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id,timer=setTimeout(()=>{pending.delete(n);reject(Error('CDP timeout: '+method));},5000);pending.set(n,{resolve,reject,timer});ws.send(JSON.stringify({id:n,method,params}));});
 const evaluate=async expression=>(await cdp('Runtime.evaluate',{expression,returnByValue:true})).result.value;
 await cdp('Runtime.enable');await cdp('Page.navigate',{url:base+'/tv'});
 await until(()=>evaluate("document.querySelector('.role-label')?.textContent==='Общий экран'"));
 await control('auto/start');
 await until(()=>evaluate("document.querySelector('.question-title')?.textContent==='Question 1'"));
 assert.equal(await evaluate("!!document.querySelector('#question-video')"),false);
 const initial=(await request('/api/state')).current;const start=Date.now();
 await request('/api/answer',{questionId:initial.id,attemptId:initial.instanceId,text:'ok'},{'x-player-token':player.token});
 await until(()=>evaluate("document.querySelector('#question-video')?.currentTime>7"));
 assert.equal((await request('/api/state')).phase,'reveal');
 await until(()=>evaluate("document.querySelector('.question-title')?.textContent==='Question 2'"));
 assert.ok(Date.now()-start>=9000,'reveal was cut short');
 assert.equal((await request('/api/state')).current.id,'q2');assert.deepEqual(errors,[]);
 console.log('PASS: real browser played full 9-second reveal video, then advanced; no early reveal.');
}finally{
 ws?.close();
 if(chrome&&chrome.exitCode===null){chrome.kill();await Promise.race([once(chrome,'exit'),sleep(3000)]);}
 if(server){const done=once(server,'close');server.close();server.closeAllConnections();await done;}
 rmSync(dir,{recursive:true,force:true});
}
