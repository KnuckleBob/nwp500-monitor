// Calculations of the water heater page, carried over from the previous page version.
// No drawing and no network here, so the same code runs in Node for the tests (tests/page/).
// Globals: S (settings), D (loaded readings), SC (schedule in use), SRV (schedule from the heater).
'use strict';
const DAY=864e5,MD='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' '),WD='Sun Mon Tue Wed Thu Fri Sat'.split(' '),WEEK='Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
// Times are kept as wall-clock ms (as if UTC) so daylight saving never shifts a chart.
const iso=t=>new Date(t).toISOString().slice(0,10),nice=t=>{const d=new Date(t);return `${WD[d.getUTCDay()]} ${MD[d.getUTCMonth()]} ${d.getUTCDate()}`};
const clock=h=>{const m=Math.round(h*60)%1440,a=m/60|0;return `${a%12||12}:${String(m%60).padStart(2,'0')} ${a<12?'am':'pm'}`},hr=h=>`${h%12||12}${h%24<12?'a':'p'}`;
const f1=x=>x.toFixed(1),esc=s=>String(s).replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
const S={unit:'F',pw:'kw',air:true,n:7,tim:true,use:true,dhw:true,from:'',to:'',view:'agg',thr:105,pon:true,only:false,runs:[],goal:'balanced',notes:'',weekend:[0,6],typ:'all',cold:55,tank:null,cals:[]};
const DET={uMin:4,uFast:1,uGap:15,uSteady:5,uBot:8,uPump:12};Object.assign(S,DET);
let D=null,Q=null; // D: all rows, Q: the selected range
/* ---------- units ---------- */
// Everything is stored and worked out in °F. These turn a temperature, or the difference between two, into the
// chosen unit for showing it, and a typed figure back into °F.
const temp=f=>S.unit==='C'?(f-32)/1.8:f,delta=f=>S.unit==='C'?f/1.8:f;
const fromTemp=v=>S.unit==='C'?v*1.8+32:v,fromDelta=v=>S.unit==='C'?v*1.8:v;
const deg=()=>S.unit==='C'?'°C':'°F';
// A temperature with a decimal only when it needs one: 105°F, 40.6°C, 41°C.
const degrees=f=>+temp(f).toFixed(1)+deg();
// Puts the settings saved in the browser over the defaults.
function restore(saved){Object.assign(S,saved);
  // Settings saved before pump runs had days.
  if(S.p0!==undefined){S.runs=[[S.p0,S.p1],[S.p2,S.p3]].filter(([a,b])=>a&&b).map(([a,b])=>({a,b,d:[0,1,2,3,4,5,6]}));for(const k of['p0','p1','p2','p3'])delete S[k]}
  if(!Array.isArray(S.runs))S.runs=[];
  if(S.unit!=='C')S.unit='F';
  if(S.goal!=='water'&&S.goal!=='element')S.goal='balanced';
  S.notes=typeof S.notes==='string'?S.notes.slice(0,1000):'';
  const w=S.weekend;S.weekend=Array.isArray(w)&&w.every(x=>Number.isInteger(x)&&x>=0&&x<7)&&new Set(w).size===w.length?[...w].sort():[0,6];
  if(S.typ!=='wd'&&S.typ!=='we')S.typ='all';
  const num=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b;
  if(!num(S.cold,33,80))S.cold=55;
  if(!num(S.tank,20,200))S.tank=null; // null is the size the heater reports
  S.cals=(Array.isArray(S.cals)?S.cals:[]).filter(c=>c&&['t','F','hot'].every(k=>Number.isFinite(c[k]))&&num(c.gal,1,200)).slice(-10).map(({t,F,hot,gal})=>({t,F,hot,gal}));
  delete S.sched;delete S.more} // a pasted schedule and the More charts choice, which the page no longer has

/* ---------- weekdays and weekend ---------- */
// Which days of the week count as the weekend, or days off, is a setting. 0 is Sunday.
const dayOf=k=>new Date(k).getUTCDay(),isWeekend=w=>S.weekend.includes(w),weekdays=()=>[0,1,2,3,4,5,6].filter(w=>!isWeekend(w));
// A set of days in few words, with the week starting on Monday: "Mon–Fri", "Sat, Sun".
const dayRange=d=>{if(d.length>6)return'every day';if(!d.length)return'none';const has=k=>d.includes(k%7),o=[];
  for(let k=1;k<8;k++)if(has(k)&&!has(k+6)){let n=1;while(has(k+n))n++;const name=j=>WD[(k+j)%7];if(n>2)o.push(`${name(0)}–${name(n-1)}`);else for(let j=0;j<n;j++)o.push(name(j))}return o.join(', ')};

