// What the Advice tab says, worked out from full readings. No drawing and no network, so it also runs in Node
// (tests/page/). Uses calc.js. Temperatures are °F throughout; only the sentences and the prompt convert them.
'use strict';
// A date counts when at least goodHours of it were logged. Suggestions and the prompt need minDays of those.
const ADVICE={days:28,minDays:14,goodHours:12,showDays:3,minSet:120};
// The dates to work from: the latest logged ones, without today, which is not over.
const adviceDates=(list,today)=>list.filter(x=>x<iso(today)).slice(-ADVICE.days);

const RECOVERY=5;
const MIN=6e4,HALF=30,STEP=3e5;
const quantile=(a,p)=>{const s=[...a].sort((x,y)=>x-y),i=(s.length-1)*p,j=Math.floor(i);return s[j]+(s[Math.ceil(i)]-s[j])*(i-j)};
const sum=a=>a.reduce((x,y)=>x+y,0);
const dow=k=>new Date(k).getUTCDay();
const at=m=>clock((((m%1440)+1440)%1440)/60);
const dayNames=(d,shift=0)=>{const s=d.map(x=>(x+shift+7)%7).sort(),k=s.join();
  return k==='1,2,3,4,5'?'Monday to Friday':k==='2,3,4,5,6'?'Tuesday to Saturday':k==='0,1,2,3,4'?'Sunday to Thursday':k==='0,6'?'Saturday and Sunday':s.length===7?'every day':s.map(x=>WEEK[x]).join(', ')};
const count=(n,one,many=one+'s')=>`${n} ${n===1?one:many}`;
// Which mornings, unless it is all of them.
const morning=d=>d.length<7?` (${dayNames(d,1)})`:'';
const whole=f=>Math.round(temp(f))+deg();
const gap=(X,i)=>i+1<X.t.length&&X.t[i+1]-X.t[i]<STEP?X.t[i+1]-X.t[i]:0; // the time a reading stands for
const first=(t,x)=>{let a=0,b=t.length;while(a<b){const m=(a+b)>>1;t[m]<x?a=m+1:b=m}return a}; // first reading at or after x
// The last reading at or before x, if it is no more than 5 minutes old.
const before=(X,x)=>{const i=first(X.t,x+1)-1;return i>=0&&x-X.t[i]<=STEP?i:-1};
const avg=(X,i)=>(X.u[i]+X.l[i])/2;

/* ---------- element runs ---------- */
function runs(X,uses,sc){const{t,f,m,w}=X,list=[];let r=null;
  for(let i=0;i<t.length;i++){if(!(f[i]&2))continue;
    if(!r||t[i]-t[r.last]>=3*MIN){r={i,last:i,kwh:0,ms:0};list.push(r)}
    r.last=i;r.kwh+=w[i]*gap(X,i)/36e8;r.ms+=gap(X,i)}
  return list.map(r=>{const i=r.i,start=t[i],p=i&&start-t[i-1]<=STEP?i-1:i;
    // A change of mode from 3 minutes before the start to 1 minute after it.
    let sw=-1;for(let j=first(t,start-3*MIN);j<t.length&&t[j]<=start+MIN;j++)if(j&&m[j]!==m[j-1]&&m[j]&&t[j]-t[j-1]<STEP)sw=j;
    const mode=sw>=0?m[sw]:m[i],o={start,end:t[r.last],minutes:r.ms/MIN,kwh:r.kwh,mode,avg:avg(X,p),top:X.u[p],set:X.sp[i],air:X.am[i],cause:'other',entry:null,use:null};
    if(mode===2)o.cause='electric';
    else if(sw>=0){const k=Math.floor(t[sw]/DAY)*DAY,mi=(t[sw]-k)/MIN,
        e=sc&&sc.e.find(e=>e.mode===mode&&e.d.includes(dow(k))&&Math.abs(e.m-mi)<=5);
      o.cause=e?'scheduled':'manual';o.entry=e||null}
    else{const u=uses.filter(u=>isUse(u)&&u.t0<=start&&u.t1>start-60*MIN).at(-1);if(u){o.cause='draw';o.use=u}}
    return o})}

