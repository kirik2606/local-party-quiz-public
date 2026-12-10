const $=s=>document.querySelector(s), id=()=>crypto.randomUUID();
const E=(tag,attrs={},...children)=>{const x=document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(k==='class')x.className=v;else if(k.startsWith('on'))x.addEventListener(k.slice(2),v);else if(k==='text')x.textContent=v;else if(k==='checked'||k==='disabled')x[k]=v;else if(v!=null)x.setAttribute(k,v);}for(const c of children.flat(Infinity))if(c!=null)x.append(c instanceof Node?c:document.createTextNode(String(c)));return x;};
const button=(text,fn,cls='')=>E('button',{type:'button',class:cls,onclick:fn},text);
const field=(label,input)=>E('label',{class:'field'},E('span',{},label),input);
const textField=(label,value,change,options={})=>{const x=E(options.area?'textarea':'input',options.area?{rows:options.rows||3}:{type:options.type||'text',min:options.min,max:options.max,placeholder:options.placeholder});x.value=value??'';x.addEventListener('input',()=>{change(x.value);dirty()});return field(label,x)};
const selectField=(label,value,items,fn)=>{const x=E('select',{},items.map(([v,t])=>E('option',{value:v},t)));x.value=value;x.addEventListener('change',()=>fn(x.value));return field(label,x)};
const numSelect=(label,value,max,fn)=>selectField(label,String(value),Array.from({length:max},(_,i)=>[String(i+1),String(i+1)]),v=>fn(Number(v)));
const types={choice:'Варианты ответа',text:'Текстовый ответ',oral:'Устный ответ'};
const presets={'new-year':'Новогодний',autumn:'Осенний',summer:'Летний',spring:'Весенний',halloween:'Хеллоуин',custom:'Своя палитра'};
const colorNames={background:'Фон',accent:'Акцент',panel:'Карточки',line:'Границы',cream:'Основной текст',muted:'Второстепенный текст'};
let draft,palettes,page='general',roundIndex=0,edit=null,dirtyFlag=false,revision=0,savedRevision=0,saveTimer,queue=Promise.resolve(),pendingUploads=0,published=false,locked=false,toastTimer;
const status=t=>$('#status').textContent=t;
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,6500)}
async function request(path,data,raw=false){
 const r=await fetch('/api/editor/'+path,{method:data===undefined?'GET':'POST',cache:'no-store',headers:data===undefined?{}:{'content-type':raw?'application/octet-stream':'application/json'},body:data===undefined?undefined:raw?data:JSON.stringify(data)});
 const j=await r.json();if(!r.ok){if(r.status===409&&path==='draft')locked=true;throw Error(j.error||'Ошибка сервера');}return j;
}
function dirty(){if(locked)return;revision++;dirtyFlag=true;published=false;status('Есть изменения');clearTimeout(saveTimer);saveTimer=setTimeout(()=>save().catch(e=>status('Не сохранено: '+e.message)),800)}
function save(){clearTimeout(saveTimer);queue=queue.catch(()=>{}).then(async()=>{if(locked)throw Error('Редактирование заблокировано');if(!draft||revision===savedRevision)return;if(pendingUploads)throw Error('Дождитесь загрузки медиа');const current=revision,snapshot=structuredClone(draft);status('Сохранение…');await request('save',{draft:snapshot});savedRevision=current;dirtyFlag=revision!==savedRevision;status(dirtyFlag?'Есть изменения':'Черновик сохранён');});return queue;}
function report(e){status('Ошибка');toast(e.message||String(e))}
async function action(fn){try{await fn()}catch(e){report(e)}}
function navigate(name,index=0){page=name;roundIndex=index;render()}
function freshQuestion(){return {id:id(),answerType:'text',prompt:'',answer:'',detail:'',seconds:60,acceptedAnswers:[],options:[],correctOptionId:'',sources:''}}
function topic(cols,i){return {id:id(),title:'Тема '+(i+1),questions:Array(cols).fill(null)}}
function round(i){return {id:id(),title:'Раунд '+(i+1),prices:[100,200,300,400,500],topics:Array.from({length:5},(_,j)=>topic(5,j))}}
function count(r){let complete=0,partial=0;for(const t of r.topics)for(const q of t.questions){if(ready(q))complete++;else if(q)partial++;}return {complete,partial,total:r.topics.length*r.prices.length}}
function ready(q){if(!q||!(q.prompt?.trim()||q.questionImage||q.video||q.questionVideo||Object.keys(q.audio||{}).length))return false;if(q.answerType==='choice')return q.options?.length>=2&&q.options.every(o=>o.label.trim())&&q.options.some(o=>o.id===q.correctOptionId);return !!q.answer?.trim()||(q.answerType==='text'&&q.acceptedAnswers?.some(x=>x.trim()))}
function resizeRounds(n){if(n<draft.rounds.length&&!confirm('Удалить лишние раунды и все их вопросы из черновика?')){render();return}while(draft.rounds.length<n)draft.rounds.push(round(draft.rounds.length));draft.rounds.length=n;dirty();render()}
function resizeRound(r,rows,cols){if((rows<r.topics.length||cols<r.prices.length)&&!confirm('Удалить лишние строки или столбцы вместе с их вопросами?')){render();return}while(r.prices.length<cols)r.prices.push((Number(r.prices.at(-1))||0)+100);r.prices.length=cols;while(r.topics.length<rows)r.topics.push(topic(cols,r.topics.length));r.topics.length=rows;for(const t of r.topics){while(t.questions.length<cols)t.questions.push(null);t.questions.length=cols}dirty();render()}
function head(k,title,sub){return [E('div',{class:'eyebrow'},k),E('h1',{},title),E('p',{class:'muted'},sub)]}
function meter(n,total){return E('div',{class:'meter'},E('i',{style:'width:'+Math.round(n/Math.max(1,total)*100)+'%'}))}
function render(){
 const nav=$('#nav');nav.replaceChildren(button('Общие настройки',()=>navigate('general'),page==='general'?'active':''),E('div',{class:'nav-label'},'Раунды'),draft.rounds.map((r,i)=>button(String(i+1).padStart(2,'0')+' · '+(r.title||'Без названия'),()=>navigate('round',i),page==='round'&&roundIndex===i?'active':'')),E('div',{class:'nav-label'},'Настройки'),button('Оформление и звук',()=>navigate('appearance'),page==='appearance'?'active':''),button('Импорт / экспорт',()=>navigate('transfer'),page==='transfer'?'active':''));
 const main=$('#main');main.replaceChildren();if(page==='general')main.append(general());else if(page==='round')main.append(roundPage(draft.rounds[roundIndex]));else if(page==='appearance')main.append(appearance());else main.append(transfer());
}
function general(){
 const counts=draft.rounds.map(count),total=counts.reduce((s,c)=>s+c.total,0),complete=counts.reduce((s,c)=>s+c.complete,0);
 return E('section',{},head('Игра','Общие настройки','Настройте структуру игры, затем заполните каждый раунд.'),E('div',{class:'card'},E('h2',{},'Название и структура'),E('div',{class:'fields'},textField('Название игры',draft.title,v=>draft.title=v),textField('Подзаголовок',draft.subtitle,v=>draft.subtitle=v),textField('Надпись / бейдж',draft.badge,v=>draft.badge=v),numSelect('Количество раундов',draft.rounds.length,15,resizeRounds))),E('div',{class:'card'},E('h2',{},'Готовность · '+complete+' из '+total+' вопросов'),meter(complete,total),E('p',{class:'muted'},'Нажмите на раунд для настройки его матрицы.'),E('div',{class:'rounds'},draft.rounds.map((r,i)=>{const c=counts[i];return E('button',{type:'button',class:'round',onclick:()=>navigate('round',i)},E('small',{},'РАУНД '+String(i+1).padStart(2,'0')),E('strong',{},r.title||'Без названия'),meter(c.complete,c.total),E('small',{},c.complete+' / '+c.total+' готово · '+r.topics.length+' тем × '+r.prices.length))}))));
}
function roundPage(r){
 const c=count(r);const prices=r.prices.map((p,i)=>{const x=E('input',{type:'number',min:1,max:1000000,step:1,'aria-label':'Баллы столбца '+(i+1)});x.value=p??'';x.addEventListener('input',()=>{r.prices[i]=x.value===''?null:Number(x.value);dirty()});return E('th',{},x)});
 const rows=r.topics.map((t,ti)=>{const x=E('input',{type:'text','aria-label':'Название темы '+(ti+1)});x.value=t.title;x.addEventListener('input',()=>{t.title=x.value;dirty()});return E('tr',{},E('td',{},x),t.questions.map((q,ci)=>E('td',{},E('button',{type:'button',class:ready(q)?'filled':q?'partial':'',onclick:()=>openQuestion(r,ti,ci),title:q?.prompt||'Добавить вопрос'},E('b',{},ready(q)?'✓':q?'…':'+'),E('small',{},q?types[q.answerType]||'Вопрос':'Вопрос '+(ci+1))))))});
 return E('section',{},head('Раунд '+(roundIndex+1),'Матрица вопросов','Строки — темы, столбцы — стоимость. Нажмите на ячейку, чтобы редактировать вопрос.'),E('div',{class:'card'},E('div',{class:'fields'},textField('Название раунда',r.title,v=>r.title=v),numSelect('Тем в раунде',r.topics.length,5,n=>resizeRound(r,n,r.prices.length)),numSelect('Вопросов на тему',r.prices.length,10,n=>resizeRound(r,r.topics.length,n))),E('div',{class:'legend'},E('span',{class:'done'},c.complete+' готово'),E('span',{class:'partial'},c.partial+' черновиков'),E('span',{},(c.total-c.complete-c.partial)+' пустых')),E('div',{class:'scroll'},E('table',{style:'--matrix-width:'+Math.max(500,195+95*r.prices.length)+'px'},E('thead',{},E('tr',{},E('th',{},'Тема / баллы'),prices)),E('tbody',{},rows)))),button('← К общим настройкам',()=>navigate('general')));
}
const uploadTypes={image:['jpg','jpeg','png','webp'],audio:['mp3','wav','ogg','m4a'],video:['mp4','webm']};
const uploadLimit={image:40*1024**2,audio:64*1024**2,video:256*1024**2};
const mediaHints={image:'JPG, PNG, WebP · до 40 МБ исходник · автоматически до 2560 × 1440 (или 1440 × 2560)',audio:'MP3, WAV, OGG, M4A · до 64 МБ · MP3/WAV предпочтительны для ТВ',video:'MP4, WebM · до 256 МБ · предпочтительно MP4 (H.264 + AAC)'};
const extension=name=>name.split('.').at(-1).toLowerCase();
function validateFile(file,kind){
 if(!file.size)throw Error('Файл пуст');
 if(!uploadTypes[kind].includes(extension(file.name)))throw Error('Допустимые форматы: '+uploadTypes[kind].join(', ').toUpperCase());
 if(file.size>uploadLimit[kind])throw Error('Файл слишком большой: максимум '+uploadLimit[kind]/1024**2+' МБ');
}
async function rejectAnimated(file){
 const ext=extension(file.name);if(ext!=='png'&&ext!=='webp')return;
 const view=new DataView(await file.arrayBuffer());let pos=ext==='png'?8:12;
 while(pos+8<=view.byteLength){
  const n=ext==='png'?view.getUint32(pos):view.getUint32(pos+4,true);
  const i=pos+(ext==='png'?4:0),tag=String.fromCharCode(view.getUint8(i),view.getUint8(i+1),view.getUint8(i+2),view.getUint8(i+3));
  if(tag==='acTL'||tag==='ANIM'||tag==='ANMF'||(tag==='VP8X'&&n>=1&&pos+8<view.byteLength&&(view.getUint8(pos+8)&2)))throw Error('Анимированные изображения не поддерживаются. Выберите статичную картинку.');
  const next=pos+(ext==='png'?12:8)+n+(ext==='webp'?n%2:0);if(next<=pos||next>view.byteLength)break;pos=next;
 }
}
function imageSize(width,height){const maxW=width>=height?2560:1440,maxH=width>=height?1440:2560,scale=Math.min(1,maxW/width,maxH/height);return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))}}
async function optimizeImage(file){
 await rejectAnimated(file);
 let bitmap;try{bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});}catch{throw Error('Не удалось открыть изображение. Проверьте формат и целостность файла.')}
 try{
  const {width,height}=imageSize(bitmap.width,bitmap.height),ext=extension(file.name);
  const resize=width!==bitmap.width||height!==bitmap.height;
  if(!resize&&file.size<=1024**2&&(ext==='png'||ext==='jpg'||ext==='jpeg'))return file;
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('Браузер не поддерживает обработку изображений');
  ctx.imageSmoothingQuality='high';ctx.drawImage(bitmap,0,0,width,height);
  let alpha=false;if(ext==='png'||ext==='webp'){const pixels=ctx.getImageData(0,0,width,height).data;for(let i=3;i<pixels.length;i+=4){if(pixels[i]!==255){alpha=true;break;}}}
  const mime=(alpha||ext==='png')?'image/png':'image/jpeg';
  const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Не удалось обработать картинку')),mime,.88));
  if(!resize&&blob.size>=file.size&&(ext==='png'||ext==='jpg'||ext==='jpeg')&&file.size<=16*1024**2)return file;
  if(blob.size>16*1024**2)throw Error('После обработки изображение превышает 16 МБ');
  return new File([blob],file.name.replace(/\.[^.]+$/,'')+(mime==='image/png'?'.png':'.jpg'),{type:mime});
 }finally{bitmap.close();}
}
function probePlayback(file,kind){return new Promise((resolve,reject)=>{
 const el=document.createElement(kind),url=URL.createObjectURL(file);let done=false;
 const finish=(error)=>{if(done)return;done=true;clearTimeout(timer);el.removeAttribute('src');el.load();URL.revokeObjectURL(url);error?reject(Error(error)):resolve();};
 const timer=setTimeout(()=>finish('Не удалось проверить медиа за 15 секунд. Проверьте файл и попробуйте снова.'),15000);
 el.preload='metadata';el.onloadedmetadata=()=>finish();el.onerror=()=>finish('Браузер не может воспроизвести файл. Для видео используйте MP4 H.264/AAC, для аудио — MP3 или WAV.');el.src=url;
})}
function assetField(label,src,set,kind){
 const wrap=E('div',{class:'asset'});const accept=uploadTypes[kind].map(x=>'.'+x).join(',');
 const inp=E('input',{type:'file',accept});inp.addEventListener('change',()=>action(async()=>{const f=inp.files[0];if(!f)return;pendingUploads++;inp.disabled=true;status('Загрузка медиа…');try{validateFile(f,kind);let upload=f;if(kind==='image'){status('Обработка изображения…');upload=await optimizeImage(f);}else{status('Проверка воспроизведения…');await probePlayback(f,kind);}status('Загрузка медиа…');const result=await request('upload?kind='+kind+'&name='+encodeURIComponent(upload.name),upload,true);set(result.src);dirty();if(edit)renderQuestion();else render();if(kind==='image'&&upload!==f)toast('Изображение обработано: '+(f.size/1024**2).toFixed(2)+' → '+(upload.size/1024**2).toFixed(2)+' МБ');}finally{pendingUploads--;inp.disabled=false;}}));
 wrap.append(E('div',{class:'field'},E('span',{},label),E('small',{class:'muted'},mediaHints[kind]),E('div',{class:'file-row'},inp,src?button('Убрать',()=>{set('');dirty();edit?renderQuestion():render()},'danger'):null)));
 if(src){wrap.append(E('div',{class:'file-name'},src.split('/').pop()));if(kind==='image')wrap.append(E('img',{src,alt:label,loading:'lazy'}));else wrap.append(E(kind,{src,controls:'',preload:'metadata'}));}return wrap;
}
function openQuestion(r,ti,ci){const t=r.topics[ti],existing=t.questions[ci];edit={r,t,ci,q:existing||freshQuestion()};if(!existing){t.questions[ci]=edit.q;dirty()}renderQuestion();$('#question').showModal()}
function closeQuestion(){if(pendingUploads){toast('Дождитесь загрузки файла');return}$('#question').close();edit=null;render();action(save)}
function renderQuestion(){
 if(!edit)return;const {r,t,ci,q}=edit,form=$('#question-form');
 const set=(k,v)=>{if(v)q[k]=v;else delete q[k]};
 const changeType=v=>{q.answerType=v;if(v==='choice'&&(!q.options||q.options.length<2)){q.options=[{id:id(),label:''},{id:id(),label:''}];q.correctOptionId=''}dirty();renderQuestion()};
 const body=[E('div',{class:'dialog-head'},E('div',{},E('div',{class:'eyebrow'},(t.title||'Тема')+' · '+(r.prices[ci]??'—')+' баллов'),E('h2',{},'Редактирование вопроса')),button('✕',closeQuestion)),E('div',{class:'fields'},selectField('Тип ответа',q.answerType,Object.entries(types),changeType),textField('Таймер, секунд',q.seconds??60,v=>q.seconds=Number(v),{type:'number',min:1,max:3600})),textField('Текст вопроса',q.prompt,v=>q.prompt=v,{area:true}),E('div',{class:'divider'})];
 if(q.answerType==='choice'){
  q.options||=[];body.push(E('h2',{},'Варианты ответа'),E('p',{class:'muted'},'Отметьте правильный вариант круглой кнопкой.'),q.options.map((o,i)=>{const radio=E('input',{type:'radio',name:'correct',checked:q.correctOptionId===o.id,'aria-label':'Правильный вариант '+(i+1),onchange:()=>{q.correctOptionId=o.id;q.answer=o.label;dirty()}}),input=E('input',{value:o.label,placeholder:'Вариант '+(i+1),oninput:e=>{o.label=e.target.value;if(q.correctOptionId===o.id)q.answer=o.label;dirty()}});return E('div',{class:'option-row'},radio,input,button('−',()=>{q.options.splice(i,1);if(q.correctOptionId===o.id)q.correctOptionId='';dirty();renderQuestion()}))}),button('+ Вариант',()=>{if(q.options.length>=20)return;q.options.push({id:id(),label:''});dirty();renderQuestion()}));
 }else{body.push(textField('Правильный ответ',q.answer,v=>q.answer=v,{area:true}));if(q.answerType==='text')body.push(textField('Допустимые варианты (по одному на строку)',(q.acceptedAnswers||[]).join('\n'),v=>q.acceptedAnswers=v.split('\n').filter(Boolean),{area:true}));}
 body.push(textField('Комментарий к ответу',q.detail,v=>q.detail=v,{area:true}),E('div',{class:'divider'}),E('h2',{},'Медиа'),E('p',{class:'muted'},'Существующая механика: картинка к вопросу и ответу, видео или аудиофрагменты с заданной длительностью. Воспроизведением управляет ведущий.'),assetField('Изображение вопроса',q.questionImage,v=>set('questionImage',v),'image'),assetField('Изображение после раскрытия',q.revealImage,v=>set('revealImage',v),'image'),assetField('Видео вопроса',q.video||q.questionVideo,v=>{delete q.questionVideo;set('video',v)},'video'),assetField('Видео после раскрытия',q.revealVideo,v=>set('revealVideo',v),'video'),E('h2',{},'Аудиоподсказки'));
 q.audio||={};for(const [duration,src] of Object.entries(q.audio)){const n=E('input',{type:'number',class:'duration',min:1,max:9999,value:duration,'aria-label':'Длительность фрагмента, сек.'});n.addEventListener('change',()=>{const next=String(Number(n.value));if(!/^[1-9]\d{0,3}$/.test(next)||(next!==duration&&Object.hasOwn(q.audio,next))){toast('Длительность должна быть уникальным целым числом');n.value=duration;return}const old=q.audio[duration];delete q.audio[duration];q.audio[next]=old;dirty();renderQuestion()});body.push(E('div',{class:'audio-row'},n,E('span',{class:'muted'},'сек.'),assetField('Фрагмент',src,v=>q.audio[duration]=v,'audio'),button('−',()=>{delete q.audio[duration];dirty();renderQuestion()},'danger')));}
 body.push(button('+ Аудиофрагмент',()=>{if(Object.keys(q.audio).length>=20)return;let n=1;while(Object.hasOwn(q.audio,n))n++;q.audio[n]='';dirty();renderQuestion()}),textField('Подпись одиночного аудиофрагмента',q.audioLabel,v=>q.audioLabel=v),textField('Источники / примечания',q.sources,v=>q.sources=v,{area:true}),E('div',{class:'dialog-footer'},button('Очистить ячейку',()=>{if(confirm('Удалить этот вопрос из черновика?')){t.questions[ci]=null;dirty();closeQuestion()}},'danger'),button('Готово',closeQuestion,'primary')));
 form.replaceChildren(...body.flat(Infinity));
}
function appearance(){
 const a=draft.appearance,t=a.theme||{id:'new-year'},preset=palettes[t.id]?t.id:'custom',colors={...palettes[preset],...t};
 const choose=k=>{a.theme={id:k,...palettes[k]};dirty();render()};
 const bg=a.backgroundMusic||null;return E('section',{},head('Настройки','Оформление и звук','Общие настройки для телевизора, ведущего и игроков. Применятся при следующем запуске игрового сервера.'),E('div',{class:'card'},E('h2',{},'Палитра'),E('div',{class:'preset-grid'},Object.entries(presets).map(([k,label])=>E('button',{type:'button',class:'preset '+(preset===k?'active':''),onclick:()=>choose(k)},E('div',{class:'swatches'},['background','panel','accent'].map(c=>E('i',{style:'background:'+palettes[k][c]}))),label))),preset==='custom'?E('div',{class:'fields'},Object.entries(colorNames).map(([k,label])=>{const x=E('input',{type:'color',value:colors[k]});x.addEventListener('input',()=>{a.theme[k]=x.value;dirty()});x.addEventListener('change',render);return field(label,x)})):null,E('div',{class:'preview',style:'margin-top:20px;background:'+colors.background+';border-color:'+colors.line+';color:'+colors.cream},E('small',{style:'color:'+colors.accent},'ПРИМЕР ЭКРАНА'),E('div',{},E('strong',{},draft.title||'Ваш квиз')),E('div',{class:'preview-row'},[100,200,300].map(n=>E('span',{style:'background:'+colors.panel+';color:'+colors.accent},n))))),E('div',{class:'card'},E('h2',{},'Фоновая музыка'),assetField('Фоновый аудиофайл',bg?.src,v=>a.backgroundMusic=v?{src:v,volume:bg?.volume??.1}:null,'audio'),bg?textField('Громкость (0–0,3)',bg.volume,v=>bg.volume=Number(v),{type:'number',min:0,max:.3}):null,button('Применить оформление',()=>action(async()=>{await save();const r=await request('appearance',{appearance:a});draft.appearance=r.appearance;render();toast('Оформление сохранено для всех устройств')}),'primary')));
}
const csvHeader=['Раунд','Название раунда','Тема №','Название темы','Вопрос №','Баллы','Тип ответа (choice/text/oral)','Вопрос','Ответ','Варианты через |','Номер правильного варианта','Допустимые ответы через |','Комментарий','Таймер (сек.)','Источники'];
function csvCell(v){let s=String(v??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
function template(){const rows=[csvHeader];draft.rounds.forEach((r,ri)=>r.topics.forEach((t,ti)=>r.prices.forEach((p,ci)=>rows.push([ri+1,r.title,ti+1,t.title,ci+1,p,'text','','','','','','',60,'']))));download('quiz-template.csv','\ufeff'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n'),'text/csv;charset=utf-8')}
function download(name,data,type){const url=URL.createObjectURL(new Blob([data],{type})),a=E('a',{href:url,download:name});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
function parseCSV(input){let rows=[],row=[],cell='',quoted=false;const s=input.replace(/^\ufeff/,'');let separator=s.split(/\r?\n/)[0].includes(';')?';':',';for(let i=0;i<s.length;i++){let c=s[i];if(c==='"'){if(quoted&&s[i+1]==='"'){cell+='"';i++}else quoted=!quoted;}else if(!quoted&&c===separator){row.push(cell);cell=''}else if(!quoted&&(c==='\n'||c==='\r')){if(c==='\r'&&s[i+1]==='\n')i++;row.push(cell);if(row.some(v=>v.trim()))rows.push(row);row=[];cell=''}else cell+=c;}if(quoted)throw Error('Незакрытые кавычки в CSV');row.push(cell);if(row.some(v=>v.trim()))rows.push(row);return rows.map(r=>r.map(v=>/^'[=+\-@\t\r]/.test(v)?v.slice(1):v))}
function fromCSV(text){
 const rows=parseCSV(text);if(!rows.length||rows[0][0]!=='Раунд'||rows[0][5]!=='Баллы')throw Error('Используйте шаблон из редактора');
 const next={version:1,title:draft.title,subtitle:draft.subtitle,badge:draft.badge,appearance:draft.appearance,rounds:[]};
 const cells=new Set();for(const [i,row] of rows.slice(1).entries()){
  const [ri,rt,ti,tt,ci,price,type,prompt,answer,options,correct,accepted,detail,seconds,sources]=row;const r=Number(ri)-1,t=Number(ti)-1,c=Number(ci)-1,p=Number(price);if(![r,t,c].every(Number.isInteger)||r<0||r>=15||t<0||t>=5||c<0||c>=10||!Number.isSafeInteger(p)||p<1||p>1000000)throw Error('Строка '+(i+2)+': неверный номер или баллы');
  const key=[r,t,c].join(':');if(cells.has(key))throw Error('Повтор ячейки в строке '+(i+2));cells.add(key);
  const rr=next.rounds[r]??={id:id(),title:rt,prices:[],topics:[]};if(rr.title!==rt||rr.prices[c]!=null&&rr.prices[c]!==p)throw Error('Несогласованные названия или баллы');rr.prices[c]=p;
  const tp=rr.topics[t]??={id:id(),title:tt,questions:[]};if(tp.title!==tt)throw Error('Несогласованное название темы');
  let q=null;if(prompt||answer||options||accepted){if(!Object.hasOwn(types,type))throw Error('Неизвестный тип ответа: '+type);q={id:id(),answerType:type,prompt,answer,detail:detail||'',seconds:Number(seconds||60),sources:sources||'',acceptedAnswers:(accepted||'').split('|').map(v=>v.trim()).filter(Boolean)};if(type==='choice'){q.options=(options||'').split('|').map(v=>({id:id(),label:v.trim()}));q.correctOptionId=q.options[Number(correct)-1]?.id||'';}}
  tp.questions[c]=q;
 }
 if(!next.rounds.length)throw Error('В таблице нет вопросов или ячеек');
 for(let i=0;i<next.rounds.length;i++){const r=next.rounds[i];if(!r||!r.prices.length||!r.topics.length)throw Error('Номера раундов должны идти подряд');for(let c=0;c<r.prices.length;c++)if(r.prices[c]==null)throw Error('Номера столбцов должны идти подряд');for(let t=0;t<r.topics.length;t++){const tp=r.topics[t];if(!tp)throw Error('Номера тем должны идти подряд');tp.questions=Array.from({length:r.prices.length},(_,c)=>tp.questions[c]??null);}}
 return next;
}
function transfer(){
 const file=(accept,fn)=>{const input=E('input',{type:'file',accept});input.addEventListener('change',()=>action(async()=>{const f=input.files[0];if(!f||!confirm('Заменить текущий черновик импортом? Оформление останется прежним. CSV не содержит медиа.'))return;await save();await fn(f);revision++;savedRevision=revision;dirtyFlag=false;published=false;status('Импорт сохранён');navigate('general');toast('Черновик импортирован')}));return input};
 return E('section',{},head('Данные','Импорт и экспорт','Переносите вопросы и медиа между компьютерами. Оформление, фон и игровые результаты не входят в экспорт.'),E('div',{class:'transfer'},E('div',{class:'card'},E('h2',{},'Архив игры'),E('p',{class:'muted'},'Полный перенос черновика со всеми изображениями, видео и звуками в одном файле .quiz до 1 ГБ. Старые архивы .quiz.gz также можно импортировать.'),button('Экспортировать архив',()=>action(async()=>{await save();status('Подготовка архива…');const info=await request('archive-info');const a=E('a',{href:'/api/editor/export',download:'game.quiz'});document.body.append(a);a.click();a.remove();status('Загрузка архива начата · '+(info.bytes/1024**2).toFixed(1)+' МБ');}),'primary'),E('div',{class:'divider'}),field('Импорт архива',file('.quiz,.gz,.quiz.gz',async f=>{if(f.size>1024**3)throw Error('Архив превышает 1 ГБ');status('Импорт архива…');const r=await request('import',f,true);draft=r.draft}))),E('div',{class:'card'},E('h2',{},'Шаблон Excel / CSV'),E('p',{class:'muted'},'Таблица с текущими раундами, темами и баллами. Заполните текстовые поля, сохраните CSV UTF-8 и импортируйте. Медиа добавляются в редакторе.'),button('Скачать шаблон CSV',template,'primary'),E('div',{class:'divider'}),field('Импорт CSV',file('.csv',async f=>{const candidate=fromCSV(await f.text());const r=await request('save',{draft:candidate});draft=r.draft}))),E('div',{class:'card'},E('h2',{},'Новый черновик'),E('p',{class:'muted'},'Начать заполнение с нуля, не меняя опубликованную игру и оформление.'),button('Очистить черновик',()=>{if(!confirm('Очистить все вопросы черновика? Текущая игровая версия останется.'))return;draft={version:1,title:'Новый квиз',subtitle:'',badge:'',rounds:Array.from({length:3},(_,i)=>round(i)),appearance:draft.appearance};dirty();navigate('general')},'danger'))));
}
$('#save').onclick=()=>action(async()=>{await save();toast('Черновик сохранён')});
$('#publish').onclick=()=>action(async()=>{if(pendingUploads)throw Error('Дождитесь загрузки медиа');await save();const result=await request('publish',{});published=true;status('Игра подготовлена');toast('«'+result.title+'» готова. Запустите сервер в окне Windows.')});
$('#question-form').addEventListener('submit',e=>e.preventDefault());
$('#question').addEventListener('cancel',e=>{e.preventDefault();closeQuestion()});
window.addEventListener('beforeunload',e=>{if(dirtyFlag||pendingUploads){e.preventDefault();e.returnValue=''}});
async function checkMode(){if(locked||!draft)return;try{const r=await fetch('/api/editor/ping',{cache:'no-store'});if(r.status===409){locked=true;clearTimeout(saveTimer);if($('#question').open)$('#question').close();$('#save').disabled=true;$('#publish').disabled=true;$('#nav').replaceChildren();$('#main').replaceChildren(E('h1',{},'Игра запущена'),E('p',{},'Редактор заблокирован. Остановите игровой сервер и откройте редактор снова.'),E('p',{class:'muted'},dirtyFlag?'Внимание: последние несохранённые изменения не были записаны.':'Последний сохранённый черновик находится на компьютере.'),button('Обновить страницу',()=>location.reload()));status('Редактирование недоступно');}}catch{}}
setInterval(checkMode,2000);
async function init(){try{const r=await request('draft');draft=r.draft;palettes=r.palettes;status('Черновик загружен');render();}catch(e){report(e);$('#main').replaceChildren(E('h1',{},'Редактор недоступен'),E('p',{},e.message),E('p',{},'Остановите игровой сервер и откройте редактор из приложения Windows.'));$('#save').disabled=true;$('#publish').disabled=true;}}
init();
