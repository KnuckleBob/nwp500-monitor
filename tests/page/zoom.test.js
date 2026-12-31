// Zoom (Now and History) and recovery time on the Now tab. Run with:  node --test tests/page/
'use strict';
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const c=vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../../src/nwp500_monitor/page/calc.js'),'utf8')+';globalThis.API={S,zoomTo,zoomAt,pinchZoom,panTo,snapDates,tickStep,ticks,tickLabel,lastShown,recovery,recoveryText}',c);
const A=c.API,plain=v=>JSON.parse(JSON.stringify(v));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} is not ${b}`),view=(v,a,b)=>{assert.ok(v,'whole day');near(v[0],a);near(v[1],b)};

test('a view is at least an hour, inside the day, and the whole day is null',()=>{
  view(A.zoomTo(18,21.5),18,21.5);view(A.zoomTo(12,12.2),11.6,12.6);view(A.zoomTo(-1,2),0,3);view(A.zoomTo(23.9,23.95),23,24);
  for(const[a,b]of[[0,24],[-5,40],[.05,23.95],[.02,24]])assert.strictEqual(A.zoomTo(a,b),null);
  view(A.zoomTo(.06,24),.06,24)});
test('keys zoom around an hour, which stays where it was',()=>{
  view(A.zoomAt(null,18,.5),9,21);const v=A.zoomAt([9,21],18,.5);view(v,13.5,19.5);near((18-v[0])/6,.75);
  assert.strictEqual(A.zoomAt([9,21],18,2),null);view(A.zoomAt([10,11],10.5,.5),10,11)});
test('pinch keeps the time under each finger',()=>{
  const from=[6,18],a=.25,b=.75,t=f=>from[0]+f*12;
  for(const[c_,d]of[[.1,.9],[.3,.7],[.2,.8],[.35,.75]]){const v=A.pinchZoom(from,a,b,c_,d),at=f=>v[0]+f*(v[1]-v[0]);near(at(c_),t(a));near(at(d),t(b))}
  view(A.pinchZoom(from,a,b,a,b),6,18)});
test('pinch stops at an hour, at the whole day and at the edges of the day',()=>{
  view(A.pinchZoom([6,8],.45,.55,0,1),6.5,7.5);assert.strictEqual(A.pinchZoom([6,18],.1,.9,.45,.55),null);
  view(A.pinchZoom([0,6],.3,.7,.6,1),0,6);view(A.pinchZoom([18,24],.3,.7,0,.4),18,24); // two fingers pan, up to the edge
  view(A.pinchZoom([10,14],.5,.5,.25,.25),11,15)});                                       // one above the other: pan only
test('panning holds the hour in view and stops at the edges',()=>{
  view(A.panTo([6,9],7),6,9);view(A.panTo([6,9],9.5),6.5+1/60,9.5+1/60);view(A.panTo([6,9],5),5-1/60,8-1/60);
  view(A.panTo([20,23],23.99),21,24);view(A.panTo([1,4],0),0,3);assert.strictEqual(A.panTo(null,3),null)});
// History's other axes: dates as day numbers with the end left out (3 at the least), and ambient air in °F (2 at the least).
test('a window of dates is inside its dates, 3 at the least, and all of them is null',()=>{const d=[20000,20075];
  view(A.zoomTo(20010,20017,d,3),20010,20017);view(A.zoomTo(20010,20010.5,d,3),20008.75,20011.75);view(A.zoomTo(19990,20010,d,3),20000,20020);view(A.zoomTo(20070,20090,d,3),20055,20075);
  assert.strictEqual(A.zoomTo(19000,21000,d,3),null);assert.strictEqual(A.zoomTo(20000.1,20074.9,d,3),null);view(A.zoomTo(20001,20075,d,3),20001,20075)});
test('a window of dates snaps to whole dates',()=>{const d=[20000,20075],snap=v=>A.snapDates(v,d);
  view(snap([20010.4,20017.3]),20010,20017);view(snap([20010.6,20012]),20010,20013);view(snap([20073.9,20074.2]),20072,20075);view(snap([19999,20005]),20000,20006);
  view(snap([20010,20017]),20010,20017); // a snapped one stays as it is
  assert.strictEqual(snap([20000.2,20074.8]),null);assert.strictEqual(snap(null),null);
  assert.strictEqual(A.snapDates([20000,20003],[20000,20003]),null);assert.strictEqual(A.snapDates([20000,20002],[20000,20002]),null)});
test('dates zoom, pinch and pan at their own smallest width',()=>{const d=[20000,20075];
  view(A.zoomAt(null,20037.5,.5,d,3),20018.75,20056.25);view(A.zoomAt([20010,20014],20012,.5,d,3),20010.5,20013.5);assert.strictEqual(A.zoomAt([20000,20050],20025,2,d,3),null);
  view(A.pinchZoom([20010,20030],.4,.6,0,1,d,3),20018,20022);view(A.pinchZoom([20010,20030],.45,.55,0,1,d,3),20018.5,20021.5);
  view(A.snapDates(A.panTo([20010,20017],20017.5,d,3),d),20011,20018);view(A.snapDates(A.panTo([20010,20017],20009.5,d,3),d),20009,20016)});
test('a window of ambient air is 2 degrees at the least, on negative or fractional axes',()=>{const d=[-4,68];
  view(A.zoomTo(10,10.5,d,2),9.25,11.25);view(A.zoomTo(-20,-3,d,2),-4,13);assert.strictEqual(A.zoomTo(-4.1,68,d,2),null);
  const c=[41,51.8];view(A.zoomTo(44,45,c,2),43.5,45.5);view(A.zoomTo(51,60,c,2),42.8,51.8);assert.strictEqual(A.zoomTo(41.01,51.79,c,2),null);
  view(A.zoomAt(null,0,.5,d,2),-2,34);view(A.panTo([0,10],-2,d,2),-2.05,7.95);view(A.pinchZoom([0,20],.25,.75,0,1,d,2),5,15)});
test('a range no wider than the smallest window does not zoom',()=>{
  for(const[d,least]of[[[20000,20003],3],[[20000,20001],3],[[50,52],2],[[50,51],2]]){const mid=(d[0]+d[1])/2;
    assert.strictEqual(A.zoomTo(mid,mid+.1,d,least),null);assert.strictEqual(A.zoomAt(null,mid,.5,d,least),null);assert.strictEqual(A.pinchZoom(null,.3,.7,0,1,d,least),null)}});
test('hour labels never touch at 241 px or 1000 px, and get finer as the window narrows',()=>{
  for(const px of[241,1000]){let last=1e9;
    for(let w=24;w>=1;w-=.25){const step=A.tickStep(w,px),gap=step/60/w*px;assert.ok(step<=last,`${w} h at ${px}px`);last=step;
      for(const at of[0,3.1]){const t=A.ticks([Math.min(at,24-w),Math.min(at,24-w)+w],step);
        // About 7 px a character at 13 px, with a few px between labels.
        for(let i=1;i<t.length;i++)assert.ok(gap>=(A.tickLabel(t[i]).length+A.tickLabel(t[i-1]).length)/2*6.5+4,`${w} h at ${px}px: ${A.tickLabel(t[i-1])} ${A.tickLabel(t[i])}`);
        assert.ok(t.length,'no labels')}}}
  assert.deepStrictEqual([A.tickStep(1,1000),A.tickStep(1,241),A.tickStep(24,1000),A.tickStep(24,241)],[5,15,60,360]);
  assert.deepStrictEqual(plain(A.ticks([18.25,19.25],30).map(A.tickLabel)),['6:30p','7p']);
  assert.deepStrictEqual([0,.5,12,12.0833333,24].map(A.tickLabel),['12a','12:30a','12p','12:05p','12a'])});
test('a line is named where it was last seen',()=>{const p=[[0,null],[1,10],[2,20],[3,30]],at=v=>plain(A.lastShown(p,v)??null);
  assert.deepStrictEqual(at([0,24]),[3,30]);assert.deepStrictEqual(at([1,2.5]),[2.5,25]);assert.deepStrictEqual(at([2.5,5]),[3,30]);assert.strictEqual(at([4,5]),null);
  assert.deepStrictEqual(plain(A.lastShown([[1,10],[0,null],[5,50]],[0,3])),[1,10])}); // not across a gap

/* ---------- recovery ---------- */
const T=Date.parse('2026-09-01T12:00Z');
// Readings a minute apart from minute 0, both sensors at temp(minute); on: the heat pump from that minute.
function log(temp,minutes,on=0,skip=()=>false,start=T){const X={t:[],u:[],l:[],f:[]};
  for(let m=0;m<=minutes;m++){if(skip(m))continue;X.t.push(start+m*6e4);X.u.push(temp(m));X.l.push(temp(m));X.f.push(m>=on?1:0)}return X}
const use=(a,b,start=T)=>({t0:start+a*6e4,t1:start+b*6e4,u0:120,l0:120,kind:'use'});
// 120 before, down to 110 in minutes 0 to 10, then up `rate` degrees an hour.
const fallen=rate=>m=>m<=10?120-m:110+(m-10)*rate/60;
const rec=(X,o,all=[o])=>plain(A.recovery(X,o,all));

test('back within 1°F of the start',()=>{const o=use(0,10);
  assert.deepStrictEqual(rec(log(fallen(6),200),o),{state:'done',minutes:90,again:false}); // 119 is reached 90 minutes on
  assert.strictEqual(A.recoveryText(rec(log(fallen(6),200),o)),'About 1 h 30 min')});
test('back by the first reading',()=>{const o=use(0,10),r=rec(log(m=>m<10?110:119,30),o);
  assert.deepStrictEqual(r,{state:'done',minutes:0,again:false});assert.strictEqual(A.recoveryText(r),'Under 5 min')});
test('another counted use before it was back',()=>{const o=use(0,10),X=log(fallen(6),200),next=use(40,45);
  assert.strictEqual(rec(X,o,[o,next]).again,true);assert.strictEqual(A.recoveryText(rec(X,o,[o,next])),'About 1 h 30 min, incl. another use');
  assert.strictEqual(rec(X,o,[o,use(150,155)]).again,false);assert.strictEqual(rec(X,o,[o,{...next,kind:'timer'}]).again,false)});
test('still going shows the time so far, not a guess of what is left',()=>{const o=use(0,10),r=rec(log(fallen(6),50),o);
  assert.deepStrictEqual(r,{state:'going',minutes:40});assert.strictEqual(A.recoveryText(r),'Not yet, 40 min so far');
  assert.strictEqual(A.recoveryText({state:'going',minutes:4}),'Not yet');assert.strictEqual(A.recoveryText({state:'going',minutes:130}),'Not yet, 2 h 10 min so far');
  assert.deepStrictEqual(rec(log(fallen(6),8),o),{state:'going',minutes:0})}); // the use is still on
test('a gap of more than 30 minutes leaves it not known',()=>{const o=use(0,10),r=rec(log(fallen(6),200,0,m=>m>30&&m<62),o);
  assert.deepStrictEqual(r,{state:'unknown'});assert.strictEqual(A.recoveryText(r),'Not known');
  assert.strictEqual(rec(log(fallen(6),200,0,m=>m>30&&m<60),o).state,'done');   // 30 minutes is not
  assert.strictEqual(rec(log(fallen(6),200,0,m=>m>9&&m<45),o).state,'unknown'); // straight after the use
  assert.strictEqual(rec(log(fallen(6),200,0,m=>m>120&&m<180),o).state,'done')}); // after it was back
test('across midnight',()=>{const start=Date.parse('2026-09-01T23:30Z');
  assert.deepStrictEqual(rec(log(fallen(6),200,0,undefined,start),use(0,10,start)),{state:'done',minutes:90,again:false})});
