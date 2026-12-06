const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'..','table-zoom.js'),'utf8');

// Minimal DOM: a 4000×8000 table in a 1000px-wide scroller that starts 500px down the page.
function harness(saved='1',{reduced=false}={}) {
  const rafs=new Map(),timers=new Map(),events={},docEvents={},writes=new Map(),observers=[];let seq=0;
  class Element { closest(){return null;} }
  const el=()=>({style:{setProperty(k,v){this[k]=v;},removeProperty(k){delete this[k];}},dataset:{},hidden:false,
    classList:{set:new Set(),add(c){this.set.add(c);},remove(c){this.set.delete(c);}},
    setAttribute(){},addEventListener(type,fn){(this.events??={})[type]=fn;},remove(){}});
  const buttons=Object.fromEntries(['in','out','fit','reset'].map(z=>[z,{...el(),dataset:{z},closest(){return this;}}]));
  const val=el(),bar={...el(),querySelector:s=>s==='.tz-val'?val:buttons[s.match(/"(\w+)"/)[1]]};
  const sizer={...el(),appendChild(){}};
  const tree={...el(),offsetWidth:4000,offsetHeight:8000,querySelectorAll:()=>[],querySelector:()=>null,
    before(n){sizer.parent=this;}};
  const scroller={...el(),clientWidth:1000,scrollLeft:0,before(){},querySelector:()=>tree};
  const mode={...el(),id:'mode-w',querySelector:s=>s==='.tree-scroll'?scroller:null};
  const ctx={Element,console,Number,Math,WeakSet,Date,
    matchMedia:()=>({matches:reduced}),
    localStorage:{getItem:()=>saved,setItem:(k,v)=>writes.set(k,v)},
    innerWidth:1000,innerHeight:800,scrollX:0,scrollY:300,
    requestAnimationFrame:fn=>(rafs.set(++seq,fn),seq),cancelAnimationFrame:id=>rafs.delete(id),
    setTimeout:(fn,ms)=>(timers.set(++seq,{fn,ms}),seq),clearTimeout:id=>timers.delete(id),
    getComputedStyle:()=>({display:mode.hidden?'none':'grid'}),
    addEventListener:(type,fn)=>(events[type]??=[]).push(fn),
    MutationObserver:class {constructor(fn){observers.push(fn);}observe(){}},
  };
  const px=v=>parseFloat(v)||0;
  const maxSL=()=>Math.max(0,px(sizer.style.width)-scroller.clientWidth);
  Object.defineProperty(scroller,'scrollLeft',{get(){return this._sl||0;},set(v){this._sl=Math.min(Math.max(0,v),maxSL());}});
  sizer.getBoundingClientRect=()=>{const left=-scroller.scrollLeft,top=500-ctx.scrollY,w=px(sizer.style.width)||4000,h=px(sizer.style.height)||8000;
    return {left,top,width:w,height:h,right:left+w,bottom:top+h};};
  scroller.getBoundingClientRect=()=>({left:0,right:1000,top:500-ctx.scrollY,bottom:500-ctx.scrollY+(px(sizer.style.height)||8000)});
  ctx.window={scrollTo(x,y){ctx.scrollY=Math.max(0,y);}};
  ctx.document={createElement:()=>tree.parent?bar:(tree.parent=1,sizer),querySelectorAll:()=>[mode],body:{},
    addEventListener:(type,fn)=>(docEvents[type]??=[]).push(fn),documentElement:{}};
  vm.runInNewContext(source,ctx);
  const k=()=>{const m=(tree.style.transform||'').match(/scale\(([^)]+)\)/);return m?Number(m[1]):1;};
  return {ctx,tree,sizer,scroller,mode,val,writes,k,
    click(z){bar.events.click({target:buttons[z]});},
    settle(){let t=0;for(let i=0;i<400&&rafs.size;i++){const p=[...rafs.values()];rafs.clear();t+=16;p.forEach(fn=>fn(t));}
      const p=[...timers.values()];timers.clear();p.forEach(x=>x.fn());},
    frame(t){const p=[...rafs.values()];rafs.clear();p.forEach(fn=>fn(t));},
    sync(){observers.forEach(fn=>fn());},
    wheel(delta,x=500,y=600){(docEvents.wheel||[]).forEach(fn=>fn({ctrlKey:true,target:new Element(),deltaMode:0,deltaY:delta,clientX:x,clientY:y,preventDefault(){}}));},
  };
}

test('saved values are sanitised and «Вся таблица» fits the width exactly',()=>{
  for(const saved of ['Infinity','NaN','-400','5000000','1','0.6']){
    const h=harness(saved);
    assert.ok(h.k()>=.25&&h.k()<=1.5,'bad restored scale '+h.k());
    h.click('fit');h.settle();
    assert.equal(h.k(),.25);assert.equal(h.scroller.scrollLeft,0);assert.equal(h.val.textContent,'25%');
    assert.equal(h.sizer.style.width,'1000px');
    h.click('reset');h.settle();
    assert.equal(h.tree.style.transform,'');assert.equal(h.val.textContent,'100%');
    for(const v of h.writes.values()) assert.ok(Number.isFinite(Number(v))&&Number(v)>=.2&&Number(v)<=1.5);
  }
});

test('every animation frame stays within the limits during rapid clicks and wheels',()=>{
  const h=harness();
  for(let i=0;i<40;i++){h.click('in');h.frame(i*8);assert.ok(h.k()<=1.5+1e-9);}
  h.settle();assert.equal(h.k(),1.5);
  for(let i=0;i<60;i++){h.wheel(150);h.frame(1000+i*8);assert.ok(h.k()>=.25-1e-9);}
  h.settle();assert.equal(h.k(),.25);
});

test('the point under the cursor stays in place in every frame',()=>{
  const h=harness();h.scroller.scrollLeft=1500;
  const at=()=>{const s=h.sizer.getBoundingClientRect();return [(700-s.left)/h.k(),(600-s.top)/h.k()];};
  const [cx,cy]=at();
  h.wheel(100,700,600);h.wheel(100,700,600);
  for(let t=16;t<400;t+=16){h.frame(t);const [x,y]=at();
    assert.ok(Math.abs(x-cx)<.01&&Math.abs(y-cy)<.01,'point drifted at '+t+': '+x+','+y);}
  assert.ok(h.k()<.8);
});

test('steps are smooth: no single frame jumps more than a third of the way',()=>{
  const h=harness();h.click('out');h.click('out');h.click('out');
  let prev=1,t=0;const target=.7;
  while(h.k()!==target&&t<2000){t+=16;h.frame(t);
    assert.ok(Math.abs(Math.log(h.k()/prev))<=Math.abs(Math.log(target))*0.35+1e-9,'jump at '+t);prev=h.k();}
  assert.equal(h.k(),target);
});

test('hiding the table removes the zoom and showing it restores the scale',()=>{
  const h=harness('0.6');assert.equal(h.k(),.6);
  h.mode.hidden=true;h.sync();
  assert.equal(h.tree.style.transform,'');assert.equal(h.sizer.style.width,'');
  h.mode.hidden=false;h.sync();assert.equal(h.k(),.6);assert.equal(h.sizer.style.width,'2400px');
});

test('reduced motion applies the zoom at once',()=>{
  const h=harness('1',{reduced:true});h.click('out');
  assert.equal(h.k(),.9);
});