/* ---------- how fast each source heats ---------- */
// Stretches with one heat source and no hot water use. Any drop that was detected, counted or not, is left out
// with the 30 minutes after it, while the tank is still settling. A heat pump stretch counts only if it warmed the
// tank by at least RECOVERY: topping up a full tank hardly moves the two sensors, and would make it look far too slow.
function heating(X,uses){const{t,f,w}=X,busy=uses.map(u=>[u.t0,u.t1+30*MIN]);
  const stretches=(on,least)=>{const o=[];let a=-1,b=0;
    const ok=i=>on(f[i])&&!busy.some(([x,y])=>t[i]>=x&&t[i]<y);
    const close=()=>{if(a>=0&&t[b]-t[a]>=least*MIN){
        // The means of the first and last 5 minutes, since single readings jitter.
        const end=(i,step)=>{let v=0,c=0,n=0;for(let j=i;j>=a&&j<=b&&Math.abs(t[j]-t[i])<=5*MIN;j+=step){v+=avg(X,j);c+=t[j];n++}return[v/n,c/n]};
        const[v0,c0]=end(a,1),[v1,c1]=end(b,-1);let kwh=0;for(let i=a;i<b;i++)kwh+=w[i]*gap(X,i)/36e8;
        const hours=(t[b]-t[a])/36e5;o.push({hours,kwh,rise:(v1-v0)/(c1-c0)*(t[b]-t[a])})}a=-1};
    for(let i=0;i<t.length;i++){if(a>=0&&(!ok(i)||t[i]-t[b]>STEP))close();if(ok(i)){if(a<0)a=i;b=i}}close();return o};
  // The median of rise per hour or per kWh, with its 25th and 75th percentile. null without enough to go on,
  // or when the figure cannot be right for a water heater.
  const rate=(s,per,least,lo,hi,rise=0)=>{s=s.filter(x=>x[per]>0&&x.rise>rise&&x.rise/x[per]<=hi);const hours=sum(s.map(x=>x.hours));
    if(hours<least)return null;const v=s.map(x=>x.rise/x[per]),mid=quantile(v,.5);return mid<lo?null:{value:mid,low:quantile(v,.25),high:quantile(v,.75),hours,stretches:s.length}};
  const hp=stretches(x=>x&1&&!(x&2),30),el=stretches(x=>x&2,10);
  return{perHour:rate(hp,'hours',5,2,30,RECOVERY),perKwh:rate(hp,'kwh',5,1,100,RECOVERY),elementPerKwh:rate(el,'kwh',1,.5,40)}}

/* ---------- what each date holds ---------- */
function survey(X){const cov=new Set(),dates=new Map();
  for(let i=0;i<X.t.length;i++){const k=Math.floor(X.t[i]/DAY)*DAY;cov.add(Math.floor(X.t[i]/STEP));
    let d=dates.get(k);if(!d)dates.set(k,d={k,hours:0});d.hours+=gap(X,i)/36e5}
  // At least half of the time from a to b has readings.
  const has=(a,b)=>{let n=0,all=0;for(let s=Math.floor(a/STEP);s<Math.ceil(b/STEP);s++){all++;if(cov.has(s))n++}return all>0&&n*2>=all};
  return{dates:[...dates.values()],has}}

/* ---------- usual hot water times ---------- */
function windows(days,uses,has){
  // Half-hour steps: a step counts when a use started in the hour from it on 40% of the dates logged then.
  const hit=[];for(let s=0;s<48;s++){let n=0,of=0;
    for(const d of days){const a=d.k+s*HALF*MIN,b=a+60*MIN,used=uses.some(u=>u.t0>=a&&u.t0<b);if(used||has(a,b)){of++;if(used)n++}}
    hit.push(n>=2&&n>=.4*of)}
  const off=hit.indexOf(false),out=[];let a=-1;
  if(off<0)out.push([0,48]);
  else for(let i=1;i<=48;i++){const s=(off+i)%48;if(hit[s]){if(a<0)a=off+i}else if(a>=0){out.push([a%48,off+i-a+1]);a=-1}}
  return out.map(([s,len])=>{const from=s*HALF,length=Math.min(1440,len*HALF),sizes=[];let used=0,of=0;
    for(const d of days){const a=d.k+from*MIN,b=a+length*MIN,u=uses.filter(u=>u.t0>=a&&u.t0<b);if(u.length||has(a,b)){of++;if(u.length){used++;sizes.push(...u.map(u=>u.F))}}}
    return{from,length,share:used/of,size:med(sizes),used,of}}).sort((a,b)=>a.from-b.from)}

