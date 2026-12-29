// Electricity split between the two sources, weekdays and weekend, and the Typical day groups.
// Run with:  node --test tests/page/
'use strict';
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const PAGE=path.join(__dirname,'../../src/nwp500_monitor/page'),DAY=864e5,MONDAY=Date.parse('2026-03-02T00:00Z');

function load(){const c=vm.createContext({console,setTimeout});
  vm.runInContext(['calc.js','long.js','advice.js'].map(f=>fs.readFileSync(path.join(PAGE,f),'utf8')).join('\n')+
    ';globalThis.API={S,restore,parse,joinDays,calc,typSlots,dayRange,advise,aiPrompt,longScan,setD:d=>{D=d},getQ:()=>Q}',c);return c.API}
const plain=v=>JSON.parse(JSON.stringify(v));
const near=(a,b,what='')=>assert.ok(Math.abs(a-b)<1e-6,`${what} ${a} is not ${b}`);
// One date of readings a minute apart. rows: [watts, heat pump on, element on, how many]. top: the upper sensor.
function date(A,n,rows,top=120){const out=[];let m=0;const day=MONDAY+n*DAY;
  for(const[w,hp,el,count]of rows)for(let i=0;i<count;i++,m++)out.push([new Date(day+m*6e4).toISOString().slice(0,-1),top,110,hp?'True':'False',el?'True':'False','False',w,'FAHRENHEIT','ENERGY_SAVER',80,'False','60.0',120.2,0,0].join());
  return A.parse(out.join('\n'),new Date(day).toISOString().slice(0,10))}
function work(A,files){const names=files.map(f=>f.name);A.setD(A.joinDays(files,names));A.S.from=names[0];A.S.to=names.at(-1);A.calc();return A.getQ()}
// A gap of hours follows each date, so its last reading counts no time.
const kwh=(watts,minutes)=>watts*minutes/60/1000;

test('heat pump only, heating element only and both',()=>{const A=load();
  const q=work(A,[date(A,0,[[500,true,false,30],[4500,false,true,30],[4900,true,true,30],[2,false,false,31]])]),d=q.list[0];
  near(d.ph,kwh(500,30)+kwh(500,30)+kwh(2,30),'heat pump');near(d.pe,kwh(4500,30)+kwh(4400,30),'element');
  near(d.ph+d.pe,d.hp+d.el);near(d.el,kwh(4500,30)+kwh(4900,30));near(q.ph,d.ph);near(q.pe,d.pe)});

test('the heat pump’s share is the middle of the readings of that date, or 400 W with fewer than 10',()=>{const A=load();
  const files=[date(A,0,[[500,true,false,9],[4900,true,true,61]]),date(A,1,[[600,true,false,10],[4900,true,true,61]]),
    // Readings outside 100 to 2000 W do not count towards it.
    date(A,2,[[50,true,false,20],[2500,true,false,20],[4900,true,true,61]])];
  const d=work(A,files).list;
  near(d[0].ph,kwh(500,9)+kwh(400,60));near(d[1].ph,kwh(600,10)+kwh(600,60));near(d[2].ph,kwh(50,20)+kwh(2500,20)+kwh(400,60));
  // It depends only on the date itself, not on what else is selected.
  near(work(A,[files[1]]).list[0].ph,d[1].ph)});

test('a reading below the usual draw goes to the heat pump whole',()=>{const A=load();
  const d=work(A,[date(A,0,[[600,true,false,20],[300,true,true,31]])]).list[0];
  near(d.ph,kwh(600,20)+kwh(300,30));near(d.pe,0)});

test('a stretch at a time gives the same split and time-of-day slots as all at once',async()=>{const A=load();
  const files=Array.from({length:12},(_,n)=>date(A,n,[[1,false,false,n*60],[400+n*10,true,false,40],[4900,true,true,30],[4500,false,true,20],[1,false,false,2]]));
  const q=plain((({ph,pe,wh,wa,wb,list})=>({ph,pe,wh,wa,wb,days:list.map(({ph,pe})=>[ph,pe])}))(work(A,files)));
  const names=files.map(f=>f.name);
  for(const size of[1,3,14]){const r=await A.longScan({days:names,from:names[0],to:names.at(-1),size,load:async x=>files.find(f=>f.name===x)});
    near(r.ph,q.ph);near(r.pe,q.pe);[...r.days.values()].forEach((d,i)=>{near(d.ph,q.days[i][0]);near(d.pe,q.days[i][1])});
    for(const k of['wh','wa','wb'])r[k].forEach((day,w)=>day.forEach((v,i)=>near(v,q[k][w][i],`${k} ${w} ${i}`)))}});

