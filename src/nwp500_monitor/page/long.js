// Ranges too long to hold in memory: full readings are read a stretch at a time, reduced, and dropped.
// The result equals working on everything at once (tests/page/equal.test.js). Uses the functions in calc.js.
'use strict';
const BEFORE=2; // logged days read ahead of a stretch, so uses and pump runs that cross its start are seen whole
const AFTER=1;  // calendar days read past it: a use can run past midnight, and so does the time to the next reading

// Turns a day of 5-minute averages (stamped at the start of each slot) into what the calculations expect.
// They count the time from one reading to the next only when it is under 5 minutes, and averages are exactly
// 5 minutes apart, so each is entered twice, half a slot apart. The rule for full readings stays as it is.
function widen(p){if(!p)return p;const n=p.t.length,o={...p};
  for(const k of['t','u','l','w','f','m','pc','am','sp','tu','er']){const a=new p[k].constructor(n*2);for(let i=0;i<n;i++)a[2*i]=a[2*i+1]=p[k][i];o[k]=a}
  for(let i=0;i<n;i++)o.t[2*i+1]=Math.min(p.t[i]+15e4,Math.floor(p.t[i]/DAY)*DAY+DAY-1);return o}

// Everything that adds up, for the dates A to B, from data that also holds some readings either side.
function scanStretch(data,A,B){
  const keep=[D,Q,S.from,S.to,S.tim];
  D=data;S.from=A;S.to=B;S.tim=false; // daily repeats are judged later, over all dates
  const a=Date.parse(A+'T00:00Z'),b=Date.parse(B+'T00:00Z')+DAY,inside=t=>t>=a&&t<b;
  const cov=new Set();for(const t of data.t)if(inside(t))cov.add(Math.floor(t/3e5));
  const all=findUses(data),uses=all.filter(o=>inside(o.t0)),heat=heatSteps(data,all).filter(o=>inside(o.t)),stops=findStops().filter(o=>inside(o.t));
  calc();
  const {H,low,hp,el,ph,pe,wh,wa,wb,min,mt,hh,ha,hb,mh,mk,me}=Q;
  const r={uses,stops,heat,cov:[...cov],H,low,hp,el,ph,pe,wh,wa,wb,min,mt,hh,ha,hb,mh,mk,me,
    days:Q.list.map(({k,H,low,hp,el,ph,pe,min,mt})=>({k,H,low,hp,el,ph,pe,min,mt}))};
  [D,Q,S.from,S.to,S.tim]=keep;return r}

// Puts the stretches together and judges daily repeats across all of them.
function joinStretches(parts){
  const sum=(a,b)=>a.map((v,i)=>v+b[i]);
  const o={uses:[],stops:[],heat:[],cov:new Set(),H:0,low:0,hp:0,el:0,ph:0,pe:0,min:1e9,mt:0,days:new Map(),hh:Array(144).fill(0),ha:Array(144).fill(0),hb:Array(144).fill(0),mh:Array(8).fill(0),mk:Array(8).fill(0),me:Array(8).fill(0)};
  for(const k of['wh','wa','wb'])o[k]=Array.from({length:7},()=>Array(144).fill(0));
  for(const p of parts){
    for(const x of p.uses)o.uses.push({...x});
    o.stops.push(...p.stops);o.heat.push(...p.heat);for(const c of p.cov)o.cov.add(c);
    for(const k of['H','low','hp','el','ph','pe'])o[k]+=p[k];
    for(const k of['wh','wa','wb'])o[k]=o[k].map((a,w)=>sum(a,p[k][w]));
    if(p.min<o.min){o.min=p.min;o.mt=p.mt}
    for(const k of['hh','ha','hb','mh','mk','me'])o[k]=sum(o[k],p[k]);
    for(const d of p.days)o.days.set(d.k,d)}
  if(S.tim)repeats(o.uses,o.cov);
  return o}

// days: the logged days in the range, oldest first. load(day) gives parsed readings or null.
// cache keeps reduced stretches, so a refresh only reads the stretch that changed. Returns null when alive() turns false.
async function longScan({days,from,to,load,cache=new Map(),key='',mark=()=>'',size=14,progress=()=>{},alive=()=>true}){
  const parts=[],held=new Map(),iso_=t=>new Date(t).toISOString().slice(0,10),ms=x=>Date.parse(x+'T00:00Z'),used=new Set();
  for(let s=0;s<days.length;s+=size){
    const own=days.slice(s,s+size),next=days[s+size],A=s?own[0]:from,B=next?iso_(ms(next)-DAY):to;
    const win=days.slice(Math.max(0,s-BEFORE)).filter(x=>x<=iso_(ms(B)+AFTER*DAY));
    const ck=[key,A,B,win.join(),win.map(mark).join()].join('|');let r=cache.get(ck);
    if(!r){
      for(const x of[...held.keys()])if(!win.includes(x))held.delete(x);
      const need=win.filter(x=>!held.has(x));
      await Promise.all(Array.from({length:4},async()=>{for(let x;alive()&&(x=need.shift());)held.set(x,await load(x))}));
      if(!alive())return null;
      const ps=win.map(x=>held.get(x)).filter(Boolean);
      if(ps.length){r=scanStretch(joinDays(ps,days),A,B);cache.set(ck,r)}
      await new Promise(f=>setTimeout(f)) // let the page draw and respond between stretches
    }
    if(!alive())return null;
    used.add(ck);if(r)parts.push(r);progress(Math.min(days.length,s+size),days.length)}
  for(const k of[...cache.keys()])if(!used.has(k))cache.delete(k);
  return joinStretches(parts)}
