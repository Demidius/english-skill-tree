// Shared browser helpers with a CommonJS export for the regression tests.
const SkillCore = (() => {
  function createWriteQueue(options) {
    const topics = new Map();
    let serial = 0, stopped = false;
    const later = options.setTimer || setTimeout, cancel = options.clearTimer || clearTimeout;
    const copy = value => value == null ? null : value.slice();
    function topic(id) {
      if (!topics.has(id)) topics.set(id, { values: new Map(), flight: null, timer: null, failures: 0 });
      return topics.get(id);
    }
    function persist() {
      const out = {};
      topics.forEach((t,id) => { if (t.values.size) out[id] = Object.fromEntries([...t.values].map(([k,v]) => [k,copy(v.value)])); });
      try { options.save?.(out); } catch (e) { options.onError?.(e); }
    }
    function schedule(id,delay) {
      const t=topic(id); cancel(t.timer);
      if (!stopped) t.timer=later(() => { t.timer=null; flush(id); },delay);
    }
    function put(id,patch) {
      const t=topic(id);
      Object.entries(patch).forEach(([k,value]) => t.values.set(k,{value:copy(value),serial:++serial}));
      persist(); schedule(id,options.delay ?? 700);
    }
    function flush(id) {
      const t=topic(id); cancel(t.timer); t.timer=null;
      if (stopped || !t.values.size) return t.flight || Promise.resolve();
      if (t.flight) return t.flight;
      const sent=new Map(t.values), patch=Object.fromEntries([...sent].map(([k,v]) => [k,copy(v.value)]));
      let succeeded=false;
      t.flight=Promise.resolve().then(() => options.send(id,patch)).then(() => {
        succeeded=true; t.failures=0;
        sent.forEach((v,k) => { if(t.values.get(k)?.serial===v.serial) t.values.delete(k); });
        persist(); options.onSaved?.();
      },e => { t.failures++; options.onError?.(e); }).finally(() => {
        t.flight=null;
        if(t.values.size) schedule(id,succeeded?0:Math.min(30000,1000*2**Math.min(t.failures-1,5)));
      });
      return t.flight;
    }
    function overlay(id,remote) {
      const out={...remote};
      topic(id).values.forEach(({value},k) => { if(value===null) delete out[k]; else out[k]=copy(value); });
      return out;
    }
    return {
      put,flush,overlay,
      restore(data){Object.entries(data||{}).forEach(([id,patch]) => put(id,patch));},
      flushAll(){return Promise.all([...topics.keys()].map(flush));},
      pending(id){return id==null?[...topics.values()].some(t=>t.values.size):!!topics.get(id)?.values.size;},
      resume(){stopped=false;return this.flushAll();},
      stop(){stopped=true;topics.forEach(t=>cancel(t.timer));},
    };
  }
  // Награда за занятие с нейросетью: только плюс, по числу верных применений правила.
  // 0 верных → 0; 1+ → +1; 3+ и точность ≥75% → +2; 5+ без ошибок → +3.
  // На уровнях 4–6 (lv — уровень из кода) рост только при 3+ верных и точности не ниже 2/3 (66%).
  const STEP_FROM=7, STEPS=3, RMAX=10, GATE_FROM=4, GATE_OK=3;
  function ruleGated(lv,ok,no) {
    lv=+lv; ok=+ok||0; no=+no||0;
    return lv>=GATE_FROM && lv<STEP_FROM && ok>0 && !(ok>=GATE_OK && 3*ok>=2*(ok+no));
  }
  function ruleGain(ok,no,lv) {
    ok=+ok||0; no=+no||0;
    if(ok<=0) return 0;
    if(lv!=null && ruleGated(lv,ok,no)) return 0;
    if(ok>=5 && no===0) return 3;
    if(ok>=3 && ok/(ok+no)>=0.75) return 2;
    return 1;
  }
  // С уровня 7 правило растёт по скрытым шагам: 3 верных подряд = +1 уровень, ошибка обнуляет шаги
  // (уровень не снижается). Шаги копятся между занятиями. До 7 — обычная награда gain, но не выше 7.
  function ruleAdvance(lv,st,ok,no,gain){
    lv=Math.max(0,Math.min(RMAX,lv|0)); st=Math.max(0,st|0); ok=Math.max(0,ok|0); no=Math.max(0,no|0);
    if(lv>=RMAX) return {lv,st:0};
    if(lv<STEP_FROM) return {lv:Math.min(STEP_FROM,lv+Math.max(0,gain|0)),st:0};
    if(no>0) return {lv,st:0};
    let steps=st+ok;
    while(steps>=STEPS && lv<RMAX){ lv++; steps-=STEPS; }
    return {lv,st:lv>=RMAX?0:steps};
  }
  function parseRuleCode(text) {
    const found=String(text||'').match(/EFST1\s*\|[^\r\n\x60]+/i);
    if(!found) return null;
    const parts=found[0].trim().split('|').map(s=>s.trim());
    if(!/^[a-z0-9]{3,32}$/i.test(parts[1]) || parts.length<3) return null;
    const items=[];
    for(const token of parts.slice(2)) {
      // id:уровень:верно/ошибок (новый формат) или id:уровень:оценка (старые коды: +2, +, -, 0)
      const m=token.match(/^([a-z0-9-]+)\s*:\s*(\d{1,2})\s*:\s*(?:(\d{1,3})\s*\/\s*(\d{1,3})|(\+2|\+1|\+|[-−–—]|0|=))$/i);
      if(!m || +m[2]>10) return null;
      if(m[3]!=null){ const ok=+m[3],no=+m[4]; items.push({id:m[1].toLowerCase(),from:+m[2],ok,no,gain:ruleGain(ok,no,+m[2])}); continue; }
      const sign=m[5]==='+2'?2:m[5][0]==='+'?1:/[0=]/.test(m[5])?0:-1;
      items.push({id:m[1].toLowerCase(),from:+m[2],sign,gain:Math.max(0,sign)});
    }
    return {tag:parts[1].toUpperCase(),items};
  }
  // неправильные причастия прошедшего времени: после них 's читается как has
  const PARTICIPLE=/^(been|got|gotten|gone|done|seen|had|made|taken|given|eaten|written|known|shown|grown|thrown|flown|drawn|driven|ridden|broken|chosen|spoken|stolen|forgotten|fallen|begun|swum|drunk|sung|run|come|become|bought|brought|caught|taught|thought|found|left|lost|met|paid|said|sold|sent|spent|told|understood|won|heard|felt|kept|slept|built|put|read|cut|hit|let|shut|worn|torn|woken|hidden|bitten|beaten|forgiven|risen|shaken|fought|held|stood|sat|led|fed|hurt|meant|dreamt|learnt|burnt)$/;
  function contractionVariants(text) {
    const norm=s=>String(s).toLowerCase().replace(/[’\x60ʼ]/g,"'").replace(/[^a-z0-9' ]+/g,' ').replace(/\s+/g,' ').trim().replace(/^(to|a|an|the) /,'');
    let s=norm(text);
    // Noun possessives (chemist's, someone's) are not contractions.
    s=s.replace(/\b(it|he|she|that|there|what|where|who|how)'s\b(?=\s|$)/g,(m,p,offset,whole)=>p+(/^\s+(been|got)\b/.test(whole.slice(offset+m.length))?' has':' is'));
    s=s.replace(/\b(\w+)'d\b/g,(m,p,offset,whole)=>p+(/^\s+(better|been|got|had|done|seen|eaten|gone)\b/.test(whole.slice(offset+m.length))?' had':' would'));
    const rules=[[/\bcan't\b/g,'cannot'],[/\bcan not\b/g,'cannot'],[/\bwon't\b/g,'will not'],[/\bshan't\b/g,'shall not'],[/\blet's\b/g,'let us'],[/\b(\w+)n't\b/g,'$1 not'],[/\b(\w+)'m\b/g,'$1 am'],[/\b(\w+)'re\b/g,'$1 are'],[/\b(\w+)'ve\b/g,'$1 have'],[/\b(\w+)'ll\b/g,'$1 will']];
    rules.forEach(([re,replacement])=>{s=s.replace(re,replacement);});
    // «He's done it.», «She's gone home.»: перед причастием 's — это has. Основное прочтение (is) остаётся,
    // has добавляется вторым вариантом: «He has done it» тоже верно.
    const hasForm=s.replace(/\b(it|he|she|that|there|what|where|who|how) is (\w+)(?=( \w)?)/g,(m,p,w,next)=>
      PARTICIPLE.test(w)||(/^\w{2,}ed$/.test(w)&&next)?p+' has '+w:m);
    const out=new Set([s.replace(/'/g,'')]);
    if(hasForm!==s) out.add(hasForm.replace(/'/g,''));
    // «Her hair's blonde.»: у существительного 's бывает и is — принимаем оба прочтения.
    if(/\w's\b/.test(s)) out.add(s.replace(/\b(\w+)'s\b/g,'$1 is').replace(/'/g,''));
    return out;
  }
  function articleEquivalent(expected,typed) {
    const a=expected.split(' '),b=typed.split(' ');
    if(a.length!==b.length) return false;
    return a.every((word,i)=>{
      if(word===b[i]) return true;
      if(!/^(a|an|the)$/.test(word)||!/^(a|an|the)$/.test(b[i])) return false;
      if(word!=='the') return b[i]==='the';
      const next=a[i+1]||'';
      const vowel=/^(honest|honour|honor|hour|heir)/.test(next)||(/^[aeiou]/.test(next)&&!/^(uni|use|user|usual|euro|one)/.test(next));
      return b[i]===(vowel?'an':'a');
    });
  }
  return {createWriteQueue,parseRuleCode,ruleGain,ruleGated,ruleAdvance,STEP_FROM,STEPS,GATE_FROM,GATE_OK,contractionVariants,articleEquivalent};
})();
if(typeof module!=='undefined'&&module.exports) module.exports=SkillCore;