/* ---------- reading the log ---------- */
const split=l=>{if(!l.includes('"'))return l.split(',');const o=[];let c='',q=false;for(let i=0;i<l.length;i++){const x=l[i];if(x==='"'){if(q&&l[i+1]==='"'){c+=x;i++}else q=!q}else if(x===','&&!q){o.push(c);c=''}else c+=x}o.push(c);return o};
const when=s=>{const m=/^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):?(\d\d)?(\.\d+)?(Z|[+-]\d\d:?\d\d)?$/.exec((s||'').trim());if(!m)return NaN;if(m[8]==='Z'){const d=new Date(s.trim().replace(' ','T'));return d-d.getTimezoneOffset()*6e4}return Date.UTC(m[1],m[2]-1,m[3],m[4],m[5],m[6]||0)+(+(m[7]||0))*1000};
// The heater's mode setting, by the numbers the heater itself uses. 0 is not recorded, 7 is a name this page does not know.
const MODES=[['Not recorded','var(--line)','var(--ink)'],['Heat Pump','#6a4ce2','#fff'],['Electric','#ee7fac','#10131a'],['Energy Saver','#00b894','#10131a'],['High Demand','#f2a600','#10131a'],['Vacation','#8b93a1','#10131a'],['Off','#565c68','#fff'],['Other','#8b93a1','#10131a']];
const modeOf=s=>{s=(s||'').trim().toUpperCase().replace(/[^A-Z0-9]+/g,'_');if(!s)return 0;if(/^[1-6]$/.test(s))return +s;return{HEAT_PUMP:1,ELECTRIC:2,ENERGY_SAVER:3,HIGH_DEMAND:4,VACATION:5,POWER_OFF:6}[s]||7};
const yes=s=>/^(true|1|on|yes)$/i.test((s||'').trim());
// The day files have no heading row. Columns, in order: time, top, bottom, heat pump, upper element, lower element,
// watts, unit, mode, DHW %, in use, air temperature, set temperature, time-of-use, error code. 11 is the older short form.
const COLS={11:[0,1,2,3,4,5,6,7,8,9,10],15:[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14]};
// Turns the text of one day file into columns. Throws when nothing in it can be read.
function parse(text,name=''){
  const rows=[];let bad=0,mode=false,dhw=false,use=false,ix=null;
  const line=l=>{l=l.replace(/\r$/,'');if(!l.trim())return;const c=split(l);
      if(!ix){ix=COLS[c.length];if(!ix||![1,2].every(i=>+c[ix[i]]>0&&+c[ix[i]]<220)||!/^(true|false)$/i.test(c[ix[3]])){ix=null;bad++;return}}
      const t=when(c[ix[0]]);let am=parseFloat(c[ix[11]]),sp=parseFloat(c[ix[12]]),g=ix[9]>=0?parseFloat(c[ix[9]]):NaN,u=parseFloat(c[ix[1]]),l2=parseFloat(c[ix[2]]);const w=parseFloat(c[ix[6]]);
      if(!isFinite(t)||!isFinite(u)||!isFinite(l2)){bad++;return}
      if(ix[7]>=0&&/^c/i.test(c[ix[7]]||'')){u=u*1.8+32;l2=l2*1.8+32;am=am*1.8+32;sp=sp*1.8+32}
      if(c[ix[10]])use=true;if(c[ix[8]])mode=true;if(c[ix[9]])dhw=true;
      rows.push([t,u,l2,isFinite(w)?w:0,(yes(c[ix[3]])?1:0)|(yes(c[ix[4]])||yes(c[ix[5]])?2:0)|(ix[10]>=0&&yes(c[ix[10]])?4:0),ix[8]>=0?modeOf(c[ix[8]]):0,g,am,sp,/^(2|true)$/i.test(c[ix[13]]||'')?1:0,parseInt(c[ix[14]])||0])};
  text.split('\n').forEach(line);
  if(!rows.length)throw Error('No readable rows were found. Check that the file has timestamps and tank temperatures.');
  rows.sort((a,b)=>a[0]-b[0]);const r=rows.filter((x,i)=>!i||x[0]!==rows[i-1][0]);
  const o=pack(r,name,bad);o.nomode=!mode;o.nodhw=!dhw;o.use=use;return o}
const pack=(r,name,bad)=>({name,bad,t:Float64Array.from(r,x=>x[0]),u:Float32Array.from(r,x=>x[1]),l:Float32Array.from(r,x=>x[2]),w:Float32Array.from(r,x=>x[3]),f:Uint8Array.from(r,x=>x[4]),m:Uint8Array.from(r,x=>x[5]),pc:Float32Array.from(r,x=>x[6]),am:Float32Array.from(r,x=>x[7]??NaN),sp:Float32Array.from(r,x=>x[8]??NaN),tu:Uint8Array.from(r,x=>x[9]||0),er:Uint16Array.from(r,x=>x[10]||0)});