function needs(sv,uses){const counted=uses.filter(isUse),good=sv.dates.filter(d=>d.hours>=ADVICE.goodHours),
    wk=weekdays(),we=[...S.weekend],oneKind=!wk.length||!we.length,
    split=!oneKind&&good.filter(d=>!isWeekend(dow(d.k))).length>=5&&good.filter(d=>isWeekend(dow(d.k))).length>=3;
  const groups=(split?[['Weekdays',wk],['Weekends',we]]:[['All days',[0,1,2,3,4,5,6]]]).map(([name,d])=>{
    // The heading names the days when they are not the usual Monday to Friday and Saturday and Sunday.
    const days=sv.dates.filter(x=>d.includes(dow(x.k))),label=!split||wk.join()==='1,2,3,4,5'?name:`${name} (${dayRange(d)})`;
    return{name,label,d,days,windows:windows(days,counted,sv.has)}});
  return{split,oneKind,groups}}

// For each usual time: how often the top ran low, and how full the tank was half an hour before.
function service(X,sv,need){for(const g of need.groups)for(const w of g.windows){let low=0,of=0;const start=[];
    for(const d of g.days){const a=d.k+w.from*MIN,b=a+w.length*MIN;if(!sv.has(a,b))continue;of++;
      for(let i=first(X.t,a);i<X.t.length&&X.t[i]<b+30*MIN;i++)if(X.u[i]<S.thr){low++;break}
      const i=before(X,a-30*MIN);if(i>=0)start.push(avg(X,i))}
    Object.assign(w,{low,lowOf:of,avgBefore:med(start)})}
  let hours=0;for(let i=0;i<X.t.length;i++)if(X.u[i]<S.thr)hours+=gap(X,i)/36e5;return hours}

/* ---------- suggestions ---------- */
// A warning for when the heat pump, at the slower end of what was measured, would not fill the tank in time.
const tooSlow=(rise,rate,minutes,end)=>rate.low>0&&rise/rate.low*60<=minutes?'':` At its slower pace, the heat pump would not fill the tank by ${at(end)}.`;
const onDays=(a,b)=>a.some(x=>b.includes(x));
// Changes of the schedule on any of these weekdays after minute `from` and before minute `to`, either of which may
// run past midnight, into the day before or after.
function changesBetween(sc,days,from,to){const out=[];for(const d of days)for(let shift=-1;shift<=1;shift++)for(const e of sc.e)
  if(e.d.includes((d+shift+7)%7)){const m=e.m+shift*1440;if(m>from&&m<to)out.push(e)}return out}
const modeAt=(sc,w,m)=>sc.day[((w+Math.floor(m/1440))%7+7)%7][Math.floor(((m%1440)+1440)%1440/2)];
// Minutes from minute m on these weekdays until a usual time starts. 0 when one began under an hour before and is
// still running; one that has run longer is mostly over.
function nextNeed(need,days,m){let best=1440;for(const d of days)for(let shift=-1;shift<=1;shift++){const w=(d+shift+7)%7;
  for(const g of need.groups)if(g.d.includes(w))for(const x of g.windows){const a=x.from+shift*1440;if(a>=m)best=Math.min(best,a-m);else if(m-a<60&&m<a+x.length)return 0}}return best}
// The share of the logged time in the hours before these moments in which the heat pump was off.
function idleShare(X,moments,hours){let off=0,all=0;for(const x of moments)for(let i=first(X.t,x-hours*36e5);i<X.t.length&&X.t[i]<x;i++){const g=gap(X,i);all+=g;if(!(X.f[i]&1))off+=g}return all?off/all:0}
const coldAir=a=>a.length&&a.filter(x=>x<=AIR+4).length*4>=a.length?' The air near the heater is often close to the coldest the heat pump works in, so it may be slower or stop.':'';
const halfHours=h=>Math.max(.5,Math.ceil(h*2-1e-9)/2);

