import {createAutoMedia,soundClips} from './auto-media.js';
const $=s=>document.querySelector(s);
const role=location.pathname==='/tv'?'tv':location.pathname==='/host'?'host':location.pathname==='/play'?'play':'home';
document.body.className=role;
const mem={},storage={get(k){try{return localStorage.getItem('nyq.'+k)}catch{return mem[k]||null}},set(k,v){mem[k]=v;try{localStorage.setItem('nyq.'+k,v)}catch{}},del(k){delete mem[k];try{localStorage.removeItem('nyq.'+k)}catch{}}};
let playerToken=storage.get('player'),hostToken=storage.get('host'),state,info,selected='',draft='',pending;
try{pending=JSON.parse(storage.get('pending')||'null')}catch{}
let screenKey='',questionKey='',busy=false,syncing=false,syncAgain=false,connected=false,clockOffset=0,touching=false,touchTarget=null,deferred=false,flushing=false,resetConfirm=false;
let soundReady=false,autoplayBlocked=false,fullscreenBlocked=false,fullscreenPending=false,soundPriming=false,lastAudio='',lastVideo='',lastFullscreen=-1,foregroundPlaying=false,gesture=null,gestureTimer=null,mediaPause=null;
const audio=$('#audio'),music=$('#music');
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const url=x=>typeof x==='string'&&x.startsWith('/')&&!x.startsWith('//')&&!/[\\\u0000-\u001f]/.test(x)?esc(x):'';
const automatic=()=>state?.mode==='automatic';
const isPaused=()=>!!state?.paused;
const hostRequired=()=>!!state?.host?.required;
const hasOwner=()=>!!(state?.host?.hasOwner||state?.host?.claimed);
const pairingNeeded=()=>hostRequired()&&!state?.host?.connected;
const hostAllowed=()=>!hasOwner()||state?.host?.replacementArmed||state?.host?.replacementAllowed;
const answerType=()=>state?.current?.answerType||'choice';
const currentRound=()=>state?.currentRound||state?.rounds?.find(r=>r.id===state.roundId);
function notify(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(notify.timer);notify.timer=setTimeout(()=>$('#toast').hidden=true,4500)}
async function api(path,body){const response=await fetch(path,{method:body===undefined?'GET':'POST',cache:'no-store',headers:{'content-type':'application/json',...(playerToken?{'x-player-token':playerToken}:{}),...(role==='host'&&hostToken?{'x-host-token':hostToken}:{})},body:body===undefined?undefined:JSON.stringify(body)});const data=await response.json();if(!response.ok){const error=new Error(data.error||'Не удалось выполнить запрос');error.status=response.status;throw error}return data}
function setConnection(ok){connected=ok;if(!ok&&automatic()&&role==='tv')autoMedia.setPaused(true);const el=$('#connection');if(el){el.textContent=ok?'На связи':'Переподключаемся…';el.classList.toggle('offline',!ok)}}
let appliedTheme='';
function applyTheme(){
 const theme=state?.quiz?.theme||{},key=JSON.stringify(theme);if(key===appliedTheme)return;appliedTheme=key;
 const css=$('#theme-css');const target=theme.stylesheet&&theme.stylesheet.startsWith('/themes/')?theme.stylesheet:'/themes/neutral.css';
 if(css.getAttribute('href')!==target)css.href=target;
 for(const [name,value] of Object.entries({bg:theme.background,accent:theme.accent,panel:theme.panel,line:theme.line,cream:theme.cream,muted:theme.muted})){
  if(/^#[a-f\d]{6}$/i.test(value||''))document.documentElement.style.setProperty('--'+name,value);else document.documentElement.style.removeProperty('--'+name);
 }
}
function frame(){const title=state.quiz.title||'Квиз';document.title=title+' · '+({home:'Начало',tv:'Телевизор',host:'Ведущий',play:'Игрок'}[role]);$('#header').innerHTML=`<a class="brand" href="/">${esc(title)} <span aria-hidden="true">✦</span></a><div class="header-right"><span class="role-label">${{home:'Игра начинается здесь',tv:'Общий экран',host:'Пульт ведущего',play:'Игрок или команда'}[role]}</span><button type="button" class="secondary compact" data-appearance aria-controls="appearance" aria-expanded="false">Оформление</button><span id="connection" class="connection"></span></div>`;$('#footer').innerHTML=`<span>${esc(state.quiz.badge||'Локальный квиз')}</span><nav><a href="/tv">Телевизор</a><a href="/play">Играть</a>${automatic()?'':'<a href="/host">Ведущий</a>'}</nav>`;setConnection(connected)}
function qrMarkup(target,heading,description,small=false){return `<section class="qr-card ${small?'small':''}"><img src="/api/qr.svg?text=${encodeURIComponent(target||'')}" class="qr" alt="${esc(heading)}"><div><h2>${esc(heading)}</h2><p>${esc(description)}</p><a class="address" href="${esc(target)}">${esc((target||'').replace('http://',''))}</a></div></section>`}
function leaderboard(label='Промежуточные результаты'){return `<section class="leaderboard"><div class="section-label">${esc(label)}</div><div id="scores">${scoreRows()}</div></section>`}
function scoreRows(){
 const snapshot=automatic()&&['intermission','finished'].includes(state.phase);
 const players=(state.phase==='intermission'?state.auto?.break?.players:snapshot?state.auto?.results.at(-1)?.players:null)||state.players;
 const offset=role==='tv'&&players.length>8&&!snapshot?(Math.floor(Date.now()/8000)%Math.ceil(players.length/8))*8:0;
 return players.length?players.slice(offset,role==='tv'&&!snapshot?offset+8:undefined).map((p,i)=>`<div class="score-row"><span class="rank">${String(i+1+offset).padStart(2,'0')}</span><span class="score-name">${esc(p.name)}</span><strong>${p.score}</strong></div>`).join(''):'<p class="muted">Участники ещё подключаются. Самое время занять место.</p>'}
function pairingScreen(){const returning=hasOwner()&&!hostAllowed(),claim=state.host.claimUrl||info.hostUrl;return `<section class="pairing"><div><div class="eyebrow">${returning?'Игра на паузе':'Собираемся за игровым столом'}</div><h1>${returning?'Ждём ведущего.':'Кто сегодня ведущий?'}</h1><p class="lead">${returning?'Ведущий потерял связь. Вопрос, время и очки сохранены. Откройте пульт на прежнем телефоне.':'Отсканируйте код телефоном, с которого будете управлять игрой.'}</p>${hasOwner()?`<button class="secondary" data-replace>${hostAllowed()?'Ожидаем нового ведущего':'Выбрать нового ведущего'}</button><p class="hint">${hostAllowed()?'Подключится первое новое устройство.':'Нажмите только при смене устройства. Прежний пульт перестанет управлять игрой.'}</p>`:''}</div>${qrMarkup(claim,returning?'Вернуться в пульт':'Подключить ведущего',returning?'Этот код возвращает прежнего ведущего.':'Первый подключившийся телефон станет пультом.')}</section>`}
function login(){if(role==='host'){const returning=hasOwner()&&!hostAllowed();return `<section class="form"><div class="eyebrow">Пульт ведущего</div><h1>${returning?'Этот пульт занят.':'Вечер под вашим управлением.'}</h1><p>${returning?'Откройте эту страницу на прежнем устройстве. Чтобы сменить телефон, нажмите «Выбрать нового ведущего» на телевизоре.':'Управляйте раундами, вопросами, звуком и результатами с телефона.'}</p><button class="primary wide" data-claim ${returning?'disabled':''}>${hostAllowed()?'Я ведущий →':'Ожидаем прежнего ведущего'}</button><p class="hint">Устройство запомнится. При потере сети игра встанет на паузу.</p></section>`}return `<section class="form"><div class="eyebrow">Место за игровым столом</div><h1>Как вас представить?</h1><p>Играйте сами или командой с одного телефона.</p><form id="join-form"><label for="name">Имя или название команды</label><input id="name" name="name" maxlength="36" autocomplete="nickname" value="${esc(storage.get('name')||'')}" placeholder="Например, Мандаринки" required><button class="primary wide" type="submit">Мы в игре →</button></form><p class="hint">Ответы и очки сохраняются при переподключении.</p></section>`}
function home(){return `<section class="hero"><div><div class="eyebrow">${esc(state.quiz.badge||'Время играть')}</div><h1>${esc(state.quiz.subtitle||state.quiz.title)}</h1><p class="lead">Один общий экран. Один телефон на игрока или команду. Много поводов улыбнуться.</p><div class="hero-actions"><a class="button primary" href="/tv">Открыть на телевизоре →</a><a class="button secondary" href="/play">Войти в игру</a></div>${automatic()?'<span class="badge">Режим без ведущего</span>':'<a href="/host">Я ведущий</a>'}</div><div class="ornament" aria-hidden="true"><span>✦</span><b>100<br>200<br>300<br>400<br>500</b></div></section>`}
function automaticScreen(){
 const room=role==='tv',phase=state.phase;
 if(phase==='lobby')return `<section class="auto-lobby"><div><div class="eyebrow">Режим игры</div><h1>Без ведущего</h1><p class="lead">${room?'Подключитесь с телефона. Когда все готовы, нажмите «Начать автоигру» на компьютере.':'Вы в игре. Автоигру запустят на компьютере, когда все будут готовы.'}</p><p class="hint">Вопрос меняется, когда все игроки на связи ответили или пропустили его.</p></div>${room?qrMarkup(info.joinUrl,'Присоединиться','Один телефон на игрока или команду.'):''}</section>${leaderboard('Участники')}`;
 if(phase==='intermission')return `<div class="auto-results" aria-live="polite"><div class="eyebrow">Раунд завершён · ${esc(state.auto.break.title)}</div><h1>Промежуточные результаты</h1><p class="lead">Следующий раунд <strong data-break-timer></strong></p>${leaderboard('Турнирная таблица')}</div>`;
 return `<div class="auto-results"><div class="eyebrow">Квиз завершён</div><h1>Итоги игры</h1>${leaderboard('Финальный счёт')}</div>`;
}
function appearance(){
 const skin=storage.get('skin')||'default';
 document.body.dataset.skin=skin;document.body.dataset.snow=storage.get('snow')==='1'?'on':'off';
 const panel=$('#appearance');if(!panel)return;
 panel.querySelector('select').value=skin;panel.querySelector('input').checked=storage.get('snow')==='1';
}
function roundsScreen(){const rounds=state.rounds||[{id:'default',title:'Пробный тур',status:'pending'}];return `<div class="page-heading"><div><div class="eyebrow">${esc(state.quiz.badge||'Вечер продолжается')}</div><h1>Раунды и результаты</h1><p class="muted">${role==='host'?'Выберите раунд, когда все будут готовы.':'Ведущий скоро начнёт следующий раунд.'}</p></div><span class="badge">${state.players.length} участников</span></div><div class="rounds-layout"><section class="round-list">${rounds.map((r,i)=>`<${role==='host'?'button':'div'} class="round-card ${r.status==='finished'?'finished':r.status==='interrupted'?'interrupted':''}" ${role==='host'?`data-round="${esc(r.id)}" ${r.status==='finished'?'disabled':''}`:''}><span class="round-no">${String(i+1).padStart(2,'0')}</span><span><strong>${esc(r.title)}</strong><small>${r.status==='finished'?'Завершён':r.status==='interrupted'?'Завершён досрочно · продолжить':r.status==='active'?'Продолжить':'Готов к старту'}</small></span><span aria-hidden="true">${r.status==='finished'?'✓':r.status==='interrupted'?'↩':'→'}</span></${role==='host'?'button':'div'}>`).join('')}</section>${leaderboard()}</div>${role==='tv'?qrMarkup(info.joinUrl,'Присоединяйтесь','Имя человека или команды — и вы в игре.',true):''}${role==='host'?scoreEditor()+hostDisplayControls():''}`}
function board(){const round=currentRound(),topics=state.topics.filter(t=>!state.roundId||!t.roundId||t.roundId===state.roundId),qs=state.questions.filter(q=>topics.some(t=>t.id===q.topicId)),prices=round?.prices||[...new Set(qs.map(q=>q.price))].sort((a,b)=>a-b);return `<div class="page-heading"><div><div class="eyebrow">${esc(round?.title||'Игровое табло')}</div><h1>Выбирайте вопрос</h1></div><span class="badge">${qs.filter(q=>state.completed.includes(q.id)).length} / ${qs.length}</span></div><div class="board-scroll"><table class="game-board ${prices.length>6?'dense':''}" style="--column-count:${prices.length}"><thead><tr><th>Темы</th>${prices.map(p=>`<th>${p}</th>`).join('')}</tr></thead><tbody>${topics.map(t=>`<tr><th>${esc(t.title)}</th>${prices.map(price=>{const q=qs.find(q=>q.topicId===t.id&&q.price===price),used=q&&state.completed.includes(q.id);return `<td>${q?`<${role==='host'?'button':'span'} data-question-id="${esc(q.id)}" class="board-value ${used?'used':''}" ${role==='host'?`data-open="${esc(q.id)}" ${used?'disabled':''}`:''}>${used?'':price}</${role==='host'?'button':'span'}>`:'<span class="empty-cell">—</span>'}</td>`}).join('')}</tr>`).join('')}</tbody></table></div>${role==='host'?'<div class="toolbar"><button class="secondary" data-end-round>Завершить раунд досрочно</button></div>':''}<div class="board-bottom">${leaderboard()}${role==='tv'?qrMarkup(info.joinUrl,'Войти в игру','Сканируйте телефоном',true):''}</div>${role==='host'?scoreEditor()+hostDisplayControls():''}`}

function scoreAdjustRow(p){return `<div class="score-edit-row" data-score-player="${esc(p.id)}"><span>${esc(p.name)} <strong data-score-total="${esc(p.id)}">${p.score}</strong></span><div><input type="number" min="1" max="10000" step="100" value="100" aria-label="Величина изменения очков для ${esc(p.name)}" data-adjust-amount="${esc(p.id)}"><button type="button" class="secondary" data-adjust="${esc(p.id)}" data-sign="-1" aria-label="Убрать очки у ${esc(p.name)}">−</button><button type="button" class="secondary" data-adjust="${esc(p.id)}" data-sign="1" aria-label="Добавить очки ${esc(p.name)}">+</button></div></div>`}
function scoreEditor(){return role==='host'?`<details class="score-editor"><summary>Изменить очки участников</summary><p class="hint">Укажите величину изменения и нажмите + или −.</p><div id="score-editor-rows">${state.players.map(scoreAdjustRow).join('')}</div></details>`:''}
const selectionSeen=new Set();let selectionAnimating=false;
function shouldAnimateSelection(next,hasBoard,seen){return !!(role==='tv'&&hasBoard&&next.current?.instanceId&&next.phase==='question'&&!next.paused&&!seen.has(next.current.instanceId))}
function animateSelection(){
 const q=state.current,id=q.instanceId;observeMediaAttempt(q);selectionSeen.add(id);selectionAnimating=true;
 const cell=[...document.querySelectorAll('[data-question-id]')].find(el=>el.dataset.questionId===q.id),rect=cell?.getBoundingClientRect();
 const overlay=document.createElement('div');overlay.className='question-selection';overlay.innerHTML=`<div class="selection-card"><span>Выбран вопрос</span><h2>${esc(q.topic)}</h2><strong>${q.price}</strong><small>очков</small></div>`;document.body.append(overlay);
 const card=overlay.querySelector('.selection-card');const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
 if(rect&&!reduced&&typeof card.animate==='function')card.animate([{transform:`translate(${rect.x+rect.width/2-innerWidth/2}px,${rect.y+rect.height/2-innerHeight/2}px) scale(.25)`,opacity:.4},{transform:'translate(0,0) scale(1)',opacity:1}],{duration:500,easing:'cubic-bezier(.2,.8,.2,1)',fill:'both'});
 setTimeout(()=>{overlay.remove();selectionAnimating=false;render();$('#app').classList.remove('question-enter');void $('#app').offsetWidth;$('#app').classList.add('question-enter');},reduced?150:950);
}

function imageOrVideo(){const q=state.current;if(q.video)return `<div class="visual"><video id="question-video" src="${url(q.video)}" playsinline preload="metadata" ${q.poster?`poster="${url(q.poster)}"`:''}></video></div>`;if(q.audio)return `<div class="visual music-visual"><span class="music-wave" aria-hidden="true">▂ ▆ ▃ ▇ ▄ ▅ ▂</span><strong id="music-stage" class="${Object.keys(q.audio).length===1?'single-fragment':''}">${Object.keys(q.audio).length===1?'♪':q.stage||1}</strong><span>${Object.keys(q.audio).length===1?'Музыкальный фрагмент':'секунд музыки'}</span><p>Слушайте общий экран</p></div>`;return q.image?`<div class="visual"><img id="question-image" src="${url(q.image)}" alt="Изображение к вопросу"></div>`:''}
function choices(){const q=state.current,interactive=role==='play';return `<div class="options" role="group" aria-label="Варианты ответа">${(q.options||[]).map((o,i)=>`<${interactive?'button':'div'} class="option" data-option-id="${esc(o.id)}" ${interactive?`data-choice="${esc(o.id)}" aria-pressed="false"`:''}><span class="option-letter">${String.fromCharCode(65+i)}</span><span>${esc(o.label)}</span></${interactive?'button':'div'}>`).join('')}</div>`}
function questionBody(){const q=state.current,type=answerType(),player=role==='play';
 const late=automatic()&&player&&!state.you?.eligible,multimedia=!!(q.video||q.audio);
 let input='';if(late)input='<div class="oral-instruction"><p>Вы подключились после открытия вопроса. Сможете ответить на следующем вопросе.</p></div>';else if(type==='choice')input=choices();else if(type==='text'&&player)input=`<form id="answer-form" data-attempt-id="${esc(q.instanceId||q.id)}"><label for="answer-text">Ваш ответ</label><input id="answer-text" name="answer" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="300" value="${esc(draft)}" placeholder="Введите ответ"><button type="submit" class="primary wide" data-submit>Отправить ответ</button></form>`;else input=`<div class="oral-instruction"><span aria-hidden="true">✦</span><p>${type==='oral'?'Ответьте вслух. Ведущий отметит результат.':'Участники вводят ответ на телефонах.'}</p></div>`;return `<div class="question-top"><span>${esc(q.topic)} · ${q.price} очков</span><span class="timer" data-timer></span></div><h1 class="question-title">${esc(q.prompt)}</h1><div class="question-layout ${!q.image&&!q.audio&&!q.video?'text-only':''}">${player&&automatic()&&multimedia?'<p class="media-note">Фрагмент на общем экране</p>':player&&q.audio?'':imageOrVideo()}<div class="answer-column">${state.phase==='reveal'?`<section class="answer-box"><div class="eyebrow">Правильный ответ</div><h2>${esc(q.answer||(q.options||[]).find(o=>o.id===q.correctOptionId)?.label)}</h2><p>${esc(q.detail||'')}</p></section>`:''}${input}${player&&!late&&type==='choice'?'<p class="selection-summary" id="selection-summary">Сначала выберите вариант.</p><button class="primary wide" data-submit>Отправить выбранный ответ</button>':''}${automatic()&&player&&!late&&state.phase==='question'?'<button type="button" class="secondary wide skip-button" data-auto-skip>Пропустить</button>':''}
 ${automatic()&&role==='tv'&&multimedia&&state.phase==='question'?'<p id="auto-media-status" class="hint"></p><button class="secondary compact" type="button" data-auto-media-toggle>Пауза фрагмента</button>':''}
 <div id="answer-status" class="answer-status" aria-live="polite"></div>${role==='host'?hostQuestionControls():''}<p class="response-count" id="response-count"></p></div></div>${state.phase==='reveal'?leaderboard():''}`}
function hostQuestionControls(){const q=state.current;return `${q.audio?`<div class="music-controls">${Object.keys(q.audio).map(s=>`<button class="secondary" data-stage="${s}">${Object.keys(q.audio).length===1?(q.audioLabel||'Фрагмент'):s+' сек'}</button>`).join('')}<button class="secondary" data-action="play">↻ Повторить</button></div>`:''}${q.video?'<button class="secondary wide" data-action="playvideo">▶ Воспроизвести видео на ТВ</button>':''}<div class="toolbar">${state.phase==='reveal'?'<button class="primary" data-action="board">К табло →</button>':'<button class="primary" data-action="reveal">Показать ответ</button><button class="secondary" data-action="lock">Закрыть ответы</button><button class="secondary" data-action="extend">+30 секунд</button><button class="secondary" data-action="board">Отложить без очков</button>'}</div>${answerType()==='oral'?`<section class="awards"><h2>Оценка устных ответов</h2>${state.players.map(p=>`<div class="award-row"><span>${esc(p.name)}</span><button class="secondary" data-award="${p.id}" data-correct="true">+${q.price}</button><button class="secondary" data-award="${p.id}" data-correct="false">Не засчитать</button><small data-award-status="${p.id}"></small></div>`).join('')}</section>`:''}${scoreEditor()}<aside class="host-answer">Только для ведущего: <strong>${esc(q.answer)}</strong><p id="host-answers"></p></aside>${hostDisplayControls()}`}
function hostDisplayControls(){return `<details class="display-controls"><summary>Телевизор и звук</summary><div class="control-grid"><button class="secondary" data-sound-toggle>Звук</button><button class="secondary" data-music-toggle>Фоновая музыка</button><button class="secondary" data-fullscreen-toggle>На весь экран</button></div><label class="volume-label">Громкость фона <input type="range" min="0" max="0.3" step="0.01" id="music-volume" value="${state.display?.musicVolume??0.1}"></label><p id="tv-status" class="hint"></p></details>`}
function player(){if(!state.you)return automatic()&&state.phase==='finished'?automaticScreen():login();const p=state.you;return `<section class="player-shell"><div class="player-heading"><span>${esc(p.name)}</span><strong id="my-score">${p.score} очков</strong></div>${state.current?questionBody():automatic()?automaticScreen():`<section class="waiting"><span aria-hidden="true">✦</span><h1>${state.phase==='rounds'?'Между раундами':'Вы в игре'}</h1><p>Смотрите на общий экран. Ведущий выбирает следующий вопрос.</p></section>${leaderboard()}`}</section>`}
function screenSignature(){return [role,state.gameId,state.mode,state.phase,state.current?.id,state.current?.instanceId,state.current?.answerType,state.isHost,!!state.you,isPaused(),role==='tv'&&pairingNeeded(),role==='host'&&!state.isHost&&hostAllowed(),state.roundId].join('|')}
function emptyScreen(){return `<section class="hero"><div><div class="eyebrow">Local Party Quiz</div><h1>Игра ещё не подготовлена</h1><p class="lead">На компьютере остановите игровой сервер, откройте редактор, заполните вопросы или импортируйте архив .quiz, затем нажмите «Подготовить игру».</p></div></section>`}
function render(){if(!state)return;if(selectionAnimating)return;if(shouldAnimateSelection(state,!!document.querySelector('#app .game-board'),selectionSeen)){animateSelection();return;}if(role==='tv'&&(isPaused()||pairingNeeded())&&!mediaPause){const previousVideo=$('#question-video');mediaPause={instanceId:state.current?.instanceId,audioPlaying:!audio.paused&&!audio.ended,audioTime:audio.currentTime,videoPlaying:!!previousVideo&&!previousVideo.paused&&!previousVideo.ended,videoTime:previousVideo?.currentTime||0};if(!soundPriming)audio.pause();previousVideo?.pause()}if(touching){deferred=true;return}const qkey=state.gameId+'.'+(state.current?.instanceId||state.current?.id||'none');if(qkey!==questionKey){questionKey=qkey;selected=storage.get('choice.'+qkey)||'';draft=storage.get('draft.'+qkey)||''}if(pending&&(pending.gameId!==state.gameId||pending.questionId!==state.current?.id||(pending.attemptId&&pending.attemptId!==state.current?.instanceId)||state.you?.submitted||state.you?.submission!=null)){pending=null;storage.del('pending')}const signature=screenSignature();if(signature!==screenKey){screenKey=signature;let html;if(state.quiz.emptyTemplate)html=emptyScreen();else if(role==='home')html=home();else if(role==='tv'&&pairingNeeded())html=pairingScreen();else if(role==='host'&&automatic())html='<section class="waiting"><h1>Игра без ведущего</h1><p>Запуск и настройки режима доступны в приложении на компьютере.</p><a class="button primary" href="/tv">Открыть общий экран</a></section>';
 else if(role==='host'&&!state.isHost)html=login();else if(role==='play')html=player();else if(automatic()&&!state.current)html=automaticScreen();else if(state.phase==='rounds')html=roundsScreen();else if(state.current)html=questionBody();else html=board();$('#app').innerHTML=html;window.scrollTo({top:0,behavior:'instant'})}patch();updateMedia()}
function patch(){if(!state||touching||selectionAnimating){deferred=true;return}$('#pause-overlay').hidden=!!state.quiz.emptyTemplate||!isPaused()||role==='tv'||role==='home'||(role==='host'&&!state.isHost);const editRows=$('#score-editor-rows');if(editRows){for(const p of state.players){if(![...editRows.children].some(el=>el.dataset.scorePlayer===p.id))editRows.insertAdjacentHTML('beforeend',scoreAdjustRow(p));}document.querySelectorAll('[data-score-total]').forEach(el=>{const p=state.players.find(p=>p.id===el.dataset.scoreTotal);if(p)el.textContent=p.score;});}const score=$('#my-score');if(score&&state.you)score.textContent=state.you.score+' очков';const scores=$('#scores');if(scores&&!scores.contains(document.activeElement))scores.innerHTML=scoreRows();updateTimer();const q=state.current;if(q){const accepted=state.you?.submission,submitted=state.you?.submitted||accepted!=null,disabled=state.phase!=='question'||isPaused()||submitted||!!pending;const skip=$('[data-auto-skip]');if(skip)skip.disabled=disabled;document.querySelectorAll('[data-choice]').forEach(button=>{const id=button.dataset.choice,chosen=(accepted||selected)===id;button.classList.toggle('selected',chosen);button.classList.toggle('correct',state.phase==='reveal'&&id===q.correctOptionId);button.classList.toggle('wrong',state.phase==='reveal'&&chosen&&id!==q.correctOptionId);button.disabled=disabled;button.setAttribute('aria-pressed',String(chosen))});const summary=$('#selection-summary');if(summary)summary.textContent=selected?'Выбрано: '+(q.options||[]).find(o=>o.id===selected)?.label:'Сначала выберите вариант.';document.querySelectorAll('[data-submit]').forEach(b=>b.disabled=disabled||(answerType()==='choice'?!selected:!draft.trim()));const input=$('#answer-text');if(input)input.disabled=disabled;const status=$('#answer-status');if(status){let text='';if(state.you?.skipped)text='Вопрос пропущен.';else if(submitted)text=state.phase==='reveal'?(state.you?.correct===true?'Верно! Очки начислены.':automatic()?'Ответ не совпал.':'Ответ сохранён. Результат — на общем экране.'):'✓ Ответ принят и сохранён.';else if(pending)text='Отправляем ответ. При восстановлении сети попробуем снова.';else if(answerType()==='oral'&&state.phase==='reveal')text=state.you?.awarded?'Ведущий засчитал ответ: +'+state.you.awarded+' очков.':'Результат отмечает ведущий.';else if(state.phase==='locked')text='Приём ответов завершён.';status.textContent=text}const count=$('#response-count');if(count)count.textContent=`Ответили ${q.answerCount||0} из ${q.expectedCount??state.players.length}`;const stage=$('#music-stage');if(stage&&!automatic())stage.textContent=Object.keys(q.audio||{}).length===1?'♪':q.stage||1;const image=$('#question-image');if(image&&q.image&&image.getAttribute('src')!==q.image)image.src=q.image;const hostAnswers=$('#host-answers');if(hostAnswers)hostAnswers.textContent=(state.hostAnswers||[]).map(a=>{const p=state.players.find(p=>p.id===a.playerId);return `${p?.name||'Игрок'}: ${(q.options||[]).find(o=>o.id===a.optionId)?.label||a.text||a.optionId||''}`}).join(' · ');const awards=state.hostAwards||q.awards||{};document.querySelectorAll('[data-award]').forEach(b=>b.disabled=Object.hasOwn(awards,b.dataset.award)&&awards[b.dataset.award]===(b.dataset.correct==='true'));document.querySelectorAll('[data-award-status]').forEach(el=>{const value=awards[el.dataset.awardStatus];el.textContent=value===undefined?'':value?'Отмечено верно':'Отмечено неверно'});}const display=state.display||{};const s=$('[data-sound-toggle]');if(s)s.textContent=display.soundEnabled?'Выключить звук':'Включить звук';const m=$('[data-music-toggle]');if(m)m.textContent=display.musicEnabled?'Выключить фон':'Включить фон';const f=$('[data-fullscreen-toggle]');if(f)f.textContent=display.fullscreenRequested?'Выйти из полного экрана':'На весь экран';const ts=$('#tv-status');if(ts){const tv=state.tvStatus||{};ts.textContent=tv.connected===false?'ТВ не подключён.':('Звук: '+(!display.soundEnabled?'выключен':tv.autoplayBlocked?'требуется нажатие на ТВ':tv.soundReady?'готов':'проверяется')+' · Полный экран: '+(tv.fullscreen?'включён':!display.fullscreenRequested?'выключен':tv.fullscreenBlocked?'требуется нажатие или настройка браузера ТВ':'ожидание'));}}
function updateTimer(){
 const breakTimer=$('[data-break-timer]');
 if(breakTimer)breakTimer.textContent='через '+Math.max(0,Math.ceil((state.auto.nextAt-(Date.now()+clockOffset))/1000))+' сек';
 const q=state?.current;if(!q)return;
 if(automatic()){
  document.querySelectorAll('[data-timer]').forEach(el=>{el.textContent=state.phase==='reveal'?'Ответ раскрыт':'Приём ответов';});return;
 }const seconds=Math.max(0,Math.ceil((q.closesAt-(Date.now()+clockOffset))/1000));document.querySelectorAll('[data-timer]').forEach(el=>{el.textContent=isPaused()?'Пауза':state.phase==='reveal'?'Ответ раскрыт':state.phase==='locked'?'Ответы закрыты':seconds+' сек';el.classList.toggle('urgent',seconds<11&&state.phase==='question')})}
const tvFullscreen=()=>!!(document.fullscreenElement||document.webkitFullscreenElement||document.webkitIsFullScreen);
async function reportTv(){if(role!=='tv')return;try{await api('/api/tv/status',{soundReady,fullscreen:tvFullscreen(),autoplayBlocked:autoplayBlocked||!!autoMediaStatus?.needsSound,fullscreenBlocked,videoPlaying:!!$('#question-video')&&!$('#question-video').paused})}catch{}}
function activation(show){const panel=$('#tv-activation');if(panel)panel.hidden=role!=='tv'||!show}
function refreshActivation(){
 if(role!=='tv'||!state)return;const d=state.display||{},sound=d.soundEnabled&&(autoplayBlocked||autoMediaStatus?.needsSound),full=d.fullscreenRequested&&fullscreenBlocked&&!tvFullscreen();
 const hint=$('#tv-activation-hint');if(hint)hint.textContent=full&&sound?'Браузер заблокировал звук и полный экран. Нажмите один раз на телевизоре.':full?'Браузер требует действия на ТВ для полного экрана. Если функция не поддерживается, включите полный экран средствами телевизора.':'Браузер заблокировал звук. Нажмите один раз на телевизоре.';
 const button=$('[data-tv-activate]');if(button)button.textContent=full?'Начать показ':'Включить звук';
 activation(sound||full);
}
function requestTvFullscreen(){
 if(role!=='tv'||!state?.display?.fullscreenRequested||tvFullscreen()||fullscreenPending)return Promise.resolve();
 const root=document.documentElement,request=root?.requestFullscreen||root?.webkitRequestFullscreen||root?.webkitRequestFullScreen;
 if(!request){fullscreenBlocked=true;refreshActivation();reportTv();return Promise.resolve();}
 fullscreenPending=true;
 let result;try{result=request.call(root);}catch(error){result=Promise.reject(error);}
 return Promise.resolve(result).then(()=>{fullscreenBlocked=!tvFullscreen();},()=>{fullscreenBlocked=true;}).finally(()=>{fullscreenPending=false;refreshActivation();reportTv();});
}
function changeTvFullscreen(){
 if(role!=='tv')return;fullscreenBlocked=!!state?.display?.fullscreenRequested&&!tvFullscreen();refreshActivation();reportTv();
}
async function playAudio(src){if(!src)return;soundPriming=false;audio.src=src;try{await audio.play();soundReady=true;autoplayBlocked=false;}catch(error){if(error?.name!=='AbortError')autoplayBlocked=true;}refreshActivation();reportTv();}
let mediaAttempt='',observedAudio=0,observedVideo=0;
function observeMediaAttempt(q){if((q?.instanceId||'')!==mediaAttempt){mediaAttempt=q?.instanceId||'';observedAudio=q?.audioSeq||0;observedVideo=q?.videoSeq||0;soundPriming=false;audio.pause();return true}return false}
let autoMediaStatus=null,autoLocalPause='',activeAutoQuestion='';
const autoMedia=createAutoMedia({
 report(message){if(message)notify(message);else if(!autoMediaStatus?.needsSound)soundReady=true;reportTv();},
 update(status){
  autoMediaStatus=status;
  const hint=$('#auto-media-status'),stage=$('#music-stage');
  if(stage&&status?.seconds&&Object.keys(state.current?.audio||{}).length>1)stage.textContent=status.seconds;
  if(hint)hint.textContent=status?.paused?'Фрагмент на паузе':status?.gap?'Пауза перед следующим воспроизведением':status?.needsSound?'Нажмите «Включить звук» на этом экране.':'Фрагмент повторяется автоматически';
  const button=$('[data-auto-media-toggle]');if(button)button.textContent=autoLocalPause===state?.current?.instanceId?'Продолжить фрагмент':'Пауза фрагмента';
  refreshActivation();
 },
});
function updateAutoMedia(q,video,d){
 const key=state.phase==='question'&&q?.instanceId;
 if(video&&!url(q?.video))video=null;
 if(!key||!d.soundEnabled||(!video&&!q.audio)){autoMedia.stop();activeAutoQuestion='';return;}
 activeAutoQuestion=key;
 autoMedia.sync({key,element:video||audio,clips:video?[{src:q.video}]:soundClips(q.audio),kind:video?'video':'audio'},document.hidden||!connected||autoLocalPause===key);
}
function stopStaleAutoMedia(next){
 if(role==='tv'&&activeAutoQuestion&&(next.mode!=='automatic'||next.phase!=='question'||next.current?.instanceId!==activeAutoQuestion)){autoMedia.stop();activeAutoQuestion='';}
}
function updateMedia(){
 if(role!=='tv')return;
 const d=state.display||{soundEnabled:true},q=state.current,video=q?.video?$('#question-video'):null;
 const newAttempt=observeMediaAttempt(q),audioChanged=!newAttempt&&(q?.audioSeq||0)!==observedAudio,videoChanged=!newAttempt&&(q?.videoSeq||0)!==observedVideo;
 observedAudio=q?.audioSeq||0;observedVideo=q?.videoSeq||0;
 if(!automatic()){audio.muted=!d.soundEnabled;if(video)video.muted=!d.soundEnabled;}if(!soundPriming)music.muted=!d.soundEnabled;
 const mediaQuestion=!!(q?.audio||q?.video),source=state.quiz.backgroundMusic?.src||state.quiz.theme?.backgroundMusic?.src;
 if(source&&music.getAttribute('src')!==source)music.src=source;
 music.volume=Math.min(.3,Number(d.musicVolume??state.quiz.backgroundMusic?.volume??.1));
 if(!source&&music.getAttribute('src')){music.pause();music.removeAttribute('src');music.load();}
 if(!mediaQuestion&&source&&d.musicEnabled&&d.soundEnabled&&(!isPaused()||!hasOwner())){
  if(music.paused&&!soundPriming)music.play().then(()=>{soundReady=true;autoplayBlocked=false;refreshActivation();reportTv();}).catch(error=>{if(error?.name!=='AbortError'){autoplayBlocked=true;refreshActivation();reportTv();}});
 }else if(!soundPriming||!d.soundEnabled)music.pause();
 // Opening, reloading, unlocking sound and returning from a pause never issue a play command.
 mediaPause=null;
 if(automatic())updateAutoMedia(q,video,d);
 else if(isPaused()||pairingNeeded()||!d.soundEnabled){if(!soundPriming||!d.soundEnabled)audio.pause();video?.pause();}
 else{
  if(!q?.audio&&!soundPriming)audio.pause();
  if(q?.audio&&audioChanged&&observedAudio>0)playAudio(q.audio[String(q.stage||1)]);
  if(video&&videoChanged&&observedVideo>0)video.play().then(()=>{soundReady=true;autoplayBlocked=false;refreshActivation();reportTv();}).catch(error=>{if(error?.name!=='AbortError'){autoplayBlocked=true;refreshActivation();reportTv();}});
 }
 if(d.fullscreenSeq!==undefined&&d.fullscreenSeq!==lastFullscreen){lastFullscreen=d.fullscreenSeq;if(d.fullscreenRequested)requestTvFullscreen();else{fullscreenBlocked=false;const exit=document.exitFullscreen||document.webkitExitFullscreen||document.webkitCancelFullScreen;if(tvFullscreen()&&exit)try{Promise.resolve(exit.call(document)).catch(()=>{});}catch{}}}
 refreshActivation();
}

async function sync(force=false){if(syncing){syncAgain=syncAgain||force;return}syncing=true;try{const next=await api('/api/state');clockOffset=next.serverTime-Date.now();setConnection(true);const changed=!state||next.revision!==state.revision||next.isHost!==state.isHost||next.you?.id!==state.you?.id;const titleChanged=state?.quiz?.title!==next.quiz?.title||state?.mode!==next.mode;stopStaleAutoMedia(next);state=next;applyTheme();if(titleChanged){frame();screenKey='';}if(force||changed)render();else{patch();if(automatic()&&role==='tv')updateMedia()}}catch{setConnection(false)}finally{syncing=false}if(syncAgain){syncAgain=false;return sync(true)}flushPending()}
async function heartbeat(){if(role!=='host'||!hostToken||automatic())return;try{const next=await api('/api/host/heartbeat',{});if(next?.quiz){const titleChanged=state?.quiz?.title!==next.quiz?.title;state=next;applyTheme();if(titleChanged){frame();screenKey='';}render()}else sync()}catch(e){if(e.status===403){hostToken=null;storage.del('host');sync(true)}else setConnection(false)}}
async function flushPending(){if(flushing||!pending||!state?.you||state.phase!=='question'||isPaused()||pending.questionId!==state.current?.id)return;flushing=true;try{await api('/api/answer',{questionId:pending.questionId,attemptId:pending.attemptId,...(pending.type==='skip'?{skip:true}:pending.type==='text'?{text:pending.text}:{optionId:pending.optionId})});pending=null;storage.del('pending');await sync(true)}catch(e){if(e.status){notify(e.message);pending=null;storage.del('pending');await sync(true)}else setConnection(false)}finally{flushing=false}}
function submitAnswer(skip=false){
 if(!state?.current||state.phase!=='question'||isPaused()||pending||state.you?.submitted||state.you?.submission!=null||(automatic()&&!state.you?.eligible))return;
 if(!skip){if(answerType()==='choice'&&!selected)return;if(answerType()==='text'&&!draft.trim())return;}pending={gameId:state.gameId,questionId:state.current.id,attemptId:state.current.instanceId,type:skip?'skip':answerType(),optionId:selected,text:draft};storage.set('pending',JSON.stringify(pending));patch();flushPending()}
async function command(body){if(busy)return;if(state.current&&['award','lock','reveal','board','stage','play','playvideo','extend'].includes(body.action))Object.assign(body,{questionId:state.current.id,attemptId:state.current.instanceId});busy=true;try{await api('/api/host/action',body);await sync(true)}catch(e){notify(e.message)}finally{busy=false}}
document.addEventListener('pointerdown',e=>{clearTimeout(gestureTimer);touching=true;touchTarget=e.target.closest('button');gesture={button:touchTarget,signature:state?screenSignature():''}},{capture:true});
function releaseGesture(delay=0){clearTimeout(gestureTimer);gestureTimer=setTimeout(()=>{touching=false;touchTarget=null;gesture=null;if(deferred){deferred=false;render()}},delay)}
document.addEventListener('pointerup',()=>releaseGesture(650),{capture:true});document.addEventListener('pointercancel',()=>releaseGesture(0),{capture:true});
document.addEventListener('input',e=>{if(e.target.id==='answer-text'){draft=e.target.value;storage.set('draft.'+questionKey,draft);const b=$('[data-submit]');if(b)b.disabled=!draft.trim()||isPaused()}});
document.addEventListener('change',e=>{
 if(e.target.id==='skin'){storage.set('skin',e.target.value);appearance();}
 if(e.target.id==='snow-choice'){storage.set('snow',e.target.checked?'1':'0');appearance();}
 if(e.target.id==='music-volume')command({action:'music',enabled:true,volume:Number(e.target.value)})});
document.addEventListener('submit',async e=>{if(e.target.id==='answer-form'){e.preventDefault();if(e.target.dataset.attemptId!==(state.current?.instanceId||state.current?.id)){notify('Вопрос изменился. Проверьте новый экран.');return}submitAnswer();return}if(e.target.id!=='join-form')return;e.preventDefault();if(busy)return;busy=true;try{const result=await api('/api/join',{name:new FormData(e.target).get('name'),token:playerToken});playerToken=result.token;storage.set('player',playerToken);storage.set('name',result.player.name);screenKey='';await sync(true)}catch(error){notify(error.message)}finally{busy=false}});
document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b||b.disabled)return;if(gesture&&(gesture.button!==b||gesture.signature!==screenSignature())){e.preventDefault();notify('Экран обновился. Нажмите ещё раз.');return;}
if(b.hasAttribute('data-appearance')){
 const panel=$('#appearance');panel.hidden=!panel.hidden;b.setAttribute('aria-expanded',String(!panel.hidden));return;
}
if(b.hasAttribute('data-auto-skip')){submitAnswer(true);return;}
if(b.hasAttribute('data-auto-media-toggle')){
 const id=state.current?.instanceId;autoLocalPause=autoLocalPause===id?'':id;updateMedia();return;
}
if(b.dataset.choice){selected=b.dataset.choice;storage.set('choice.'+questionKey,selected);patch();return}
if(b.hasAttribute('data-submit')){e.preventDefault();submitAnswer();return}
if(b.hasAttribute('data-claim')){try{const code=new URLSearchParams(location.search).get('pairingCode')||new URLSearchParams(location.search).get('code')||new URLSearchParams(location.search).get('pair')||state.host?.pairingCode;const result=await api('/api/host/claim',{pairingCode:code,token:hostToken});hostToken=result.token;storage.set('host',hostToken);await heartbeat();screenKey='';await sync(true)}catch(error){notify(error.message)}return}
if(b.hasAttribute('data-replace')){try{await api('/api/host/replace',{pairingCode:state.host.pairingCode});await sync(true)}catch(error){notify(error.message)}return}
if(b.hasAttribute('data-tv-activate')){activateTvSound();return}
if(role!=='host'||!state.isHost)return;
if(b.dataset.adjust){const input=[...document.querySelectorAll('[data-adjust-amount]')].find(el=>el.dataset.adjustAmount===b.dataset.adjust);const amount=Number(input?.value);if(!Number.isInteger(amount)||amount<1||amount>10000){notify('Введите целое число от 1 до 10000');return}return command({action:'adjust',playerId:b.dataset.adjust,delta:amount*Number(b.dataset.sign)})}if(b.dataset.open)return command({action:'open',questionId:b.dataset.open});if(b.dataset.round)return command({action:'startRound',roundId:b.dataset.round});if(b.dataset.action)return command({action:b.dataset.action});if(b.dataset.stage)return command({action:'stage',stage:Number(b.dataset.stage)});if(b.hasAttribute('data-end-round'))return command({action:'endRound'});if(b.dataset.award)return command({action:'award',playerId:b.dataset.award,correct:b.dataset.correct==='true'});if(b.hasAttribute('data-sound-toggle'))return command({action:'sound',enabled:!state.display?.soundEnabled});if(b.hasAttribute('data-music-toggle'))return command({action:'music',enabled:!state.display?.musicEnabled,volume:state.display?.musicVolume??.1});if(b.hasAttribute('data-fullscreen-toggle'))return command({action:'fullscreen',enabled:!state.display?.fullscreenRequested});});
document.addEventListener('click',()=>releaseGesture(0));
audio.addEventListener('error',()=>{if(role==='tv'&&!automatic()){notify('Не удалось загрузить звуковой фрагмент');reportTv()}});document.addEventListener('fullscreenchange',changeTvFullscreen);document.addEventListener('webkitfullscreenchange',changeTvFullscreen);document.addEventListener('error',event=>{if(event.target?.id==='question-video'&&!automatic()){notify('Не удалось воспроизвести видео. Ведущий может перейти к ответу.');reportTv()}},true);