/* ---------- numbers ---------- */
const med=a=>{if(!a.length)return null;a.sort((x,y)=>x-y);const m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2};
// The time a reading stands for, in hours: up to the next one, when that is under 5 minutes away.
const heldFor=(t,i)=>{const g=i+1<t.length?(t[i+1]-t[i])/36e5:0;return g<300/3600?g:0};
// The heater reports one power figure. While the heating element runs with the heat pump, the heat pump is taken to
// draw what it usually does on that date: the middle of its readings alone, or HPW watts when there are too few.
const HPW=400;
function heatPumpWatts({t,w,f},i,end){const o=[];for(;i<t.length&&t[i]<end;i++)if((f[i]&3)===1&&w[i]>=100&&w[i]<=2000)o.push(w[i]);return o.length<10?HPW:med(o)}
// The time-of-day slots of the days of the week in view under Typical day.
function typSlots(q){const add=a=>q.typ.days.reduce((s,w)=>s.map((v,i)=>v+a[w][i]),Array(144).fill(0));Object.assign(q.typ,{hh:add(q.wh),ha:add(q.wa),hb:add(q.wb)})}
function calc(){
  const week=()=>Array.from({length:7},()=>Array(144).fill(0)),a=Date.parse(S.from+'T00:00Z'),b=Date.parse(S.to+'T00:00Z')+DAY,{t,u,l,w,f}=D,days=new Map(),
  q={days,H:0,low:0,hp:0,el:0,ph:0,pe:0,wh:week(),wa:week(),wb:week(),min:1e9,mt:0,U:Array.from({length:1440},()=>[]),L:Array.from({length:1440},()=>[]),G:Array.from({length:1440},()=>[]),A:Array.from({length:1440},()=>[]),a0:1e9,a1:-1e9,hh:Array(144).fill(0),ha:Array(144).fill(0),hb:Array(144).fill(0),n:0,V:Array.from({length:1440},()=>Array(8).fill(0)),mh:Array(8).fill(0),mk:Array(8).fill(0),me:Array(8).fill(0)};
  for(let i=0;i<t.length;i++){if(t[i]<a||t[i]>=b)continue;q.n++;
    const k=Math.floor(t[i]/DAY)*DAY,h=(t[i]-k)/36e5,dt=heldFor(t,i),e=w[i]*dt/1000,el=f[i]&2;
    let d=days.get(k);if(!d)days.set(k,d={k,H:0,low:0,hp:0,el:0,ph:0,pe:0,min:1e9,i0:i,i1:i,P:heatPumpWatts(D,i,k+DAY)});d.i1=i;
    // ph and pe share the same energy out between the two sources. el is all of it while the element ran.
    const ph=!el?e:f[i]&1?Math.min(w[i],d.P)*dt/1000:0,pe=e-ph,wd=dayOf(k);
    const g=h*6|0; // 10-minute slot
    const mo=D.m[i];q.mh[mo]+=dt;q.mk[mo]+=e;if(el)q.me[mo]+=e;q.hh[g]+=dt;(el?q.hb:q.ha)[g]+=e;q.wh[wd][g]+=dt;(el?q.wb:q.wa)[wd][g]+=e;
    for(const x of[d,q]){x.H+=dt;if(u[i]<S.thr)x.low+=dt;x[el?'el':'hp']+=e;x.ph+=ph;x.pe+=pe;if(u[i]<x.min){x.min=u[i];x.mt=t[i]}}}
  // Typical day: every date gets one value per minute, held over gaps of up to 5 minutes, so an extra or missing reading cannot tip the median.
  // It takes the dates of the days of the week in view, when the selection holds both weekdays and weekend days.
  q.list=[...days.values()];const both=new Set(q.list.map(d=>isWeekend(dayOf(d.k)))).size===2,kind=both?S.typ:'all',inKind=w=>kind==='all'||isWeekend(w)===(kind==='we');
  q.typ={kind,both,days:[0,1,2,3,4,5,6].filter(inKind),list:q.list.filter(d=>inKind(dayOf(d.k)))};typSlots(q);
  for(const d of q.list){const used=inKind(dayOf(d.k)),m=Array(1440);for(let i=d.i0;i<=d.i1;i++){const k=Math.min(1439,(t[i]-d.k)/6e4|0),o=m[k]||(m[k]={u:0,l:0,g:0,a:0,n:0});o.u+=u[i];o.l+=l[i];o.g+=D.pc[i];o.a+=D.am[i];if(D.am[i]<q.a0)q.a0=D.am[i];if(D.am[i]>q.a1)q.a1=D.am[i];o.n++;o.m=D.m[i]}
    let last=null,at=-9;for(let k=0;k<1440;k++){if(m[k]){last=m[k];at=k}else if(k-at>5)last=null;if(!last||!used)continue;q.U[k].push(last.u/last.n);q.L[k].push(last.l/last.n);const g=last.g/last.n;if(g===g)q.G[k].push(g);const y=last.a/last.n;if(y===y)q.A[k].push(y);q.V[k][last.m]++}}
  q.u=q.U.map(x=>med(x));q.l=q.L.map(med);q.g=q.G.map(med);q.a=q.A.map(med);q.c=q.U.map(x=>x.length?x[0]:null);let pv=null;q.v=q.V.map(a=>{const x=Math.max(...a);return pv=x>0?(pv!=null&&a[pv]===x?pv:a.indexOf(x)):null});Q=q}