const KEEP='Keep the set temperature at 120°F or higher.',HOTTER='The tank stands hot for longer, so it loses slightly more heat while nobody is using it.';
// Changes of mode that bring the heating element on.
function atChanges(X,sv,sc,rate,need,uses,list){const out=[];if(!sc||!rate)return out;
  for(const e of sc.e){if(e.mode!==3&&e.mode!==4)continue;
    const mine=list.filter(r=>r.entry===e&&r.minutes>=5),ran=new Set(mine.map(r=>Math.floor(r.start/DAY)*DAY));
    const applied=sv.dates.filter(d=>ran.has(d.k)||e.d.includes(dow(d.k))&&sv.has(d.k+(e.m-5)*MIN,d.k+(e.m+5)*MIN));
    if(ran.size<3||ran.size<.25*applied.length)continue;
    const start=med(mine.map(r=>r.avg)),set=med(mine.map(r=>r.set).filter(x=>x>0));if(set==null||!(set>start))continue;
    const h=halfHours((set-start)/rate.value),kwh=sum(mine.map(r=>r.kwh)),mode=MODES[e.mode][0],
      idle=idleShare(X,mine.map(r=>r.start),Math.min(h,12)),
      // Dates with hot water use in the hours from minute m of each date the change applied.
      usedIn=(m,hours)=>applied.filter(d=>uses.some(u=>isUse(u)&&u.t0>=d.k+m*MIN&&u.t0<d.k+m*MIN+hours*36e5)).length,
      seen=`The heating element ran within minutes of the ${at(e.m)} change to ${mode} on ${ran.size} of ${count(applied.length,'date')}. The tank was typically ${whole(start)} then, against a set temperature of ${whole(set)}.`,
      pace=`The heat pump alone adds about ${f1(delta(rate.value))}${deg()} an hour (usually ${f1(delta(rate.low))} to ${f1(delta(rate.high))})`,
      air=coldAir(mine.map(r=>r.air).filter(x=>x===x)),why=`${seen} ${pace}, so it needs about ${h} h.${air}`,
      base={id:'change-'+e.d.join('')+'-'+e.m,entry:e,days:e.d,h,kwh,saves:kwh/applied.length*e.d.length,why,seen,pace,air,usedIn,dates:applied.length,rise:set-start};
    const later=Math.ceil((e.m+h*75)/HALF)*HALF,prior=modeAt(sc,e.d[0],e.m-1);
    if(h<=12&&later-e.m<=nextNeed(need,e.d,e.m)&&later-e.m<1440&&!changesBetween(sc,e.d,e.m,later+1).length){
      const moved=`${at(later)}${later>=1440?` the next morning${morning(e.d)}`:''}`;
      out.push({...base,type:'A1',title:`Let the heat pump work after ${at(e.m)}`,
        change:prior===1?`Move the ${at(e.m)} change to ${mode} (${dayNames(e.d)}) to ${moved}, and stay in Heat Pump until then.`
          :`At ${at(e.m)} (${dayNames(e.d)}) choose Heat Pump instead of ${mode}, and change to ${mode} at ${moved}.`,
        tradeoff:`Water stays cooler for longer after ${at(e.m)}. Someone used hot water in the ${h} h after it on ${usedIn(e.m,h)} of ${count(applied.length,'date')}.${tooSlow(set-start,rate,later-e.m,later)}`,
        from:e.m,to:later,fill:e.m+h*60})}
    else{const from=Math.floor((e.m-h*60)/HALF)*HALF,
        fits=idle>.5&&h<=12&&modeAt(sc,e.d[0],from)!==1&&!changesBetween(sc,e.d,from,e.m).length;
      if(fits)out.push({...base,type:'A2',title:`Fill the tank before ${at(e.m)}`,
        change:`Add a change to Heat Pump at ${at(from)}${from<0?` the evening before (${dayNames(e.d,-1)})`:` (${dayNames(e.d)})`}, so the tank is full at ${at(e.m)}.`,
        why:why+` The heat pump was off for ${Math.round(idle*100)}% of the ${h} h before those runs.`,tradeoff:HOTTER+tooSlow(set-start,rate,e.m-from,e.m),from,to:e.m,fill:e.m});
      else out.push({...base,type:'A3',title:`The heat pump could not keep up before ${at(e.m)}`,change:null,saves:0,
        why:why+(idle>.5?' Starting it that much earlier does not fit the rest of the schedule.':' It was already running for much of the time before.'),
        tradeoff:`No schedule change would clearly help. Using less hot water at once, or moving a large use to another time, could. ${KEEP}`})}}
  return out}

