// The page's calculations. Run with:  node --test tests/page/
// 1. Long ranges: reading a stretch at a time gives the same uses, stops, heat pump steps and totals as reading everything at once.
// 2. With WH_OLD_PAGE=/path/to/previous/index.html, the calculations give the same results as that page's.
// Uses made-up readings, or real day files with WH_DAYS=/path/to/days.
'use strict';
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const PAGE=path.join(__dirname,'../../src/nwp500_monitor/page');
const DAY=864e5;

/* ---------- readings ---------- */
function made(){ // 30 logged days with a daily pump drop, showers, heating across midnight and gaps
  let seed=7;const rnd=()=>(seed=(seed*48271)%2147483647)/2147483647;const files={};let u=118,l=115,hp=false,el=false;
  for(let n=0;n<36;n++){if(n%9===4||n===17)continue;const day=Date.parse('2026-09-01T00:00Z')+n*DAY,rows=[],showers=[[6.5+rnd(),rnd()<.8],[19+3*rnd(),rnd()<.6]];
    for(let s=0;s<2880;s++){const h=s/120,t=day+s*30000;if(n===20&&h>9&&h<15)continue;
      const pump=h>=5&&h<5.1,draw=showers.some(([x,on])=>on&&h>=x&&h<x+.2);
      if(pump){u-=.6;l-=.9}if(draw){u-=.25;l-=.6}
      if(!hp&&(u+l)/2<108)hp=true;if(hp&&l>=120){hp=false;el=false}if(hp&&(u+l)/2<100)el=true;if((u+l)/2>112)el=false;
      if(hp){u+=.02;l+=.04}if(el){u+=.08;l+=.06}u=Math.min(u-.0004,124);l=Math.min(l-.0006,123);
      const mode=h>=16&&h<21?'HEAT_PUMP':'ENERGY_SAVER',inUse=draw||(pump&&rnd()<.5);
      rows.push([new Date(t).toISOString().slice(0,-1),u.toFixed(2),l.toFixed(2),hp?'True':'False',el?'True':'False','False',el?3800:hp?420:1,'FAHRENHEIT',mode,Math.max(0,Math.min(100,Math.round((u-95)*4))),inUse?'True':'False',(55+5*Math.sin(h/4)).toFixed(1),120.2,h>=17&&h<20?2:1,0].join())}
    files[new Date(day).toISOString().slice(0,10)]=rows.join('\n')+'\n'}
  return files}
function real(dir){const out={};for(const f of fs.readdirSync(dir).sort())if(/^\d{4}-\d\d-\d\d\.csv$/.test(f))out[f.slice(0,10)]=fs.readFileSync(path.join(dir,f),'utf8');return out}
const files=process.env.WH_DAYS?real(process.env.WH_DAYS):made(),days=Object.keys(files).sort();

/* ---------- the two sets of code ---------- */
const EXPOSE=';globalThis.API={S,DAY,joinDays,findUses,findStops,calc,learn,setSched,setD:d=>{D=d},getQ:()=>Q,getSC:()=>SC';
const context=()=>vm.createContext({console,TextDecoder,File,setTimeout,document:{getElementById:()=>({})}});
function current(){const c=context(),src=['calc.js','long.js'].map(f=>fs.readFileSync(path.join(PAGE,f),'utf8')).join('\n');
  vm.runInContext(src+EXPOSE+',parse,longScan,heatSteps}',c);const A=c.API;A.load=async x=>A.parse(files[x],x);return A}
function previous(){const c=context(),html=fs.readFileSync(process.env.WH_OLD_PAGE,'utf8'),js=html.slice(html.indexOf('<script>')+8,html.indexOf('</script>'));
  const got=js.slice(js.indexOf('const joinDays='),js.indexOf('const listDays='));
  vm.runInContext('const got=new Map();'+js.slice(js.indexOf('{')+1,js.indexOf('function week()'))+got+EXPOSE+',read}',c);
  const A=c.API;A.load=async x=>A.read([new File([files[x]],x)],true);return A}

/* ---------- comparing ---------- */
const plain=v=>JSON.parse(JSON.stringify(v,(k,x)=>typeof x==='number'&&!Number.isFinite(x)?String(x):x));
function same(a,b,where){if(typeof a==='number'&&typeof b==='number')return assert.ok(Math.abs(a-b)<=1e-7*Math.max(1,Math.abs(a)),`${where}: ${a} is not ${b}`);
  if(a&&typeof a==='object'){assert.ok(b&&typeof b==='object',where);assert.deepStrictEqual(Object.keys(a).sort(),Object.keys(b).sort(),where);for(const k in a)same(a[k],b[k],`${where}.${k}`);return}
  assert.strictEqual(a,b,where)}

const RUNS=[{a:'05:00',b:'09:00',d:[0,1,2,3,4,5,6]},{a:'18:00',b:'21:00',d:[0,1,2,3,4,5,6]}];
const SETTINGS={'as installed':{},'likely uses only, repeats kept':{only:true,tim:false},'other thresholds':{thr:112,uMin:6,uFast:.6,uGap:30,uPump:0},'no pump runs':{runs:[]},'weekend pump':{runs:[{a:'23:00',b:'01:00',d:[0,6]}],uPump:5}};
const ranges=()=>{const n=days.length,r=(a,b)=>[days[a],days[b]];return{all:r(0,n-1),'first week':r(0,6),'last 7':r(n-7,n-1),middle:r(n>>2,(3*n)>>2),'one day':r(n-3,n-3)}};
const DEFAULTS={unit:'F',thr:105,only:false,tim:true,uMin:4,uFast:1,uGap:15,uSteady:5,uBot:8,uPump:12,runs:RUNS};

