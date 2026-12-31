// Hot water gallons, flow and calibration. Run with:  node --test tests/page/
// The readings here are invented.
'use strict';
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'../../src/nwp500_monitor/page/calc.js'),'utf8');
const load=tank=>{const c=vm.createContext({});vm.runInContext(src+';globalThis.API={S,restore,findUses,signalMinutes,rawGallons,gallons,flowOf,calFactor,calibration,calUses,addCal,calText,tankSize,heater:t=>{HEATER_TANK=t}}',c);const A=c.API;A.heater(tank===undefined?80:tank);return A};
const near=(a,b,by=1e-9)=>assert.ok(Math.abs(a-b)<by,`${a} is not ${b}`),plain=v=>JSON.parse(JSON.stringify(v));
const T0=Date.parse('2026-09-01T00:00Z'),M=6e4;
// A use as findUses gives it: F 10 and hot 120.
const use=(more={})=>({t0:T0,t1:T0+10*M,F:10,u0:125,u1:115,on:7,kind:'use',...more});

test('the hand check: 80 gallons, 10°F, hot 120, cold 55',()=>{const A=load();
  near(A.gallons(use()),80*10/65);near(A.gallons(use()),12.3,.05);near(A.flowOf(use()),1.8,.05)});
test('cold water, tank size and factor each move the result the right way',()=>{const A=load(),g=()=>A.gallons(use()),was=g();
  A.S.cold=65;assert.ok(g()>was);A.S.cold=45;assert.ok(g()<was);A.S.cold=55;
  A.S.tank=100;near(g(),was*1.25);A.S.tank=null;near(g(),was);
  A.S.cals=[{t:1,F:10,hot:120,gal:was*1.5}];near(g(),was*1.5);near(A.rawGallons(use()),was)});
test('no gallons without a tank size, or with hot and cold under 20°F apart',()=>{
  for(const t of[null,0,-80,NaN,Infinity,'80',undefined]){const A=load(null);A.heater(t);assert.strictEqual(A.tankSize(),null);assert.strictEqual(A.gallons(use()),null);assert.strictEqual(A.flowOf(use()),null)}
  const A=load();assert.strictEqual(A.gallons(use({u0:75,u1:74})),null);assert.ok(A.gallons(use({u0:75,u1:75})));
  const B=load(null);B.S.tank=50;near(B.gallons(use()),50*10/65)});
test('no flow with the signal on under 2 minutes, no signal, or a pump start',()=>{const A=load();
  assert.strictEqual(A.flowOf(use({on:1.9})),null);assert.strictEqual(A.flowOf(use({on:0})),null);assert.strictEqual(A.flowOf(use({pump:true})),null);
  near(A.flowOf(use({on:2})),A.gallons(use())/2)});

test('signal minutes: each reading counts until the next, up to 3 minutes, and the last for nothing',()=>{const A=load();
  const on=(times,flags,t0=0,t1=20)=>{const t=times.map(m=>T0+m*M),a=T0+t0*M,b=T0+t1*M,inside=t.map((x,i)=>[x,i]).filter(([x])=>x>=a&&x<b).map(x=>x[1]);
    return A.signalMinutes({t,f:flags},a,b,inside[0],inside.at(-1))};
  near(on([0,1,2,3],[4,4,4,0]),3);near(on([0,1,2,3],[4,0,4,0]),2);      // flickering
  near(on([0,1,11,12],[4,4,4,0]),1+3+1);                                // a gap counts 3 minutes
  near(on([0,1],[4,4]),1);                                             // the last reading
  near(on([9,11,12],[4,0,0],10,20),1);                                 // one just before, reaching in
  near(on([5,11,12],[4,0,0],10,20),0);                                 // too long before
  near(on([18,19,22],[0,4,0],10,20),1)});                              // clipped at the end

// Two hours of readings 30 seconds apart, with the tank losing 1°F a minute for 10 minutes from 1:00.
function log(signal,skip=()=>false){const t=[],u=[],l=[],f=[],pc=[];for(let s=0;s<=240;s++){const m=s/2;if(skip(m))continue;const lost=Math.max(0,Math.min(10,m-60));
  t.push(T0+m*M);u.push(125-lost);l.push(123-lost);f.push(signal(m)?4:0);pc.push(NaN)}return{t,u,l,f,pc}}
test('findUses keeps the signal minutes on the use',()=>{const A=load(),one=X=>{const u=A.findUses(X);assert.strictEqual(u.length,1);return u[0]};
  near(one(log(m=>m>=60&&m<67)).on,7);near(one(log(m=>m>=60&&m<70&&m%1===0)).on,5);near(one(log(()=>false)).on,0);
  near(one(log(m=>m>=60&&m<67,m=>m>62&&m<64.5)).on,7)});