// One change moved later, and another that needs the tank full soon after it: stay in Heat Pump right through.
function merge(sc,found,rate){const out=[...found];
  for(const a of found)if(a.type==='A1'&&out.includes(a))for(const b of found){if(b.type!=='A2'||!out.includes(b)||!onDays(a.days,b.days))continue;
    const next=b.entry.m<=a.entry.m?b.entry.m+1440:b.entry.m;
    if(next-b.h*60>a.to+60||changesBetween(sc,a.days,a.from,next).length)continue;
    const until=next-HALF,night=(next-a.from)/60;
    out.splice(out.indexOf(b),1);
    Object.assign(a,{type:'A1+A2',title:`Stay in Heat Pump from ${at(a.from)} to ${at(until)}`,to:until,fill:next,saves:a.saves+b.saves,kwh:a.kwh+b.kwh,
      change:`Move the ${at(a.from)} change to ${MODES[a.entry.mode][0]} (${dayNames(a.days)}) to ${at(until)}${until>=1440?` the next morning${morning(a.days)}`:''}, and stay in Heat Pump until then.`,
      why:`${a.seen} ${b.seen} ${a.pace}.${a.air||b.air}`,
      tradeoff:`The tank refills more slowly overnight, and stands hot a little longer. Someone used hot water between ${at(a.from)} and ${at(next)} on ${a.usedIn(a.from,night)} of ${count(a.dates,'date')}.${tooSlow(a.rise,rate,next-a.from,next)}`})}
  return out}

// A Heat Pump start some hours before a usual time, when the heat pump is idle then and nothing would undo it.
function earlier(X,sc,rate,g,w,set){if(!sc||!rate||w.avgBefore==null||!(set-w.avgBefore>5))return null;
  const h=halfHours((set-w.avgBefore)/rate.value),from=Math.floor((w.from-h*60)/HALF)*HALF,
    days=g.d.filter(d=>sc.e.some(e=>e.d.includes(d))),d=days.length?days:g.d;
  if(h>12||idleShare(X,g.days.map(x=>x.k+w.from*MIN),h)<=.5||modeAt(sc,d[0],from)===1||changesBetween(sc,d,from,w.from).length)return null;
  return{from,to:w.from,fill:w.from,change:`Add a change to Heat Pump at ${at(from)}${from<0?' the evening before':''} (${dayNames(g.d)}).`}}