/* ---------- rate of change ---------- */
// How much each sensor changed in the 10 minutes up to reading i, in °F: {u,l}. The sensors jitter by up to half a
// degree, so it compares the mean of the last 3 minutes with the mean of the 3 minutes ending 10 minutes earlier.
// Polling too slow to average (one reading in the last 3 minutes, or none in the earlier 3) instead takes the value
// exactly 10 minutes back, on a straight line between the readings either side. null when the log does not reach back
// that far, or has a gap of 5 minutes or more anywhere from the start of the earlier window.
function rate(X,i){const{t,u,l}=X,W=18e4,now=t[i],then=now-6e5;
  if(!(t[0]<=then-W))return null;
  for(let j=i;j>0&&t[j]>then-W;j--)if(t[j]-t[j-1]>=3e5)return null;
  const last=end=>{let a=i;while(a>=0&&t[a]>end)a--;const o=[];for(;a>=0&&t[a]>=end-W;a--)o.push(a);return o};
  const mean=(a,at)=>at.reduce((s,k)=>s+a[k],0)/at.length,here=last(now),before=last(then);
  if(here.length>1&&before.length)return{u:mean(u,here)-mean(u,before),l:mean(l,here)-mean(l,before)};
  let j=i;while(j>0&&t[j]>then)j--;
  const k=t[j]<then?(then-t[j])/(t[j+1]-t[j]):0,was=a=>k?a[j]+k*(a[j+1]-a[j]):a[j];
  return{u:u[i]-was(u),l:l[i]-was(l)}}
// In words. "steady" is anything that would read under 0.3 in °F, so it is the same in both units.
const trend=d=>{const v=Math.round(d*10)/10;return Math.abs(v)<.3?'steady':`${v>0?'rising':'falling'} ${delta(Math.abs(S.unit==='C'?d:v)).toFixed(1)}${deg()} per 10 min`};

/* ---------- estimated hot water use ---------- */
// Minutes the heater's hot water use signal was on between t0 and t1. Each reading counts until the next one, up to
// 3 minutes, and the last one of the log for nothing. i and end are the first and last reading stamped in that time.
function signalMinutes({t,f},t0,t1,i,end){let ms=0;while(i>0&&t[i-1]>t0-18e4)i--;
  for(;i<=end&&i+1<t.length;i++)if(f[i]&4)ms+=Math.max(0,Math.min(t1,t[i+1],t[i]+18e4)-Math.max(t0,t[i]));
  return ms/6e4}
// Works in 5-minute steps on the average of both sensors. A step counts when the tank lost clearly more heat than it should have.
const mins=x=>+x.slice(0,2)*60+ +x.slice(3);
function findUses(X=D){const {t,u,l,f,pc}=X,St=3e5,b=[];for(let i=0;i<t.length;i++){const k=Math.floor(t[i]/St);let o=b.at(-1);if(!o||o.k!==k)b.push(o={k,n:0,h:0,e:0,i0:i});o.a=(u[i]+l[i])/2;o.u=u[i];o.l=l[i];o.d=pc[i];o.n++;o.h+=f[i]&1;o.e+=f[i]&2?1:0;o.i1=i}
  // Heat lost in each 5 minutes: the fall in average temperature, plus what the heat pump (6°F an hour) and element (18°F an hour more, on the low side so slow heating is not taken for use) put in.
  const ev=[],join=Math.max(1,Math.round(S.uGap/5));let c=null;
  for(let i=1;i<b.length;i++){const p=b[i-1],o=b[i];if(o.k-p.k!==1){c=null;continue}const lost=p.a-o.a+.5*o.h/o.n+1.5*o.e/o.n;
    if(lost>=S.uFast){if(c&&o.k-c.b<=join){c.b=o.k;c.F+=lost;c.p.push([o.k*St,lost])}else ev.push(c={a:o.k,b:o.k,F:lost,p:[[o.k*St,lost]],u0:p.u,l0:p.l,d0:p.d,i});c.u1=o.u;c.l1=o.l;c.d1=o.d;c.j=i}}
  // Longest unbroken stretch of the heater's "in use" signal, from 2 minutes before the drop to its end.
  const steady=x=>{let on=null,m=0,i=b[x.i].i0,e=b[x.j].i1;const from=t[i]-12e4;while(i>0&&t[i-1]>=from)i--;for(;i<=e;i++){if(i&&t[i]-t[i-1]>18e4)on=null;if(f[i]&4){if(on==null)on=t[i];m=Math.max(m,t[i]-on)}else{if(on!=null&&t[i]-t[i-1]<=18e4)m=Math.max(m,t[i]-on);on=null}}return m/6e4};
  const day=x=>Math.floor(x/DAY)*DAY,out=[];
  for(const x of ev){if(x.F<S.uMin||x.u0+x.l0-x.u1-x.l1<S.uMin)continue; // the tank itself must cool by at least half the smallest drop
    const o={t0:x.a*St,t1:(x.b+1)*St,F:x.F,p:x.p,u0:x.u0,u1:x.u1,l0:x.l0,l1:x.l1,d0:x.d0,d1:x.d1},st=steady(x),bot=o.l0-o.l1;
    o.on=signalMinutes(X,o.t0,o.t1,b[x.i].i0,b[x.j].i1); // kept on the use: long date ranges do not keep the readings
    o.long=st>=S.uSteady;o.kind=o.long||(bot>=S.uBot&&bot-(o.u0-o.u1)>=S.uBot)?'use':'maybe';
    // A pump run that starts in or just before the drop brings back cold pipe water. Take that off first.
    let n=0;for(const r of S.uPump>0?S.runs:[])if(r.a&&r.b&&r.a!==r.b)for(const k of[day(o.t0),day(o.t1)].filter((v,i,a)=>a.indexOf(v)===i)){const q=k+mins(r.a)*6e4;if(r.d.includes(new Date(k).getUTCDay())&&q>=o.t0-6e5&&q<=o.t1)n++}
    if(n){const left=o.F-n*S.uPump;o.pump=true;if(left<S.uMin)o.kind='pump';else{const g=left/o.F;o.F=left;o.p=o.p.map(([a,v])=>[a,v*g])}}
    out.push(o)}
  if(S.tim)repeats(out,new Set(b.map(o=>o.k)));
  return out}
