// Saved settings and pump runs. Run with:  node --test tests/page/
'use strict';
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const load=()=>{const c=vm.createContext({});vm.runInContext(fs.readFileSync(path.join(__dirname,'../../src/nwp500_monitor/page/calc.js'),'utf8')+';globalThis.API={S,restore,temp,delta,fromTemp,fromDelta,deg,degrees,trend}',c);return c.API};
const after=saved=>{const A=load();A.restore(saved);return JSON.parse(JSON.stringify(A.S))},all=[0,1,2,3,4,5,6];

test('a new browser has no recirculation pump runs',()=>{assert.deepStrictEqual(after({}).runs,[])});
test('saved runs are kept, and so is a saved empty list',()=>{const runs=[{a:'06:00',b:'07:00',d:[1,2]}];
  assert.deepStrictEqual(after({runs}).runs,runs);assert.deepStrictEqual(after({runs:[]}).runs,[]);assert.deepStrictEqual(after({runs:null}).runs,[])});
test('runs saved before they had days (p0 to p3) become runs on every day',()=>{const S=after({p0:'05:00',p1:'09:00',p2:'17:00',p3:''});
  assert.deepStrictEqual(S.runs,[{a:'05:00',b:'09:00',d:all}]);assert.ok(!['p0','p1','p2','p3'].some(k=>k in S))});
test('a pasted schedule and the More charts choice saved earlier are dropped',()=>{const S=after({sched:[{d:[1],m:0,mode:1}],more:true,thr:110});
  assert.ok(!('sched' in S)&&!('more' in S));assert.strictEqual(S.thr,110)});
test('the temperature unit is °F unless °C was saved',()=>{assert.strictEqual(after({}).unit,'F');assert.strictEqual(after({unit:'C'}).unit,'C');assert.strictEqual(after({unit:'K'}).unit,'F')});
test('temperatures and differences convert differently, for showing and for typed values',()=>{const A=load(),near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} is not ${b}`);
  assert.deepStrictEqual([A.temp(105),A.delta(9),A.fromTemp(105),A.fromDelta(9),A.degrees(105),A.deg()],[105,9,105,9,'105°F','°F']);
  A.S.unit='C';near(A.temp(212),100);near(A.temp(32),0);near(A.delta(9),5);near(A.fromTemp(100),212);near(A.fromDelta(5),9);
  assert.deepStrictEqual([A.degrees(105),A.degrees(105.8),A.degrees(41),A.deg()],['40.6°C','41°C','5°C','°C'])});
test('steady is decided in °F, so it is the same in both units',()=>{const A=load();
  for(const d of[0,.24,-.24]){A.S.unit='C';assert.strictEqual(A.trend(d),'steady')}
  assert.strictEqual(A.trend(.3),'rising 0.2°C per 10 min');assert.strictEqual(A.trend(-9),'falling 5.0°C per 10 min')});
