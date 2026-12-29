// The Advice tab's rules. Run with:  node --test tests/page/
// The readings come from a small invented tank: the heat pump adds 5°F an hour and the heating element 18°F more.
'use strict';
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const PAGE=path.join(__dirname,'../../src/nwp500_monitor/page'),DAY=864e5,START=Date.parse('2026-03-02T00:00Z'); // a Monday

function load(){const c=vm.createContext({});
  vm.runInContext(['calc.js','advice.js'].map(f=>fs.readFileSync(path.join(PAGE,f),'utf8')).join('\n')+
    ';globalThis.API={S,parse,joinDays,advise,aiPrompt,headline,adviceDates,ADVICE,tooSlow,setSched,setSRV:e=>{SRV=e},setD:d=>{D=d},state:()=>JSON.stringify([S,SC&&SC.e,D&&D.t.length,Q])}',c);return c.API}

const HP=1,ES=3,HD=4,NAMES={1:'HEAT_PUMP',3:'ENERGY_SAVER',4:'HIGH_DEMAND'};
const hm=(h,m=0)=>h*60+m,every=[0,1,2,3,4,5,6];
const entry=(m,mode,d=every)=>({d,m,mode,temp:null});
const usual=[entry(hm(7),HD),entry(hm(8),ES),entry(hm(16),HP),entry(hm(21),ES)];
/* days: how many. schedule: entries followed by the heater. draws(n, weekday): [minute of day, °F taken] pairs.
   byHand(n): extra [minute, mode] changes. hours: how much of each day is logged. */
function tank({days=16,schedule=usual,draws=()=>[],byHand=()=>[],set=120.2,hours=24,air=60}={}){
  const A=load(),files=[],dates=[];let T=set,mode=ES,hp=false,el=false;
  for(let n=0;n<days;n++){const day=START+n*DAY,w=new Date(day).getUTCDay(),out=[],used=draws(n,w),hand=byHand(n);
    for(let m=0;m<1440;m++){
      for(const e of schedule)if(e.m===m&&e.d.includes(w))mode=e.mode;
      for(const[at,to]of hand)if(at===m)mode=to;
      let inUse=false;for(const[at,drop]of used){const k=(m-at+1440)%1440;if(k<10){T-=drop/10;inUse=true}}
      if(T>=set){hp=false;el=false}
      else if(mode===HP){el=false;if(T<set-1)hp=true}
      else if(mode===ES){if(T<95)hp=true;if(T<85)el=true}
      else if(mode===HD){if(T<set-8){hp=true;el=true}else if(T<set-3)hp=true}
      // Energy Saver finding a cool tank, and High Demand, bring the element on at once.
      if(mode===ES&&schedule.some(e=>e.m===m&&e.mode===ES&&e.d.includes(w))&&T<set-12){hp=true;el=true}
      T+=((hp?5:0)+(el?18:0)-.1)/60;T=Math.min(T,set+.3);
      if(m<hours*60)out.push([new Date(day+m*6e4).toISOString().slice(0,-1),T.toFixed(2),T.toFixed(2),hp?'True':'False',el?'True':'False','False',(hp?420:1)+(el?4500:0),'FAHRENHEIT',NAMES[mode],80,inUse?'True':'False',air,set,0,0].join())}
    const name=new Date(day).toISOString().slice(0,10);dates.push(name);files.push(A.parse(out.join('\n'),name))}
  const X=A.joinDays(files,dates);return{A,X,dates}}
function schedule(A,X,entries){A.setSRV(entries);A.setD(X);let sc=null;if(entries){const o={};A.setSRV(entries);A.setD(X);A.setSched();sc={e:entries,src:'srv'};
  sc.day=every.map(w=>{const list=[...entries].sort((a,b)=>a.m-b.m),on=k=>list.filter(e=>e.d.includes((k+7)%7));let last=null;for(let b=1;b<=7&&last==null;b++){const p=on(w-b);if(p.length)last=p.at(-1).mode}
    const a=Array(720),p=on(w);let j=0;for(let i=0;i<720;i++){while(j<p.length&&p[j].m<=i*2+1)last=p[j++].mode;a[i]=last}return a})}return sc}