// cov holds the 5-minute steps that have readings. This stage looks at neighbouring dates, so long ranges run it once over everything.
function repeats(out,cov){const St=3e5;
  // The same clock time on at least 3 of the 5 nearest logged dates is a timer, not a person, unless the signal was steady for long.
  for(const x of out){if(x.pump||x.long)continue;const near=[];for(let s=1;s<=30&&near.length<5;s++)for(const g of[-s,s]){const q=x.t0+g*DAY;if(near.length<5&&cov.has(Math.floor(q/St)))near.push(q)}
    const hit=near.filter(q=>out.some(y=>Math.abs(y.t0-q)<=6e5)).length;if(near.length>=3&&hit>=3)x.kind='timer'}}
// Drops that count as someone using hot water, under the current settings.
const isUse=o=>o.kind==='use'||(o.kind==='maybe'&&!S.only);
const sizeOf=x=>x.F>=18?'Large':x.F>=9?'Medium':'Small';
const sure={use:'Likely',maybe:'Less certain',timer:'Repeats daily',pump:'Recirculation pump start'};

/* ---------- gallons and flow ---------- */
// The tank size the heater reports, set by the page. A size entered in Settings goes over it.
let HEATER_TANK=null;
const reportedTank=()=>Number.isFinite(HEATER_TANK)&&HEATER_TANK>0?HEATER_TANK:null,tankSize=()=>S.tank??reportedTank();
// The hot water that takes F degrees off the tank's average, leaving at hot while cold water comes in. null when the
// tank size is unknown, or the two are too close for a figure.
const gallonsAt=(F,hot)=>{const tank=tankSize();return tank!=null&&hot-S.cold>=20?tank*F/(hot-S.cold):null};
const rawGallons=o=>gallonsAt(o.F,(o.u0+o.u1)/2); // before calibration
// What was measured over what was estimated, across the saved measurements together, so larger draws count for more.
// It is worked out from their inputs, so it follows a new tank size or cold water temperature.
function calibration(){let gal=0,est=0,n=0;for(const c of S.cals){const g=gallonsAt(c.F,c.hot);if(g>0){gal+=c.gal;est+=g;n++}}
  const f=n?gal/est:1;return{n,factor:Math.max(.5,Math.min(2,f)),limited:f<.5||f>2}}
const calFactor=()=>calibration().factor;
const gallons=o=>{const g=rawGallons(o);return g==null?null:g*calFactor()};
// Gallons a minute while the signal was on. With a pump start in the drop the signal includes the pump.
const flowOf=o=>{const g=gallons(o);return g==null||!(o.on>=2)||o.pump?null:g/o.on};
// The uses offered for calibration, newest first: over for 5 minutes, with an estimate, and with no gap in the log
// from 5 minutes before to 5 minutes after, so the whole drop was seen.
function calUses({t,uses}){const whole=o=>{const a=o.t0-3e5,b=o.t1+3e5;if(!(t[0]<a&&t.at(-1)-o.t1>=3e5))return false;
    let i=0,j=t.length;while(i<j){const m=(i+j)>>1;t[m]<=a?i=m+1:j=m}
    for(;i<t.length&&t[i-1]<b;i++)if(t[i]-t[i-1]>=3e5)return false;return true};
  return uses.filter(o=>isUse(o)&&rawGallons(o)!=null&&whole(o)).reverse().slice(0,20)}
// Saves a measurement of use o and returns '', or says why not and saves nothing.
function addCal(o,gal){const est=rawGallons(o);
  if(!(typeof gal==='number'&&gal>=1&&gal<=200))return'Enter the measured amount, from 1 to 200 gallons.';
  if(est==null)return'That use has no estimate now. Check the tank size and cold water temperature.';
  if(gal/est>2)return'That is more than twice the estimate, so another use may have been mixed in. Check the amount and the use you picked.';
  if(gal/est<.5)return'That is less than half the estimate, so the use you picked may hold more than you measured. Check the amount and the use you picked.';
  S.cals=[...S.cals.filter(c=>c.t!==o.t0),{t:o.t0,F:o.F,hot:(o.u0+o.u1)/2,gal}].slice(-10);return''}