test('calibration with one and several measurements, replacing and removing',()=>{const A=load(),raw=A.rawGallons(use());
  assert.strictEqual(A.calFactor(),1);assert.strictEqual(A.calText(),'Not calibrated.');
  assert.strictEqual(A.addCal(use(),raw*1.12),'');near(A.calFactor(),1.12);assert.strictEqual(A.calText(),'Estimates are raised by 12%, from 1 measurement.');
  assert.deepStrictEqual(plain(A.S.cals),[{t:T0,F:10,hot:120,gal:raw*1.12}]);
  const big=use({t0:T0+60*M,F:30});assert.strictEqual(A.addCal(big,raw*3*.8),'');near(A.calFactor(),(1.12+2.4)/4); // larger draws count for more
  assert.strictEqual(A.calText(),'Estimates are lowered by 12%, from 2 measurements.');
  assert.strictEqual(A.addCal(use(),raw),'');assert.strictEqual(A.S.cals.length,2);near(A.calFactor(),3.4/4);
  A.S.cals.splice(0,1);near(A.calFactor(),1);A.S.cals.splice(0,1);assert.strictEqual(A.calText(),'Not calibrated.');
  A.addCal(use(),raw);assert.strictEqual(A.calText(),'Estimates already match, from 1 measurement.')});
test('ten are kept, and an eleventh drops the one added first',()=>{const A=load();
  for(let i=0;i<11;i++)assert.strictEqual(A.addCal(use({t0:T0+i}),12),'');
  assert.deepStrictEqual(plain(A.S.cals.map(c=>c.t-T0)),[1,2,3,4,5,6,7,8,9,10])});
test('refused measurements say why and save nothing',()=>{const A=load(),raw=A.rawGallons(use());
  assert.match(A.addCal(use(),raw*2.01),/more than twice/);assert.match(A.addCal(use(),raw*.49),/less than half/);
  for(const g of[0,.9,201,NaN,'12',null])assert.match(A.addCal(use(),g),/1 to 200/);
  A.heater(null);assert.match(A.addCal(use(),12),/no estimate/);assert.strictEqual(A.S.cals.length,0)});
test('saved measurements follow a change of settings, and the factor is limited',()=>{const A=load(),raw=A.rawGallons(use());
  A.addCal(use(),raw*1.9);A.S.tank=40;near(A.calFactor(),2);assert.ok(A.calibration().limited);assert.match(A.calText(),/raised by 100%.*limited to double\. Check the tank size/);
  A.S.tank=200;near(A.calFactor(),.76);A.S.cals[0].gal=raw*.6;near(A.calFactor(),.5);assert.match(A.calText(),/limited to half/);
  A.S.tank=null;A.heater(null);near(A.calFactor(),1);assert.match(A.calText(),/cannot be used/)});

test('uses offered for calibration: ended, estimated, no gap, newest first, 20 at most',()=>{const A=load();
  const t=[];for(let m=0;m<=600;m++)if(!(m>200&&m<206))t.push(T0+m*M);
  const at=(m,more={})=>use({t0:T0+m*M,t1:T0+(m+10)*M,...more}),starts=uses=>A.calUses({t,uses}).map(o=>(o.t0-T0)/M);
  assert.deepStrictEqual(starts([at(5),at(6),at(100),at(180),at(186),at(190),at(209),at(211),at(585),at(586),at(300,{kind:'timer'}),at(320,{u0:60,u1:60})]),[585,211,180,100,6]);
  assert.strictEqual(starts(Array.from({length:30},(_,i)=>at(220+i*11))).length,20)});

test('bad saved values fall back',()=>{const after=saved=>{const A=load();A.restore(saved);return plain(A.S)};
  const S=after({});assert.deepStrictEqual([S.cold,S.tank,S.cals],[55,null,[]]);
  for(const cold of[32,81,'50',null,NaN])assert.strictEqual(after({cold}).cold,55);assert.strictEqual(after({cold:33}).cold,33);
  for(const tank of[19,201,'80',false,Infinity])assert.strictEqual(after({tank}).tank,null);assert.strictEqual(after({tank:66}).tank,66);
  for(const cals of[null,{},'x',5])assert.deepStrictEqual(after({cals}).cals,[]);
  const good={t:1,F:10,hot:120,gal:12};
  assert.deepStrictEqual(after({cals:[null,3,{},{...good,F:'10'},{...good,gal:0},{...good,gal:201},{...good,hot:null},{...good,extra:1}]}).cals,[good]);
  assert.deepStrictEqual(after({cals:Array.from({length:12},(_,t)=>({...good,t}))}).cals.map(c=>c.t),[2,3,4,5,6,7,8,9,10,11]);
  const A=load(),B=load();A.restore({});A.addCal(use(),12);B.restore({});assert.strictEqual(B.S.cals.length,0)});