function run(options,entries,min){const t=tank(options),sc=schedule(t.A,t.X,entries===undefined?options?.schedule??usual:entries);return{...t,sc,f:t.A.advise(t.X,sc,min)}}
const near=(a,b,by=.6)=>assert.ok(Math.abs(a-b)<=by,`${a} is not near ${b}`);
const titles=f=>f.suggestions.map(s=>s.title);

// An evening draw leaves the tank cool when Energy Saver starts at 9 pm; a lunchtime one lets the heat pump's rate be measured.
const evening={draws:n=>[[hm(12),20],[hm(20,30),28]]};

test('the heat pump rate leaves out use, and element runs are put down to the change of mode',()=>{
  const{f}=run(evening);
  near(f.heating.perHour.value,4.9,.3);assert.ok(f.heating.perHour.hours>=5);assert.ok(f.heating.perHour.low<=f.heating.perHour.value);
  const at9=f.runs.filter(r=>r.entry?.m===hm(21));
  assert.ok(at9.length>=14);assert.ok(at9.every(r=>r.cause==='scheduled'&&r.mode===ES&&new Date(r.start).getUTCHours()===21));
  assert.strictEqual(f.causes[0].cause,'scheduled');near(f.causes.reduce((s,c)=>s+c.share,0),1,1e-9)});

test('A1: the change to Energy Saver is moved later, by the hours the heat pump needs and a quarter more',()=>{
  const{f}=run(evening),s=f.suggestions.find(x=>x.entry?.m===hm(21));
  const tankAt=f.runs.filter(r=>r.entry===s.entry).map(r=>r.avg).sort((a,b)=>a-b),mid=tankAt[tankAt.length>>1];
  assert.strictEqual(s.type,'A1');assert.strictEqual(s.h,Math.ceil((120.2-mid)/f.heating.perHour.value*2)/2);
  assert.strictEqual(s.to,Math.ceil((hm(21)+s.h*75)/30)*30);
  assert.match(s.change,/Move the 9:00 pm change to Energy Saver \(every day\) to \d:\d\d am the next morning/);
  assert.match(s.tradeoff,/Someone used hot water .* on 0 of 16 dates/);
  assert.match(s.why,/on 16 of 16 dates|on 15 of 16 dates/);assert.ok(s.saves>0)});

test('A2: with showers right after the change, a Heat Pump change is added beforehand',()=>{
  const morning=[entry(hm(7),HD),entry(hm(9),ES)];
  const{f}=run({schedule:morning,draws:()=>[[hm(7,10),8],[hm(13),24],[hm(14),4],[hm(23),12]]}),s=f.suggestions.find(x=>x.type==='A2');
  assert.ok(s,titles(f).join());assert.match(s.change,/^Add a change to Heat Pump at \d+:\d\d (am|pm)/);
  assert.strictEqual(s.to,hm(7));assert.strictEqual(s.from,Math.floor((hm(7)-s.h*60)/30)*30)});

test('A3: no change when the heat pump was already working and could not keep up',()=>{
  const busy=[entry(hm(16),HP),entry(hm(21),ES)];
  const{f}=run({schedule:busy,draws:()=>[[hm(9),20],[hm(16),27],[hm(18),15],[hm(20),15],[hm(23),8]]}),a=f.suggestions.find(x=>x.entry?.m===hm(21));
  assert.ok(a,titles(f).join());assert.strictEqual(a.type,'A3');assert.strictEqual(a.change,null);assert.strictEqual(a.saves,0);
  assert.match(a.tradeoff,/120°F or higher/);assert.match(a.why,/already running|does not fit/)});