function calText(){const{n,factor,limited}=calibration(),p=Math.round((factor-1)*100),from=`from ${n} measurement${n===1?'':'s'}`;
  if(!n)return S.cals.length?'Not calibrated. The saved measurements cannot be used with the present tank size and cold water temperature.':'Not calibrated.';
  return(p?`Estimates are ${p>0?'raised':'lowered'} by ${Math.abs(p)}%, ${from}.`:`Estimates already match, ${from}.`)+(limited?` The measurements call for a bigger change than this allows, so it is limited to ${factor>1?'double':'half'}. Check the tank size and cold water temperature.`:'')}

/* ---------- recovery after a use ---------- */
// How long after use o stopped until the average of both sensors was back within 1°F of where it was before.
// uses are the estimated uses, to say whether another one came first.
function recovery(X,o,uses=[]){const{t,u,l}=X,target=(o.u0+o.l0)/2-1,avg=i=>(u[i]+l[i])/2,others=uses.filter(q=>q!==o&&q.t0>o.t0&&isUse(q));
  let i=0,b=t.length;while(i<b){const m=(i+b)>>1;t[m]<o.t1?i=m+1:b=m}
  for(let was=o.t1;i<t.length;was=t[i++]){if(t[i]-was>18e5)return{state:'unknown'};
    if(avg(i)>=target)return{state:'done',minutes:(t[i]-o.t1)/6e4,again:others.some(q=>q.t0<t[i])}}
  // Still going. How long is left depends on whether the heating element comes on, so it is not guessed.
  return{state:'going',minutes:Math.max(0,(t.at(-1)-o.t1)/6e4)}}
// In words, to the nearest 5 minutes.
function recoveryText(r){const long=m=>{const v=Math.round(m/5)*5,h=v/60|0;return h?`${h} h${v%60?` ${v%60} min`:''}`:`${v} min`};
  if(r.state==='unknown')return'Not known';
  if(r.state==='going')return r.minutes<5?'Not yet':`Not yet, ${long(r.minutes)} so far`;
  return(r.minutes<5?'Under 5 min':`About ${long(r.minutes)}`)+(r.again?', incl. another use':'')}

/* ---------- zoom ---------- */
// A view is [h0,h1] inside a domain, at least `least` wide; null is the whole domain. As given, they are the hours of a
// day, an hour at the least. History also zooms dates (day numbers) and ambient air (°F).
function zoomTo(a,b,domain=[0,24],least=1){const[lo,hi]=domain,all=hi-lo;if(all<=least)return null;
  const w=Math.min(all,Math.max(least,b-a)),h0=Math.max(lo,Math.min(hi-w,(a+b-w)/2)),near=all/480;return h0<=lo+near+1e-9&&h0+w>=hi-near-1e-9?null:[h0,h0+w]}
// Zooms by factor (under 1 is closer) keeping the point h where it is on screen.
function zoomAt(view,h,factor,domain=[0,24],least=1){const[h0,h1]=view||domain,w=Math.min(domain[1]-domain[0],Math.max(least,(h1-h0)*factor)),a=h-Math.max(0,Math.min(1,(h-h0)/(h1-h0)))*w;return zoomTo(a,a+w,domain,least)}
// Two fingers that began at a and b, as shares of the plot's width over view, are now at c and d. The times under them
// stay under them. Fingers that began nearly one above the other only move the view.
function pinchZoom(view,a,b,c,d,domain=[0,24],least=1){const[h0,h1]=view||domain,w0=h1-h0,apart=Math.abs(b-a),
  w=Math.min(domain[1]-domain[0],Math.max(least,apart<.08?w0:w0*apart/Math.max(.02,Math.abs(d-c)))),x=h0+(a+b)/2*w0-(c+d)/2*w;return zoomTo(x,x+w,domain,least)}
// Moves a view just far enough to hold the point h.
function panTo(view,h,domain=[0,24],least=1){if(!view)return null;const[h0,h1]=view,m=(domain[1]-domain[0])/1440,d=h<h0?h-m-h0:h>h1?h+m-h1:0;return zoomTo(h0+d,h1+d,domain,least)}
// A window of dates, as day numbers with the end left out: whole dates, 3 at the least, inside the domain. null for all of them.
function snapDates(view,[lo,hi]){if(!view)return null;const all=hi-lo,w=Math.min(all,Math.max(3,Math.round(view[1]-view[0])));if(w>=all)return null;
  const a=Math.max(lo,Math.min(hi-w,Math.round((view[0]+view[1]-w)/2)));return[a,a+w]}