function suggest(X,sv,sc,uses,rate,need,list,set){
  const found=merge(sc,atChanges(X,sv,sc,rate,need,uses,list),rate),weeks=sv.dates.length/7,reported=new Set();
  const filled=(g,w)=>found.some(s=>s.change&&onDays(s.days,g.d)&&((w.from-s.fill)%1440+1440)%1440<=720);
  const low=[];
  for(const g of need.groups)for(const w of g.windows){
    if(!(w.low>=2&&w.low>=.2*w.lowOf)||filled(g,w))continue;reported.add(w);
    const plan=earlier(X,sc,rate,g,w,set),full=set&&w.avgBefore!=null&&set-w.avgBefore<=5,
      same=low.find(o=>o.from0===w.from&&o.plan?.from===plan?.from&&o.full===full);
    if(same){same.days=[...same.days,...g.d];same.names.push(g.name);same.low+=w.low;same.of+=w.lowOf;continue}
    low.push({from0:w.from,days:g.d,names:[g.name],low:w.low,of:w.lowOf,avg:w.avgBefore,plan,full})}
  for(const{from0,days,names,low:n,of,avg:before,plan,full}of low)
    found.push({id:'low-'+days.join('')+'-'+from0,type:'B',days,kwh:0,saves:0,
      title:`Hot water runs low around ${at(from0)}${need.split&&names.length<2?` on ${names[0].toLowerCase()}`:''}`,
      why:`The top of the tank went below ${degrees(S.thr)} at this time on ${n} of ${count(of,'date')}.${before==null?'':` Half an hour before, the tank was typically ${whole(before)}.`}`,
      change:null,...plan,...plan&&{change:`Add a change to Heat Pump at ${at(plan.from)}${plan.from<0?' the evening before':''} (${dayNames(days)}).`},tradeoff:plan?HOTTER:full?'The tank starts nearly full, so these uses are bigger than the hot water it stores. Spreading them out could help. A slightly higher set temperature could too, but above 120°F hot water can scald at the tap without a mixing valve.'
        :`No schedule change would clearly help. Spreading large uses out could. ${KEEP}`});
  const drawn=list.filter(r=>r.cause==='draw'),drawDates=new Set(drawn.map(r=>Math.floor(r.start/DAY)));
  if(drawDates.size>=3){const start=med(drawn.map(r=>(r.use.u0+r.use.l0)/2)),kwh=sum(drawn.map(r=>r.kwh)),full=set&&start>=set-5,
      mid=med(drawn.map(r=>(r.use.t0%DAY)/MIN));let plan=null;
    if(!full)for(const g of need.groups)for(const w of g.windows)if(!plan&&!reported.has(w)&&!filled(g,w)&&((mid-w.from)%1440+1440)%1440<w.length)plan=earlier(X,sc,rate,g,w,set);
    // A time already reported as running low says the same thing.
    if(full||plan||!reported.size)found.push({id:'draws',type:'C',days:[0,1,2,3,4,5,6],kwh,saves:plan?kwh/weeks:0,
      title:full?'Large uses bring on the heating element':'The heating element follows hot water use',
      why:`The heating element ran during or soon after hot water use on ${count(drawDates.size,'date')}. The tank was typically ${whole(start)} before those uses.`,
      change:null,...plan,
      tradeoff:full?'The tank was nearly full beforehand, so the heating element is doing its job for a big use. Spreading large uses apart could avoid some of these runs.':plan?HOTTER:`Spreading large uses apart could help. ${KEEP}`})}
  // The most valuable first: what could be saved, then the element use explained. A change that overlaps a better one is left out.
  found.sort((a,b)=>b.saves-a.saves||b.kwh-a.kwh||!!b.change-!!a.change);
  const kept=[];for(const s of found)if(!s.change||!kept.some(k=>k.change&&onDays(k.days,s.days)&&s.from<k.to&&k.from<s.to))kept.push(s);
  if(set&&set<ADVICE.minSet-.5)kept.unshift({id:'set',type:'D',days:[0,1,2,3,4,5,6],kwh:0,saves:0,title:`Raise the set temperature to ${degrees(ADVICE.minSet)}`,
    why:`The set temperature is ${whole(set)}. Water stored below ${degrees(ADVICE.minSet)} can let Legionella bacteria grow.`,
    change:`Set ${degrees(ADVICE.minSet)} or higher in Navien’s app.`,tradeoff:'Slightly more electricity, and hotter water at the tap. A mixing valve guards against scalding.'});
  return kept.slice(0,4)}

/* ---------- everything together ---------- */
const CAUSES={scheduled:'Scheduled change of mode',draw:'Hot water use',manual:'Change by hand, or an older schedule',electric:'Electric mode was chosen',other:'Other'};
// X: full readings of the dates to work from. sc: the schedule, or null. min: the days suggestions need.
function advise(X,sc,min=ADVICE.minDays){const uses=findUses(X),sv=survey(X),good=sv.dates.filter(d=>d.hours>=ADVICE.goodHours).length,
    list=runs(X,uses,sc),warm=heating(X,uses),need=needs(sv,uses),lowHours=service(X,sv,need);
  let set=null;for(let i=X.t.length-1;i>=0&&set==null;i--)if(X.sp[i]>0)set=X.sp[i];
  const total=sum(list.map(r=>r.kwh));
  const causes=Object.keys(CAUSES).map(c=>{const a=list.filter(r=>r.cause===c),kwh=sum(a.map(r=>r.kwh));
    return{cause:c,label:CAUSES[c],times:a.length,hours:sum(a.map(r=>r.minutes))/60,kwh,share:total?kwh/total:0}}).filter(c=>c.times).sort((a,b)=>b.kwh-a.kwh);
  // Electricity used while the heating element ran, by the hour of the day, added up over the dates.
  const hourly=Array.from({length:24},()=>({scheduled:0,draw:0,other:0}));
  for(const r of list)for(let i=first(X.t,r.start);i<X.t.length&&X.t[i]<=r.end;i++)if(X.f[i]&2)
    hourly[(X.t[i]%DAY)/36e5|0][r.cause==='scheduled'||r.cause==='draw'?r.cause:'other']+=X.w[i]*gap(X,i)/36e8;
  let air=null;for(const x of X.am)if(x===x)air=air?[Math.min(air[0],x),Math.max(air[1],x)]:[x,x];
  const enough=good>=min;
  return{X,sc,uses,dates:sv.dates,good,min,enough,describe:good>=ADVICE.showDays,set,runs:list,causes,total,heating:warm,need,lowHours,hourly,air,
    suggestions:enough?suggest(X,sv,sc,uses,warm.perHour,need,list,set):[]}}