test('a change of mode by hand is not turned into a suggestion',()=>{
  const{f}=run({schedule:[entry(hm(16),HP)],draws:n=>[[hm(12),24]],byHand:n=>[[hm(12,30)+n*13,HD],[hm(15,50),HP]]},[entry(hm(16),HP)]);
  assert.ok(f.runs.some(r=>r.cause==='manual'));assert.ok(!f.suggestions.some(s=>s.type?.startsWith('A')))});

test('an element run soon after hot water use is put down to the use',()=>{
  const{f}=run({schedule:[entry(0,HD)],draws:()=>[[hm(12),30]]});
  assert.ok(f.runs.filter(r=>r.cause==='draw').length>=14);
  const c=f.suggestions.find(s=>s.type==='C');assert.ok(c,titles(f).join());assert.match(c.why,/on 1[56] dates/);assert.match(c.title,/Large uses/)});

test('usual times are found for weekdays and weekends apart, and may run past midnight',()=>{
  const{f}=run({days:28,draws:(n,w)=>w===0||w===6?[[hm(10),20]]:[[hm(23,50),20]]});
  assert.deepStrictEqual(Array.from(f.need.groups,g=>g.name),['Weekdays','Weekends']);
  const[week,end]=f.need.groups;
  assert.ok(week.windows.some(w=>w.from<=hm(23,50)&&w.from+w.length>1440),JSON.stringify(week.windows));
  assert.strictEqual(end.windows.length,1);assert.ok(end.windows[0].from<=hm(10)&&end.windows[0].from+end.windows[0].length>hm(10));
  assert.strictEqual(end.windows[0].used,8);assert.strictEqual(end.windows[0].of,8);
  const few=run({days:15,draws:()=>[[hm(10),20]],hours:11}).f;
  assert.deepStrictEqual(Array.from(few.need.groups,g=>g.name),['All days'])});

test('13 days give progress only; 14 give suggestions and a prompt',()=>{
  const a=run({...evening,days:13}),b=run({...evening,days:14});
  assert.strictEqual(a.f.enough,false);assert.strictEqual(a.f.suggestions.length,0);assert.strictEqual(a.f.describe,true);
  assert.strictEqual(a.A.headline(a.f),'13 of 14 days logged so far');assert.strictEqual(a.A.aiPrompt(a.f,'balanced'),'');
  assert.strictEqual(b.f.enough,true);assert.ok(b.f.suggestions.length);assert.match(b.A.headline(b.f),/could reduce heating element use/);
  assert.ok(b.A.aiPrompt(b.f,'balanced').length>1000);
  // A date needs 12 hours of readings to count.
  assert.strictEqual(run({days:14,hours:11}).f.good,0);assert.strictEqual(run({days:14,hours:13}).f.good,14)});

test('B: a usual time when the water runs low starts the heat pump earlier',()=>{
  const{f}=run({schedule:[entry(hm(1),ES)],draws:()=>[[hm(6),22],[hm(9),6]]}),b=f.suggestions.find(s=>s.type==='B');
  assert.ok(b,titles(f).join());assert.match(b.why,/on 16 of 16 dates/);assert.match(b.change,/^Add a change to Heat Pump at/)});

test('D: a set temperature under 120°F comes first, and nothing suggests going lower',()=>{
  const{f,A}=run({...evening,set:115});
  assert.strictEqual(f.suggestions[0].type,'D');assert.strictEqual(A.headline(f),'Check your set temperature');assert.match(f.suggestions[0].change,/120°F or higher/)});

test('with nothing to find, it says so',()=>{
  const{f,A}=run({draws:()=>[[hm(12),6]]});
  assert.strictEqual(f.suggestions.length,0,titles(f).join());assert.strictEqual(A.headline(f),'Nothing to change');assert.strictEqual(f.runs.length,0)});

test('without a schedule it still describes, and suggests nothing that needs one',()=>{
  const{f}=run(evening,null);
  assert.ok(f.runs.length);assert.ok(f.runs.every(r=>r.cause!=='scheduled'));assert.ok(f.suggestions.every(s=>!s.change));
  assert.ok(f.need.groups[0].windows.length)});