// Minutes between hour labels for a view so many hours wide on a plot px wide: the finest whose labels keep apart.
const tickStep=(hours,px)=>[5,10,15,30,60,120,180,360,720].find(s=>s/60/hours*px>=(s<60?48:34))||1440;
const ticks=([h0,h1],step)=>{const o=[];for(let m=Math.ceil(h0*60/step-1e-6)*step;m<=h1*60+1e-6;m+=step)o.push(m/60);return o};
const tickLabel=h=>{const m=Math.round(h*60),a=(m/60|0)%24;return m%60?`${a%12||12}:${String(m%60).padStart(2,'0')}${a<12?'a':'p'}`:hr(m/60)};
// Where a line of [hour, value] points was last seen in a view: at the right edge when it carries on past it.
function lastShown(p,[h0,h1]){let was=null,last;for(const q of p){if(q[1]==null){was=null;continue}
  if(q[0]>h1)return was&&was[0]<h1?[h1,was[1]+(q[1]-was[1])*(h1-was[0])/(q[0]-was[0])]:last;
  if(q[0]>=h0)last=q;was=q}return last}

/* ---------- why the heat pump stopped ---------- */
// The heater reports no reason, so this works it out from the readings around each stop.
const AIR=41; // Navien's lowest air temperature for running the heat pump
function findStops(){const {t,u,l,f,m,sp,tu,er,am}=D,o=[];let on=null;
  for(let i=0;i<t.length;i++){const gap=i&&t[i]-t[i-1]>3e5;if(gap)on=null;if(f[i]&1){if(on==null&&i&&!gap)on=t[i];continue}
    if(!i||gap||!(f[i-1]&1))continue;
    const w=i-1,a=(u[w]+l[w])/2,set=sp[w],hi=Math.max(u[w],l[w]);let was=w;while(was>0&&t[i]-t[was]<12e4)was--;
    const why=er[i]?`Error code ${er[i]}`:m[i]===6?'Heater turned off':m[i]!==m[was]?`Switched to ${MODES[m[i]][0]} mode`:!(set>0)?'Unknown: set temperature not saved for this date':hi>=set-.3&&a>=set-2?'Reached the set temperature':am[i]<=AIR+1?'Ambient air too cold for the heat pump':am[i]>=112?'Ambient air too hot for the heat pump':tu[i]&&a>=set-12?'Stopped early in time-of-use hours':'No clear reason in the log';
    o.push({t:t[i],ran:on==null?null:t[i]-on,why,u:u[w],l:l[w],set,am:am[i]});on=null}
  return o}

/* ---------- heat pump performance ---------- */
// Ten-minute steps in which the heat pump ran alone, as {t,low,rise,kw,air}: when it starts, the bottom reading then,
// how much that rose by the end, the average power and the ambient air. A run is readings with the heat pump on and the
// element off, with no gap of 5 minutes or more. Its first 10 minutes are skipped, and so is any step with one of
// `uses` in it or in the 10 minutes before it. One pass: every index below only moves forward.
function heatSteps(X,uses){const{t,w,f,l,am}=X,n=t.length,STEP=6e5,NEAR=9e4,out=[],busy=[...uses].sort((p,q)=>p.t0-q.t0);let u=0;
  for(let a=0,b;a<n;a=b+1){b=a;if((f[a]&3)!==1)continue;
    while(b+1<n&&(f[b+1]&3)===1&&t[b+1]-t[b]<3e5)b++;
    let from=a,last=a,i=a; // the first reading within 1.5 min, the last at or before a time, and the last at or before q
    // The bottom reading at a time: the mean within 1.5 min of it, or on a straight line between its neighbors.
    const at=x=>{while(from<=b&&t[from]<x-NEAR)from++;let s=0,k=0;for(let j=from;j<=b&&t[j]<=x+NEAR;j++){s+=l[j];k++}
      if(k)return s/k;while(last<b&&t[last+1]<=x)last++;return l[last]+(x-t[last])/(t[last+1]-t[last])*(l[last+1]-l[last])};
    let low=null;
    for(let q=t[a]+STEP;q+STEP<=t[b];q+=STEP){const end=q+STEP,start=low??at(q),next=at(end);low=next;
      while(u<busy.length&&busy[u].t1<=q-STEP)u++;
      if(u<busy.length&&busy[u].t0<end)continue;
      while(i<b&&t[i+1]<=q)i++;
      let e=0,air=0,k=0;for(let j=i;j<b&&t[j]<end;j++){e+=w[j]*Math.max(0,Math.min(end,t[j+1])-Math.max(q,t[j]));if(t[j]>=q&&am[j]===am[j]){air+=am[j];k++}}
      if(k)out.push({t:q,low:start,rise:next-start,kw:e/STEP/1000,air:air/k})}}
  return out}
// The bottom temperatures at the start of the steps, cut into five equal ranges.
function heatRanges(steps){let lo=Infinity,hi=-Infinity;for(const s of steps){if(s.low<lo)lo=s.low;if(s.low>hi)hi=s.low}
  return{lo,hi,bounds:[0,1,2,3,4,5].map(k=>k<5?lo+(hi-lo)*k/5:hi)}}
