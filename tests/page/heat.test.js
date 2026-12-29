// Heat pump performance: the ten-minute steps, the tank temperature ranges and the trend.
// Run with:  node --test tests/page/
'use strict';
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const PAGE=path.join(__dirname,'../../src/nwp500_monitor/page'),START=Date.parse('2026-03-02T06:00Z');

function load(){const c=vm.createContext({console});
  vm.runInContext(fs.readFileSync(path.join(PAGE,'calc.js'),'utf8')+';globalThis.API={S,pack,heatSteps,heatRanges,inRange,trendOf}',c);return c.API}
const A=load(),plain=v=>JSON.parse(JSON.stringify(v));
const near=(a,b,what='')=>assert.ok(Math.abs(a-b)<1e-4,`${what} ${a} is not ${b}`);
// Readings every `every` seconds for `minutes`. at(m) may change any of l, w, f and air at minute m, or return null for none.
function made(minutes,at=()=>({}),every=60){const rows=[];
  for(let s=0;s<=minutes*60;s+=every){const m=s/60,o=at(m);if(!o)continue;const{l=100+m*.2,w=400+m,f=1,air=60+m/10}=o;rows.push([START+s*1000,120,l,w,f,1,NaN,air,120,0,0])}
  return A.pack(rows,'',0)}
const minute=t=>(t-START)/6e4;
const starts=(X,uses=[])=>plain(A.heatSteps(X,uses)).map(o=>minute(o.t));

test('rise, power and ambient air of each step, after the first 10 minutes',()=>{
  const steps=A.heatSteps(made(40),[]);
  assert.deepStrictEqual(plain(steps.map(o=>minute(o.t))),[10,20,30]);
  const[a,b]=steps;
  // The bottom is the mean of the readings at minutes 9, 10 and 11, then 19, 20 and 21.
  near(a.low,102,'low');near(a.rise,2,'rise');near(a.kw,.4145,'kw');near(a.air,61.45,'air');
  near(b.low,104);near(b.rise,2);near(b.kw,.4245);near(b.air,62.45);
  // The last step ends on the last reading of the run, so only minutes 39 and 40 are near its end.
  near(steps[2].rise,(.2*39.5+100)-106,'rise at the end of a run')});

test('readings are averaged within a minute and a half, and power is weighted by time',()=>{
  // A spike of 3°F in one of the three readings around minute 10 shows as 1°F.
  near(A.heatSteps(made(20,m=>({l:m===10?103:100})),[])[0].low,101);
  // 1000 W held from minute 10 to 12, then 500 W.
  const X=made(20,m=>[0,4,8,10,12,13,14,15,16,17,18,19,20].includes(m)?{w:m===10?1000:500}:null);
  near(A.heatSteps(X,[])[0].kw,.6)});

test('the heating element, the heat pump off and a gap end a run',()=>{
  assert.deepStrictEqual(starts(made(19.5)),[]);
  for(const f of[0,2,3])assert.deepStrictEqual(starts(made(60,m=>({f:m>=25&&m<27?f:1}))),[10,37,47],`flags ${f}`);
  // The "in use" signal alone does not end it.
  assert.deepStrictEqual(starts(made(40,()=>({f:5}))),[10,20,30]);
  // Readings 4 minutes apart keep a run going; 5 minutes apart is a gap.
  assert.deepStrictEqual(starts(made(40,m=>m>20&&m<24?null:{})),[10,20,30]);
  assert.deepStrictEqual(starts(made(60,m=>m>20&&m<25?null:{})),[10,35,45])});

test('a use of any kind leaves out the steps within it and the 10 minutes after it',()=>{
  const at=m=>START+m*6e4,use=(a,b,kind)=>({t0:at(a),t1:at(b),kind});
  for(const kind of['use','maybe','timer','pump'])assert.deepStrictEqual(starts(made(70),[use(31,33,kind)]),[10,20,50,60],kind);
  // Touching the window is not being in it.
  assert.deepStrictEqual(starts(made(70),[use(0,10,'use')]),[20,30,40,50,60]);
  assert.deepStrictEqual(starts(made(70),[use(40,45,'use')]),[10,20,30,60]);
  assert.deepStrictEqual(starts(made(70),[use(60,65,'use'),use(5,11,'use')]),[30,40,50]);
  // A step that is left out does not disturb the next one.
  near(A.heatSteps(made(70),[use(31,33,'use')])[2].low,110)});

