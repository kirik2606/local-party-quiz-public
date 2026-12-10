import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync,statSync,createReadStream,openSync,closeSync,writeSync,rmSync,mkdtempSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';

export const PALETTES={
 'new-year':{background:'#0b2724',accent:'#f4cb78',panel:'#153b31',line:'#365649',cream:'#fff2d9',muted:'#b4c9bc'},
 autumn:{background:'#302018',accent:'#ffc078',panel:'#503424',line:'#80563b',cream:'#fff1df',muted:'#d9baa0'},
 summer:{background:'#083b49',accent:'#f9dc79',panel:'#13576a',line:'#387d83',cream:'#f4fffb',muted:'#b4e1df'},
 spring:{background:'#253d30',accent:'#bfe79a',panel:'#38523e',line:'#688466',cream:'#f5ffe9',muted:'#c2d8be'},
 halloween:{background:'#20152f',accent:'#ffab61',panel:'#3b264a',line:'#6b467d',cream:'#fff2e8',muted:'#d2b9db'},
 custom:{background:'#152331',accent:'#91c7ed',panel:'#20364a',line:'#3d5369',cream:'#f4f8fc',muted:'#b4c1ce'}
};
// Binary package v2: magic, uint32 LE manifest length, JSON manifest,
// then each raw file followed by its SHA-256 digest. Compressed v1 stays readable.
export const ARCHIVE_LIMIT=1024**3;
const LEGACY_LIMIT=250*1024**2, MANIFEST_LIMIT=64*1024**2;
const MAGIC=Buffer.from('LPQUIZ2\n','ascii');
export const MEDIA_LIMITS={image:16*1024**2,audio:64*1024**2,video:256*1024**2};
const hex=/^#[0-9a-f]{6}$/i;
const clone=x=>JSON.parse(JSON.stringify(x));
const id=()=>randomUUID();
const extensions={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.gif':'image/gif','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.m4a':'audio/mp4','.mp4':'video/mp4','.webm':'video/webm'};
const mediaKind=ext=>extensions[ext]?.split('/')[0];
function validSignature(ext,b){
 const ascii=(start,end)=>b.toString('ascii',start,end);
 switch(ext){
  case '.jpg':case '.jpeg':return b.length>=4&&b[0]===255&&b[1]===216&&b[2]===255;
  case '.png':return b.length>=24&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&ascii(12,16)==='IHDR';
  case '.webp':return b.length>=16&&ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP';
  case '.gif':return b.length>=13&&['GIF87a','GIF89a'].includes(ascii(0,6));
  case '.wav':return b.length>=12&&ascii(0,4)==='RIFF'&&ascii(8,12)==='WAVE';
  case '.mp3':return b.length>=4&&(ascii(0,3)==='ID3'||b[0]===255&&(b[1]&224)===224);
  case '.ogg':return b.length>=27&&ascii(0,4)==='OggS';
  case '.m4a':case '.mp4':return b.length>=12&&ascii(4,8)==='ftyp';
  case '.webm':return b.length>=4&&b.subarray(0,4).equals(Buffer.from([26,69,223,163]));
  default:return false;
 }
}
const assetName=/^[a-f0-9]{64}\.(jpg|jpeg|png|webp|gif|mp3|wav|ogg|m4a|mp4|webm)$/;
const obj=x=>x&&typeof x==='object'&&!Array.isArray(x);
const string=(x,n=10000)=>typeof x==='string'?x.slice(0,n):'';
const questionKeys=['prompt','answer','detail','answerType','kind','seconds','acceptedAnswers','options','correctOptionId','questionImage','revealImage','video','questionVideo','revealVideo','audio','audioLabel','sourceQuestionId','sources'];
export function draftFromQuiz(quiz){
 const rounds=quiz.rounds||[{id:'default',title:'Раунд 1'}];
 return {version:1,title:quiz.title,subtitle:quiz.subtitle||'',badge:quiz.badge||'',rounds:rounds.map(r=>{
  const ts=quiz.topics.filter(t=>(t.roundId||'default')===r.id),qs=quiz.questions.filter(q=>ts.some(t=>t.id===q.topicId));
  const prices=Array.isArray(r.prices)&&r.prices.length?[...r.prices]:qs.length?[...new Set(qs.map(q=>q.price))].sort((a,b)=>a-b):[100,200,300,400,500];
  return {id:r.id,title:r.title,prices,topics:ts.map(t=>({id:t.id,title:t.title,questions:prices.map(p=>{const q=qs.find(q=>q.topicId===t.id&&q.price===p);return q?{...clone(q),answerType:q.answerType||'choice'}:null})}))};
 }),appearance:{theme:quiz.theme||{id:'new-year'},backgroundMusic:quiz.backgroundMusic||null}};
}
export function questionExport(draft){const {appearance,...content}=draft;return clone(content)}
export function createEditor({dataDir,publicDir,initialQuiz,fail}){
 const draftFile=resolve(dataDir,'editor-draft.json'),publishedFile=resolve(dataDir,'editor-published.json'),appearanceFile=resolve(dataDir,'editor-appearance.json'),mediaDir=resolve(dataDir,'editor-media');
 mkdirSync(mediaDir,{recursive:true});
 const atomic=(file,value)=>{writeFileSync(file+'.tmp',JSON.stringify(value,null,2));renameSync(file+'.tmp',file)};
 const read=(file,fallback)=>existsSync(file)?JSON.parse(readFileSync(file,'utf8')):clone(fallback);
 const bad=(msg)=>fail(msg,400);
 function assetPath(value,kind,required=false){
  if(!value)return '';
  if(typeof value!=='string'||value.includes('\\')||value.includes('..')||value.includes('%')||value.includes('?')||value.includes('#'))bad('Некорректный путь к медиа');
  const ext=extname(value).toLowerCase(),mime=extensions[ext];
  if(!mime||!mime.startsWith(kind+'/'))bad('Неподдерживаемый тип медиа: '+value);
  let file;
  if(value.startsWith('/editor-media/')&&assetName.test(value.slice(14)))file=resolve(mediaDir,value.slice(14));
  else if(value.startsWith('/media/')){file=resolve(publicDir,value.slice(1));if(!file.startsWith(resolve(publicDir,'media')+sep))bad('Недопустимый путь');}
  else bad('Медиа должно быть загружено в редактор или находиться в /media/');
  if(required&&(!existsSync(file)||!statSync(file).isFile()))bad('Отсутствует медиа: '+value);
  return value;
 }
 function appearance(value,required=false){
  if(!obj(value))bad('Некорректное оформление');
  const t=value.theme||{},preset=Object.hasOwn(PALETTES,t.id)?t.id:'custom',palette=PALETTES[preset];
  const colors=Object.fromEntries(Object.entries(palette).map(([k,v])=>[k,preset==='custom'&&hex.test(t[k]||'')?t[k]:v]));
  const theme={id:preset,stylesheet:preset==='new-year'?'/themes/new-year.css':'/themes/editor-palette.css',...colors};
  let backgroundMusic=null;
  if(value.backgroundMusic?.src){const volume=Number(value.backgroundMusic.volume??.1);if(!Number.isFinite(volume)||volume<0||volume>.3)bad('Громкость фона: от 0 до 0,3');backgroundMusic={src:assetPath(value.backgroundMusic.src,'audio',required),volume};}
  return {theme,backgroundMusic};
 }
 function normalize(value,complete=false){
  if(!obj(value)||value.version!==1||!Array.isArray(value.rounds)||value.rounds.length<1||value.rounds.length>15)bad('Нужно от 1 до 15 раундов');
  const used=new Set(),takeId=x=>{const v=typeof x==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(x)?x:id();if(used.has(v))bad('Повтор идентификатора');used.add(v);return v;};
  const title=string(value.title,150);if(complete&&!title.trim())bad('Укажите название игры');
  const rounds=value.rounds.map((r,ri)=>{
   if(!obj(r)||!Array.isArray(r.topics)||r.topics.length<1||r.topics.length>5||!Array.isArray(r.prices)||r.prices.length<1||r.prices.length>10)bad('Раунд '+(ri+1)+': от 1 до 5 тем и от 1 до 10 вопросов');
   const rid=takeId(r.id),rt=string(r.title,150),prices=r.prices.map(p=>p===''||p==null?null:Number(p));
   if(prices.some(p=>p!==null&&(!Number.isSafeInteger(p)||p<1||p>1000000)))bad('Баллы должны быть целыми от 1 до 1000000');
   if(complete&&(!rt.trim()||prices.includes(null)||new Set(prices).size!==prices.length))bad('Раунд '+(ri+1)+': название и уникальные баллы обязательны');
   const topics=r.topics.map((t,ti)=>{
    if(!obj(t)||!Array.isArray(t.questions)||t.questions.length!==prices.length)bad('Матрица вопросов не совпадает с размерами раунда');
    const tid=takeId(t.id),tt=string(t.title,150);
    if(complete&&!tt.trim())bad('Заполните название темы '+(ti+1));
    return {id:tid,title:tt,questions:t.questions.map((q,ci)=>{
     const label='Раунд '+(ri+1)+', тема '+(ti+1)+', вопрос '+(ci+1)+': ';
     if(!q){if(complete)bad(label+'заполните вопрос');return null;}
     if(!obj(q))bad(label+'некорректный вопрос');
     const out=Object.fromEntries(questionKeys.filter(k=>Object.hasOwn(q,k)).map(k=>[k,clone(q[k])]));
     out.id=takeId(q.id);out.topicId=tid;out.price=prices[ci];
     out.answerType=['choice','text','oral'].includes(q.answerType)?q.answerType:'text';
     for(const k of ['prompt','answer','detail','audioLabel','sources','sourceQuestionId'])if(Object.hasOwn(out,k))out[k]=string(out[k]);
     out.seconds=Number(q.seconds??60);if(!Number.isSafeInteger(out.seconds)||out.seconds<1||out.seconds>3600)bad(label+'таймер: 1–3600 секунд');
     for(const k of ['questionImage','revealImage','video','questionVideo','revealVideo'])if(out[k])out[k]=assetPath(out[k],k.endsWith('Image')?'image':'video',complete);
     if(out.audio){if(!obj(out.audio)||Object.keys(out.audio).length>20)bad(label+'некорректные аудиофрагменты');const a={};for(const [k,v] of Object.entries(out.audio)){if(!/^[1-9]\d{0,3}$/.test(k))bad(label+'длительность аудио должна быть целым числом');if(v)a[k]=assetPath(v,'audio',complete);}out.audio=a;if(!Object.keys(a).length)delete out.audio;}
     out.kind=out.kind|| (out.audio?'audio':out.video||out.questionVideo?'video':out.questionImage?'image':'text');
     if(out.acceptedAnswers!=null){if(!Array.isArray(out.acceptedAnswers)||out.acceptedAnswers.length>100)bad(label+'некорректные синонимы');out.acceptedAnswers=out.acceptedAnswers.map(x=>string(x,300)).filter(x=>x.trim());}
     if(out.answerType==='choice'){if(!Array.isArray(out.options)||out.options.length>20)bad(label+'некорректные варианты');out.options=out.options.map((o,i)=>({id:string(o?.id,100)||'option-'+(i+1),label:string(o?.label,500)}));out.correctOptionId=string(out.correctOptionId,100);if(complete&&(out.options.length<2||out.options.some(o=>!o.label.trim())||new Set(out.options.map(o=>o.id)).size!==out.options.length||!out.options.some(o=>o.id===out.correctOptionId)))bad(label+'нужны минимум два варианта и правильный вариант');const correct=out.options.find(o=>o.id===out.correctOptionId);if(correct)out.answer=correct.label;}
     else {delete out.options;delete out.correctOptionId;}
     if(complete&&(!out.prompt?.trim()&&!out.questionImage&&!out.video&&!out.questionVideo&&!out.audio))bad(label+'нет текста или медиа');
     if(complete&&!out.answer?.trim()&&!(out.answerType==='text'&&out.acceptedAnswers?.length))bad(label+'нет правильного ответа');
     if(complete&&!out.answer?.trim())out.answer=out.acceptedAnswers[0];
     return out;
    })};
   });return {id:rid,title:rt,prices,topics};
  });return {version:1,title,subtitle:string(value.subtitle,300),badge:string(value.badge,150),rounds,appearance:appearance(value.appearance||draftFromQuiz(initialQuiz).appearance,complete)};
 }
 const initial=draftFromQuiz(initialQuiz);
 const get=()=>read(draftFile,initial);
 function save(value){const draft=normalize(value);atomic(draftFile,draft);return draft;}
 function compile(value){const d=normalize(value,true);return {version:2,id:initialQuiz.id,title:d.title,subtitle:d.subtitle,badge:d.badge,...d.appearance,rounds:d.rounds.map(({id,title,prices})=>({id,title,prices})),topics:d.rounds.flatMap(r=>r.topics.map(({id,title})=>({id,title,roundId:r.id}))),questions:d.rounds.flatMap(r=>r.topics.flatMap(t=>t.questions))};}
 function checkMedia(name,kind,bytes){
  const ext=extname(name).toLowerCase(),actual=mediaKind(ext);
  if(!actual||(kind&&kind!==actual))bad('Неподдерживаемый формат для этого поля: '+ext);
  if(!bytes||!validSignature(ext,bytes))bad('Содержимое файла не соответствует формату '+ext);
  return ext;
 }
 function upload(name,bytes,kind){
  const ext=checkMedia(name,kind,bytes);if(bytes.length>MEDIA_LIMITS[mediaKind(ext)])bad('Файл превышает лимит для этого типа медиа');
  const filename=createHash('sha256').update(bytes).digest('hex')+ext;const path=resolve(mediaDir,filename);
  if(!existsSync(path)){const temp=path+'.'+id()+'.tmp';try{writeFileSync(temp,bytes);renameSync(temp,path);}finally{rmSync(temp,{force:true});}}
  return '/editor-media/'+filename;
 }
 async function uploadStream(name,source,kind){
  const ext=extname(name).toLowerCase(),actual=mediaKind(ext);
  if(!actual||actual!==kind)bad('Неподдерживаемый формат для этого поля: '+ext);
  const stage=mkdtempSync(resolve(mediaDir,'.upload-'));
  try{
   const temp=resolve(stage,'file'),hash=createHash('sha256');let size=0,header=Buffer.alloc(0);
   const fd=openSync(temp,'wx');
   try{for await(const chunk of source){size+=chunk.length;if(size>MEDIA_LIMITS[actual])bad('Файл превышает лимит для этого типа медиа');if(header.length<64)header=Buffer.concat([header,chunk.subarray(0,64-header.length)]);hash.update(chunk);writeAll(fd,chunk);}}finally{closeSync(fd);}
   checkMedia(name,kind,header);
   const filename=hash.digest('hex')+ext,path=resolve(mediaDir,filename);
   if(!existsSync(path))renameSync(temp,path);
   return '/editor-media/'+filename;
  }finally{rmSync(stage,{recursive:true,force:true});}
 }
 function writeAll(fd,buffer){let offset=0;while(offset<buffer.length){const n=writeSync(fd,buffer,offset,buffer.length-offset);if(!n)throw Error('Не удалось записать медиа');offset+=n;}}
 function archivePlan(value){
  const d=normalize(value),files=[];let total=0;
  for(const src of references(d)){
   const file=fileFor(src);if(!existsSync(file)||!statSync(file).isFile())bad('Отсутствует медиа: '+src);
   const size=statSync(file).size,kind=mediaKind(extname(src).toLowerCase());
   if(!size||!kind||size>MEDIA_LIMITS[kind])bad('Файл превышает допустимый размер: '+src);
   total+=size+32;if(total>ARCHIVE_LIMIT)bad('Архив превышает 1 ГБ');
   files.push({src,size});
  }
  const manifest=Buffer.from(JSON.stringify({format:'local-party-quiz',version:2,draft:questionExport(d),files}));
  const length=MAGIC.length+4+manifest.length+total;
  if(manifest.length>MANIFEST_LIMIT||length>ARCHIVE_LIMIT)bad('Архив превышает 1 ГБ');
  const prefix=Buffer.alloc(4);prefix.writeUInt32LE(manifest.length);
  async function* stream(){
   yield MAGIC;yield prefix;yield manifest;
   for(const {src,size} of files){let sent=0;const hash=createHash('sha256');for await(const chunk of createReadStream(fileFor(src))){sent+=chunk.length;if(sent>size)throw Error('Размер медиа изменился');hash.update(chunk);yield chunk;}if(sent!==size)throw Error('Размер медиа изменился');yield hash.digest();}
  }
  return {length,stream};
 }
 async function importArchive(source){
  // Read only bounded chunks; never load the entire v2 package or media into RAM.
  const iterator=source[Symbol.asyncIterator]();let chunk=Buffer.alloc(0),offset=0,total=0;
  async function pull(){while(offset>=chunk.length){const next=await iterator.next();if(next.done)return false;chunk=Buffer.from(next.value);offset=0;total+=chunk.length;if(total>ARCHIVE_LIMIT)bad('Архив превышает 1 ГБ');}return true;}
  async function* take(n){while(n){if(!await pull())bad('Архив обрезан');const size=Math.min(n,chunk.length-offset,64*1024);const part=chunk.subarray(offset,offset+size);offset+=size;n-=size;yield part;}}
  async function exact(n){const data=Buffer.allocUnsafe(n);let at=0;for await(const part of take(n)){part.copy(data,at);at+=part.length;}return data;}
  const first=await exact(MAGIC.length);
  if(first[0]===31&&first[1]===139){const parts=[first];let n=first.length;while(await pull()){const part=chunk.subarray(offset);offset=chunk.length;n+=part.length;if(n>LEGACY_LIMIT)bad('Старый архив превышает допустимый размер');parts.push(part);}return importBundle(Buffer.concat(parts,n));}
  if(!first.equals(MAGIC))bad('Неизвестный формат архива');
  const manifestSize=(await exact(4)).readUInt32LE();if(!manifestSize||manifestSize>MANIFEST_LIMIT)bad('Некорректный манифест архива');
  let manifest;try{manifest=JSON.parse((await exact(manifestSize)).toString('utf8'));}catch{bad('Повреждён манифест архива');}
  if(manifest?.format!=='local-party-quiz'||manifest.version!==2||!Array.isArray(manifest.files))bad('Неизвестная версия архива');
  const draft=normalize({...manifest.draft,appearance:get().appearance}),refs=references(draft),seen=new Set();let length=MAGIC.length+4+manifestSize;
  for(const entry of manifest.files){
   if(!obj(entry)||!refs.has(entry.src)||seen.has(entry.src)||!Number.isSafeInteger(entry.size)||entry.size<=0)bad('Некорректный список медиа');
   const kind=mediaKind(extname(entry.src).toLowerCase());if(!kind||entry.size>MEDIA_LIMITS[kind])bad('Файл превышает допустимый размер: '+entry.src);
   seen.add(entry.src);length+=entry.size+32;if(length>ARCHIVE_LIMIT)bad('Архив превышает 1 ГБ');
  }
  if(seen.size!==refs.size)bad('Не все медиа включены в архив');
  const stage=mkdtempSync(resolve(mediaDir,'.import-')),mapping=new Map(),staged=new Map();
  try{
   for(const {src,size} of manifest.files){
    const temp=resolve(stage,String(mapping.size)),hash=createHash('sha256');let header=Buffer.alloc(0);const fd=openSync(temp,'wx');
    try{for await(const part of take(size)){if(header.length<64)header=Buffer.concat([header,part.subarray(0,64-header.length)]);hash.update(part);writeAll(fd,part);}}finally{closeSync(fd);}
    const digest=hash.digest();if(!digest.equals(await exact(32)))bad('Повреждён файл: '+src);
    const ext=checkMedia(src,undefined,header),filename=digest.toString('hex')+ext;
    if(!staged.has(filename))staged.set(filename,temp);mapping.set(src,'/editor-media/'+filename);
   }
   if(await pull())bad('Лишние данные в архиве');
   for(const [name,temp] of staged){const dest=resolve(mediaDir,name);if(!existsSync(dest))renameSync(temp,dest);}
   remap(draft,mapping);return save(draft);
  }finally{rmSync(stage,{recursive:true,force:true});}
 }
 function remap(draft,mapping){for(const r of draft.rounds)for(const t of r.topics)for(const q of t.questions){if(!q)continue;for(const k of ['questionImage','revealImage','video','questionVideo','revealVideo'])if(q[k])q[k]=mapping.get(q[k]);for(const k of Object.keys(q.audio||{}))q.audio[k]=mapping.get(q.audio[k]);}}

 function references(d){const refs=new Set();for(const r of d.rounds)for(const t of r.topics)for(const q of t.questions){if(!q)continue;for(const k of ['questionImage','revealImage','video','questionVideo','revealVideo'])if(q[k])refs.add(q[k]);for(const v of Object.values(q.audio||{}))refs.add(v);}return refs;}
 function fileFor(src){return src.startsWith('/editor-media/')?resolve(mediaDir,src.slice(14)):resolve(publicDir,src.slice(1));}
 function exportBundle(value){const d=normalize(value),files={};let total=0;for(const src of references(d)){const file=fileFor(src);if(!existsSync(file)||!statSync(file).isFile())bad('Отсутствует медиа: '+src);total+=statSync(file).size;if(total>180*1024*1024)bad('Архив превышает лимит 180 МБ медиа');files[src]=readFileSync(file).toString('base64');}return gzipSync(Buffer.from(JSON.stringify({format:'local-party-quiz',version:1,draft:questionExport(d),files})));}
 function importBundle(bytes){let bundle;try{bundle=JSON.parse(gunzipSync(bytes,{maxOutputLength:260*1024*1024}).toString('utf8'));}catch{bad('Не удалось прочитать архив .quiz.gz');}
  if(bundle?.format!=='local-party-quiz'||bundle.version!==1||!obj(bundle.files))bad('Неизвестный формат архива');
  const current=get(),draft=normalize({...bundle.draft,appearance:current.appearance});const mapping=new Map();let total=0;
  for(const src of references(draft)){if(!Object.hasOwn(bundle.files,src)||typeof bundle.files[src]!=='string')bad('В архиве отсутствует файл '+src);const encoded=bundle.files[src];if(!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)||encoded.length%4!==0)bad('Повреждён файл '+src);const data=Buffer.from(encoded,'base64');total+=data.length;if(total>180*1024*1024||data.length>100*1024*1024)bad('Слишком много медиа');mapping.set(src,upload(src,data));}
  remap(draft,mapping);return save(draft);
 }
 return {get,save,compile,upload,uploadStream,appearance,archivePlan,importArchive,exportBundle,importBundle,loadPublished:()=>read(publishedFile,initialQuiz),loadAppearance:()=>read(appearanceFile,null),writePublished:q=>atomic(publishedFile,q),writeAppearance:a=>atomic(appearanceFile,a),mediaFile:path=>assetName.test(path)?resolve(mediaDir,path):null};
}