async function activateTvSound(autoAttempt=false){
 if(role!=='tv'||!state)return;
 // Request fullscreen in the same activation as media, never consume a gesture
 // by awaiting a network call first. Keep a deliberate host mute intact.
 if(automatic()&&!autoAttempt&&state.display?.soundEnabled){
  const media=autoMedia.enableSound();
  if(media){autoplayBlocked=false;const fullscreen=requestTvFullscreen();refreshActivation();await fullscreen;return;}
 }
 let fullscreen;
 if(!state.display?.soundEnabled){autoplayBlocked=false;refreshActivation();await requestTvFullscreen();reportTv();return;}
 if(soundPriming){await requestTvFullscreen();return;}
 const q=state.current,mediaQuestion=!!(q?.audio||q?.video),bg=state.quiz.backgroundMusic?.src||state.quiz.theme?.backgroundMusic?.src;
 const allowBackground=!!bg&&!mediaQuestion&&state.display?.musicEnabled!==false&&(!isPaused()||!hasOwner());
 const needsAudio=!soundReady||autoplayBlocked,canPrime=needsAudio&&(audio.paused!==false||audio.ended)&&!foregroundPlaying;
 if(!canPrime&&!allowBackground){await requestTvFullscreen();refreshActivation();reportTv();return;}
 soundPriming=true;let primed=false;const starts=[];
 try{
  if(canPrime){audio.muted=false;audio.volume=1;audio.src='/media/unlock.wav';primed=true;starts.push(Promise.resolve(audio.play()).then(()=>true));}
  if(bg&&(!autoAttempt||allowBackground)&&(!mediaQuestion||!autoAttempt)){
   if(music.getAttribute('src')!==bg)music.src=bg;
   music.muted=!allowBackground;music.volume=allowBackground?Number(state.display?.musicVolume??.1):0;
   starts.push(Promise.resolve(music.play()).then(()=>true));
  }
  fullscreen=requestTvFullscreen();
  const results=await Promise.allSettled(starts);
  // A new host command may have replaced the silent probe in the meantime.
  if(primed&&soundPriming)audio.pause();
  const currentMedia=!!(state.current?.audio||state.current?.video),currentDisplay=state.display||{};
  if(currentMedia||!currentDisplay.musicEnabled||!currentDisplay.soundEnabled||(isPaused()&&hasOwner()))music.pause();
  music.muted=!currentDisplay.soundEnabled;music.volume=Number(currentDisplay.musicVolume??.1);
  if(results.some(r=>r.status==='fulfilled'))soundReady=true;
  const blocked=results.some(r=>r.status==='rejected'&&r.reason?.name!=='AbortError');
  if(soundPriming)autoplayBlocked=blocked;
 }catch(error){if(soundPriming&&error?.name!=='AbortError')autoplayBlocked=true;}
 finally{soundPriming=false;refreshActivation();reportTv();}
 await (fullscreen||requestTvFullscreen());refreshActivation();
}
function duckBackground(){if(state?.current?.audio||state?.current?.video)music.pause()}
for(const event of ['playing','pause','ended'])audio.addEventListener(event,duckBackground);
document.addEventListener('playing',duckBackground,true);document.addEventListener('ended',duckBackground,true);

