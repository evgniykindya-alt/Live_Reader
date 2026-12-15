// Exact whole-line matches only. Longer sentences go to the translation model.
const quickRussian=new Map(Object.entries({
 'get in the car':'Садись в машину!', 'get into the car':'Садись в машину!',
 'get out of the car':'Выходи из машины!', 'get out of here':'Убирайся отсюда!',
 'get in':'Садись!', 'get out':'Выходи!', 'get down':'Ложись!',
 'watch out':'Осторожно!', 'look out':'Осторожно!', 'be careful':'Будь осторожен!',
 'follow me':'За мной!', 'come here':'Иди сюда!', 'come on':'Давай!',
 'wait for me':'Подожди меня!', 'wait':'Подожди!', 'hold on':'Погоди!',
 'run':'Беги!', 'stop':'Стой!', 'go':'Вперёд!', 'go go go':'Вперёд, вперёд!',
 'lets go':'Пошли!', 'here we go':'Начинается!', 'hurry up':'Поторопись!',
 'we have to go':'Нам пора идти.', 'we gotta go':'Нам пора.', 'where are you going':'Ты куда?',
 'where are you':'Ты где?', 'are you okay':'Ты в порядке?', 'are you ok':'Ты в порядке?',
 'im fine':'Я в порядке.', 'im sorry':'Прости.', 'sorry':'Прости.', 'help me':'Помоги мне!',
 'what happened':'Что случилось?', 'whats going on':'Что происходит?', 'what are you doing':'Что ты делаешь?',
 'i dont know':'Я не знаю.', 'i know':'Я знаю.', 'i got it':'Я понял.', 'thank you':'Спасибо.',
 'thanks':'Спасибо.', 'no problem':'Без проблем.', 'yes':'Да.', 'yeah':'Да.', 'no':'Нет.',
 'okay':'Хорошо.', 'ok':'Хорошо.', 'stay here':'Оставайся здесь.', 'dont move':'Не двигайся!',
 'turn left':'Поверни налево.', 'turn right':'Поверни направо.', 'go straight':'Езжай прямо.',
 'slow down':'Помедленнее!', 'drive':'Поехали!', 'keep going':'Продолжай!', 'over here':'Сюда!',
 'behind you':'Сзади!', 'lets get out of here':'Уходим отсюда!', 'leave me alone':'Оставь меня в покое!'
}));
// Local English → Russian. One inference at a time preserves the order of dialogue.
class LiveTranslator {
 constructor(){
  this.worker=new Worker('./translate/translator-worker.js');
  this.calls=new Map();
  this.id=0;
  this.cache=new Map();
  this.worker.onmessage=({data:{id,result,error}})=>{
   const task=this.calls.get(id);
   if(!task)return;
   clearTimeout(task.timer);
   this.calls.delete(id);
   if(error)task.reject(Error(error.message||String(error)));
   else task.resolve(result);
  };
  this.worker.onerror=e=>this.close(e.message||'Ошибка модуля перевода');
  this.controller=new AbortController();
  this.ready=this.init();
 }
 call(name,args,transfer=[]){
  return new Promise((resolve,reject)=>{
   if(this.closed)return reject(Error('Перевод выключен'));
   const id=++this.id;
   const timer=setTimeout(()=>this.close('Превышено время ожидания перевода'),name==='translate'?12000:60000);
   this.calls.set(id,{resolve,reject,timer});
   this.worker.postMessage({id,name,args},transfer);
  });
 }
 async init(){
  const file=async name=>{
   const r=await fetch('./translate/'+name,{signal:this.controller.signal});
   if(!r.ok)throw Error('Не удалось загрузить '+name);
   return r.arrayBuffer();
  };
  const [parts,shortlist,vocab]=await Promise.all([
   Promise.all([1,2,3,4].map(async n=>{
    const r=await fetch('./lr-model-'+n+'.bin',{signal:this.controller.signal});
    if(!r.ok)throw Error('Не найден lr-model-'+n+'.bin');
    return r.arrayBuffer();
   })),file('lex.50.50.enru.s2t.bin'),file('vocab.enru.spm'),
   this.call('initialize',[{}])
  ]);
  const bytes=new Uint8Array(parts.reduce((size,p)=>size+p.byteLength,0));
  if(bytes.length!==31561787)throw Error('Проверьте все четыре файла lr-model в папке с index.html');
  let offset=0;
  for(const part of parts){bytes.set(new Uint8Array(part),offset);offset+=part.byteLength;}
  const model=bytes.buffer;
  await this.call('loadTranslationModel',[{from:'en',to:'ru'},{model,shortlist,vocabs:[vocab]}],[model,shortlist,vocab]);
 }
 async translate(text){
  const key=text.toLowerCase().replace(/['’]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
  if(quickRussian.has(key))return quickRussian.get(key);
  await this.ready;
  if(this.cache.has(text))return this.cache.get(text);
  const [result]=await this.call('translate',[{models:[{from:'en',to:'ru'}],texts:[{text,html:false,qualityScores:false}]}]);
  const ru=result.target.text.trim();
  if(!ru)throw Error('Пустой перевод');
  if(this.cache.size>=256)this.cache.delete(this.cache.keys().next().value);
  this.cache.set(text,ru);
  return ru;
 }
 close(reason='Перевод выключен'){
  this.closed=true;
  this.controller.abort();
  this.worker.terminate();
  for(const task of this.calls.values()){clearTimeout(task.timer);task.reject(Error(reason));}
  this.calls.clear();
 }
}
