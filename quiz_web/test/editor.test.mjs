import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,truncateSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {gunzipSync} from 'node:zlib';
import {Script,runInNewContext} from 'node:vm';
import {Readable} from 'node:stream';
import {createQuizServer} from '../server.mjs';
import {createEditor,draftFromQuiz,questionExport,ARCHIVE_LIMIT,MEDIA_LIMITS} from '../tools/editor.mjs';

const initial={id:'editor-fixture',version:2,title:'Исходный квиз',rounds:[{id:'r1',title:'Раунд'}],topics:[{id:'t1',title:'Тема',roundId:'r1'}],questions:[{id:'q1',topicId:'t1',price:100,prompt:'Кто?',answer:'Лиса',answerType:'text',seconds:60,questionImage:'/media/p.png',revealImage:'/media/a.png',audio:{'1':'/media/1.wav','3':'/media/3.wav','10':'/media/10.wav'}}],backgroundMusic:{src:'/media/bg.wav',volume:.1},theme:{id:'new-year',stylesheet:'/themes/new-year.css'}};
// Real signatures with small deterministic test payloads.
function media(name){
 if(name.endsWith('.png'))return Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
 const b=Buffer.alloc(46);b.write('RIFF',0);b.writeUInt32LE(38,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(2,40);b.writeInt16LE(parseInt(name)||0,44);return b;
}
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'quiz-editor-')),publicDir=join(dir,'public'),dataDir=join(dir,'data'),quizFile=join(dir,'quiz.json');
 mkdirSync(join(publicDir,'media'),{recursive:true});for(const name of ['p.png','a.png','1.wav','3.wav','10.wav','bg.wav'])writeFileSync(join(publicDir,'media',name),media(name));
 writeFileSync(quizFile,JSON.stringify(initial));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const make=(data=dataDir,pub=publicDir)=>createEditor({dataDir:data,publicDir:pub,initialQuiz:initial,fail:(message,status)=>{const e=new Error(message);e.status=status;throw e;}});
 return {dir,publicDir,dataDir,quizFile,make};
}
test('draft accepts partial matrices and persists across editor instances; publish validates completeness and column limits',t=>{
 const f=setup(t),ed=f.make(),d=ed.get();
 d.rounds[0].prices=[100,500];d.rounds[0].topics[0].questions.push(null);
 ed.save(d);assert.equal(f.make().get().rounds[0].topics[0].questions[1],null);
 assert.throws(()=>ed.compile(d),/заполните вопрос/);
 d.rounds[0].topics[0].questions[1]={id:'q2',answerType:'choice',prompt:'Вариант?',options:[{id:'a',label:'Да'},{id:'b',label:'Нет'}],correctOptionId:'a'};
 const q=ed.compile(d);assert.deepEqual(q.rounds[0].prices,[100,500]);assert.equal(q.questions[1].answer,'Да');
 d.rounds[0].prices[1]=100;assert.throws(()=>ed.compile(d),/уникальные баллы/);
 assert.throws(()=>ed.save({...d,rounds:Array(16).fill(d.rounds[0])}),/1 до 15/);
 assert.throws(()=>ed.save({...d,rounds:[{...d.rounds[0],prices:Array(11).fill(100)}]}),/1 до 10/);
 assert.throws(()=>ed.save({...d,rounds:[{...d.rounds[0],topics:Array(6).fill(d.rounds[0].topics[0])}]}),/1 до 5/);
});
test('archive carries all original question media, excludes appearance and imports into a separate data directory',t=>{
 const f=setup(t),ed=f.make(),d=ed.get(),archive=ed.exportBundle(d),bundle=JSON.parse(gunzipSync(archive));
 assert.equal(bundle.draft.appearance,undefined);
 assert.equal(bundle.files['/media/bg.wav'],undefined);
 assert.deepEqual(Object.keys(bundle.files).sort(),['/media/1.wav','/media/10.wav','/media/3.wav','/media/a.png','/media/p.png']);
 const otherPublic=join(f.dir,'other-public');mkdirSync(otherPublic);const other=f.make(join(f.dir,'other-data'),otherPublic);
 const imported=other.importBundle(archive),q=imported.rounds[0].topics[0].questions[0];
 assert.deepEqual(Object.keys(q.audio),['1','3','10']);
 for(const src of [q.questionImage,q.revealImage,...Object.values(q.audio)])assert.match(src,/^\/editor-media\/[a-f0-9]{64}\./);
 assert.deepEqual(readFileSync(other.mediaFile(q.audio['3'].slice(14))),media('3.wav'));
 assert.equal(imported.appearance.backgroundMusic.src,initial.backgroundMusic.src);
 assert.deepEqual(questionExport(imported).rounds[0].prices,[100]);
 assert.throws(()=>ed.importBundle(Buffer.from('not a bundle')),/прочитать архив/);
});
test('editor and LAN game modes are exclusive; prepared quiz and palette persist, session reset keeps content',async t=>{
 const f=setup(t);let server,base;
 const stop=async()=>{if(!server)return;const closed=once(server,'close');server.close();server.closeAllConnections();await closed;server=null;};
 const start=async editorMode=>{server=createQuizServer({...f,editorMode,launcherToken:'local-secret'});server.listen(0,'127.0.0.1');await once(server,'listening');base='http://127.0.0.1:'+server.address().port;};
 t.after(stop);
 const req=async(path,data,headers={})=>{const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'content-type':'application/json',origin:base}),...headers},body:data===undefined?undefined:JSON.stringify(data)});return {status:r.status,data:await r.json()}};
 const admin={'x-launcher-token':'local-secret'};
 await start(true);
 assert.equal((await req('/api/state')).status,409);
 assert.equal((await req('/api/info')).data.editorMode,true);
 const d=(await req('/api/editor/draft')).data.draft;d.title='Новая игра';d.appearance.theme={id:'halloween'};d.appearance.backgroundMusic=null;
 assert.equal((await req('/api/editor/save',{draft:d})).status,200);
 assert.equal((await req('/api/editor/publish',{})).status,200);
 assert.equal((await req('/api/launcher/reset',{},admin)).status,200);
 await stop();await start(false);
 assert.equal((await req('/api/editor/draft')).status,409);
 assert.equal((await req('/api/editor/save',{draft:d})).status,409);
 let v=(await req('/api/state')).data;assert.equal(v.quiz.title,'Новая игра');assert.equal(v.quiz.theme.id,'halloween');assert.equal(v.quiz.backgroundMusic,null);
 const host=(await req('/api/host/claim',{pairingCode:v.host.pairingCode})).data.token;
 const p=(await req('/api/join',{name:'Команда'})).data;
 const h={'x-host-token':host},player={'x-player-token':p.token};
 assert.equal((await req('/api/host/action',{action:'startRound',roundId:'r1'},h)).status,200);
 assert.equal((await req('/api/host/action',{action:'open',questionId:'q1'},h)).status,200);
 v=(await req('/api/state',undefined,player)).data;assert.deepEqual(Object.keys(v.current.audio),['1','3','10']);assert.equal(v.current.answer,undefined);assert.equal(v.current.image,'/media/p.png');
 assert.equal((await req('/api/launcher/status')).status,403);
 const status=(await req('/api/launcher/status',undefined,admin)).data;assert.equal(status.players.length,1);assert.equal(status.players[0].online,true);assert.equal(status.question.prompt,'Кто?');
 assert.equal((await req('/api/launcher/reset',{},admin)).status,200);v=(await req('/api/state')).data;assert.equal(v.players.length,0);assert.equal(v.quiz.title,'Новая игра');
 await stop();await start(true);assert.equal((await req('/api/editor/draft')).data.draft.title,'Новая игра');
});
test('editor browser script parses',()=>{new Script(readFileSync(new URL('../public/editor.js',import.meta.url),'utf8'));});