test('the prompt has no serial number, names or dates, stays short, and keeps to the chosen unit',()=>{
  const t=run({...evening,days:28}),heater={model:'NWP500',tank_gallons:65,serial:'SERIAL123',name:'My house'};
  const f=t.A.aiPrompt(t.f,'element','x'.repeat(5000),heater);
  assert.ok(f.length<=8000,`${f.length}`);assert.match(f,/65-gallon/);assert.match(f,/What I want from you/);assert.match(f,/as little as possible/);
  assert.ok(!/SERIAL123|My house/.test(f));assert.ok(!/20\d\d-\d\d|\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/.test(f));assert.ok(/day 1\d? \((Mon|Tue|Wed|Thu|Fri|Sat|Sun)\)/.test(f));
  assert.ok(!f.includes('x'.repeat(1001)));
  const before=t.A.aiPrompt(t.f,'balanced');t.A.S.unit='C';
  const sc=schedule(t.A,t.X,usual),celsius=t.A.advise(t.X,sc),c=t.A.aiPrompt(celsius,'balanced');
  assert.ok(!c.includes('°F'));assert.match(c,/Set temperature: 49°C/);
  assert.strictEqual(celsius.suggestions.length,t.f.suggestions.length);
  // The same facts: every count, time and energy figure is unchanged.
  const facts=s=>s.split('## Why the heating element ran')[1].split('The ')[0];assert.strictEqual(facts(c),facts(before))});

test('working out advice changes neither the settings nor the readings or schedule in use',()=>{
  const{A,X}=tank(evening),sc=schedule(A,X,usual),before=A.state();A.advise(X,sc);assert.strictEqual(A.state(),before)});

test('the dates worked from are the latest 28, without today',()=>{const A=load();
  const list=Array.from({length:40},(_,n)=>new Date(START+n*DAY).toISOString().slice(0,10));
  const d=A.adviceDates(list,START+39*DAY);assert.strictEqual(d.length,28);assert.strictEqual(d.at(-1),list[38]);
  assert.strictEqual(A.adviceDates(list,START+40*DAY).at(-1),list[39])});

test('every tab has its button and panel, and the arrow keys go through all of them',()=>{
  const app=fs.readFileSync(path.join(PAGE,'app.js'),'utf8'),html=fs.readFileSync(path.join(PAGE,'index.html'),'utf8');
  const tabs=JSON.parse(/const TABS=(\[[^\]]*\])/.exec(app)[1].replace(/'/g,'"'));
  assert.deepStrictEqual(tabs,['now','history','advice','settings']);
  for(const n of tabs){assert.ok(html.includes(`id="t-${n}"`));assert.ok(html.includes(`id="p-${n}"`))}
  assert.deepStrictEqual([...html.matchAll(/role="tab" id="t-(\w+)"/g)].map(m=>m[1]),tabs);
  assert.ok(app.includes('ArrowRight:(i+1)%n,ArrowLeft:(i+n-1)%n,Home:0,End:n-1'))});

// The page loads these as plain scripts, which share one set of names: a clash stops the whole page.
test('the page scripts do not declare the same name twice',()=>{
  const html=fs.readFileSync(path.join(PAGE,'index.html'),'utf8'),files=[...html.matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]);
  assert.ok(files.includes('advice.js'));
  new vm.Script(files.map(f=>fs.readFileSync(path.join(PAGE,f),'utf8')).join('\n;\n'))});

test('a slower heat pump that would miss the time is said so',()=>{const A=load();
  assert.strictEqual(A.tooSlow(24,{low:4},360,1860),'');
  assert.strictEqual(A.tooSlow(24,{low:3},360,1860),' At its slower pace, the heat pump would not fill the tank by 7:00 am.');
  assert.match(A.tooSlow(24,{low:0},360,1860),/would not fill/)});