// Two weeks from a Monday: the top is 120°F on weekdays, 130°F on Saturdays and Sundays, 140°F on Fridays.
const weeks=A=>Array.from({length:14},(_,n)=>date(A,n,[[400,true,false,60]],n%7>4?130:n%7===4?140:120));

test('Typical day takes only the dates of the group in view',()=>{const A=load(),files=weeks(A),top=(typ,weekend=[0,6])=>{A.S.typ=typ;A.S.weekend=weekend;const q=work(A,files);return{kind:q.typ.kind,u:q.u[30],n:q.typ.list.length,slot:q.typ.hh[0],a0:q.a0,q}};
  const all=top('all'),wd=top('wd'),we=top('we');
  assert.deepStrictEqual([all.u,wd.u,we.u],[120,120,130]);assert.deepStrictEqual([all.n,wd.n,we.n],[14,10,4]);
  near(wd.slot+we.slot,all.slot);near(we.slot,all.slot*4/14);all.q.typ.hh.forEach((v,i)=>near(v,all.q.hh[i],`slot ${i}`));
  // Friday and Saturday as the days off.
  const own=top('we',[5,6]);assert.strictEqual(own.n,4);assert.strictEqual(own.u,135);
  near(own.q.typ.ha.reduce((a,b)=>a+b,0),kwh(400,59)*4);
  for(const weekend of[[],[0,1,2,3,4,5,6]]){const x=top('we',weekend);assert.strictEqual(x.kind,'all');assert.strictEqual(x.q.typ.both,false);assert.strictEqual(x.n,14)}});

test('a selection with only one kind of day shows all of it',()=>{const A=load();A.S.typ='we';
  const q=work(A,weeks(A).slice(0,5));assert.strictEqual(q.typ.kind,'all');assert.strictEqual(q.typ.both,false);assert.strictEqual(q.typ.list.length,5)});

test('the saved weekend and Typical day choice are checked',()=>{const after=saved=>{const A=load();A.restore(saved);return plain([A.S.weekend,A.S.typ])};
  assert.deepStrictEqual(after({}),[[0,6],'all']);assert.deepStrictEqual(after({weekend:[6,5],typ:'we'}),[[5,6],'we']);
  assert.deepStrictEqual(after({weekend:[],typ:'wd'}),[[],'wd']);assert.deepStrictEqual(after({weekend:[0,1,2,3,4,5,6]})[0],[0,1,2,3,4,5,6]);
  for(const weekend of[null,'06',[7],[-1],[1.5],[1,1],['1'],{0:6}])assert.deepStrictEqual(after({weekend,typ:'x'}),[[0,6],'all'])});

test('days of the week in few words',()=>{const A=load(),of=d=>A.dayRange(d);
  assert.deepStrictEqual([of([1,2,3,4,5]),of([0,6]),of([5,6]),of([0,5,6]),of([0,1,2,3,4]),of([1,3,4,5]),of([]),of([0,1,2,3,4,5,6])],
    ['Mon–Fri','Sat, Sun','Fri, Sat','Fri–Sun','Sun–Thu','Mon, Wed–Fri','none','every day'])});

test('advice uses the weekend set, names the days, and does not split when one kind is empty',()=>{const A=load(),files=Array.from({length:28},(_,n)=>date(A,n,[[1,false,false,1440]]));
  const X=A.joinDays(files,files.map(f=>f.name)),groups=()=>{const f=A.advise(X,null);return{f,g:plain(f.need.groups.map(g=>[g.name,g.label,g.d,g.days.length]))}};
  assert.deepStrictEqual(groups().g,[['Weekdays','Weekdays',[1,2,3,4,5],20],['Weekends','Weekends',[0,6],8]]);
  assert.ok(A.aiPrompt(groups().f,'balanced').includes('\nWeekdays:\n'));
  A.S.weekend=[5,6];const own=groups();
  assert.deepStrictEqual(own.g,[['Weekdays','Weekdays (Sun–Thu)',[0,1,2,3,4],20],['Weekends','Weekends (Fri, Sat)',[5,6],8]]);
  assert.ok(A.aiPrompt(own.f,'balanced').includes('\nWeekends (Fri, Sat):\n'));
  for(const weekend of[[],[0,1,2,3,4,5,6]]){A.S.weekend=weekend;const x=groups();
    assert.deepStrictEqual(x.g,[['All days','All days',[0,1,2,3,4,5,6],28]]);assert.strictEqual(x.f.need.oneKind,true);
    assert.ok(A.aiPrompt(x.f,'balanced').includes('\nAll days:\n'))}});