test('v2 packages round-trip in small streaming chunks, detect corruption and truncation without replacing the draft',async t=>{
 const f=setup(t),ed=f.make(),plan=ed.archivePlan(ed.get()),parts=[];
 for await(const part of plan.stream())parts.push(part);
 const bytes=Buffer.concat(parts);assert.equal(bytes.length,plan.length);assert.equal(bytes.subarray(0,8).toString(),'LPQUIZ2\n');
 const manifest=JSON.parse(bytes.subarray(12,12+bytes.readUInt32LE(8)));
 assert.equal(manifest.draft.appearance,undefined);assert.equal(manifest.files.length,5);assert.ok(!manifest.files.some(x=>x.src.endsWith('bg.wav')));
 const other=f.make(join(f.dir,'other-v2'),f.publicDir);
 const stream=async function*(b){for(let i=0;i<b.length;i+=7)yield b.subarray(i,i+7);};
 const imported=await other.importArchive(stream(bytes)),q=imported.rounds[0].topics[0].questions[0];
 assert.deepEqual(Object.keys(q.audio),['1','3','10']);
 assert.deepEqual(readFileSync(other.mediaFile(q.audio['3'].slice(14))),media('3.wav'));
 const before=JSON.stringify(other.get()),bad=Buffer.from(bytes);bad[bad.length-1]^=1;
 await assert.rejects(other.importArchive(stream(bad)),/Повреждён файл/);
 await assert.rejects(other.importArchive(stream(bytes.subarray(0,-1))),/Архив обрезан/);
 await assert.rejects(other.importArchive(stream(Buffer.concat([bytes,Buffer.from([1])]))),/Лишние данные/);
 assert.equal(JSON.stringify(other.get()),before);
 const legacy=await other.importArchive(stream(ed.exportBundle(ed.get())));
 assert.deepEqual(Object.keys(legacy.rounds[0].topics[0].questions[0].audio),['1','3','10']);
});
test('one GiB archive plan permits more than the old limit and rejects an over-limit manifest before reading media',t=>{
 const f=setup(t),ed=f.make(),d=ed.get(),q=d.rounds[0].topics[0].questions[0];
 assert.equal(ARCHIVE_LIMIT,1073741824);
 d.rounds[0].prices=[100,200,300,400,500];const questions=d.rounds[0].topics[0].questions;
 for(let i=0;i<5;i++){const src='/media/movie'+i+'.mp4',file=join(f.publicDir,src.slice(1));writeFileSync(file,Buffer.from('0000ftypisom'));truncateSync(file,200*1024**2);questions[i]={...q,id:'large-'+i,video:src};}
 const plan=ed.archivePlan(d);assert.ok(plan.length>1000*1024**2&&plan.length<ARCHIVE_LIMIT);
 truncateSync(join(f.publicDir,'media/movie0.mp4'),250*1024**2);
 assert.throws(()=>ed.archivePlan(d),/Архив превышает 1 ГБ/);
 truncateSync(join(f.publicDir,'media/movie0.mp4'),MEDIA_LIMITS.video+1);
 assert.throws(()=>ed.archivePlan(d),/Файл превышает/);
});
test('media uploads validate both expected category and actual signature',async t=>{
 const f=setup(t),ed=f.make(),src=await ed.uploadStream('clip.wav',Readable.from([media('3.wav')]),'audio');
 assert.match(src,/\.wav$/);assert.deepEqual(readFileSync(ed.mediaFile(src.slice(14))),media('3.wav'));
 await assert.rejects(ed.uploadStream('clip.wav',Readable.from([media('3.wav')]),'image'),/Неподдерживаемый формат/);
 await assert.rejects(ed.uploadStream('fake.png',Readable.from([Buffer.from('not a picture')]),'image'),/Содержимое файла/);
 await assert.rejects(ed.uploadStream('script.svg',Readable.from([Buffer.from('<svg/>')]),'image'),/Неподдерживаемый формат/);
 const png=await ed.uploadStream('real.png',Readable.from([media('p.png')]),'image');assert.match(png,/\.png$/);
});
test('archive HTTP endpoints stream package and retain legacy import compatibility',async t=>{
 const f=setup(t),server=createQuizServer({...f,editorMode:true,launcherToken:'local-secret'});server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{const closed=once(server,'close');server.close();server.closeAllConnections();await closed;});
 const base='http://127.0.0.1:'+server.address().port;
 const info=await (await fetch(base+'/api/editor/archive-info')).json();assert.equal(info.limit,ARCHIVE_LIMIT);
 const response=await fetch(base+'/api/editor/export');assert.equal(response.status,200);assert.equal(response.headers.get('content-disposition'),'attachment; filename="game.quiz"');
 const bytes=Buffer.from(await response.arrayBuffer());assert.equal(bytes.length,info.bytes);assert.equal(Number(response.headers.get('content-length')),info.bytes);
 const post=(path,body)=>fetch(base+path,{method:'POST',headers:{origin:base,'content-type':'application/octet-stream'},body});
 const imported=await post('/api/editor/import',bytes);assert.equal(imported.status,200);assert.equal((await imported.json()).draft.title,initial.title);
 const uploaded=await post('/api/editor/upload?kind=audio&name=clip.wav',media('1.wav'));assert.equal(uploaded.status,200);
 const invalid=await post('/api/editor/upload?kind=image&name=clip.wav',media('1.wav'));assert.equal(invalid.status,400);
});
test('image optimization bounds preserve aspect ratio and never enlarge',()=>{
 const source=readFileSync(new URL('../public/editor.js',import.meta.url),'utf8'),code=source.slice(source.indexOf('function imageSize('),source.indexOf('async function optimizeImage('));
 const result=runInNewContext(code+'; [imageSize(6000,4000),imageSize(4000,6000),imageSize(3840,2160),imageSize(800,600)]');
 assert.deepEqual(JSON.parse(JSON.stringify(result)),[{width:2160,height:1440},{width:1440,height:2160},{width:2560,height:1440},{width:800,height:600}]);
});
