(function(){
  var App = window.App || null; // мост к Android (MainActivity.Bridge); в обычном браузере его нет
  function $(id){ return document.getElementById(id); }
  function pad(n){ return (n<10?'0':'')+n; }
  function each(list, fn){ Array.prototype.forEach.call(list, fn); }
  function extend(){ var o={}; for(var i=0;i<arguments.length;i++){ var s=arguments[i]; if(s) for(var k in s) if(Object.prototype.hasOwnProperty.call(s,k)) o[k]=s[k]; } return o; }
  function clone(o){ return JSON.parse(JSON.stringify(o)); }
  function esc(t){ return String(t==null?'':t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function keyOf(d){ return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()); }
  function fromKey(k){ var p=k.split('-'); return new Date(+p[0], +p[1]-1, +p[2]); }
  function addDays(k,n){ var d=fromKey(k); d.setDate(d.getDate()+n); return keyOf(d); }
  function hm(iso){ if(!iso) return null; var d=new Date(iso); return pad(d.getHours())+':'+pad(d.getMinutes()); }
  function fmtDur(min){ if(min==null||!isFinite(min)||min<=0) return '—'; min=Math.round(min); return Math.floor(min/60)+' ч '+pad(min%60); }
  function closestAttr(el, attr, stop){ while(el && el!==stop && el.getAttribute && el.getAttribute(attr)==null) el=el.parentNode; return (el && el!==stop && el.getAttribute) ? el : null; }
  var DOW = ['вс','пн','вт','ср','чт','пт','сб'];
  var MON = ['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'];
  var CUTOFF = 5; // отбой до 5:00 считается вечером предыдущего дня
  var COLORS = ['dawn','night','tulsi','rose','teal'];
  var TYPE_NAME = {counter:'счётчик', timer:'таймер', check:'отметка'};

  // ---------- состояние ----------
  // practices: [{id, name, type:'counter'|'timer'|'check', color, goal, unit, steps:[1,4,8], hidden}]
  // days[k] = {date, wake, sleep, v:{ <id>: число | {min, start, ses:[{from,min}]} | ISO-время отметки }}
  function defaultPractices(){ return [
    {id:'japa',  name:'Джапа',           type:'counter', color:'tulsi', goal:16, unit:'кругов', steps:[1,4,8]},
    {id:'read',  name:'Чтение книг',     type:'timer',   color:'dawn'},
    {id:'sloka', name:'Повторение шлок', type:'timer',   color:'night'}
  ]; }
  function defaultAlarm(){ return {on:false, h:7, m:0, sound:'birds_bells', customUri:'', customName:'', seconds:60, fade:true}; }
  function defaultBed(){ return {on:false, time:'20:00', days:[true,true,true,true,true,true,true], pre:true, speak:true, tts:true}; }
  function defaultThoughts(){ return DEFAULT_THOUGHTS.map(function(t,i){ return {id:'n'+(i+1), text:t}; }); }
  var state = {sleepOn:true, practices:defaultPractices(), welcomed:false, alarm:defaultAlarm(), bed:defaultBed(), thoughts:defaultThoughts()};
  var days = {};
  function todayKey(){ return keyOf(new Date()); }
  var cur = todayKey(), lastToday = cur;

  function pById(id){ for(var i=0;i<state.practices.length;i++) if(state.practices[i].id===id) return state.practices[i]; return null; }
  function visible(){ return state.practices.filter(function(p){ return !p.hidden; }); }
  function day(k){ return days[k] || {date:k, wake:null, sleep:null, v:{}}; }
  function val(k,id){ var v=day(k).v; return v ? v[id] : undefined; }
  function tv(k,id){ var t=val(k,id); return (t && typeof t==='object') ? t : {min:0, start:null, ses:[]}; }

  // записи из первой версии (japa, readMin, readStart, sessions, sloka…) → новая схема
  function migrateDay(d){
    if(!d || !d.date) return null;
    if(d.v) return d;
    var v={};
    if(d.japa) v.japa=d.japa;
    if(d.readMin || d.readStart || (d.sessions && d.sessions.length)) v.read={min:d.readMin||0, start:d.readStart||null, ses:d.sessions||[]};
    if(d.slokaMin || d.slokaStart || (d.slokaSessions && d.slokaSessions.length)) v.sloka={min:d.slokaMin||0, start:d.slokaStart||null, ses:d.slokaSessions||[]};
    return {date:d.date, wake:d.wake||null, sleep:d.sleep||null, v:v};
  }

  function setStatus(t,err){ each([$('status'),$('status2'),$('status3')], function(s){ s.textContent=t||''; s.className='status'+(err?' err':''); }); }

  // ---------- хранение ----------
  var LSK = 'sadhana-v1';
  function snapshot(){ var list=[]; for(var k in days) list.push(days[k]); return JSON.stringify({app:'sadhana', version:2, sleepOn:state.sleepOn, welcomed:state.welcomed, alarm:state.alarm, bed:state.bed, thoughts:state.thoughts, practices:state.practices, days:list}); }
  function loadAll(){
    var raw=null;
    try{ raw = App ? App.load() : localStorage.getItem(LSK); }catch(e){}
    if(!raw) return false;
    try{
      var o=JSON.parse(raw);
      if(o.practices && o.practices.length!=null){ state.practices=o.practices; }
      else { state.welcomed=true; var j=pById('japa'); if(o.goal && j) j.goal=o.goal; } // данные первой версии
      if(o.sleepOn===false) state.sleepOn=false;
      if(o.alarm) state.alarm=extend(defaultAlarm(), o.alarm);
      if(o.bed) state.bed=extend(defaultBed(), o.bed);
      if(o.thoughts && o.thoughts.length!=null) state.thoughts=o.thoughts;
      if(o.welcomed) state.welcomed=true;
      (o.days||[]).forEach(function(d){ d=migrateDay(d); if(d) days[d.date]=d; });
      return true;
    }catch(e){ setStatus('Не удалось прочитать сохранённые записи.', true); return false; }
  }
  var saveTimer=null;
  function saveNow(){
    clearTimeout(saveTimer); saveTimer=null;
    try{ if(App) App.save(snapshot()); else localStorage.setItem(LSK, snapshot()); }
    catch(e){ setStatus('Не удалось сохранить запись.', true); }
  }
  function persist(debounce){ clearTimeout(saveTimer); if(debounce) saveTimer=setTimeout(saveNow,600); else saveNow(); }
  function setDay(k, patch, debounce){ days[k]=extend(day(k), patch); render(); persist(debounce); }
  function setVal(k, id, value, debounce){ var d=day(k), v=extend(d.v); v[id]=value; setDay(k,{v:v},debounce); }
  document.addEventListener('visibilitychange', function(){ if(document.visibilityState==='hidden' && saveTimer) saveNow(); });
  window.flush = function(){ if(saveTimer) saveNow(); };

  // ---------- подъём / отбой ----------
  $('btnWake').onclick = function(){
    if(alarmInfo().ringing) stopRing();
    if(cur===todayKey()) setDay(cur,{wake:new Date().toISOString()});
    else $('inWake').focus();
  };
  // «Лёг» в момент ms: отметка отбоя за нужный день и утренний будильник
  function markSleep(ms){
    var t=new Date(ms), k=t.getHours()<CUTOFF ? keyOf(new Date(ms-CUTOFF*3600e3)) : keyOf(t);
    cur=k;
    if(hasAlarm && state.alarm.on) setAlarmAt(ms + ((+state.alarm.h||0)*60 + (+state.alarm.m||0))*60000);
    setDay(k,{sleep:t.toISOString()});
    if(hasBed){ try{ App.bedDone(); }catch(e){} bedShown=0; showBed(false); }
  }
  $('btnSleep').onclick = function(){
    var now=new Date(), early=now.getHours()<CUTOFF, k=early?addDays(todayKey(),-1):todayKey();
    if(cur===todayKey() || (early && cur===k)) markSleep(now.getTime());
    else $('inSleep').focus();
  };

  // ---------- будильник после отбоя (только в Android-приложении) ----------
  var hasAlarm = !!(App && App.setAlarm);
  var SOUNDS = [['birds_bells','Птички и колокольчики'],['birds','Только птички'],['bells','Колокольчики'],['bowl','Поющая чаша']];
  var info = {at:0, ringing:false};
  function alarmInfo(){
    if(!hasAlarm) return info;
    try{ info = JSON.parse(App.alarmInfo()); }catch(e){}
    return info;
  }
  function soundValue(){ var a=state.alarm; return (a.sound==='custom' && a.customUri) ? a.customUri : (a.sound==='custom' ? 'birds_bells' : a.sound); }
  function setAlarmAt(ms){
    var a=state.alarm, r='error';
    try{ r = App.setAlarm(String(Math.round(ms)), soundValue(), Math.max(5, Math.min(1800, +a.seconds||60)), !!a.fade); }catch(e){}
    alarmInfo(); renderAlarm();
    $('alarmWarn').textContent = r==='inexact' ? 'Телефон разрешил только примерный будильник: он может прозвенеть на несколько минут позже. Проверьте ⚙ → Будильник.' :
                                 r==='error' ? 'Не получилось завести будильник.' : '';
  }
  // при смене мелодии, длительности и т. п. уже заведённый будильник получает новые настройки
  function refreshAlarm(){ if(hasAlarm && info.at > Date.now()) setAlarmAt(info.at); }
  function fmtLeft(ms){ var m=Math.max(0,Math.round(ms/60000)), h=Math.floor(m/60); return 'через '+(h?h+' ч ':'')+(m%60)+' мин'; }
  function renderAlarm(){
    var show = hasAlarm && state.sleepOn;
    var set = show && info.at > Date.now();
    $('alarmLine').hidden = !set;
    $('alarmSet').hidden = !(show && state.alarm.on && !set && cur===todayKey());
    if(set){
      $('alarmAt').textContent = hm(new Date(info.at).toISOString());
      $('alarmLeft').textContent = fmtLeft(info.at-Date.now());
    } else $('alarmEdit').hidden = true;
  }
  function openAlarmEdit(){
    var t = info.at > Date.now() ? new Date(info.at) : new Date(Date.now()+((+state.alarm.h||0)*60+(+state.alarm.m||0))*60000);
    $('alarmTime').value = pad(t.getHours())+':'+pad(t.getMinutes());
    $('alarmLine').hidden=false; $('alarmEdit').hidden=false; $('alarmTime').focus();
  }
  $('alarmChange').onclick = function(){ if($('alarmEdit').hidden) openAlarmEdit(); else $('alarmEdit').hidden=true; };
  $('alarmSet').onclick = openAlarmEdit;
  $('alarmTimeOk').onclick = function(){
    var v=$('alarmTime').value; if(!v) return;
    var p=v.split(':'), d=new Date(); d.setHours(+p[0], +p[1], 0, 0);
    if(d.getTime() <= Date.now()+30000) d.setDate(d.getDate()+1);   // время уже прошло — значит, завтра
    $('alarmEdit').hidden=true; setAlarmAt(d.getTime());
  };
  $('alarmCancel').onclick = function(){ try{ App.cancelAlarm(); }catch(e){} alarmInfo(); $('alarmWarn').textContent=''; renderAlarm(); };

  // экран «Доброе утро»
  function showRing(on){
    $('ringScreen').hidden = !on;
    document.body.style.overflow = on ? 'hidden' : (focusId ? 'hidden' : '');
    if(on){ var n=new Date(); $('ringClock').textContent=pad(n.getHours())+':'+pad(n.getMinutes()); $('ringDate').textContent=DOW[n.getDay()]+', '+n.getDate()+' '+MON[n.getMonth()];
      var sb=sleepBefore(todayKey()), s=day(addDays(todayKey(),-1)).sleep;
      $('ringNote').textContent = s ? 'лёг в '+hm(s)+' · сон '+fmtDur((Date.now()-new Date(s))/60000) : ''; }
  }
  function stopRing(){ try{ App.stopAlarm(); }catch(e){} info.ringing=false; showRing(false); }
  function markWake(ms){ var k=keyOf(new Date(ms)); cur=k; setDay(k,{wake:new Date(ms).toISOString()}); }
  $('ringWoke').onclick = function(){ stopRing(); markWake(Date.now()); };
  $('ringMute').onclick = stopRing;
  // ---------- напоминание об отбое (только в Android-приложении) ----------
  var hasBed = !!(App && App.setBedtime);
  var DAYS = ['пн','вт','ср','чт','пт','сб','вс'];
  var bedShown = 0, bedClosedAt = 0, speaking = null;
  function bedMinute(){ var p=(state.bed.time||'20:00').split(':'); return (+p[0])*60 + (+p[1]||0); }
  function syncBedtime(){
    if(!hasBed) return;
    var mask=0; state.bed.days.forEach(function(on,i){ if(on) mask|=(1<<i); });
    try{ App.setBedtime(JSON.stringify({on:!!state.bed.on, minute:bedMinute(), days:mask, pre:!!state.bed.pre, preMin:30,
      speak:!!state.bed.speak, tts:!!state.bed.tts, thoughts:state.thoughts})); }catch(e){}
  }
  function bedInfo(){ try{ return JSON.parse(App.bedtimeInfo()); }catch(e){ return {}; } }
  function showBed(on, bi){
    $('bedScreen').hidden=!on;
    document.body.style.overflow = on ? 'hidden' : '';
    if(!on) return;
    var n=new Date(); $('bedClock').textContent=pad(n.getHours())+':'+pad(n.getMinutes());
    $('bedThought').textContent = (bi && bi.thoughtText) || 'Пора отдыхать. Спокойной ночи!';
    $('bedSay').hidden = !state.bed.speak;
    $('bedSay').setAttribute('data-id', (bi && bi.thoughtId) || '');
  }
  function checkBed(){
    if(!hasBed) return;
    var ps=0; try{ ps=+App.takePendingSleep(); }catch(e){}
    if(ps>0) markSleep(ps);
    var bi=bedInfo();
    // экран «Пора отдыхать» — пока напоминание свежее (2 часа) и его не закрыли
    var fresh = bi.shownAt && Date.now()-bi.shownAt < 2*3600e3 && bi.shownAt > bedClosedAt;
    if(fresh && bi.shownAt!==bedShown){ bedShown=bi.shownAt; showBed(true, bi); }
    else if(!fresh && !$('bedScreen').hidden){ showBed(false); }
  }
  $('bedSlept').onclick=function(){ stopSpeak(); markSleep(Date.now()); };
  $('bedSnooze').onclick=function(){ stopSpeak(); try{ App.bedSnooze(); }catch(e){} bedClosedAt=Date.now(); showBed(false); setStatus('Напомню через 15 минут.'); };
  $('bedClose').onclick=function(){ stopSpeak(); try{ App.bedDone(); }catch(e){} bedClosedAt=Date.now(); showBed(false); };
  $('bedSay').onclick=function(){ var id=this.getAttribute('data-id'), t=$('bedThought').textContent; sayThought(id, t, 'bed'); };

  function stopSpeak(){ if(speaking){ speaking=null; try{ App.stopSpeaking(); }catch(e){} } }
  function sayThought(id, text, who){
    if(speaking===who){ stopSpeak(); refreshSpeakButtons(); return; }
    speaking=who; refreshSpeakButtons();
    try{ App.speak(id||'', text, !!state.bed.tts || who==='try'); }catch(e){ speaking=null; }
  }
  window.onSpeakEnd=function(r){
    speaking=null; refreshSpeakButtons();
    if(r==='notts') setStatus('Голос телефона недоступен: проверьте в настройках Android «Синтез речи» и русский язык.', true);
    else if(r==='novoice') setStatus('Для этой мысли нет записи, а голос телефона выключен.', true);
    else if(r==='error') setStatus('Не получилось воспроизвести.', true);
  };
  function refreshSpeakButtons(){
    $('bedSay').textContent = speaking==='bed' ? '■ Стоп' : '▶ Прослушать';
    $('bdTry').textContent = speaking==='try' ? '■ Стоп' : '▶ Прослушать пример';
    if(!$('thoughtsView').hidden) renderThoughts();
  }

  // настройки напоминания
  function renderBedSettings(){
    $('bedSettings').hidden=!hasBed;
    if(!hasBed) return;
    var b=state.bed;
    $('bdOn').checked=!!b.on; $('bdBox').hidden=!b.on;
    if(document.activeElement!==$('bdTime')) $('bdTime').value=b.time;
    $('bdDays').innerHTML=DAYS.map(function(d,i){ return '<button class="'+(b.days[i]?'on':'')+'" data-day="'+i+'">'+d+'</button>'; }).join('');
    $('bdPre').checked=!!b.pre; $('bdSpeak').checked=!!b.speak; $('bdTts').checked=!!b.tts; $('bdTtsRow').hidden=!b.speak;
    $('bdThoughts').textContent='Мысли на ночь ('+state.thoughts.length+') — изменить';
    var bi=bedInfo();
    $('bdNext').textContent = bi.next ? 'Следующее напоминание: '+(keyOf(new Date(bi.next))===todayKey()?'сегодня':DOW[new Date(bi.next).getDay()]+', '+new Date(bi.next).getDate()+' '+MON[new Date(bi.next).getMonth()])+' в '+hm(new Date(bi.next).toISOString())+'.' : '';
  }
  function saveBed(){ persist(); syncBedtime(); renderBedSettings(); }
  $('bdOn').onchange=function(e){ state.bed.on=!!e.target.checked; saveBed(); };
  $('bdTime').onchange=function(e){ if(e.target.value){ state.bed.time=e.target.value; saveBed(); } };
  $('bdDays').onclick=function(e){ var d=e.target.getAttribute && e.target.getAttribute('data-day'); if(d==null) return; state.bed.days[+d]=!state.bed.days[+d]; saveBed(); };
  $('bdPre').onchange=function(e){ state.bed.pre=!!e.target.checked; saveBed(); };
  $('bdSpeak').onchange=function(e){ state.bed.speak=!!e.target.checked; saveBed(); };
  $('bdTts').onchange=function(e){ state.bed.tts=!!e.target.checked; saveBed(); };
  $('bdTry').onclick=function(){ var t=state.thoughts[Math.floor(Math.random()*state.thoughts.length)]; if(t) sayThought(t.id, t.text, 'try'); };
  $('bdThoughts').onclick=function(){ openThoughts(); };

  // редактор мыслей
  var editingT=null, delArmedT=null, recordingT=null, voices={};
  function loadVoices(){ voices={}; try{ JSON.parse(App.voiceIds()).forEach(function(id){ voices[id]=true; }); }catch(e){} }
  function openThoughts(){ stopSpeak(); loadVoices(); editingT=null; delArmedT=null; $('settings').hidden=true; $('thoughtsView').hidden=false; renderThoughts(); window.scrollTo(0,0); }
  function closeThoughts(){ if(recordingT) stopRec(); stopSpeak(); $('thoughtsView').hidden=true; $('settings').hidden=false; renderSettings(); window.scrollTo(0,0); }
  $('closeThoughts').onclick=closeThoughts;
  function renderThoughts(){
    var bi=bedInfo();
    $('tlist').innerHTML = state.thoughts.map(function(t){
      var id=esc(t.id), v=!!voices[t.id], h='<div class="titem'+(bi.thoughtId===t.id?' cur':'')+'" data-tid="'+id+'">';
      if(editingT===t.id) h+='<textarea id="tEdit">'+esc(t.text)+'</textarea><div class="tbtns"><button class="save" data-t="save">Сохранить</button><button data-t="cancel">Отмена</button></div>';
      else {
        h+='<div class="ttext">'+esc(t.text)+'</div><div class="tbtns">';
        h+= recordingT===t.id ? '<button class="rec" data-t="stoprec">■ Остановить запись</button>' : '<button class="voice" data-t="rec">🎙 '+(v?'Перезаписать':'Записать голосом')+'</button>';
        if(v || state.bed.tts) h+='<button class="voice" data-t="play">'+(speaking==='t:'+t.id?'■ Стоп':'▶ Прослушать')+'</button>';
        if(v) h+='<button data-t="delvoice">Удалить запись</button>';
        h+='<button data-t="edit">✎ Изменить</button><button class="del'+(delArmedT===t.id?' armed':'')+'" data-t="del">'+(delArmedT===t.id?'Точно удалить?':'Удалить')+'</button>';
        if(v) h+='<span class="vtag">мой голос</span>';
        h+='</div>';
      }
      return h+'</div>';
    }).join('') || '<div class="hint2">Мыслей пока нет. Добавьте первую.</div>';
  }
  function tById(id){ for(var i=0;i<state.thoughts.length;i++) if(state.thoughts[i].id===id) return state.thoughts[i]; return null; }
  function saveThoughts(){ persist(); syncBedtime(); renderThoughts(); }
  function stopRec(){ var ok=false; try{ ok=App.stopRecording(); }catch(e){} var id=recordingT; recordingT=null; loadVoices(); renderThoughts(); setStatus(ok?'Запись сохранена.':'Запись не получилась, попробуйте ещё раз.', !ok); return id; }
  window.onRecStopped=function(){ recordingT=null; loadVoices(); renderThoughts(); setStatus('Запись остановлена: не больше полутора минут.'); };
  $('tlist').onclick=function(e){
    var b=closestAttr(e.target,'data-t',this); if(!b) return;
    var item=closestAttr(b,'data-tid',this); if(!item) return;
    var id=item.getAttribute('data-tid'), t=tById(id), act=b.getAttribute('data-t'); if(!t) return;
    if(act!=='del') delArmedT=null;
    if(act==='edit'){ stopSpeak(); editingT=id; renderThoughts(); var ta=$('tEdit'); if(ta){ ta.focus(); } }
    else if(act==='cancel'){ editingT=null; renderThoughts(); }
    else if(act==='save'){ var v=$('tEdit').value.replace(/^\s+|\s+$/g,''); if(!v){ setStatus('Мысль не может быть пустой.', true); return; } t.text=v; editingT=null; saveThoughts(); setStatus('Сохранено.'); }
    else if(act==='del'){ if(delArmedT!==id){ delArmedT=id; renderThoughts(); return; } delArmedT=null; try{ App.deleteRecording(id); }catch(err){} state.thoughts=state.thoughts.filter(function(x){ return x.id!==id; }); saveThoughts(); setStatus('Мысль удалена.'); }
    else if(act==='rec'){
      stopSpeak(); if(recordingT) stopRec();
      var r='error'; try{ r=App.startRecording(id); }catch(err){}
      if(r==='ok'){ recordingT=id; setStatus('Идёт запись… Прочитайте мысль и нажмите «Остановить запись».'); }
      else if(r==='mic') setStatus('Разрешите приложению доступ к микрофону и нажмите «Записать» ещё раз.', true);
      else setStatus('Не получилось начать запись.', true);
      renderThoughts();
    }
    else if(act==='stoprec'){ stopRec(); }
    else if(act==='play'){ if(recordingT) stopRec(); sayThought(id, t.text, 't:'+id); }
    else if(act==='delvoice'){ try{ App.deleteRecording(id); }catch(err){} loadVoices(); renderThoughts(); setStatus('Запись удалена.'); }
  };
  $('addThought').onclick=function(){ var id='u'+Date.now().toString(36); state.thoughts.push({id:id, text:'Новая мысль'}); editingT=id; saveThoughts(); setTimeout(function(){ var ta=$('tEdit'); if(ta){ ta.select(); ta.scrollIntoView(); } },30); };
  $('restoreThoughts').onclick=function(){
    var have={}, n=0; state.thoughts.forEach(function(t){ have[t.id]=true; });
    defaultThoughts().forEach(function(t){ if(!have[t.id]){ state.thoughts.push(t); n++; } });
    saveThoughts(); setStatus(n?'Возвращено мыслей: '+n+'.':'Все исходные мысли уже на месте.');
  };

  function checkAlarm(){
    checkBed();
    if(!hasAlarm) return;
    var was=info.ringing; alarmInfo();
    var pw=0; try{ pw=+App.takePendingWake(); }catch(e){}
    if(pw>0) markWake(pw);
    if(info.ringing!==was || info.ringing!==!$('ringScreen').hidden) showRing(!!info.ringing);
    renderAlarm();
  }
  function timeOn(k, v, evening){
    var p=v.split(':'), h=+p[0], m=+p[1], d=fromKey(k);
    if(evening && h<CUTOFF) d.setDate(d.getDate()+1);
    d.setHours(h,m,0,0); return d.toISOString();
  }
  $('inWake').onchange = function(e){ var v=e.target.value; setDay(cur,{wake: v?timeOn(cur,v,false):null}); };
  $('inSleep').onchange = function(e){ var v=e.target.value; setDay(cur,{sleep: v?timeOn(cur,v,true):null}); };

  // ---------- практики на главном экране ----------
  function stepsOf(p){ var s=(p.steps&&p.steps.length)?p.steps:[1]; return s; }
  function counterCard(p, d){
    var n=(d.v && d.v[p.id])||0, goal=+p.goal||0, h='';
    if(goal){
      var off=276.46*(1-Math.min(1,n/goal));
      h+='<div class="ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="none" stroke="var(--pc-soft)" stroke-width="9"/><circle cx="50" cy="50" r="44" fill="none" stroke="var(--pc)" stroke-width="9" stroke-linecap="round" stroke-dasharray="276.46" stroke-dashoffset="'+off.toFixed(2)+'"/></svg><div class="c"><b>'+n+'</b><span>из '+goal+(p.unit?' '+esc(p.unit):'')+'</span></div></div>';
    } else h+='<div class="bignum"><b>'+n+'</b><span>'+esc(p.unit||'')+'</span></div>';
    var btns=stepsOf(p).map(function(s){ return '<button data-do="add" data-n="'+s+'">+'+s+'</button>'; });
    btns.push('<button data-do="add" data-n="-'+Math.min.apply(null,stepsOf(p))+'">−'+Math.min.apply(null,stepsOf(p))+'</button>');
    var rows=''; for(var i=0;i<btns.length;i+=2) rows+='<div class="row">'+btns[i]+(btns[i+1]||'<span></span>')+'</div>';
    return '<div class="label">'+esc(p.name)+'</div><div class="japa">'+h+'<div class="jbtns">'+rows+'</div></div>';
  }
  function timerCard(p, d){
    var t=tv(d.date,p.id), on=!!t.start, goal=+p.goal||0, h='';
    h+='<div class="label">'+esc(p.name)+'</div>';
    h+='<div class="read"><div class="tot"><b>'+(t.min||0)+'</b> <span>мин сегодня'+(goal?' из '+goal:'')+'</span><div class="running" data-do="open" data-run="'+p.id+'"'+(on?'':' hidden')+'></div></div>';
    h+='<button class="play'+(on?' on':'')+'" data-do="toggle">'+(on?'Закончить':'Начать')+'</button></div>';
    if(goal) h+='<div class="bar"><i style="width:'+Math.min(100,Math.round((t.min||0)/goal*100))+'%"></i></div>';
    h+='<div class="quick">добавить вручную: <button data-do="addmin" data-n="5">+5</button><button data-do="addmin" data-n="15">+15</button><button data-do="addmin" data-n="30">+30</button><button data-do="addmin" data-n="-5">−5</button></div>';
    if(t.ses && t.ses.length) h+='<div class="sessions">'+t.ses.map(function(x){ return hm(x.from)+' · '+x.min+' мин'; }).join('    ')+'</div>';
    return h;
  }
  function checkCard(p, d){
    var at=d.v && d.v[p.id];
    return '<div class="checkrow"><div class="cname">'+esc(p.name)+'</div><button class="checkbtn'+(at?' done':'')+'" data-do="check">'+(at?'✓ '+(typeof at==='string'?hm(at):'сделано'):'Отметить')+'</button></div>';
  }
  function renderPractices(d){
    $('practices').innerHTML = visible().map(function(p){
      var body = p.type==='counter'?counterCard(p,d) : p.type==='timer'?timerCard(p,d) : checkCard(p,d);
      return '<section class="card c-'+(p.color||'dawn')+(p.type==='check'?' check':'')+'" data-pid="'+esc(p.id)+'">'+body+'</section>';
    }).join('');
  }
  $('practices').onclick = function(e){
    var b=closestAttr(e.target,'data-do',this); if(!b) return;
    var card=closestAttr(b,'data-pid',this); if(!card) return;
    var p=pById(card.getAttribute('data-pid')); if(!p) return;
    var act=b.getAttribute('data-do'), n=parseInt(b.getAttribute('data-n'),10);
    if(act==='add'){ setVal(cur,p.id,Math.max(0,(val(cur,p.id)||0)+n),true); }
    else if(act==='addmin'){ var t=clone(tv(cur,p.id)); t.min=Math.max(0,(t.min||0)+n); setVal(cur,p.id,t,true); }
    else if(act==='toggle'){ toggleTimer(p.id); }
    else if(act==='open'){ openFocus(p.id); }
    else if(act==='check'){ setVal(cur,p.id, val(cur,p.id)?null:(cur===todayKey()?new Date().toISOString():true)); }
  };

  // ---------- таймер на весь экран; экран не гаснет ----------
  function toggleTimer(id){
    var t=clone(tv(cur,id));
    if(t.start){
      var min=Math.max(1, Math.round((Date.now()-new Date(t.start).getTime())/60000));
      t.ses=(t.ses||[]).concat([{from:t.start, min:min}]); t.min=(t.min||0)+min; t.start=null;
      closeFocus(); setVal(cur,id,t);
    } else { t.start=new Date().toISOString(); setVal(cur,id,t); openFocus(id); }
  }
  var focusId=null;
  // В Android экран держит само приложение; в браузере (iPhone, веб-версия) — Wake Lock API.
  var wakeLock=null;
  function screenOn(on){
    if(App){ try{ App.keepScreenOn(!!on); }catch(e){} return; }
    if(on){
      if(wakeLock || !navigator.wakeLock || document.visibilityState!=='visible') return;
      navigator.wakeLock.request('screen').then(function(l){ wakeLock=l; l.addEventListener('release',function(){ wakeLock=null; }); }).catch(function(){});
    } else if(wakeLock){ try{ wakeLock.release(); }catch(e){} wakeLock=null; }
  }
  document.addEventListener('visibilitychange', function(){ if(focusId && document.visibilityState==='visible') screenOn(true); });
  function openFocus(id){
    var p=pById(id); if(!p) return;
    focusId=id; $('focus').className='focus c-'+(p.color||'dawn');
    $('fName').textContent=p.name;
    $('focus').hidden=false; document.body.style.overflow='hidden';
    screenOn(true); tick();
  }
  function closeFocus(){ focusId=null; $('focus').hidden=true; document.body.style.overflow=''; screenOn(false); }
  $('fStop').onclick = function(){ if(focusId) toggleTimer(focusId); };
  $('fHide').onclick = closeFocus;
  window.onBack = function(){
    if(!$('ringScreen').hidden){ stopRing(); return true; }
    if(!$('bedScreen').hidden){ $('bedClose').onclick(); return true; }
    if(!$('thoughtsView').hidden){ closeThoughts(); return true; }
    if(focusId){ closeFocus(); return true; }
    if(!$('settings').hidden){ closeSettings(); return true; }
    return false;
  };

  // ---------- день ----------
  $('prev').onclick=function(){ cur=addDays(cur,-1); render(); };
  $('next').onclick=function(){ if(cur<todayKey()){ cur=addDays(cur,1); render(); } };
  $('hist').onclick = function(e){ var tr=closestAttr(e.target,'data-d',this); if(tr){ cur=tr.getAttribute('data-d'); render(); window.scrollTo(0,0); } };
  window.onResume = function(){ var t=todayKey(); if(t!==lastToday){ if(cur===lastToday) cur=t; lastToday=t; } render(); checkAlarm(); if(!$('settings').hidden) renderAlarmSettings(); };

  // ---------- расчёты ----------
  function sleepBefore(k){ var w=day(k).wake, s=day(addDays(k,-1)).sleep; if(!w||!s) return null; var m=(new Date(w)-new Date(s))/60000; return (m>0&&m<20*60)?m:null; }
  function clockMin(iso, evening){ var d=new Date(iso), m=d.getHours()*60+d.getMinutes(); if(evening && d.getHours()<12) m+=1440; return m; }
  function fromClock(m){ m=Math.round(m)%1440; return pad(Math.floor(m/60))+':'+pad(m%60); }
  function mean(a){ if(!a.length) return null; var s=0; a.forEach(function(x){ s+=x; }); return s/a.length; }
  function r1(x){ return x==null?'—':Math.round(x*10)/10; }
  function cellOf(p,k){
    var v=val(k,p.id);
    if(p.type==='counter') return v||null;
    if(p.type==='timer') return (v&&v.min)? v.min+'′' : null;
    return v ? '✓' : null;
  }

  // ---------- отрисовка главного экрана ----------
  function render(){
    var d=day(cur), isToday=cur===todayKey(), dt=fromKey(cur), label=DOW[dt.getDay()]+', '+dt.getDate()+' '+MON[dt.getMonth()];
    $('dayname').innerHTML=(isToday?'Сегодня':label)+'<small>'+(isToday?label:'прошлый день — правка')+'</small>';
    $('next').disabled=isToday;
    $('welcome').hidden=state.welcomed;

    $('sleepCard').hidden=!state.sleepOn;
    if(state.sleepOn){
      var w=hm(d.wake), s=hm(d.sleep);
      $('tWake').textContent=w||'—'; $('tSleep').textContent=s||'—';
      $('btnWake').className='mark wake'+(w?' done':''); $('btnSleep').className='mark sleep'+(s?' done':'');
      $('hWake').textContent=w?'отмечено':(isToday?'нажми, когда встал':'введи время ниже');
      $('hSleep').textContent=s?'отмечено':(isToday?'нажми перед сном':'введи время ниже');
      if(document.activeElement!==$('inWake')) $('inWake').value=w||'';
      if(document.activeElement!==$('inSleep')) $('inSleep').value=s||'';
      $('sleepDur').textContent=fmtDur(sleepBefore(cur));
    }
    renderAlarm();
    renderPractices(d);
    tick();

    var keys=[], i; for(i=0;i<14;i++) keys.push(addDays(todayKey(),-i));
    var ps=visible();
    var head='<tr><th>День</th>'+(state.sleepOn?'<th>Встал</th><th>Лёг</th><th>Сон</th>':'')+ps.map(function(p){ return '<th>'+esc(p.name.length>9?p.name.slice(0,8)+'…':p.name)+'</th>'; }).join('')+'</tr>';
    $('histHead').innerHTML=head;
    $('hist').innerHTML=keys.map(function(k){
      var x=day(k), t=fromKey(k), sb=sleepBefore(k);
      function c(v){ return v?'<td>'+v+'</td>':'<td class="dim">—</td>'; }
      return '<tr data-d="'+k+'"'+(k===cur?' class="cur"':'')+'><td>'+DOW[t.getDay()]+' '+t.getDate()+'</td>'+
        (state.sleepOn? c(hm(x.wake))+c(hm(x.sleep))+c(sb?fmtDur(sb):null) : '')+
        ps.map(function(p){ return c(cellOf(p,k)); }).join('')+'</tr>';
    }).join('');

    var wk=keys.slice(0,7), cells=[];
    if(state.sleepOn){
      var ws=wk.map(function(k){ return day(k).wake; }).filter(Boolean).map(function(v){ return clockMin(v); });
      var ss=wk.map(function(k){ return day(k).sleep; }).filter(Boolean).map(function(v){ return clockMin(v,true); });
      var ds=wk.map(sleepBefore).filter(function(v){ return v!=null; });
      cells.push([ws.length?fromClock(mean(ws)):'—','подъём'],[ss.length?fromClock(mean(ss)):'—','отбой'],[fmtDur(mean(ds)),'сон']);
    }
    ps.forEach(function(p){
      if(p.type==='counter') cells.push([r1(mean(wk.map(function(k){ return val(k,p.id)||0; }))), esc(p.name)+(p.unit?', '+esc(p.unit):'')]);
      else if(p.type==='timer') cells.push([Math.round(mean(wk.map(function(k){ return tv(k,p.id).min||0; }))), esc(p.name)+', мин']);
      else cells.push([wk.filter(function(k){ return !!val(k,p.id); }).length+' из 7', esc(p.name)]);
    });
    var rows=''; for(i=0;i<cells.length;i+=3){ rows+='<div class="row">'; for(var j=i;j<i+3;j++) rows+= cells[j]?'<div><b>'+cells[j][0]+'</b><span>'+cells[j][1]+'</span></div>':'<div></div>'; rows+='</div>'; }
    $('avg').innerHTML=rows || '<span class="hint2">Пока нечего считать.</span>';
    $('chart').hidden=!state.sleepOn;
    if(state.sleepOn) chart(keys.slice().reverse());
  }

  function chart(keys){
    var W=340,H=120,L=22,B=18,T=8, cw=(W-L-4)/keys.length, max=10, g='';
    function y(h){ return T+(H-T-B)*(1-Math.min(h,max)/max); }
    [4,6,8,10].forEach(function(h){ g+='<line x1="'+L+'" x2="'+W+'" y1="'+y(h)+'" y2="'+y(h)+'" stroke="var(--line)" stroke-width="1"/><text x="'+(L-5)+'" y="'+(y(h)+3.5)+'" fill="var(--muted)" font-size="9" text-anchor="end" font-family="JetBrains Mono, monospace">'+h+'ч</text>'; });
    keys.forEach(function(k,i){
      var m=sleepBefore(k), x=L+i*cw+cw*.18, w=cw*.64, t=fromKey(k);
      if(m){ var h=m/60; g+='<rect x="'+x.toFixed(1)+'" y="'+y(h).toFixed(1)+'" width="'+w.toFixed(1)+'" height="'+(y(0)-y(h)).toFixed(1)+'" rx="2" fill="'+(k===cur?'var(--dawn)':'var(--night)')+'" opacity="'+(k===cur?1:.75)+'"/>'; }
      g+='<text x="'+(x+w/2).toFixed(1)+'" y="'+(H-5)+'" fill="var(--muted)" font-size="8.5" text-anchor="middle" font-family="JetBrains Mono, monospace">'+t.getDate()+'</text>';
    });
    $('chart').innerHTML='<svg viewBox="0 0 '+W+' '+H+'">'+g+'</svg>';
  }

  function elapsed(start){ return Math.max(0,Math.floor((Date.now()-new Date(start).getTime())/1000)); }
  function tick(){
    each(document.querySelectorAll('[data-run]'), function(el){
      var t=tv(cur, el.getAttribute('data-run'));
      if(t.start){ var s=elapsed(t.start); el.textContent='идёт '+Math.floor(s/3600)+':'+pad(Math.floor(s/60)%60)+':'+pad(s%60)+' · открыть таймер'; }
    });
    if(focusId){
      var t=tv(cur,focusId);
      if(!t.start){ closeFocus(); return; }
      var s=elapsed(t.start), h=Math.floor(s/3600), m=Math.floor(s/60)%60, p=pById(focusId);
      $('fClock').innerHTML=(h? h+':'+pad(m) : m)+'<small>:'+pad(s%60)+'</small>';
      $('fSince').textContent='начато в '+hm(t.start);
      $('fDay').innerHTML='за сегодня вместе с этим: <b>'+((t.min||0)+Math.round(s/60))+'</b> мин'+(p&&p.goal?' из '+p.goal:'');
    }
  }
  setInterval(tick,1000);
  var pollN=0;
  setInterval(function(){
    if(!hasAlarm || document.visibilityState!=='visible') return;
    if(++pollN%3===0) checkAlarm();
    else if(info.at > Date.now()) $('alarmLeft').textContent = fmtLeft(info.at-Date.now());
    else if(info.at) renderAlarm();
  },1000);
  setInterval(function(){ var t=todayKey(); if(t!==lastToday){ if(cur===lastToday) cur=t; lastToday=t; render(); } },30000);

  // ---------- приветствие ----------
  $('welcomeClose').onclick=function(){ state.welcomed=true; persist(); render(); };
  $('welcomeGo').onclick=function(){ state.welcomed=true; persist(); openSettings(); };

  // ---------- настройки ----------
  function openSettings(){ setStatus(''); closeEditor(); $('main').hidden=true; $('settings').hidden=false; renderSettings(); window.scrollTo(0,0); }
  function closeSettings(){ if(previewing){ previewing=null; try{ App.stopPreviewSound(); }catch(e){} } setStatus(''); closeEditor(); $('settings').hidden=true; $('main').hidden=false; render(); window.scrollTo(0,0); }
  $('openSettings').onclick=openSettings;
  $('closeSettings').onclick=closeSettings;
  $('sleepOn').onchange=function(e){ state.sleepOn=!!e.target.checked; persist(); };

  // настройки будильника
  var previewing=null;
  function renderAlarmSettings(){
    $('alarmSettings').hidden = !hasAlarm;
    if(!hasAlarm) return;
    var a=state.alarm; alarmInfo();
    $('alOn').checked=!!a.on; $('alBox').hidden=!a.on;
    if(document.activeElement!==$('alH')) $('alH').value=a.h;
    if(document.activeElement!==$('alM')) $('alM').value=a.m;
    if(document.activeElement!==$('alSec')) $('alSec').value=a.seconds;
    $('alFade').checked=!!a.fade;
    var rows=SOUNDS.map(function(x){
      return '<div class="snd'+(a.sound===x[0]?' on':'')+'"><button class="pick" data-s="'+x[0]+'"><i>'+(a.sound===x[0]?'●':'○')+'</i>'+x[1]+'</button><button class="sndplay'+(previewing===x[0]?' on':'')+'" data-play="'+x[0]+'" aria-label="Прослушать">'+(previewing===x[0]?'■':'▶')+'</button></div>';
    });
    if(a.customUri) rows.push('<div class="snd'+(a.sound==='custom'?' on':'')+'"><button class="pick" data-s="custom"><i>'+(a.sound==='custom'?'●':'○')+'</i>'+esc(a.customName||'Свой звук')+'</button><button class="sndplay'+(previewing==='custom'?' on':'')+'" data-play="custom" aria-label="Прослушать">'+(previewing==='custom'?'■':'▶')+'</button></div>');
    rows.push('<button class="own" id="alOwn">'+(a.customUri?'Выбрать другой свой звук…':'+ Свой звук из телефона…')+'</button>');
    $('alSounds').innerHTML=rows.join('');
    var w=[];
    if(info.notifOk===false) w.push('Уведомления для «Садханы» выключены — экран будильника может не появиться.<button data-fix="notif">Открыть настройки уведомлений</button>');
    if(info.batteryOk===false) w.push('Чтобы телефон не «усыпил» будильник, разрешите приложению работать в фоне.<button data-fix="battery">Разрешить работу в фоне</button>');
    if(info.exact===false) w.push('Телефон не разрешил точные будильники — звонок может опоздать на несколько минут.');
    if(info.volumeZero) w.push('Громкость будильника в телефоне на нуле — звука не будет. Прибавьте громкость будильника кнопками громкости или в настройках звука.');
    $('alChecks').innerHTML = a.on ? w.map(function(t){ return '<div class="alwarn">'+t+'</div>'; }).join('') : '';
  }
  function saveAlarm(){ persist(); refreshAlarm(); renderAlarmSettings(); }
  $('alOn').onchange=function(e){ state.alarm.on=!!e.target.checked; if(!state.alarm.on){ try{ App.cancelAlarm(); }catch(err){} alarmInfo(); } saveAlarm(); };
  $('alH').onchange=function(e){ var v=parseInt(e.target.value,10); state.alarm.h=(v>=0&&v<=16)?v:7; saveAlarm(); };
  $('alM').onchange=function(e){ var v=parseInt(e.target.value,10); state.alarm.m=(v>=0&&v<=59)?v:0; saveAlarm(); };
  $('alSec').onchange=function(e){ var v=parseInt(e.target.value,10); state.alarm.seconds=(v>=5&&v<=1800)?v:60; saveAlarm(); };
  $('alFade').onchange=function(e){ state.alarm.fade=!!e.target.checked; saveAlarm(); };
  $('alSounds').onclick=function(e){
    var b=closestAttr(e.target,'data-s',this) || closestAttr(e.target,'data-play',this) || (e.target.id==='alOwn'?e.target:null);
    if(!b) return;
    if(b.id==='alOwn'){ try{ App.pickSound(); }catch(err){} return; }
    var pl=b.getAttribute('data-play');
    if(pl){
      if(previewing===pl){ previewing=null; try{ App.stopPreviewSound(); }catch(err){} }
      else { previewing=pl; try{ App.previewSound(pl==='custom'?state.alarm.customUri:pl); }catch(err){ previewing=null; } }
      renderAlarmSettings(); return;
    }
    state.alarm.sound=b.getAttribute('data-s'); saveAlarm();
  };
  $('alChecks').onclick=function(e){
    var f=e.target.getAttribute && e.target.getAttribute('data-fix');
    if(f==='notif') try{ App.openNotificationSettings(); }catch(err){}
    if(f==='battery') try{ App.openBatterySettings(); }catch(err){}
  };
  window.onPreviewEnd=function(failed){ previewing=null; if(!$('settings').hidden) renderAlarmSettings(); if(failed===true) setStatus('Этот звук не получается воспроизвести.', true); };
  window.onSoundPicked=function(uri,name){ state.alarm.customUri=uri; state.alarm.customName=name; state.alarm.sound='custom'; saveAlarm(); };

  function describe(p){
    var t=TYPE_NAME[p.type]||p.type;
    if(p.type==='counter') return t+(p.goal?' · цель '+p.goal+(p.unit?' '+p.unit:''):'')+' · кнопки '+stepsOf(p).join(', ');
    if(p.type==='timer') return t+(p.goal?' · цель '+p.goal+' мин':'');
    return t+' «сделано»';
  }
  function renderSettings(){
    renderAlarmSettings();
    renderBedSettings();
    $('sleepOn').checked=state.sleepOn;
    var n=state.practices.length;
    $('plist').innerHTML = n ? state.practices.map(function(p,i){
      return '<div class="pitem c-'+(p.color||'dawn')+(p.hidden?' off':'')+'" data-i="'+i+'"><span class="dot"></span><div class="pinfo"><b>'+esc(p.name)+'</b><span>'+(p.hidden?'скрыта · ':'')+esc(describe(p))+'</span></div>'+
        '<button data-mv="-1" aria-label="Выше"'+(i===0?' disabled':'')+'>↑</button><button data-mv="1" aria-label="Ниже"'+(i===n-1?' disabled':'')+'>↓</button><button class="edit" data-ed="1" aria-label="Изменить">✎</button></div>';
    }).join('') : '<div class="hint2">Практик пока нет. Добавьте первую.</div>';
  }
  $('plist').onclick=function(e){
    var row=closestAttr(e.target,'data-i',this); if(!row) return;
    var i=+row.getAttribute('data-i'), b=e.target;
    if(b.getAttribute('data-mv')){ var j=i+(+b.getAttribute('data-mv')); if(j<0||j>=state.practices.length) return;
      var tmp=state.practices[i]; state.practices[i]=state.practices[j]; state.practices[j]=tmp; persist(); renderSettings(); closeEditor(); }
    else if(b.getAttribute('data-ed')) openEditor(state.practices[i]);
  };

  // редактор практики
  var draft=null, draftIsNew=false, delArmed=false;
  function openEditor(p){
    draftIsNew=!p;
    draft = p ? clone(p) : {id:null, name:'', type:'check', color:COLORS[state.practices.length%COLORS.length], goal:0, unit:'', steps:[1], hidden:false};
    $('edTitle').textContent=draftIsNew?'Новая практика':'Изменить практику';
    $('edName').value=draft.name;
    $('edUnit').value=draft.unit||'';
    $('edSteps').value=stepsOf(draft).join(', ');
    $('edGoal').value=draft.goal?draft.goal:'';
    $('edHidden').checked=!!draft.hidden;
    $('edDelete').hidden=draftIsNew; disarm();
    $('editor').hidden=false; edRender();
    setTimeout(function(){ $('editor').scrollIntoView(); if(draftIsNew) $('edName').focus(); },30);
  }
  function closeEditor(){ draft=null; $('editor').hidden=true; disarm(); }
  function edRender(){
    if(!draft) return;
    each($('edType').querySelectorAll('button'), function(b){ b.className = b.getAttribute('data-type')===draft.type?'on':''; });
    $('edType').className='seg'+(draftIsNew?'':' locked');
    $('edTypeHint').textContent = draftIsNew ? ({counter:'Считать количество: круги, поклоны, главы.', timer:'Засекать время, с большим таймером на экране.', check:'Просто отметить, что сделано сегодня.'})[draft.type]
                                             : 'Вид уже созданной практики не меняется. Нужен другой вид — создайте новую практику.';
    $('edCounter').hidden = draft.type!=='counter';
    $('edGoalBox').hidden = draft.type==='check';
    $('edGoalLabel').textContent = draft.type==='timer' ? 'Цель на день, минут' : 'Цель на день';
    $('edColor').innerHTML = COLORS.map(function(c){ return '<button class="c-'+c+(draft.color===c?' on':'')+'" data-color="'+c+'" aria-label="'+c+'"></button>'; }).join('');
  }
  $('edType').onclick=function(e){ var t=e.target.getAttribute && e.target.getAttribute('data-type'); if(t && draft && draftIsNew){ draft.type=t; edRender(); } };
  $('edColor').onclick=function(e){ var c=e.target.getAttribute && e.target.getAttribute('data-color'); if(c && draft){ draft.color=c; edRender(); } };
  $('addPractice').onclick=function(){ openEditor(null); };
  $('edCancel').onclick=closeEditor;
  $('edSave').onclick=function(){
    if(!draft) return;
    var name=$('edName').value.replace(/^\s+|\s+$/g,'');
    if(!name){ setStatus('Впишите название практики.', true); $('edName').focus(); return; }
    draft.name=name;
    draft.hidden=$('edHidden').checked;
    var g=parseInt($('edGoal').value,10); draft.goal = (g>0 && draft.type!=='check') ? g : 0;
    if(draft.type==='counter'){
      draft.unit=$('edUnit').value.replace(/^\s+|\s+$/g,'');
      var st=$('edSteps').value.split(/[^0-9]+/).map(function(x){ return parseInt(x,10); }).filter(function(x){ return x>0 && x<10000; });
      draft.steps = st.length ? st.slice(0,5) : [1];
    } else { delete draft.unit; delete draft.steps; }
    if(draftIsNew){ draft.id='p'+Date.now().toString(36); state.practices.push(draft); }
    else for(var i=0;i<state.practices.length;i++) if(state.practices[i].id===draft.id) state.practices[i]=draft;
    persist(); closeEditor(); renderSettings(); setStatus('Сохранено: «'+name+'».');
  };
  function disarm(){ delArmed=false; $('edDelete').className='danger'; $('edDelete').textContent='Удалить практику'; }
  $('edDelete').onclick=function(){
    if(!draft || draftIsNew) return;
    if(!delArmed){ delArmed=true; this.className='danger armed'; this.textContent='Точно удалить? Нажмите ещё раз'; return; }
    var id=draft.id, name=draft.name;
    if(focusId===id) closeFocus();
    state.practices=state.practices.filter(function(p){ return p.id!==id; });
    persist(); closeEditor(); renderSettings(); setStatus('Практика «'+name+'» удалена. Если нужно убрать её лишь на время, лучше «Скрыть».');
  };

  // ---------- резервная копия ----------
  $('exp').onclick=function(){
    saveNow();
    var name='sadhana-'+todayKey()+'.json';
    if(App){ try{ App.exportBackup(snapshot(), name); }catch(e){ setStatus('Не получилось сохранить копию.',true); } return; }
    try{
      var a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([snapshot()],{type:'application/json'}));
      a.download=name; document.body.appendChild(a); a.click(); setTimeout(function(){ a.parentNode.removeChild(a); },1000);
    }catch(e){ setStatus('Не получилось сохранить копию.',true); }
  };
  window.onBackupSaved=function(ok){ setStatus(ok?'Копия сохранена.':'Копия не сохранена.', !ok); };
  var fileIn=null;
  $('imp').onclick=function(){
    if(App){ try{ App.importBackup(); }catch(e){} return; }
    if(!fileIn){ fileIn=document.createElement('input'); fileIn.type='file'; fileIn.accept='.json,application/json';
      fileIn.onchange=function(){ var f=fileIn.files[0]; if(!f) return; var r=new FileReader(); r.onload=function(){ window.onBackupLoaded(r.result); fileIn.value=''; }; r.readAsText(f); }; }
    fileIn.click();
  };
  function empty(v){ return v==null || v===0 || v===false || (typeof v==='object' && !v.start && !v.min && !(v.ses&&v.ses.length)); }
  // Слияние: дни и практики из копии добавляются; то, что уже записано в телефоне, важнее.
  window.onBackupLoaded=function(text){
    if(text==null) return;
    try{
      var o=JSON.parse(text), added=0, merged=0, newP=0;
      if(!o || !o.days || !o.days.forEach) throw new Error('format');
      var incoming = (o.practices && o.practices.length!=null) ? o.practices : defaultPractices();
      incoming.forEach(function(p){ if(p && p.id && !pById(p.id)){ state.practices.push(p); newP++; } });
      o.days.forEach(function(d){
        d=migrateDay(d); if(!d) return;
        var mine=days[d.date];
        if(!mine){ days[d.date]=d; added++; return; }
        var out={date:d.date, wake:mine.wake||d.wake||null, sleep:mine.sleep||d.sleep||null, v:extend(d.v)};
        for(var id in mine.v) if(!empty(mine.v[id])) out.v[id]=mine.v[id];
        days[d.date]=out; merged++;
      });
      saveNow(); render(); if(!$('settings').hidden) renderSettings();
      setStatus('Восстановлено: новых дней '+added+', дополнено '+merged+(newP?', практик добавлено '+newP:'')+'.');
    }catch(e){ setStatus('Этот файл не похож на копию дневника.',true); }
  };

  // ---------- запуск ----------
  try{ if(App && App.isDark()) document.documentElement.setAttribute('data-theme','dark'); }catch(e){}
  if(!App && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.setAttribute('data-theme','dark');
  loadAll(); render(); syncBedtime(); checkAlarm();
  if(!App){
    // веб-версия: попросить браузер не стирать записи и работать без интернета
    try{ if(navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function(){}); }catch(e){}
    if('serviceWorker' in navigator && (location.protocol==='https:' || location.hostname==='localhost')) navigator.serviceWorker.register('sw.js').catch(function(){});
  }
  // если таймер шёл, когда приложение закрыли, — сразу показать его
  visible().forEach(function(p){ if(!focusId && p.type==='timer' && tv(todayKey(),p.id).start){ cur=todayKey(); render(); openFocus(p.id); } });
})();
