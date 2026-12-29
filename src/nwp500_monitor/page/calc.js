// Calculations of the water heater page, carried over from the previous page version.
// No drawing and no network here, so the same code runs in Node for the tests (tests/page/).
// Globals: S (settings), D (loaded readings), SC (schedule in use), SRV (schedule from the heater).
'use strict';
const DAY=864e5,MD='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' '),WD='Sun Mon Tue Wed Thu Fri Sat'.split(' ');
// Times are kept as wall-clock ms (as if UTC) so daylight saving never shifts a chart.
const iso=t=>new Date(t).toISOString().slice(0,10),nice=t=>{const d=new Date(t);return `${WD[d.getUTCDay()]} ${MD[d.getUTCMonth()]} ${d.getUTCDate()}`};
const clock=h=>{const m=Math.round(h*60)%1440,a=m/60|0;return `${a%12||12}:${String(m%60).padStart(2,'0')} ${a<12?'am':'pm'}`},hr=h=>`${h%12||12}${h%24<12?'a':'p'}`;
const f1=x=>x.toFixed(1),esc=s=>String(s).replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
const S={unit:'F',pw:'kw',air:true,n:7,tim:true,use:true,dhw:true,from:'',to:'',view:'agg',thr:105,pon:true,only:false,runs:[],goal:'balanced',notes:''};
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
  delete S.sched;delete S.more} // a pasted schedule and the More charts choice, which the page no longer has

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
function calc(){
  const a=Date.parse(S.from+'T00:00Z'),b=Date.parse(S.to+'T00:00Z')+DAY,{t,u,l,w,f}=D,days=new Map(),
  q={days,H:0,low:0,hp:0,el:0,min:1e9,mt:0,U:Array.from({length:1440},()=>[]),L:Array.from({length:1440},()=>[]),G:Array.from({length:1440},()=>[]),A:Array.from({length:1440},()=>[]),a0:1e9,a1:-1e9,hh:Array(144).fill(0),ha:Array(144).fill(0),hb:Array(144).fill(0),n:0,V:Array.from({length:1440},()=>Array(8).fill(0)),mh:Array(8).fill(0),mk:Array(8).fill(0),me:Array(8).fill(0)};
  for(let i=0;i<t.length;i++){if(t[i]<a||t[i]>=b)continue;q.n++;
    const k=Math.floor(t[i]/DAY)*DAY,h=(t[i]-k)/36e5,gap=i+1<t.length?(t[i+1]-t[i])/36e5:0,dt=gap<300/3600?gap:0,e=w[i]*dt/1000,el=f[i]&2;
    let d=days.get(k);if(!d)days.set(k,d={k,H:0,low:0,hp:0,el:0,min:1e9,i0:i,i1:i});d.i1=i;
    const g=h*6|0; // 10-minute slot
    const mo=D.m[i];q.mh[mo]+=dt;q.mk[mo]+=e;if(el)q.me[mo]+=e;q.hh[g]+=dt;(el?q.hb:q.ha)[g]+=e;
    for(const x of[d,q]){x.H+=dt;if(u[i]<S.thr)x.low+=dt;x[el?'el':'hp']+=e;if(u[i]<x.min){x.min=u[i];x.mt=t[i]}}}
  // Typical day: every date gets one value per minute, held over gaps of up to 5 minutes, so an extra or missing reading cannot tip the median.
  for(const d of days.values()){const m=Array(1440);for(let i=d.i0;i<=d.i1;i++){const k=Math.min(1439,(t[i]-d.k)/6e4|0),o=m[k]||(m[k]={u:0,l:0,g:0,a:0,n:0});o.u+=u[i];o.l+=l[i];o.g+=D.pc[i];o.a+=D.am[i];if(D.am[i]<q.a0)q.a0=D.am[i];if(D.am[i]>q.a1)q.a1=D.am[i];o.n++;o.m=D.m[i]}
    let last=null,at=-9;for(let k=0;k<1440;k++){if(m[k]){last=m[k];at=k}else if(k-at>5)last=null;if(!last)continue;q.U[k].push(last.u/last.n);q.L[k].push(last.l/last.n);const g=last.g/last.n;if(g===g)q.G[k].push(g);const y=last.a/last.n;if(y===y)q.A[k].push(y);q.V[k][last.m]++}}
  q.u=q.U.map(x=>med(x));q.l=q.L.map(med);q.g=q.G.map(med);q.a=q.A.map(med);q.c=q.U.map(x=>x.length?x[0]:null);let pv=null;q.v=q.V.map(a=>{const x=Math.max(...a);return pv=x>0?(pv!=null&&a[pv]===x?pv:a.indexOf(x)):null});q.list=[...days.values()];Q=q}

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