test('steps with no ambient air are left out, and missing values are not averaged in',()=>{
  assert.deepStrictEqual(starts(made(40,m=>({air:m>=20&&m<30?NaN:60}))),[10,30]);
  near(A.heatSteps(made(20,m=>({air:m===12?NaN:m===13?70:60})),[])[0].air,60+10/9)});

test('slow polling takes the bottom on a straight line between readings',()=>{
  // Every 4 minutes: minute 10 falls between the readings at 8 and 12.
  const steps=A.heatSteps(made(32,m=>({l:100+m*m/100}),240),[]);
  assert.deepStrictEqual(plain(steps.map(o=>minute(o.t))),[10,20]);
  near(steps[0].low,(100.64+101.44)/2,'between two readings');
  // Minute 20 is a reading, and no other is within a minute and a half.
  near(steps[0].rise,104-101.04);near(steps[1].low,104);
  near(steps[0].kw,(408*2+412*4+416*4)/10/1000);near(steps[0].air,(61.2+61.6)/2)});

test('five equal ranges of the bottom temperature, and their edges',()=>{
  const steps=[70,80,79.99,100,119.99,120].map(low=>({low})),R=A.heatRanges(steps);
  assert.deepStrictEqual(plain([R.lo,R.hi,R.bounds]),[70,120,[70,80,90,100,110,120]]);
  const of=k=>steps.filter(s=>A.inRange(s,k,R)).map(s=>s.low);
  assert.deepStrictEqual([0,1,2,3,4,5].map(of),[[70,80,79.99,100,119.99,120],[70,79.99],[80],[],[100],[119.99,120]]);
  // One temperature only: every step is in the hottest range.
  const one=A.heatRanges([{low:99},{low:99}]);assert.deepStrictEqual([1,2,3,4,5].map(k=>A.inRange({low:99},k,one)),[false,false,false,false,true])});

const points=(n,dates,width,y=air=>3-.02*air)=>Array.from({length:n},(_,i)=>{const air=50+width*i/(n-1);return{t:START+(i%dates)*864e5,air,rise:y(air)}});
test('the trend is a least squares line',()=>{
  const by=A.trendOf(points(20,3,5),'rise');near(by.slope,-.02);near(by.at(55),1.9);assert.deepStrictEqual([by.n,by.dates],[20,3]);near(by.spread,5);
  // By hand: air 50, 60, 70 (ten, five and five of them) against 1, 3, 2.
  const hand=[...Array(10).fill([50,1]),...Array(5).fill([60,3]),...Array(5).fill([70,2])].map(([air,kw],i)=>({t:START+i*864e5,air,kw})),T=A.trendOf(hand,'kw');
  // Mean air 57.5, mean 1.75; the sum of products over the sum of squares is 87.5 / 1375.
  near(T.slope,87.5/1375);near(T.at(57.5),1.75)});
test('there is no trend from too few dots or dates, or air that hardly varied',()=>{
  assert.strictEqual(A.trendOf(points(19,3,20),'rise'),null);
  assert.strictEqual(A.trendOf(points(20,2,20),'rise'),null);
  assert.strictEqual(A.trendOf(points(20,3,4.9),'rise'),null);
  assert.strictEqual(A.trendOf([],'rise'),null);
  assert.ok(A.trendOf(points(20,3,20),'rise'))});

test('the temperature unit changes nothing computed',()=>{
  const X=made(90),run=unit=>{A.S.unit=unit;const s=A.heatSteps(X,[]),R=A.heatRanges(s);return plain({s,R,T:A.trendOf(s.concat(s,s,s),'rise'),k:s.map(o=>A.inRange(o,2,R))})};
  assert.deepStrictEqual(run('C'),run('F'));A.S.unit='F'});
