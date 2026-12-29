// The Now tab. Run with:  node --test tests/page/
// 1. The change over 10 minutes.
// 2. Now works from the newest 14 logged days. For the newest date that gives the same hot water uses and daily figures
//    as working from the whole log, which is what History does. Uses made-up readings, or real ones with WH_DAYS.
'use strict';
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const PAGE=path.join(__dirname,'../../src/nwp500_monitor/page'),DAY=864e5;
const c=vm.createContext({console});
vm.runInContext(fs.readFileSync(path.join(PAGE,'calc.js'),'utf8')+';globalThis.API={S,rate,trend,parse,joinDays,findUses,findStops,calc,setD:d=>{D=d},getQ:()=>Q}',c);
const A=c.API;

/* ---------- rate of change ---------- */
const T0=Date.parse('2026-09-01T00:00Z');
// Readings every `step` seconds for `minutes`, top and bottom given as functions of minutes since the start.
function log(step,minutes,top,bottom=top,start=T0){const t=[],u=[],l=[];for(let s=0;s<=minutes*60;s+=step){t.push(start+s*1000);u.push(top(s/60));l.push(bottom(s/60))}return{t,u,l}}
const last=X=>A.rate(X,X.t.length-1),near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} is not ${b}`);

test('rising and falling, at 30, 60, 120, 240 and 290 second polling',()=>{
  for(const step of[30,60,120,240,290]){const X=log(step,58,m=>100+.18*m,m=>130-.25*m),r=last(X);near(r.u,1.8);near(r.l,-2.5);
    assert.strictEqual(A.trend(r.u),'rising 1.8°F per 10 min');assert.strictEqual(A.trend(r.l),'falling 2.5°F per 10 min')}});
test('sensor jitter of 0.18°F either way reads steady',()=>{let seed=3;const rnd=()=>(seed=(seed*48271)%2147483647)/2147483647;
  for(const[jitter,step]of[[()=>.36*rnd()-.18,30],...[30,60].map(x=>[(()=>{let n=0;return()=>n++%2?.18:-.18})(),x])]){
    const X=log(step,120,()=>120+jitter(),()=>100+jitter());
    for(let i=0;i<X.t.length;i++){const r=A.rate(X,i);if(!r)continue;assert.strictEqual(A.trend(r.u),'steady');assert.strictEqual(A.trend(r.l),'steady')}}});
test('means of the last 3 minutes and of the 3 minutes ending 10 minutes earlier',()=>{
  const X=log(60,20,m=>m===20?104:m===7?108:100); // one reading in each window stands out: 4 readings each
  near(last(X).u,(104-100)/4-(108-100)/4)});
test('steady is what would print under 0.3',()=>{
  assert.strictEqual(A.trend(0),'steady');assert.strictEqual(A.trend(.24),'steady');assert.strictEqual(A.trend(-.24),'steady');
  assert.strictEqual(A.trend(.3),'rising 0.3°F per 10 min');assert.strictEqual(A.trend(-.3),'falling 0.3°F per 10 min');
  assert.strictEqual(A.trend(121.4-121.1),'rising 0.3°F per 10 min')});
test('no figure across a gap of 5 minutes or more',()=>{
  const X=log(60,30,m=>100+m),without=(a,b)=>{const keep=X.t.map((t,i)=>[t,i]).filter(([t])=>!((t-T0)/6e4>a&&(t-T0)/6e4<b)).map(x=>x[1]);return{t:keep.map(i=>X.t[i]),u:keep.map(i=>X.u[i]),l:keep.map(i=>X.l[i])}};
  assert.strictEqual(last(without(21,26)),null);          // 5 minutes
  assert.strictEqual(last(without(14,22)),null);          // the reading 10 minutes back is inside the gap
  assert.strictEqual(last(without(15,20)),null);          // a gap inside the earlier window
  near(last(without(22,26)).u,10);                        // 4 minutes is not a gap
  near(last(without(2,12)).u,10)});                       // a gap before the earlier window does not matter
test('no figure until the log covers the whole earlier window, 13 minutes back',()=>{
  assert.strictEqual(last(log(30,12.5,m=>m)),null);assert.strictEqual(A.rate(log(30,30,m=>m),0),null);near(last(log(30,13,m=>m)).u,10)});
test('across midnight',()=>{const X=log(30,20,m=>100+.1*m,undefined,T0-10*6e4);near(last(X).u,1);near(A.rate(X,30).u,1)});
test('a reading between two polls is taken on the line between them',()=>{
  const r=last(log(240,16,m=>m<=4?100:100+(m-4)));near(r.u,10)}); // minute 6 lies between the readings at 4 and 8

/* ---------- Now agrees with History ---------- */
function made(){const files={};let seed=11;const rnd=()=>(seed=(seed*48271)%2147483647)/2147483647;
  for(let n=0;n<30;n++){if(n%11===6)continue;const day=T0+n*DAY,rows=[],x=7+rnd(),y=18+4*rnd();let u=120,l=118;
    for(let s=0;s<2880;s++){const h=s/120,draw=(h>=x&&h<x+.2)||(h>=y&&h<y+.15),pump=h>=5&&h<5.1,heat=h>=11&&h<13;
      if(draw){u-=.2;l-=.6}if(pump){u-=.6;l-=.8}if(heat||h>=22){u=Math.min(122,u+.08);l=Math.min(121,l+.09)}
      rows.push([new Date(day+s*3e4).toISOString().slice(0,-1),u.toFixed(2),l.toFixed(2),heat?'True':'False','False','False',heat?420:1,'FAHRENHEIT','ENERGY_SAVER',80,draw?'True':'False','60.0',120.2,0,0].join())}
    files[new Date(day).toISOString().slice(0,10)]=rows.join('\n')+'\n'}
  return files}
const real=dir=>Object.fromEntries(fs.readdirSync(dir).filter(f=>/^\d{4}-\d\d-\d\d\.csv$/.test(f)).map(f=>[f.slice(0,10),fs.readFileSync(path.join(dir,f),'utf8')]));

test('the newest date: 14 logged days give what the whole log gives',()=>{
  A.S.runs=[{a:'05:00',b:'09:00',d:[0,1,2,3,4,5,6]}]; // the made readings have a pump drop at 5
  const files=process.env.WH_DAYS?real(process.env.WH_DAYS):made(),days=Object.keys(files).sort(),parsed=days.map(x=>A.parse(files[x],x));
  const figures=(from,to,set)=>{Object.assign(A.S,set);const X=A.joinDays(parsed.slice(from,to+1),days),k=Date.parse(days[to]);A.setD(X);A.S.from=A.S.to=days[to];A.calc();
    const{H,low,hp,el,min,mt}=A.getQ().list[0];
    return JSON.stringify({H,low,hp,el,min,mt,uses:A.findUses(X).filter(o=>o.t0>=k&&o.t0<k+DAY),stops:A.findStops().filter(o=>o.t>=k&&o.t<k+DAY)})};
  let compared=0,uses=0;
  for(const set of[{thr:105,only:false,tim:true},{thr:112,only:true,tim:false}])for(let i=0;i<days.length;i++){
    const now=figures(Math.max(0,i-13),i,set);assert.strictEqual(now,figures(0,i,set),days[i]);compared++;uses+=JSON.parse(now).uses.length}
  assert.ok(uses>0);console.log(`# ${compared} dates compared, ${uses} uses on them`)});