async function everything(A,from,to){const list=days.filter(x=>x>=from&&x<=to),ps=[];for(const x of list)ps.push(await A.load(x));
  const data=A.joinDays(ps,days);A.setD(data);A.S.from=from;A.S.to=to;A.setSched();A.calc();
  const Q=A.getQ(),SC=A.getSC();
  return{data,SC:!!SC,uses:A.findUses(data),stops:A.findStops(),learned:A.learn(),
    days:Q.list.map(({k,H,low,hp,el,min,mt})=>({k,H,low,hp,el,min,mt})),
    totals:Object.fromEntries(['H','low','hp','el','min','mt','hh','ha','hb','mh','mk','me','a0','a1','n'].map(k=>[k,Q[k]])),
    typical:Object.fromEntries(['u','l','g','a','c','v'].map(k=>[k,Q[k]])),
    // Figures newer than the previous page, compared only between this page's two ways of reading.
    extra:{days:Q.list.map(({ph,pe})=>({ph,pe})),...Object.fromEntries(['ph','pe','wh','wa','wb'].map(k=>[k,Q[k]]))}}}

test('same results as the previous page',{skip:!process.env.WH_OLD_PAGE&&'set WH_OLD_PAGE'},async()=>{
  const now=current(),was=previous();let uses=0,stops=0,checked=0;
  for(const[name,set]of Object.entries(SETTINGS))for(const[label,[from,to]]of Object.entries(ranges())){
    Object.assign(now.S,DEFAULTS,set);Object.assign(was.S,DEFAULTS,set);
    const a=await everything(was,from,to),b=await everything(now,from,to),where=`${name}, ${label}`;
    for(const k of['t','u','l','w','f','m','pc','am','sp','tu','er'])assert.deepStrictEqual(Buffer.from(b.data[k].buffer),Buffer.from(a.data[k].buffer),`${where} ${k}`);
    for(const x of b.uses)delete x.on; // newer than the previous page
    for(const x of b.stops)x.why=x.why.replace('Ambient air','Air'); // the wording changed, not the reason
    for(const k of['uses','stops','learned','days','totals','typical'])same(plain(a[k]),plain(b[k]),`${where} ${k}`);
    uses+=a.uses.length;stops+=a.stops.length;checked++}
  console.log(`# ${checked} combinations of settings and dates; ${uses} uses and ${stops} stops compared`)});

test('long ranges: a stretch at a time equals all at once',async()=>{
  const A=current(),kinds={};let most=0,steps=0,signal=0;
  for(const[name,set]of Object.entries(SETTINGS))for(const[label,[from,to]]of Object.entries(ranges())){
    Object.assign(A.S,DEFAULTS,set);const whole=await everything(A,from,to),list=days.filter(x=>x>=from&&x<=to);
    for(const size of name==='as installed'?[1,3,14]:[3]){
      A.S.from=from;A.S.to=to;let held=0;const cache=new Map();
      const run=()=>A.longScan({days:list,from,to,size,cache,load:async x=>{held++;return A.load(x)}});
      const r=await run(),where=`${name}, ${label}, ${size} at a time`;
      same(plain(whole.uses),plain(r.uses),`${where} uses`);signal+=r.uses.filter(u=>u.on>0).length;same(plain(whole.stops),plain(r.stops),`${where} stops`);
      same(plain(whole.days.map((d,i)=>({...d,...whole.extra.days[i]}))),plain([...r.days.values()]),`${where} days`);
      for(const k of['H','low','hp','el','min','mt','hh','ha','hb','mh','mk','me'])same(plain(whole.totals[k]),plain(r[k]),`${where} ${k}`);
      for(const k of['ph','pe','wh','wa','wb'])same(plain(whole.extra[k]),plain(r[k]),`${where} ${k}`);
      const heat=A.heatSteps(whole.data,whole.uses);same(plain(heat),plain(r.heat),`${where} heat`);steps+=heat.length;
      const before=held;await run();assert.strictEqual(held,before,`${where}: a repeat reads nothing again`);
      most=Math.max(most,list.length)}
    for(const u of whole.uses)kinds[u.kind]=(kinds[u.kind]||0)+1}
  console.log(`# up to ${most} days; uses by kind ${JSON.stringify(kinds)}; ${steps} heat pump steps compared`);
  assert.ok(steps,'the readings have heat pump steps');
  assert.ok(signal,'the readings have uses with the hot water use signal on, so o.on is compared');
  assert.ok(kinds.timer&&kinds.pump&&kinds.use,'the readings exercise repeats, pump starts and likely uses')});

test('the temperature unit changes no detection or total',async()=>{
  const A=current();let compared=0;
  for(const set of[SETTINGS['as installed'],SETTINGS['other thresholds']])for(const[from,to]of[ranges().all,ranges()['one day']]){
    const list=days.filter(x=>x>=from&&x<=to),run=async unit=>{Object.assign(A.S,DEFAULTS,set,{unit});
      const all=await everything(A,from,to);A.S.from=from;A.S.to=to;const long=await A.longScan({days:list,from,to,size:3,load:A.load});
      return plain({heat:A.heatSteps(all.data,all.uses),uses:all.uses,stops:all.stops,learned:all.learned,days:all.days,totals:all.totals,typical:all.typical,extra:all.extra,long:{...long,days:[...long.days.values()],cov:[...long.cov]}})};
    assert.deepStrictEqual(await run('C'),await run('F'));compared++}
  assert.ok(compared>0)});

test('a long scan stops when the dates change',async()=>{
  const A=current();Object.assign(A.S,DEFAULTS);let n=0,alive=true;
  const r=await A.longScan({days,from:days[0],to:days.at(-1),size:2,alive:()=>alive,load:async x=>{if(++n===5)alive=false;return A.load(x)}});
  assert.strictEqual(r,null);assert.ok(n<12,`read ${n} days`)});