// k: 0 is every step, 1 the coldest range and 5 the hottest, which holds the highest reading too.
const inRange=(s,k,{bounds})=>!k||(s.low>=bounds[k-1]&&(k===5||s.low<bounds[k]));
// Least squares of one figure on the ambient air. null with under 20 points, under 3 dates or air within 5°F.
function trendOf(points,key){const n=points.length,dates=new Set(points.map(p=>Math.floor(p.t/DAY))).size;let a=Infinity,b=-Infinity,x=0,y=0;
  for(const p of points){if(p.air<a)a=p.air;if(p.air>b)b=p.air;x+=p.air;y+=p[key]}
  if(n<20||dates<3||!(b-a>=5))return null;x/=n;y/=n;let xy=0,xx=0;for(const p of points){xy+=(p.air-x)*(p[key]-y);xx+=(p.air-x)**2}
  const slope=xy/xx;return{slope,at:v=>y+slope*(v-x),n,dates,spread:b-a}}

/* ---------- schedule ---------- */
// SC.e: {d:[weekday numbers, 0 is Sunday], m:minutes after midnight, mode, temp}. It comes from schedule.json or the log.
let SC=null,SRV=null;
function parseSched(txt){const o=JSON.parse(txt),a=o.reservation;if(!Array.isArray(a))throw Error('No schedule entries were found.');if(o.enabled===false)throw Error('The heater says its schedule is turned off.');
  const e=[];for(const x of a){if(x.enable===1)continue;
    const d=[0,1,2,3,4,5,6].filter(n=>x.week&(128>>n)),m=+x.hour*60+ +x.min,mode={1:1,2:2,3:3,4:4,5:6,6:6}[x.mode],t=x.param/2; // the set temperature, in half degrees Celsius
    if(!d.length||!(m>=0&&m<1440)||!mode)continue;e.push({d,m,mode,temp:isFinite(t)?t*1.8+32:null})}
  if(!e.length)throw Error('That schedule has no active entries.');return e}
// A change counts as scheduled when it happens at the same minute on two or more dates and on at least 40% of the dates logged then.
function learn(){if(D.nomode)return null;const {t,m}=D,hit=new Map(),seen=[new Map(),new Map()],we=k=>{const w=new Date(k).getUTCDay();return w===0||w===6?1:0};
  for(let i=1;i<t.length;i++){const k=Math.floor(t[i]/DAY)*DAY,mi=(t[i]-k)/6e4|0,g=we(k);if(t[i]-t[i-1]>3e5)continue;const q=seen[g];if(!q.has(mi))q.set(mi,new Set());q.get(mi).add(k);
    if(m[i]!==m[i-1]&&m[i]){const id=[g,mi,m[i]].join();if(!hit.has(id))hit.set(id,new Set());hit.get(id).add(k)}}
  const e=[];for(const[id,ds]of hit){const[g,mi,mo]=id.split(',').map(Number);if(ds.size>1&&ds.size>=.4*seen[g].get(mi).size)e.push({d:g?[0,6]:[1,2,3,4,5],m:mi,mode:mo,temp:null})}
  return e.length?e:null}
function setSched(){let e=SRV,src='srv';if(!e){e=learn();src='log'}
  if(!e){SC=null;return}e.sort((a,b)=>a.m-b.m);SC={e,src,day:[0,1,2,3,4,5,6].map(w=>{const on=k=>e.filter(x=>x.d.includes((k+7)%7));let last=null;for(let b=1;b<=7&&last==null;b++){const p=on(w-b);if(p.length)last=p.at(-1).mode}
    const a=Array(720);let j=0;const p=on(w);for(let i=0;i<720;i++){while(j<p.length&&p[j].m<=i*2+1)last=p[j++].mode;a[i]=last}return a})}}
// Stretches of six minutes or more where the heater's mode was not the scheduled one.
const differs=(mo,plan)=>{const o=[];let a=-1;for(let i=0;i<=720;i++){const x=i<720&&mo[i]!=null&&mo[i]!==plan[i];if(x&&a<0)a=i;if(!x&&a>=0){if(o.length&&a-o.at(-1)[1]<3)o.at(-1)[1]=i;else o.push([a,i]);a=-1}}return o.filter(([x,y])=>y-x>=3)};
// Puts several parsed days end to end.
const joinDays=(ps,list,last)=>{
  const cat=(k,T)=>{const o=new T(ps.reduce((n,p)=>n+p.t.length,0));let i=0;for(const p of ps){o.set(p[k],i);i+=p.t.length}return o};
  return{name:'',srv:true,days:list,bad:0,t:cat('t',Float64Array),u:cat('u',Float32Array),l:cat('l',Float32Array),w:cat('w',Float32Array),f:cat('f',Uint8Array),m:cat('m',Uint8Array),pc:cat('pc',Float32Array),am:cat('am',Float32Array),sp:cat('sp',Float32Array),tu:cat('tu',Uint8Array),er:cat('er',Uint16Array),nomode:ps.every(p=>p.nomode),nodhw:ps.every(p=>p.nodhw),use:ps.some(p=>p.use),last:last??ps.at(-1).t.at(-1)}}