async function init(){try{info=await api('/api/info');if(role==='play')try{const p=await api('/api/join',{token:playerToken,name:storage.get('name')||''});playerToken=p.token;storage.set('player',p.token);storage.set('name',p.player.name)}catch{}state=await api('/api/state');clockOffset=state.serverTime-Date.now();connected=true;applyTheme();frame();appearance();if(role==='tv'){observeMediaAttempt(state.current);lastFullscreen=state.display?.fullscreenSeq??0;if(!automatic()||!state.current?.audio&&!state.current?.video)void activateTvSound(true);else void requestTvFullscreen();}render();const events=new EventSource('/api/events');events.onmessage=()=>sync();events.onopen=()=>{setConnection(true);sync(true)};events.onerror=()=>setConnection(false);setInterval(()=>sync(),2500);setInterval(updateTimer,250);if(role==='tv')setInterval(()=>patch(),8000);if(role==='host'){await heartbeat();setInterval(heartbeat,2000)}if(role==='tv')setInterval(reportTv,4000);window.addEventListener('online',()=>{heartbeat();sync(true)});window.addEventListener('offline',()=>setConnection(false));document.addEventListener('visibilitychange',()=>{if(document.hidden&&role==='tv'&&automatic())autoMedia.setPaused(true);else if(!document.hidden){heartbeat();sync(true)}})}catch(error){$('#app').innerHTML='<section class="form"><h1>Нет связи с сервером</h1><p>Проверьте Wi-Fi и обновите страницу.</p><a class="button primary" href="'+location.pathname+'">Попробовать снова</a></section>'}}
init();