function headline(f){if(!f.enough)return`${f.good} of ${f.min} days logged so far`;
  if(f.suggestions[0]?.type==='D')return'Check your set temperature';
  const changes=f.suggestions.filter(s=>s.change),n=changes.length;
  if(n)return`${n===1?'One change':`${['','','Two','Three','Four'][n]} changes`} could ${changes.some(s=>s.kwh)?'reduce heating element use':'give steadier hot water'}`;
  return f.suggestions.length?'No schedule change to suggest':'Nothing to change'}
const usualTime=w=>w.length>=1440?'Through the day':`${at(w.from)} to ${at(w.from+w.length)}`;

/* ---------- the prompt for an AI ---------- */
const GOALS={balanced:'Balance reliable hot water against electricity use.',water:'Always have enough hot water, even if that uses more electricity.',element:'Use the heating element as little as possible, accepting somewhat less hot water at times.'};
const LIMIT=8000,NOTES=1000;
// A summary with no login, serial number, names, place or calendar dates. Empty until there are enough days.
function aiPrompt(f,goal,notes='',heater=null){if(!f.enough)return'';
  const t=whole,d=x=>f1(delta(x)),X=f.X,dayNo=k=>f.dates.findIndex(d=>d.k===Math.floor(k/DAY)*DAY)+1;
  const head=['# Heat pump water heater: please advise on its schedule','',
    'I have a Navien NWP500 heat pump water heater. A program recorded its sensors and summarized them below. Please recommend changes to its weekly schedule.',
    '','## My goal',GOALS[goal]||GOALS.balanced];
  const note=String(notes||'').trim().slice(0,NOTES);if(note)head.push('','## About my household (my own words)',note);
  const body=['','## The heater',
    `- Model: ${heater?.model||'NWP500'}${heater?.tank_gallons?`, ${heater.tank_gallons}-gallon tank`:''}`,
    `- Set temperature: ${f.set?t(f.set):'not known'}. I treat hot water as low when the top of the tank is below ${degrees(S.thr)}.`,
    '- Modes: Heat Pump uses the heat pump only; it is the slowest and uses the least electricity. Energy Saver is the hybrid default. High Demand heats fastest and uses the heating element readily. Electric uses the heating element only.',
    '','## Current schedule'];
  if(f.sc){body.push(f.sc.src==='srv'?'Read from the heater.':'Worked out from repeated mode changes in the log, so it may be incomplete.');
    for(const e of f.sc.e)body.push(`- ${dayNames(e.d)}, ${at(e.m)}: ${MODES[e.mode][0]}${e.temp?`, ${t(e.temp)}`:''}`)}
  else body.push('Not known.');
  const h=f.heating;
  body.push('',`## Measured (${count(f.dates.length,'date')}, ${f.good} of them with ${ADVICE.goodHours} or more hours logged)`,
    ...[h.perHour?`- Heat pump alone: about ${d(h.perHour.value)}${deg()} per hour (middle half ${d(h.perHour.low)} to ${d(h.perHour.high)}, from ${Math.round(h.perHour.hours)} h without hot water use).`:'- Heat pump heating rate: not enough data.',
    h.perKwh&&`- Heat pump: about ${d(h.perKwh.value)}${deg()} per kWh.`,h.elementPerKwh&&`- With the heating element on: about ${d(h.elementPerKwh.value)}${deg()} per kWh.`,
    `- The top was below ${degrees(S.thr)} for ${f1(f.lowHours)} h in all.`,
    f.air&&`- Air temperature by the heater: ${t(f.air[0])} to ${t(f.air[1])}.`].filter(Boolean));
  body.push('','## Usual hot water times');
  for(const g of f.need.groups){body.push(`${g.label}${f.need.split||f.need.oneKind?'':' (too few dates to separate weekdays and weekends)'}:`);
    for(const w of g.windows)body.push(`- ${usualTime(w)}: used on ${w.used} of ${w.of} dates, typical drop ${d(w.size)}${deg()}; top went low on ${w.low} of ${w.lowOf}.`);
    if(!g.windows.length)body.push('- No regular time found.')}
  body.push('',`## Hour by hour (averages per date; temperatures in ${deg()})`,'| Hour | Uses per day | Dates with low top | Heat pump kWh | Element kWh | Median top | Median bottom |','|---|---|---|---|---|---|---|');
  const H=Array.from({length:24},()=>({dates:new Set(),low:new Set(),uses:0,hp:0,el:0,u:[],l:[]}));
  for(let i=0;i<X.t.length;i++){const k=Math.floor(X.t[i]/DAY),o=H[(X.t[i]%DAY)/36e5|0];o.dates.add(k);if(X.u[i]<S.thr)o.low.add(k);o[X.f[i]&2?'el':'hp']+=X.w[i]*gap(X,i)/36e8;o.u.push(X.u[i]);o.l.push(X.l[i])}
  for(const u of f.uses)if(isUse(u))H[(u.t0%DAY)/36e5|0].uses++;
  H.forEach((o,i)=>{const n=o.dates.size;body.push(n?`| ${hr(i)} | ${(o.uses/n).toFixed(1)} | ${Math.round(o.low.size/n*100)}% | ${(o.hp/n).toFixed(2)} | ${(o.el/n).toFixed(2)} | ${Math.round(temp(med(o.u)))} | ${Math.round(temp(med(o.l)))} |`:`| ${hr(i)} | not logged | | | | | |`)});
  body.push('','## Why the heating element ran');
  for(const c of f.causes)body.push(`- ${c.label}: ${count(c.times,'time')}, ${f1(c.hours)} h, ${f1(c.kwh)} kWh (${Math.round(c.share*100)}%).`);
  if(!f.causes.length)body.push('- It did not run.');
  const largest=[...f.runs].sort((a,b)=>b.kwh-a.kwh).slice(0,15).sort((a,b)=>a.start-b.start)
    .map(r=>`- day ${dayNo(r.start)} (${WD[dow(r.start)]}) ${at((r.start%DAY)/MIN)}: ${Math.round(r.minutes)} min, ${f1(r.kwh)} kWh, ${MODES[r.mode][0]}, ${CAUSES[r.cause].toLowerCase()}, tank ${t(r.avg)}`);
  const tail=['','## This program’s own suggestions','These come from simple rules. Please check them; do not assume they are right.',
    ...(f.suggestions.length?f.suggestions.map((s,i)=>`${i+1}. ${s.title}. ${s.change||'No schedule change.'} ${s.why}`):['Nothing to change.']),
    '','## Limits of this data','- Electricity figures are the heater’s own estimates.','- Hot water uses are inferred from falling tank temperatures; small ones are missed.','- There are two temperature sensors and no flow measurement.',
    '','## What I want from you','1. If something important is missing, ask me before advising.','2. Check the suggestions above against the data.','3. Give at most 3 changes, the most valuable first.',
    '4. Then give a complete weekly schedule that I can type into Navien’s app.','5. Say what the trade-off is, and what I should watch over the next 2 weeks.',
    `6. Do not suggest storing water below ${degrees(ADVICE.minSet)}. Do not invent readings. Say what this data cannot show.`,''];
  const make=()=>[...head,...body,...(largest.length?['',`The ${largest.length} largest runs:`,...largest]:[]),...tail].join('\n');
  let out=make();while(out.length>LIMIT&&largest.length){largest.pop();out=make()}
  return out.slice(0,LIMIT)}
