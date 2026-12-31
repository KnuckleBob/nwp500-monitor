// Drawing, controls and refreshing. The calculations are in calc.js, long date ranges in long.js.
'use strict';
const $=i=>document.getElementById(i);
const LONG=window.WH_LONG||60; // ranges of more days than this draw from 5-minute averages
const lsGet=()=>{try{return JSON.parse(localStorage.getItem('wh-set'))||{}}catch{return{}}},save=()=>{try{localStorage.setItem('wh-set',JSON.stringify(S))}catch{}};
let AGE=null,auto=false,turn=0;
let LIST=null; // the logged dates, oldest first
let N=null;    // what Now and the Settings preview show: {data,sc}, from the newest NOW_DAYS logged days
let tab=null,wantH=false,hstale=false,drawnW=0; // History is read only once it has been opened
const NOW_DAYS=14; // the number History reads for one date, so both find the same hot water uses
// History's zoom windows, one for each kind of axis; air is in °F. Not saved. Now's own is zoom, further down.
const Z={hours:null,dates:null,air:null};
// gest is the drag or pinch in progress, on any chart. renders counts History's full redraws.
let gest=null,renders=0;

/* ---------- drawing ---------- */
let PD=null; // the one day being drawn, or null for all selected dates
// Pump hours as [from, to, share of the days that have them].
const pumps=()=>{if(!S.pon)return[];const ks=PD||Q.list.map(d=>d.k),c=new Uint16Array(1441);for(const k of ks){const w=new Date(k).getUTCDay(),on=new Uint8Array(1440);for(const r of S.runs){if(!r.a||!r.b||r.a===r.b)continue;const x=mins(r.a),y=mins(r.b);if(r.d.includes(w))on.fill(1,x,x<y?y:1440);if(x>y&&r.d.includes((w+6)%7))on.fill(1,0,y)}for(let i=0;i<1440;i++)c[i]+=on[i]}
  const o=[];let a=0;for(let i=1;i<=1440;i++)if(i===1440||c[i]!==c[a]){if(c[a])o.push([a/60,i/60,c[a]/ks.length]);a=i}return o};
const M={l:40,r:10,t:36,b:26};
const narrow=()=>document.body.clientWidth<700;
// A band above the plot: one block per stretch of the same mode, named where the name fits.
// Blocks and names keep to the part of the day in view.
const shown=X=>(X.view||[0,24]).map(X);
const band=(a,X,top=4,tag='')=>{let s=tag?`<text x="0" y="${top+14.5}">${tag}</text>`:'',i=0;const n=a.length,[from,to]=shown(X);if(D.nomode)return s;while(i<n){if(a[i]==null){i++;continue}let j=i;while(j<n&&a[j]===a[i])j++;const m=MODES[a[i]],x=Math.max(from,X(i*24/n)),w=Math.min(to,X(j*24/n))-x;if(w<=0){i=j;continue}s+=`<rect x="${x}" y="${top}" width="${Math.max(1.5,w-1.5)}" height="20" fill="${m[1]}"/>`;if(w>m[0].length*6.8+8)s+=`<text x="${x+w/2}" y="${top+14.5}" text-anchor="middle" style="fill:${m[2]}">${m[0]}</text>`;i=j}return s};
const dhwOn=()=>S.dhw&&!D.nodhw,PH=112,airOn=()=>S.air&&Q.a1>=Q.a0;
const gridline=(y,w,label)=>`<line x1="${M.l}" x2="${w-M.r}" y1="${y}" y2="${y}" stroke="var(--line)"/><text x="${M.l-7}" y="${y+4}" text-anchor="end">${label}</text>`;
const ground=(w,y,h)=>`<rect x="${M.l}" y="${y}" width="${Math.max(0,w-M.l-M.r)}" height="${h}" fill="var(--card)"/>`;
// The hours that are labeled, and a faint line up through a panel at each, so the eye can follow them.
const hourStep=w=>w<520?6:w<1000?3:1;
const zoomTicks=X=>{const v=X.view;return ticks(v,tickStep(v[1]-v[0],X(v[1])-X(v[0])))};
const vlines=(X,y,h,w)=>{const at=[];if(X.view)at.push(...zoomTicks(X));else for(let v=hourStep(w);v<24;v+=hourStep(w))at.push(v);return at.map(v=>`<line x1="${X(v)}" x2="${X(v)}" y1="${y}" y2="${y+h}" stroke="var(--line)"/>`).join('')};
// A panel under the temperatures, on the same time axis. It starts at H and is PH tall; 72 of that is the plot.
const panel=(X,w,H,title)=>ground(w,H+28,72)+vlines(X,H+28,72,w)+`<text x="${M.l}" y="${H+18}" style="fill:var(--ink)">${title}</text>`;
// Ambient air temperature, in a panel of its own because it sits far below the tank temperatures.
const air=(p,F,w,H)=>{const c=S.unit==='C',a0=temp(Q.a0),a1=temp(Q.a1),lo=c?Math.min(0,Math.floor(a0/5)*5):Math.min(40,Math.floor(a0/10)*10),hi=c?lo+Math.max(1,Math.ceil((a1-lo)/10))*10:Math.max(lo+20,Math.ceil(a1/10)*10),y=v=>H+100-(v-lo)/(hi-lo)*72;
  let s=panel(F.X,w,H,'Ambient air temperature');for(const v of[lo,(lo+hi)/2,hi])s+=gridline(y(v),w,Math.round(v)+'°');return s+`<line x1="${M.l}" x2="${w-M.r}" y1="${y(temp(AIR))}" y2="${y(temp(AIR))}" stroke="var(--cold)" stroke-dasharray="5 4"/>`+F.X.clip(`<path d="${path(p,F.X,v=>y(temp(v)))}" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round"/>`)};
const pct=(p,F,w,H)=>{const y=v=>H+100-v*.72;let s=panel(F.X,w,H,'Domestic hot water (DHW) %');for(const v of[0,50,100])s+=gridline(y(v),w,v+'%');
  let run=[],data='';const area=()=>{if(run.length>1)data+=`<path d="M${F.X(run[0][0])} ${y(0)}${run.map(([h,v])=>`L${F.X(h).toFixed(1)} ${y(v).toFixed(1)}`).join('')}L${F.X(run.at(-1)[0])} ${y(0)}Z" fill="var(--ink)" fill-opacity=".12"/>`;run=[]};for(const q of p)q[1]==null?area():run.push(q);area();return s+F.X.clip(data+`<path d="${path(p,F.X,y)}" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round"/>`)};
// Average kW (or total kWh) in each 10 minutes of the day: [heat pump alone, while the heating element ran], null where not logged.
const tenMin=(sum,T=Q)=>T.hh.map((h,i)=>h>.01?(sum?[T.ha[i],T.hb[i]]:[T.ha[i]/h,T.hb[i]/h]):null);
const bars=(A,F,Y,mx)=>{const[bw,gap]=slots(F);let s='';A.forEach((a,i)=>{if(!a)return;const x=F.X(i/6)+gap/2,W=bw-gap,y1=Y(a[0]),y2=Y(a[0]+a[1]);s+=`<rect x="${x}" y="${y1}" width="${W}" height="${Y(0)-y1}" fill="var(--cold)"/>`;if(a[1]>mx*.001)s+=`<rect x="${x}" y="${y2}" width="${W}" height="${Math.max(1,y1-y2-1)}" fill="url(#hatch)"/>`});return s};
// run is the day's running total as [hour, kWh so far], with its scale on the right, on the gridlines of the left one.
const elec=(A,run,F,w,H)=>{const mx=Math.max(.5,...A.map(a=>a?a[0]+a[1]:0)),st=[.25,.5,1,2,3,5,10,20,50].find(v=>mx/v<=2)||100,n=Math.ceil(mx/st),top=n*st,y=v=>H+100-v/top*72;let s=panel(F.X,w,H,'Electricity draw, kW');for(let i=0;i<=n;i++)s+=gridline(y(i*st),w,+(i*st).toFixed(2));
  const end=Math.max(1,run.at(-1)[1]),kst=[.5,1,2,3,4,5,8,10,15,20,25,30,40,50,75,100].find(v=>v*n>=end)||Math.ceil(end/n/100)*100;
  for(let i=0;i<=n;i++)s+=`<text x="${w-M.r+7}" y="${y(i*st)+4}">${+(i*kst).toFixed(1)}</text>`;
  return s+`<text x="${w}" y="${H+18}" text-anchor="end" style="fill:var(--ink)">${narrow()?'Day total, kWh':'Total for the day, kWh'}</text>`+F.X.clip(bars(A,F,y,mx)+`<path d="${path(run,F.X,v=>y(v/kst*st))}" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round"/>`)};
const modeKey=(plans=[])=>D.nomode?'':Q.mh.map((h,i)=>h>0||plans.some(p=>p.includes(i))?`<span><i class="box" data-bg="${i}"></i>${MODES[i][0]}</span>`:'').join('');
// The page's security policy refuses style attributes written into markup, so colors are set from script.
const paint=root=>{for(const e of root.querySelectorAll('[data-bg]'))e.style.background=MODES[e.dataset.bg][1];for(const e of root.querySelectorAll('[data-style]'))e.style.cssText=e.dataset.style};
const markup=(e,s)=>{e.innerHTML=s.replace(/ style="/g,' data-style="');paint(e)};
// Where hours, or dates, fall across a chart. view: the window shown, or null for all of dom. X carries it. While zoomed
// X.def goes into the chart and X.clip keeps data inside the plot; each chart has its own id, as several are on the page.
function xScale(w,view,id,l=M.l,r=M.r,dom=[0,24]){const[a,b]=view||dom,X=h=>l+(h-a)/(b-a)*(w-l-r);X.view=view;
  X.def=view?`<clipPath id="${id}"><rect x="${l}" y="0" width="${Math.max(0,w-l-r)}" height="100000"/></clipPath>`:'';
  X.clip=d=>view?`<g clip-path="url(#${id})">${d}</g>`:d;return X}
// unit '°' is a temperature: lo, hi and step are in °F, and the gridlines fall on round numbers of the chosen unit.
// view: the hours [h0,h1] the plot's width stands for, or null for the whole day. id names the chart's clip path.
function frame(w,H,lo,hi,step,unit,labels=true,view=null,id=''){const X=xScale(w,view,id),Y=v=>H-M.b-(v-lo)/(hi-lo)*(H-M.t-M.b);let s=ground(w,M.t,H-M.t-M.b)+X.def;
  s+=X.clip((unit==='°'?pumps():[]).map(([a,b,v])=>`<rect x="${X(a)}" y="${M.t}" width="${X(b)-X(a)}" height="${H-M.t-M.b}" fill="var(--shade)" fill-opacity="${(.25+.75*v).toFixed(2)}"/>`).join(''));
  const t=unit==='°',st=t&&S.unit==='C'?step/2:step,top=t?temp(hi):hi;
  for(let v=Math.ceil((t?temp(lo):lo)/st)*st;v<=top+1e-9;v+=st)s+=gridline(Y(t?fromTemp(v):v),w,+v.toFixed(2)+unit);
  return{X,Y,s:s+(labels?hours(X,H-7,w):'')}}
// A zoomed label at the right edge is moved in just far enough to be whole.
const hours=(X,y,w)=>{let s='';if(X.view)return zoomTicks(X).map(h=>{const t=tickLabel(h);return`<text x="${Math.min(X(h),w-t.length*3.25)}" y="${y}" text-anchor="middle">${t}</text>`}).join('');for(let h=0;h<=24;h+=hourStep(w))s+=`<text x="${X(h)}" y="${y}" text-anchor="${h===24?'end':h?'middle':'start'}">${hr(h)}</text>`;return s};
const path=(p,X,Y)=>{let s='',o=false;for(const[h,v]of p){if(v==null){o=false;continue}s+=(o?'L':'M')+X(h).toFixed(1)+' '+Y(v).toFixed(1);o=true}return s};
const put=(e,w,H,s)=>{e.setAttribute('viewBox',`0 0 ${w} ${H}`);e.style.height=H+'px';markup(e,s)};
const thr=(F,w)=>`<line x1="${M.l}" x2="${w-M.r}" y1="${F.Y(S.thr)}" y2="${F.Y(S.thr)}" stroke="var(--mut)" stroke-dasharray="5 4"/>`;
const ln=(p,F,c,x='')=>`<path d="${path(p,F.X,F.Y)}" fill="none" stroke="var(--${c})" stroke-width="2" stroke-linejoin="round" ${x}/>`;
// Names at the ends of the temperature lines, kept apart from each other. A day still in progress is named where its lines stop.
function ends(F,w,top,bottom){if(M.r<40)return'';const view=F.X.view,last=p=>view?lastShown(p,view):p.findLast(v=>v[1]!=null);
  const L=[['Top',last(top),'var(--hot)'],[`${+temp(S.thr).toFixed(1)}°`,[view?view[1]:24,S.thr],'var(--mut)'],['Bottom',last(bottom),'var(--cold)']].filter(v=>v[1]).map(([t,[h,v],c])=>({t,c,x:F.X(!view&&h>23?24:h)+6,y:F.Y(v)+4})).sort((a,b)=>a.y-b.y);
  for(let i=1;i<L.length;i++)L[i].y=Math.max(L[i].y,L[i-1].y+14);
  return L.map(o=>`<text x="${o.x}" y="${o.y}" style="fill:${o.c};font-weight:600">${o.t}</text>`).join('')}
const tip=$('tip'),show=(s,x,y)=>{tip.textContent=s;tip.hidden=false;const W=document.documentElement.clientWidth;tip.style.left=Math.max(6,Math.min(W-tip.offsetWidth-6,x+14))+'px';tip.style.top=Math.max(6,y+tip.offsetHeight+20>innerHeight?y-tip.offsetHeight-12:y+16)+'px'},hide=()=>{if(tip.hidden)return;tip.hidden=true;document.querySelectorAll('.x').forEach(e=>e.remove())};
// One reader for every time-of-day chart: pointer or arrow keys choose an hour, say() gives the text.
// A zoomed chart's reader stays in view. key may take a key press first, and start is where the reader was.
// col, for columns that are not equal parts of a day: where each is (x), which is at a place (at), and the first and last in view.
function hover(e,scale,H,n,say,key,start,col){const mt=M.t,mb=M.b; // this chart's own margins, for the pointer later
  if(!col){const x0=scale(0),x1=scale(24),v0=scale.view;col={x:i=>x0+(i+.5)/n*(x1-x0),at:x=>Math.floor((x-x0)/(x1-x0)*n),lo:v0?Math.ceil(v0[0]*n/24-.5):0,hi:v0?Math.floor(v0[1]*n/24-.5):n-1}}
  const keep=i=>Math.max(col.lo,Math.min(col.hi,i));
  let at=keep(start??(col.lo+col.hi+1)>>1);const go=(i,px,py)=>{if(e.busy)return;hide();at=keep(i);const h=(at+.5)*24/n,s=say(at,h);if(!s)return;const b=e.getBoundingClientRect(),x=col.x(at),c=document.createElementNS('http://www.w3.org/2000/svg','line');for(const[k,v]of Object.entries({class:'x',x1:x,x2:x,y1:mt,y2:H-mb,stroke:'var(--ink)','pointer-events':'none'}))c.setAttribute(k,v);e.append(c);show(s,px??b.left+x,py??b.top+40)};
  e.onpointermove=e.onpointerdown=v=>{go(col.at(v.clientX-e.getBoundingClientRect().left),v.clientX,v.clientY)};e.onpointerleave=v=>{if(v.pointerType!=='touch')hide()};e.onblur=hide;
  e.reader=()=>at;e.read=go;
  e.onkeydown=v=>{if(key?.(v,at,n))return;const d={ArrowLeft:-1,ArrowRight:1}[v.key];if(d){v.preventDefault();go(at+d)}if(v.key==='Escape')hide()}}
// The temperature scale, from all the selected dates whatever the window, worked out once for each Q.
const range=()=>Q.range||=(()=>{let lo=S.thr,hi=S.thr;for(const d of Q.list)for(let i=d.i0;i<=d.i1;i++){if(D.l[i]<lo)lo=D.l[i];if(D.u[i]<lo)lo=D.u[i];if(D.u[i]>hi)hi=D.u[i];if(D.l[i]>hi)hi=D.l[i]}return[Math.floor(lo/10)*10-6,Math.ceil(hi/10)*10]})();
const mixColor=c=>{const p=c==null?0:Math.max(0,Math.min(1,(c-S.thr+SPAN)/(2*SPAN)))*100;return p<50?`color-mix(in oklab,var(--hm) ${(p*2).toFixed(0)}%,var(--h0))`:`color-mix(in oklab,var(--h1) ${(p*2-100).toFixed(0)}%,var(--hm))`};
function heat(){const e=$('heat'),w=e.clientWidth,n=Q.list.length,view=Z.hours,fine=view&&view[1]-view[0]<=6+1e-9,nb=fine?144:n>90||w<520?24:48,rh=n>60?12:n>25?20:30,L=w<520?78:96,H=n*rh+26,X=xScale(w,view,'zclip-heat',L,4),[h0,h1]=view||[0,24];
  const cells=(Q.cells||={})[nb]||=Q.list.map(d=>{const s=Array(nb).fill(0),c=Array(nb).fill(0);for(let i=d.i0;i<=d.i1;i++){const b=(D.t[i]-d.k)/DAY*nb|0;s[b]+=D.u[i];c[b]++}return s.map((v,i)=>c[i]?v/c[i]:null)});
  // The tank's scale, so a color means the same temperature everywhere and on every date range.
  $('r0').textContent=`${Math.round(temp(S.thr-SPAN))}${deg()} or colder`;$('r1').textContent=`${Math.round(temp(S.thr+SPAN))}${deg()} or hotter`;
  let s='',body='';const cw=X(24/nb)-X(0),every=rh<15?Math.ceil(16/rh):1,first=Math.floor(h0*nb/24+1e-9),end=Math.ceil(h1*nb/24-1e-9);
  cells.forEach((r,y)=>{if(y%every===0)s+=`<text x="0" y="${y*rh+rh/2+4}">${nice(Q.list[y].k)}</text>`;for(let i=first;i<end;i++){const c=r[i];body+=`<rect x="${X(i*24/nb).toFixed(1)}" y="${y*rh}" width="${(cw-1).toFixed(1)}" height="${rh-2}" ${c==null?'fill="none" stroke="var(--line)"':`style="fill:${mixColor(c)}"`}/>`}});
  put(e,w,H,X.def+s+X.clip(body)+hours(X,H-7,w));e.style.cursor='pointer';e.plot={l:L,w:w-L-4,h:n*rh};
  // i is -1 over the dates, which a click opens too.
  const hit=v=>{const b=e.getBoundingClientRect(),y=Math.floor((v.clientY-b.top)/rh),x=v.clientX-b.left-L,i=x<0?-1:Math.floor((h0+x/(w-L-4)*(h1-h0))*nb/24);return y>=0&&y<n&&x<w-L-4?[y,i]:null};
  e.onpointermove=v=>{if(e.busy)return;const p=hit(v);if(!p||p[1]<0)return hide();const c=cells[p[0]][p[1]];show(`${c==null?'Not logged':f1(temp(c))+deg()+' average at top'}\n${nice(Q.list[p[0]].k)}, ${clock(p[1]*24/nb)}`,v.clientX,v.clientY)};e.onpointerleave=e.onblur=hide;e.onclick=v=>{const p=hit(v);if(p)open(Q.list[p[0]].k)};
  // No reader here: + and - zoom around the middle, and the arrows move a zoomed window by a quarter of its width.
  e.onkeydown=v=>{if(zoomKey(e,v,0,1,()=>(h0+h1)/2))return;const d={ArrowLeft:-1,ArrowRight:1}[v.key];if(d&&view&&!gest&&!(v.ctrlKey||v.metaKey||v.altKey)){v.preventDefault();rezoom(e,zoomTo(h0+d*(h1-h0)/4,h1+d*(h1-h0)/4))}if(v.key==='Escape')hide()}}
// Electricity on each calendar date, or in each week when the dates in view are too close together to tell apart.
function byDate(){M.t=24;M.r=10;M.b=26;const e=$('eld'),w=e.clientWidth,H=Math.round(Math.max(220,Math.min(320,w*.18))),
  first=Q.list[0].k,last=Q.list.at(-1).k,by=new Map(Q.list.map(d=>[d.k,d])),dom=DATES.dom(),view=DATES.get(),[from,to]=view||dom,x0=M.l,x1=w-M.r,weeks=(x1-x0)/(to-from)<4,X=xScale(w,view,'zclip-eld',M.l,M.r,dom),cols=[];
  for(let k=first;k<=last;k+=DAY){const monday=k-(dayOf(k)+6)%7*DAY,d=by.get(k);let c=cols.at(-1);
    if(!c||!weeks||c.monday!==monday)cols.push(c={k,monday,n:0,H:0,ph:0,pe:0});
    c.to=k;if(d){c.n++;for(const x of['H','ph','pe'])c[x]+=d[x]}}
  // Columns sit on a date axis, a week's over its own dates, so a date stays under the finger. The scale is from all of them.
  const n=cols.length,center=i=>(cols[i].k+cols[i].to)/DAY/2+.5,mid=i=>X(center(i)),place=i=>X(cols[i].to/DAY+1)-X(cols[i].k/DAY),mx=Math.max(1,...cols.map(c=>c.ph+c.pe)),
    seen=cols.map((c,i)=>i).filter(i=>mid(i)>=x0&&mid(i)<=x1),st=[.2,.5,1,2,5,10,20,50,100,200,500].find(v=>mx/v<=4)||1000,top=Math.ceil(mx/st)*st,y=v=>H-M.b-v/top*(H-M.t-M.b),part=c=>!weeks&&c.n&&c.H<23;
  let s=ground(w,M.t,H-M.t-M.b)+X.def+`<text x="0" y="12">kWh</text>`,body='',text='',named=-1e9;for(let i=0;i*st<=top+1e-9;i++)s+=gridline(y(i*st),w,+(i*st).toFixed(1));
  cols.forEach((c,i)=>{const p=place(i),bw=Math.max(1,Math.min(48,p-(p>10?3:1))),x=mid(i)-bw/2,y1=y(c.ph),y2=y(c.ph+c.pe),inside=mid(i)>=x0&&mid(i)<=x1;
    if(c.n){body+=`<g${part(c)?' opacity=".45"':''}><rect x="${x}" y="${y1}" width="${bw}" height="${y(0)-y1}" fill="var(--cold)"/>${c.pe>mx*.001?`<rect x="${x}" y="${y2}" width="${bw}" height="${Math.max(1,y1-y2-1)}" fill="url(#hatch)"/>`:''}</g>`;
      if(inside&&seen.length<=14&&p>=34)text+=`<text x="${mid(i)}" y="${y2-5}" text-anchor="middle" style="fill:var(--ink)">${f1(c.ph+c.pe)}</text>`}
    // Dates under the axis, every one that fits.
    if(inside&&mid(i)-named>=56-1e-6&&mid(i)+22<=w){named=mid(i);text+=`<text x="${mid(i)}" y="${H-7}" text-anchor="middle">${nice(c.k).slice(4)}</text>`}});
  const rate=x=>f1(Q.H?x/Q.H*24:0);
  $('eldn').textContent=`Per 24 hours logged: heat pump ${rate(Q.ph)} kWh, heating element ${rate(Q.pe)} kWh. ${weeks?'Each column is a week, starting on Monday.':'Select a column to open that day.'}`;
  markup($('eldk'),`<span><i class="box cold"></i>Heat pump, or standby</span><span><i class="box hatch"></i>Heating element</span>${cols.some(part)?'<span><i class="box cold part"></i>Partly logged date</span>':''}`);
  put(e,w,H,s+X.clip(body)+text);e.plot={l:x0,w:x1-x0,h:H-M.b};
  // The column holding a day number, for this drawing: a zoom can change weeks to days.
  const holds=d=>{const i=cols.findIndex(c=>d<c.to/DAY+1);return i<0?n-1:i},colAt=x=>holds(from+(x-x0)/(x1-x0)*(to-from));e.indexAt=holds;
  let at=null;
  hover(e,null,H,n,i=>{const c=cols[i];at=c;e.readDay=center(i);const name=weeks?`${nice(c.k)} to ${nice(c.to)}`:nice(c.k);
    return c.n?`${name}\nHeat pump ${f1(c.ph)} kWh\nHeating element ${f1(c.pe)} kWh\nTotal ${f1(c.ph+c.pe)} kWh\n${weeks?`${count(c.n,'date')} logged, `:''}${f1(c.H)} hours logged`:`${name}\nNot logged`},
    (v,i)=>zoomKey(e,v,i,n,center,d=>e.indexAt(d)),e.readDay==null?undefined:holds(e.readDay),{x:mid,at:colAt,lo:seen[0]??0,hi:seen.at(-1)??n-1});
  const pick=()=>{if(!weeks&&at?.n)open(at.k)},keys=e.onkeydown;
  e.onkeydown=v=>{if(v.key==='Enter'){v.preventDefault();hide();pick()}else keys(v)};
  e.onclick=v=>{const x=v.clientX-e.getBoundingClientRect().left;if(x>=x0&&x<=x1){at=cols[colAt(x)];pick()}};
  e.style.cursor=weeks?'':'pointer'}
// Temperatures and domestic hot water % as one stack, with the hour labels under the last of them.
// Each minute's value as [hour, value] points, with a break where more than 5 minutes are missing.
const byMinute=a=>{const o=[];let k=-1;a.forEach((v,i)=>{if(v==null)return;if(k>=0&&i-k>5)o.push([0,null]);o.push([(i+.5)/60,v]);k=i});return o};
function typChart(){M.t=36;M.r=narrow()?10:58;const pd=dhwOn();M.b=pd?8:26;
  PD=Q.typ.list.map(d=>d.k);
  const e=$('typ'),w=e.clientWidth,H=Math.round(Math.max(346,Math.min(560,w*.28)))-26+M.b,[lo,hi]=range(),F=frame(w,H,lo,hi,10,'°',!pd,Z.hours,'zclip-typ');
  PD=null;
  const U=byMinute(Q.u),L=byMinute(Q.l),total=pd?H+PH+12:H,bottom=pd?H+PH-12+M.b:H;put(e,w,total,F.s+(pd?vlines(F.X,M.t,H-M.b-M.t,w):'')+band(Q.v,F.X)+thr(F,w)+F.X.clip(ln(byMinute(Q.c),F,'hot','stroke-dasharray="2 4" stroke-opacity=".8"')+ln(L,F,'cold')+ln(U,F,'hot'))+ends(F,w,U,L)+(pd?pct(byMinute(Q.g),F,w,H)+hours(F.X,total-6,w):''));
  e.plot={l:M.l,w:w-M.l-M.r,h:bottom-M.b};
  hover(e,F.X,bottom,1440,m=>{const i=[m,m-1,m+1,m-2,m+2].find(k=>Q.u[k]!=null)??m,t=v=>f1(temp(v))+deg();return Q.u[i]==null?`Not logged\n${clock(m/60)}`:`${clock(m/60)}\nTop ${t(Q.u[i])}\nBottom ${t(Q.l[i])}${dhwOn()&&Q.g[i]!=null?`\nDomestic hot water (DHW) ${Math.round(Q.g[i])}%`:''}${airOn()&&Q.a[i]!=null?`\nAmbient air ${t(Q.a[i])}`:''}\nColdest top ${t(Q.c[i])}${D.nomode?'':`\nUsual mode: ${MODES[Q.v[i]??0][0]}`}`},hourKey(e),e.reader?.())}
// The ambient air chart below them. It has no row of its own: the one above When hot water is used serves both.
function airChart(){M.r=10;M.b=26;const a=$('airt');a.style.display=airOn()?'':'none';if(!airOn())return;
  M.t=26;const w=$('typ').clientWidth,X=xScale(w,Z.hours,'zclip-airt');put(a,w,PH+24,X.def+air(byMinute(Q.a),{X},w,0)+hours(X,PH+17,w));a.plot={l:M.l,w:w-M.l-M.r,h:PH};
  hover(a,X,PH+14,1440,m=>{const i=[m,m-1,m+1,m-2,m+2].find(k=>Q.a[k]!=null);return i==null?`Not logged\n${clock(m/60)}`:`${clock(m/60)}\nAmbient air ${f1(temp(Q.a[i]))}${deg()}`},hourKey(a),a.reader?.())}
function power(){M.t=14;const sum=S.pw==='kwh',e=$('kwh'),w=e.clientWidth,H=Math.round(Math.max(280,Math.min(440,w*.22))),T=Q.typ,n=T.list.length;
  // Average kW: energy in a 10-minute slot divided by the time logged in it. Total kWh: the energy itself, added up over the selected dates.
  const A=tenMin(sum,T),tot=A.map(a=>a?a[0]+a[1]:0),mx=Math.max(sum?.05:.5,...tot),st=[.01,.02,.05,.1,.2,.5,1,2,5,10,20,50].find(v=>mx/v<=6)||100,F=frame(w,H,0,mx*1.12,st,'',true,Z.hours,'zclip-kwh'),dp=v=>v.toFixed(mx<1?2:1),[h0,h1]=Z.hours||[0,24],x=h=>Z.hours?Math.max(M.l+16,Math.min(w-M.r-16,F.X(h))):F.X(h);let s=F.s+F.X.clip(bars(A,F,F.Y,mx));
  // Label only the highest bar of each separate peak, of those in view.
  const done=[];[...tot.keys()].filter(i=>(i+.5)/6>=h0&&(i+.5)/6<=h1).sort((p,q)=>tot[q]-tot[p]).forEach(i=>{if(done.length<3&&tot[i]>mx*.45&&done.every(k=>Math.abs(k-i)>12)){done.push(i);s+=`<text x="${x((i+.5)/6)}" y="${F.Y(tot[i])-5}" text-anchor="middle" style="fill:var(--ink)">${dp(tot[i])}</text>`}});
  $('pn').textContent=(sum?`Electricity used in each 10 minutes of the day, added up over ${T.kind!=='all'?groupDates():n===1?'the selected date':`the ${n} selected dates`}. All the bars together make ${f1(T.list.reduce((x,d)=>x+d.hp+d.el,0))} kWh.`:`Average power while logged, for each 10 minutes of the day${T.kind!=='all'?`, across ${groupDates()}`:n===1?'':`, across the ${n} selected dates`}.`)+' The heat pump and the heating element are both included.';
  document.querySelectorAll('#pw button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.p===(sum?'kwh':'kw')));
  put(e,w,H,s);e.plot={l:M.l,w:w-M.l-M.r,h:H-M.b};hover(e,F.X,H,144,i=>{if(!A[i])return`Not logged\n${clock(i/6)}`;const u=sum?'kWh':'kW',v=x=>x.toFixed(sum?3:2);return`${clock(i/6)}–${clock((i+1)/6)}\n${v(tot[i])} ${u} ${sum?'total':'average'}\nHeat pump alone ${v(A[i][0])}\nWhile heating element ran ${v(A[i][1])}`},hourKey(e),e.reader?.())}
// The dates in view under Typical day, in words.
const groupName=()=>Q.typ.kind==='we'?'weekend date':'weekday';
const groupDates=()=>{const n=Q.typ.list.length;return`the ${n===1?'one':n} ${groupName()}${n===1?'':'s'} selected`};
const span=ms=>{const m=Math.round(ms/6e4);return m<60?m+' min':`${m/60|0} h ${m%60} min`};
const dates=()=>[Date.parse(S.from+'T00:00Z'),Date.parse(S.to+'T00:00Z')+DAY];
const working='Still being worked out for this long range.';
function stopTable(){if(D.pending){$('wk').textContent=working;$('wb').innerHTML='';return}
  const[A,B]=dates(),x=D.stops.filter(o=>o.t>=A&&o.t<B),n={};for(const o of x)n[o.why]=(n[o.why]||0)+1;const v=y=>y===y?f1(temp(y)):'–';
  $('wk').textContent=x.length?Object.entries(n).sort((p,q)=>q[1]-p[1]).map(([w,k])=>`${w}: ${k}`).join('. ')+(x.length>15?'. The latest 15 are listed.':'.'):'The heat pump did not stop in the selected dates.';
  $('wb').innerHTML=x.slice(-15).reverse().map(o=>`<tr><td><button data-k="${Math.floor(o.t/DAY)*DAY}">${nice(o.t)}</button></td><td>${clock(o.t%DAY/36e5)}</td><td class="l">${esc(o.why)}</td><td>${o.ran==null?'Not known':span(o.ran)}</td><td>${v(o.u)}</td><td>${v(o.l)}</td><td>${v(o.set)}</td><td>${v(o.am)}</td></tr>`).join('')}
/* ---------- heat pump performance ---------- */
// Two charts of the same ten-minute steps against ambient air, each with its own range of bottom temperatures.
const HPC=[{key:'rise',show:v=>delta(v),title:()=>`Rise per 10 min, ${deg()}`,places:1,say:(v,up)=>`${v}${deg()} ${up?'more':'less'} warming per 10 min`},
  {key:'kw',show:v=>v,title:()=>'Power draw, kW',places:2,say:(v,up)=>`${v} kW ${up?'more':'less'} power draw`}];
const hpAt=[0,0]; // the range each slider is on, kept while the page is open
let HP=null;      // the steps in the selected dates and their ranges
function hpSection(){let why='';HP=null;
  if(D.pending)why=working;
  else{const[A,B]=dates(),steps=D.heat.filter(o=>o.t>=A&&o.t<B);
    if(Q.a1<Q.a0)why='These readings have no ambient air temperature, so there is nothing to compare with.';
    else if(!steps.length)why='No such 10 minutes in the selected dates.';
    else HP={steps,ranges:heatRanges(steps),air:steps.reduce(([a,b],s)=>[Math.min(a,s.air),Math.max(b,s.air)],[Infinity,-Infinity])}}
  $('hpe').textContent=why;$('hpe').hidden=!why;$('hpc').hidden=!HP;if(HP)HPC.forEach((c,i)=>hpDraw(i))}
const hpWords=k=>{const{lo,hi,bounds}=HP.ranges,n=v=>temp(v).toFixed(delta(hi-lo)<5?1:0);return`${k?`Range ${k} of 5`:'All'}, ${n(k?bounds[k-1]:lo)}–${n(k?bounds[k]:hi)}${deg()}`};
// Round gridlines around lo to hi, in at most n steps.
function roundAxis(lo,hi,n){if(!(hi-lo>1e-6)){lo-=.1;hi+=.1}const st=[.01,.02,.05,.1,.2,.5,1,2,5,10,20,50].find(v=>Math.ceil(hi/v-1e-6)-Math.floor(lo/v+1e-6)<=n)||100,a=Math.floor(lo/st+1e-6),b=Math.ceil(hi/st-1e-6);
  return{lo:a*st,hi:b*st,at:Array.from({length:b-a+1},(_,i)=>+((a+i)*st).toFixed(2))}}
function hpDraw(i){const c=HPC[i],k=hpAt[i],{steps,ranges}=HP,e=$('hps'+i),words=hpWords(k);$('hpv'+i).textContent=words;$('hpr'+i).setAttribute('aria-valuetext',words);
  const w=e.clientWidth,H=Math.round(Math.max(270,Math.min(380,w*.55))),keep=[M.l,M.r];M.l=44;M.r=16;const top=30,bot=46,
    // The axes hold every step of the selected dates, so the ranges compare fairly.
    ext=f=>steps.reduce(([a,b],s)=>{const v=f(s);return[Math.min(a,v),Math.max(b,v)]},[Infinity,-Infinity]),
    xa=airAxis(w),ya=roundAxis(...ext(s=>c.show(s[c.key])),5),view=AIRS.get(e),[va,vb]=view?view.map(temp):[xa.lo,xa.hi],
    across=view?roundAxis(va,vb,w<420?5:8).at.filter(v=>v>=va-1e-6&&v<=vb+1e-6):xa.at,clip=d=>view?`<g clip-path="url(#hpclip${i})">${d}</g>`:d,
    X=v=>M.l+(v-va)/(vb-va)*(w-M.l-M.r),Y=v=>H-bot-(v-ya.lo)/(ya.hi-ya.lo)*(H-top-bot),px=s=>X(temp(s.air)),py=s=>Y(c.show(s[c.key]));
  let s=ground(w,top,H-top-bot)+`<text x="0" y="14" style="fill:var(--ink)">${c.title()}</text>`;
  for(const v of ya.at)s+=gridline(Y(v),w,v);
  if(!i&&ya.lo<0)s+=`<line x1="${M.l}" x2="${w-M.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--edge)" stroke-width="1.5"/>`;
  for(const v of across)s+=`<line x1="${X(v)}" x2="${X(v)}" y1="${top}" y2="${H-bot}" stroke="var(--line)"/><text x="${view?Math.min(X(v),w-(String(v).length+1)*3.5):X(v)}" y="${H-bot+18}" text-anchor="middle">${v}°</text>`;
  s+=`<text x="${(M.l+w-M.r)/2}" y="${H-6}" text-anchor="middle" style="fill:var(--ink)">Ambient air temperature, ${deg()}</text>`;
  const dots=[];let faint='',full='';
  for(const o of steps){const x=px(o),y=py(o),d=`M${x.toFixed(1)} ${y.toFixed(1)}h0`;if(inRange(o,k,ranges)){full+=d;dots.push({o,x,y})}else faint+=d}
  const dot=(d,color,width,op)=>d?`<path d="${d}" fill="none" stroke="var(--${color})" stroke-width="${width}" stroke-linecap="round" stroke-opacity="${op}"/>`:'';
  const box=`<clipPath id="hpclip${i}"><rect x="${M.l}" y="${top}" width="${Math.max(0,w-M.l-M.r)}" height="${H-top-bot}"/></clipPath>`;
  s+=box+clip(dot(faint,'mut',5,.18)+dot(full,'cold',6,.6));
  const pts=dots.map(p=>p.o),T=trendOf(pts,c.key),n=pts.length,days=new Set(pts.map(o=>iso(o.t))).size;
  if(T){const[a,b]=pts.reduce(([a,b],o)=>[Math.min(a,o.air),Math.max(b,o.air)],[Infinity,-Infinity]);
    s+=`<line clip-path="url(#hpclip${i})" x1="${X(temp(a))}" y1="${Y(c.show(T.at(a)))}" x2="${X(temp(b))}" y2="${Y(c.show(T.at(b)))}" stroke="var(--ink)" stroke-width="2.5"/>`}
  let text=n?`${count(n,'dot')} on ${count(days,'date')}`:'No dots in this range.';
  if(T){const v=c.show(T.slope*fromDelta(10)),size=Math.abs(v).toFixed(c.places);text+=`. Warmer air by 10${deg()} ${+size?`went with ${c.say(size,v>0)}`:'made no clear difference'}.`}
  else if(n)text+=n<20||days<3?': too few for a trend.':'. The air temperature varied too little for a trend.';
  $('hpt'+i).textContent=text;put(e,w,H,s);e.setAttribute('aria-label',`${c.title()} against ambient air temperature. ${words}. ${text}`);
  e.plot={l:M.l,w:w-M.l-M.r,y:top,h:H-top-bot};const left=M.l-.5,right=w-M.r+.5,inside=p=>!view||(p.x>=left&&p.x<=right);[M.l,M.r]=keep;
  // The nearest dot of the chosen range, by pointer; the arrow keys step through them from cold air to warm.
  dots.sort((p,q)=>p.o.air-q.o.air||p.o.t-q.o.t);
  // The dot being read is remembered by its time, not its place in the list, across redraws.
  const now_=()=>dots.findIndex(p=>p.o.t===e.dot);
  const read=(j,cx,cy)=>{if(e.busy)return;hide();const p=dots[j];if(!p)return;const o=p.o;e.dot=o.t;const b=e.getBoundingClientRect(),ring=document.createElementNS('http://www.w3.org/2000/svg','circle');
    for(const[a,v]of Object.entries({class:'x',cx:p.x,cy:p.y,r:6,fill:'none',stroke:'var(--ink)','stroke-width':2,'pointer-events':'none'}))ring.setAttribute(a,v);e.append(ring);
    show(`${nice(o.t)}, ${clock(o.t%DAY/36e5)}\nBottom at the start ${f1(temp(o.low))}${deg()}\nRise ${f1(delta(o.rise))}${deg()} in 10 min\n${o.kw.toFixed(2)} kW\nAmbient air ${f1(temp(o.air))}${deg()}`,cx??b.left+p.x,cy??b.top+p.y)};
  // A tap also reads on click: the chart that had the focus hides the tip as it loses it, after pointerdown.
  e.onpointermove=e.onpointerdown=e.onclick=v=>{const b=e.getBoundingClientRect(),x=v.clientX-b.left,y=v.clientY-b.top;let best=-1,near2=24*24;dots.forEach((p,j)=>{const d=(p.x-x)**2+(p.y-y)**2;if(d<=near2&&inside(p)){near2=d;best=j}});if(best<0)return hide();read(best,v.clientX,v.clientY)};e.read=read;
  e.onpointerleave=v=>{if(v.pointerType!=='touch')hide()};e.onblur=hide;
  e.onkeydown=v=>{const at=now_(),mid=fromTemp((va+vb)/2);if(zoomKey(e,v,0,1,()=>tip.hidden||at<0?mid:dots[at].o.air,()=>at))return;
    const d={ArrowLeft:-1,ArrowRight:1}[v.key];if(v.key==='Escape')hide();if(!d||!dots.length)return;v.preventDefault();
    // With none read yet, start at the edge of the window; past it, the window follows.
    let j=at<0?(d>0?dots.findIndex(inside):dots.findLastIndex(inside)):Math.max(0,Math.min(dots.length-1,at+d));if(j<0)j=d>0?0:dots.length-1;
    if(view&&!inside(dots[j])&&!gest){rezoom(e,panTo(view,dots[j].o.air,AIRS.dom(e),2));e.read(j)}else read(j)}}
// The air axis holds every step of the selected dates.
const airAxis=w=>roundAxis(temp(HP.air[0]),temp(HP.air[1]),w<420?5:8);
// A finger that starts on a slider and then scrolls the page has already moved it, so pointercancel puts it back.
HPC.forEach((c,i)=>{const r=$('hpr'+i),set=v=>{hpAt[i]=v;hide();if(HP)hpDraw(i)};let was=0;
  r.oninput=()=>set(+r.value);r.onpointerdown=()=>{was=hpAt[i]};r.onpointercancel=()=>{r.value=was;set(was)}});
// Bar width and gap for 144 ten-minute slots.
const slots=F=>{const b=F.X(1/6)-F.X(0);return[b,b>4?1:b>2?.5:0]};
const biggest=u=>[...u].sort((p,q)=>q.F-p.F).slice(0,25).sort((p,q)=>p.t0-q.t0);
const lasted=o=>Math.round((o.t1-o.t0)/6e4);
// The gallons of a use that counts, for the hover text.
const galText=o=>{const g=isUse(o)?gallons(o):null;return g==null?'':`, about ${Math.round(g)} gal`};
// The note under each table of uses.
function useNote(id,on){const e=$(id),t='Gallons and flow are estimates of the hot water leaving the tank, not the flow at the tap, where cold water is mixed in.'+(tankSize()==null?' Enter your tank size in Settings to see them.':'');e.hidden=!on;if(e.textContent!==t)e.textContent=t}
// more: cells that go before Certainty.
const useRow=(o,more='')=>{const g=gallons(o),q=flowOf(o);return`<tr><td><button data-k="${Math.floor(o.t0/DAY)*DAY}">${nice(o.t0)}</button></td><td>${clock(o.t0%DAY/36e5)}</td><td>${clock(o.t1%DAY/36e5)}</td><td>${lasted(o)}</td><td>${sizeOf(o)}</td><td>${Math.round(delta(o.F))}</td><td>${o.d0===o.d0&&o.d1===o.d1?`${Math.round(o.d0-o.d1)} (${Math.round(o.d0)} to ${Math.round(o.d1)})`:'–'}</td><td>${g==null?'–':Math.round(g)}</td><td>${q==null?'–':f1(q)}</td>${more}<td>${sure[o.kind]}</td></tr>`};
const found=u=>`${u.length} found. Oldest first.${u.length>25?` Showing the 25 largest of ${u.length}.`:''}`;
// The selected dates' uses, all of them and those that count, and the latter on the days of the week in view.
function usesShown(){const[A,B]=dates(),x=D.uses.filter(o=>o.t0>=A&&o.t0<B),u=x.filter(isUse);return{x,u,inView:u.filter(o=>Q.typ.days.includes(dayOf(o.t0)))}}
function useChart(){M.t=10;const{inView}=usesShown(),hh=Q.typ.hh,a=Array(144).fill(0),c=Array(144).fill(0);
  // Each 10-minute slot is divided by the time logged in it, so gaps in the log do not hide use. A long use is spread over the slots it covers.
  for(const o of inView)for(const[t,F]of o.p){const g=(t%DAY)/6e5|0;(o.kind==='use'?a:c)[g]+=F/Math.max(1/12,hh[g])}const T=[...a,...c].reduce((p,q)=>p+q,0)||1,pa=a.map(v=>v/T*100),pc=c.map(v=>v/T*100),mx=Math.max(1,...pa.map((v,i)=>v+pc[i]));
  const e=$('use'),w=e.clientWidth,H=Math.round(Math.max(180,Math.min(260,w*.14))),F=frame(w,H,0,mx*1.12,mx>20?10:mx>8?5:mx>3?2:1,'%',true,Z.hours,'zclip-use'),[bw,gap]=slots(F);let s='';
  for(let i=0;i<144;i++){const X=F.X(i/6)+gap/2,W=bw-gap,y1=F.Y(pa[i]),y2=F.Y(pa[i]+pc[i]);if(pa[i])s+=`<rect x="${X}" y="${y1}" width="${W}" height="${F.Y(0)-y1}" fill="var(--cold)"/>`;if(pc[i])s+=`<rect x="${X}" y="${y2}" width="${W}" height="${Math.max(1,y1-y2-(pa[i]?1:0))}" fill="var(--mut)"/>`}
  put(e,w,H,F.s+F.X.clip(s));e.plot={l:M.l,w:w-M.l-M.r,h:H-M.b};hover(e,F.X,H,144,i=>hh[i]<.01?`Not logged\n${clock(i/6)}`:`${clock(i/6)}–${clock((i+1)/6)}\n${f1(pa[i]+pc[i])}% of estimated use\n${inView.filter(o=>o.p.some(([t])=>((t%DAY)/6e5|0)===i)).length} found at this time`,hourKey(e),e.reader?.())}
function useByHour(){useChart();const{x,u,inView}=usesShown(),T_=Q.typ;
  const kn=k=>x.filter(o=>o.kind===k).length,out=[[kn('pump'),'recirculation pump starts'],[kn('timer'),'drops that repeat at the same time most days'],[S.only?kn('maybe'):0,'less certain drops']].filter(v=>v[0]).map(v=>v.join(' '));
  $('un').textContent=D.pending?working:`The heater does not measure flow, and small uses such as hand washing are missed. ${u.length} uses found in the selected dates.${T_.kind==='all'?'':` The chart of when hot water is used shows only the ${inView.length} that started on a ${T_.kind==='we'?'weekend day':'weekday'}.`}${out.length?` Left out: ${out.join(', ')}.`:''} You can tune this under Settings.`;
  useTable()}
// The table under History's charts, apart from them so a new tank size or calibration redraws just this.
function useTable(){const[A,B]=dates(),u=D.uses.filter(o=>o.t0>=A&&o.t0<B&&isUse(o));
  $('uo').textContent=D.pending?working:!u.length?'None found in the selected dates.':found(u);
  $('ub').innerHTML=biggest(u).map(o=>useRow(o)).join('');useNote('ug',u.length>0&&!D.pending)}
// Marks on a day chart: a tinted column with L, M or S for use, P for a pump start, T for a drop that repeats daily.
const marks=(us,k,X,H)=>{let s='',last=-99;const[from,to]=shown(X),z=!!X.view;for(const o of us){if(o.kind==='maybe'&&S.only)continue;let a=Math.max(from,X(Math.max(0,(o.t0-k)/36e5)));const b=Math.min(to,X(Math.min(24,(o.t1-k)/36e5)));if(z&&b<=a)continue;const w=Math.max(4,b-a);if(z)a=Math.min(a,to-w);const x=z?Math.max(from+5,Math.min(to-5,a+w/2)):a+w/2,tm=o.kind==='timer'||o.kind==='pump',c=tm?'var(--mut)':'var(--cold)';
    s+=`<rect x="${a}" y="${M.t}" width="${w}" height="${H-M.b-M.t}" fill="${c}" fill-opacity="${tm?.08:o.kind==='use'?.2:.11}"/><rect x="${a}" y="${M.t}" width="${w}" height="4" fill="${c}"/>`;if(x-last>11){s+=`<text x="${x}" y="${M.t+17}" text-anchor="middle" style="fill:var(--ink);font-weight:600">${o.kind==='pump'?'P':tm?'T':sizeOf(o)[0]}</text>`;last=x}}return s};
// Room under each day's plot for three labeled rows: hot water use, heating element, heat pump. A narrow screen gives
// the first two labels two lines each.
const lane=()=>narrow()?77:52;
const dayH=w=>Math.round(Math.max(276,Math.min(460,w*.26)));
// A day chart's heights: the temperatures with their rows, then with n panels under them and the hour labels.
const mainH=(w,plan)=>dayH(w)-26+lane()+(plan?28:0),totalH=(H,n)=>H+(n?n*PH+12:18);
const tall=()=>totalH(mainH($('days').clientWidth,SC&&!D.nomode),dhwOn()+airOn());
// Draws one day from full readings. X is D itself, or for long ranges that day read on its own.
// view: the hours to show, or null. power adds a panel of that day's electricity, from Q, whose selection must be that date.
function oneDay(e,d,R,X=D,view=null,power=false){const plan=SC&&!D.nomode?SC.day[new Date(d.k).getUTCDay()]:null,srv=!!plan&&SC.src==='srv';M.t=plan?64:36;M.b=lane();M.r=narrow()?power?32:10:58;PD=[d.k];const left=M.l;M.l=Math.max(left,narrow()?66:100); // room for the row names
  const w=e.clientWidth,H=mainH(w,plan),F=frame(w,H,R[0]-2,R[1],R[1]-R[0]>50?20:10,'°',false,view,'zclip-'+e.id),N=720,b=Array.from({length:N},()=>null);
  for(let i=d.i0;i<=d.i1;i++){const k=(X.t[i]-d.k)/DAY*N|0,o=b[k]||(b[k]={u:0,l:0,g:0,a:0,n:0,w:0,f:0,s:0});o.u+=X.u[i];o.l+=X.l[i];o.g+=X.pc[i];o.a+=X.am[i];o.w+=X.w[i];o.n++;o.f|=X.f[i];if(X.f[i]&4)o.s++;o.m=X.m[i]}
  const mo=b.map((o,i)=>(o||b[i-1]||b[i+1])?.m??null);
  // The running total: what was used up to each reading, and up to the end of each 2-minute step for the hover text.
  const run=[],soFar=Array(N);if(power){let kwh=0;for(let i=d.i0;i<=d.i1;i++){const h=(X.t[i]-d.k)/36e5,dt=heldFor(X.t,i);run.push([h,kwh]);kwh+=X.w[i]*dt/1000;soFar[h*30|0]=kwh;if(i===d.i1)run.push([Math.min(24,h+dt),kwh])}
    for(let i=1;i<N;i++)soFar[i]??=soFar[i-1]}
  const line=g=>{const p=[];let last=-9;b.forEach((o,i)=>{if(!o)return;if(i-last>3)p.push([0,null]);const v=o[g]/o.n;p.push([(i+.5)/30,v===v?v:null]);last=i});return p};
  const strip=(bit,c,y)=>{let s='',a=-1;for(let i=0;i<=N;i++){const on=i<N&&b[i]&&b[i].f&bit;if(on&&a<0)a=i;if(!on&&a>=0){s+=`<rect x="${F.X(a/30)}" y="${y}" width="${Math.max(1.5,F.X(i/30)-F.X(a/30))}" height="9" fill="${c}"/>`;a=-1}}return s};
  const stops=D.stops.filter(q=>q.t>=d.k&&q.t<d.k+DAY);
  const us=D.uses.filter(o=>o.t1>d.k&&o.t0<d.k+DAY);
  const diff=plan?differs(mo,plan):[],off=diff.reduce((a,[x,y])=>a+(y-x)/30,0),nt=e.previousElementSibling,long_=off<1?Math.round(off*60)+' min':f1(off)+' h';
  nt.textContent=nt.dataset.t+(!plan?'':srv?off?` Off schedule for ${long_}.`:' Followed the schedule.':off?` Different from usual for ${long_}.`:' Ran as usual.');
  // The rows, from the bottom of the plot.
  const two=narrow(),y0=H-M.b,row=two?[9,39,62]:[9,23,37],name=(y,n)=>`<text x="${M.l-7}" y="${y0+y}" text-anchor="end">${n}</text>`,split=(i,a,b)=>name(row[i]+2,`${a}<tspan x="${M.l-7}" dy="13">${b}</tspan>`);
  const names=(two?split(0,'Hot Water','Use')+split(1,'Heating','Element'):name(row[0]+9,'Hot Water Use')+name(row[1]+9,'Heating Element'))+name(row[2]+9,'Heat pump');
  // Each 2-minute step is as dark as the share of its readings with hot water in use.
  const use=b.map((o,i)=>o&&o.s?`<rect x="${F.X(i/30).toFixed(1)}" y="${y0+row[0]}" width="${(F.X(1/30)-F.X(0)+.3).toFixed(1)}" height="9" fill="var(--ink)" fill-opacity="${(.12+.88*(o.s/o.n)**2).toFixed(2)}"/>`:'').join('');
  const L=line('l'),U=line('u'),A=power?tenMin(false):null,dhw=dhwOn(),airy=airOn(); // the hover text is read later, when the globals may be another view's
  const panels=[dhw&&(y=>pct(line('g'),F,w,y)),A&&(y=>elec(A,run,F,w,y)),airy&&(y=>air(line('a'),F,w,y))].filter(Boolean),total=totalH(H,panels.length);
  const clip=F.X.clip;
  put(e,w,total,F.s+vlines(F.X,M.t,H-6-M.t,w)+(plan?band(mo,F.X,4,'Ran')+band(plan,F.X,27,srv?'Plan':'Usual')+clip(diff.map(([a,b])=>`<rect x="${F.X(a/30)}" y="50" width="${F.X(b/30)-F.X(a/30)}" height="5" fill="var(--hot)"/>`).join('')):band(mo,F.X))+clip(S.use?marks(us,d.k,F.X,H):'')+thr(F,w)+clip(use+strip(1,'var(--cold)',y0+row[2])+strip(2,'url(#hatch)',y0+row[1]))+names+clip(ln(L,F,'cold')+ln(U,F,'hot'))+ends(F,w,U,L)+panels.map((f,i)=>f(H+i*PH)).join('')+hours(F.X,total-6,w));
  e.plot={l:M.l,w:w-M.l-M.r,h:total-24};e.view=String(view);
  PD=null;
  hover(e,F.X,total-24+M.b,N,(i,h)=>{const o=b[i]||b[i-1]||b[i+1],t=v=>f1(temp(v))+deg(),z=S.use&&us.find(q=>(isUse(q)||q.kind!=='maybe')&&d.k+h*36e5>=q.t0-12e4&&d.k+h*36e5<=q.t1+12e4),zt=z?(z.kind==='timer'?'Repeats daily, likely automatic':z.kind==='pump'?'Recirculation pump start':`${sizeOf(z)} use, ${sure[z.kind].toLowerCase()}`)+` (${Math.round(delta(z.F))}${deg()} drop${z.pump&&z.kind!=='pump'?' beyond the recirculation pump start':''}${galText(z)})\n`:'';if(!o)return`Not logged\n${clock(h)}`;
    const on=o.f&2?'heating element on':o.f&1?'heat pump on':'',k=A&&A[h*6|0],electricity=(k?`${(k[0]+k[1]).toFixed(2)} kW average over 10 min\nHeat pump alone ${k[0].toFixed(2)} kW\nWhile heating element ran ${k[1].toFixed(2)} kW${on&&`\n${on[0].toUpperCase()+on.slice(1)}`}`:`${Math.round(o.w/o.n)} W${on&&', '+on}`)+(soFar[i]!=null?`\nTotal so far ${f1(soFar[i])} kWh`:'');
    return`${zt}${clock(h)}\nTop ${t(o.u/o.n)}\nBottom ${t(o.l/o.n)}${dhw&&o.g===o.g?`\nDomestic hot water (DHW) ${Math.round(o.g/o.n)}%`:''}${airy&&o.a===o.a?`\nAmbient air ${t(o.a/o.n)}`:''}${stops.filter(q=>Math.abs(q.t-d.k-h*36e5)<3e5).map(q=>`\nHeat pump stopped. ${q.why}`).join('')}\n${electricity}${o.s?`\nHot water in use${o.s<o.n?' (on and off)':''}`:''}${X.nomode?'':`\nMode: ${MODES[o.m][0]}${plan&&o.m!==plan[i]?`\n${srv?'Scheduled':'Usually'}: ${MODES[plan[i]][0]}`:''}`}`},e.zoomer?hourKey(e):null,e.zoomer?e.reader?.():undefined);M.b=26;M.r=10;M.l=left}
let io=null,by=new Map(),RG=null;
// brief: only what the figures shown beside the chart do not already say.
const about=(d,brief)=>{const s=D.stops.filter(o=>o.t>=d.k&&o.t<d.k+DAY);return`${f1(d.H)} h logged.${brief?'':` Lowest top ${f1(temp(d.min))}${deg()} at ${clock((d.mt-d.k)/36e5)}. ${f1(d.hp+d.el)} kWh, ${f1(d.el)} with the heating element.`}${s.map((o,i)=>`${i?';':' Heat pump stopped'} ${clock(o.t%DAY/36e5)} (${o.why.replace(/^./,c=>c.toLowerCase())})`).join('')}${s.length?'.':''}`};
// One day of a long range, read in full when it scrolls into view.
async function fullDay(e,d){const me=turn,x=iso(d.k);let X=got.get(x);if(!X&&(X=fullCache.get(x))){fullCache.delete(x);fullCache.set(x,X)}
  try{X||=await fullRead(x)}catch{by.set(e,d);io?.observe(e);return}
  if(me!==turn||!e.isConnected||!X)return;oneDay(e,{k:d.k,i0:0,i1:X.t.length-1},RG,X,Z.hours)}
// The 12 days used last are kept, and a day already on its way is not asked for again.
const fullCache=new Map(),fetching=new Map();
function fullRead(x){let p=fetching.get(x);if(p)return p;
  p=loadDay(x).then(X=>{if(fetching.get(x)===p){fullCache.set(x,X);if(fullCache.size>12)fullCache.delete(fullCache.keys().next().value)}return X}).finally(()=>{if(fetching.get(x)===p)fetching.delete(x)});
  fetching.set(x,p);return p}
const forget=x=>{fullCache.delete(x);fetching.delete(x)};
function drawDay(e,d){D.coarse?fullDay(e,d):oneDay(e,d,RG,D,Z.hours)}
function byDay(){const L=[...Q.list].reverse(); // newest first
  const box=$('days');RG=range();
  if(auto&&[...box.children].map(e=>e.id).join()===L.map(d=>'d-'+iso(d.k)).join()){L.forEach((d,i)=>{const[,,p,v]=box.children[i].children,was=p.dataset.t;p.dataset.t=about(d);by.set(v,d);if(!v.childElementCount){p.textContent=p.dataset.t;v.style.height=tall()+'px'}else if(!D.coarse||was!==p.dataset.t||v.view!==String(Z.hours))drawDay(v,d)});rows();return}
  io?.disconnect();by=new Map();
  box.innerHTML=L.map(d=>`<article id="d-${iso(d.k)}"><h3>${nice(d.k)}</h3><p data-t="${esc(about(d))}">${esc(about(d))}</p><svg id="v-${iso(d.k)}" tabindex="0" role="img" aria-label="Tank temperatures on ${nice(d.k)}"></svg></article>`).join('');
  io=new IntersectionObserver(es=>es.forEach(x=>{if(x.isIntersecting){io.unobserve(x.target);drawDay(x.target,by.get(x.target))}}),{rootMargin:'500px'});
  box.querySelectorAll('svg').forEach((s,i)=>{zrow(s,BYDAY,s.previousElementSibling);s.style.height=tall()+'px';by.set(s,L[i]);io.observe(s)});rows()}
const open=k=>{S.view='day';render();$('d-'+iso(k))?.scrollIntoView({block:'start'})};

/* ---------- the tank ---------- */
// The heater has two temperature sensors. Their heights, as a share of the tank from the bottom, are the
// starting values in nwp500-python's tank model (sim/params.py: upper_probe_height, lower_probe_height).
const LOW=.2,UP=.85;
let NX=null; // the readings the tank is drawn from
const tempAt=(h,u,l)=>h<=LOW?l:h>=UP?u:l+(u-l)*(h-LOW)/(UP-LOW);
// Canvas needs real colors, and a mix in OKLab so it matches the CSS keys.
let PAL=null;
function palette(){const e=document.createElement('i'),c=document.createElement('canvas').getContext('2d',{willReadFrequently:true});document.body.append(e);
  const get=v=>{e.style.color=`var(--${v})`;c.fillStyle=getComputedStyle(e).color;c.fillRect(0,0,1,1);return[...c.getImageData(0,0,1,1).data].slice(0,3)};
  PAL=Object.fromEntries(['cold','hm','hot','ink'].map(k=>[k,get(k)]));e.remove();
  const lin=x=>(x/=255)<=.04045?x/12.92:((x+.055)/1.055)**2.4,srgb=x=>Math.round(255*Math.max(0,Math.min(1,x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055)));
  const lab=([r,g,b])=>{r=lin(r);g=lin(g);b=lin(b);const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b),m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b),s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);return[.2104542553*l+.793617785*m-.0040720468*s,1.9779984951*l-2.428592205*m+.4505937099*s,.0259040371*l+.7827717662*m-.808675766*s]};
  const rgb=([L,A,B])=>{const l=(L+.3963377774*A+.2158037573*B)**3,m=(L-.1055613458*A-.0638541728*B)**3,s=(L-.0894841775*A-1.291485548*B)**3;return[srgb(4.0767416621*l-3.3077115913*m+.2309699292*s),srgb(-1.2684380046*l+2.6097574011*m-.3413193965*s),srgb(-.0041960863*l-.7034186147*m+1.707614701*s)]};
  const C=lab(PAL.cold),N=lab(PAL.hm),H=lab(PAL.hot);
  PAL.ramp=Array.from({length:257},(_,i)=>{const p=i/128,[a,b,q]=p<1?[C,N,p]:[N,H,p-1];return rgb(a.map((v,k)=>v+(b[k]-v)*q))})}
const SPAN=20; // °F either side of the low line at which the colors are fully cold or hot
const colorOf=t=>PAL.ramp[Math.max(0,Math.min(256,Math.round((t-S.thr+SPAN)/(2*SPAN)*256)))];
const css=c=>`rgb(${c.join()})`;
function sized(c,w,h){const r=devicePixelRatio||1,W=Math.round(w*r),H=Math.round(h*r);c.style.width=w+'px';c.style.height=h+'px';if(c.width!==W||c.height!==H){c.width=W;c.height=H}const g=c.getContext('2d');g.setTransform(r,0,0,r,0,0);g.clearRect(0,0,w,h);return[g,r]}
// One column of the tank's colors, for a top and bottom reading in °F.
function fill(rows,u,l){const c=document.createElement('canvas');c.width=1;c.height=rows;const g=c.getContext('2d'),im=g.createImageData(1,rows),p=im.data;
  for(let y=0;y<rows;y++){p.set(colorOf(tempAt(1-(y+.5)/rows,u,l)),y*4);p[y*4+3]=255}g.putImageData(im,0,0);return c}
const at24=(t,x)=>{let a=0,b=t.length;while(a<b){const m=(a+b)>>1;t[m]<x?a=m+1:b=m}return a};
// The tank's size and place in its canvas, in CSS pixels. The labels beside it are placed from the same figures.
const TANK={x:8,top:6,w:96,h:250,lead:18},tankY=f=>TANK.top+TANK.h*(1-f);
function drawTank(){if(!NX)return;const c=$('tank'),X=NX,i=X.t.length-1,u=X.u[i],l=X.l[i],{x:x0,top,w:tw,h,lead}=TANK,W=x0+tw+lead,H=top+h+10,rad=26;
  const[g,r]=sized(c,W,H),shell=()=>{g.beginPath();g.roundRect(x0,top,tw,h,rad)};
  g.save();shell();g.clip();g.imageSmoothingEnabled=false;g.drawImage(fill(Math.round(h*r),u,l),x0,top,tw,h);
  // Where the water is at the low-hot-water temperature. With the sensors closer than 3°F, any height would be a guess.
  const line=(u-S.thr)*(l-S.thr)<0&&Math.abs(u-l)>=3;g.strokeStyle=css(PAL.ink);
  if(line){const y=top+h*(1-(LOW+(S.thr-l)/(u-l)*(UP-LOW)));g.lineWidth=1.5;g.beginPath();g.moveTo(x0,y);g.lineTo(x0+tw,y);g.stroke()}
  g.restore();$('lkw').hidden=!line;g.strokeStyle=css(PAL.ink);g.lineWidth=3;shell();g.stroke();
  // Sensors on the right wall, each with a leader to its label.
  g.fillStyle=css(PAL.ink);for(const f of[UP,LOW]){const y=tankY(f);g.lineWidth=2;g.beginPath();g.moveTo(x0+tw-12,y);g.lineTo(W,y);g.stroke();g.beginPath();g.arc(x0+tw-14,y,3,0,7);g.fill()}
  // Hot water out at the top, cold water in at the lower left, and feet.
  g.lineWidth=5;g.beginPath();g.moveTo(x0+tw*.68,top);g.lineTo(x0+tw*.68,top-6);g.moveTo(x0,top+h-rad*.7);g.lineTo(x0-7,top+h-rad*.7);g.moveTo(x0+tw*.25,top+h);g.lineTo(x0+tw*.25,top+h+7);g.moveTo(x0+tw*.75,top+h);g.lineTo(x0+tw*.75,top+h+7);g.stroke();
  // Each label's large figure is 30px high and centered on its sensor.
  $('lup').style.marginTop=tankY(UP)-15+'px';$('tankbox').style.gridTemplateRows=`${tankY(LOW)-15}px auto`;
  c.setAttribute('aria-label',`The tank now: ${f1(temp(u))}${deg()} at the upper sensor, ${f1(temp(l))}${deg()} at the lower sensor.`)}
// " , rising …" after a temperature; nothing when there is no figure.
const change=r=>r==null?'':`, ${trend(r)}`;
function hero(X){NX=X;if(!PAL)palette();$('heroviz').hidden=false;
  $('c0').textContent=`${Math.round(temp(S.thr-SPAN))}${deg()}`;$('c1').textContent=`${Math.round(temp(S.thr+SPAN))}${deg()}`;$('lk').textContent=`Where the water is ${degrees(S.thr)}`;drawTank()}

/* ---------- current state ---------- */
// From the newest reading there is, whatever dates are selected below.
let seen='';
// Midnight at the start of the viewer's date, on the same scale as the readings.
const todayK=()=>Math.floor((Date.now()-new Date().getTimezoneOffset()*6e4)/DAY)*DAY;
const hm=ms=>{const m=Math.max(0,Math.floor(ms/6e4));return`${m/60|0} h ${m%60} min`};
function nowState(){const ps=(LIST||[]).slice(-7).map(x=>got.get(x)).filter(Boolean);if(!ps.length)return;const X=joinDays(ps,LIST);const i=X.t.length-1;if(i<0)return;
  const t=X.t[i],stale=AGE>9e5,key=[t,X.t.length,stale,N?N.data.t.length:0,S.tim,S.only,S.thr,S.unit,...Object.keys(DET).map(k=>S[k]),JSON.stringify(S.runs)].join();
  const f=X.f[i],today=Math.floor(t/DAY)*DAY===todayK(),stamp=`${clock(t%DAY/36e5)}${today?'':` on ${nice(t)}`}`;
  $('say').textContent=stale?`No new readings since ${stamp}`:X.u[i]>=S.thr?'Hot water is ready':f&3?'Heating up':'Hot water is low';
  const r=stale?null:rate(X,i);
  $('sst').textContent=stale?`No readings since ${today?clock(t%DAY/36e5):nice(t)}`:`${$('say').textContent}, ${Math.round(temp(X.u[i]))}${deg()}`;
  // Spaces that do not break keep the corner to a few short lines on a phone.
  $('sas').textContent=`${stale?'Last\u00a0reading':'As\u00a0of'} ${clock(t%DAY/36e5).replace(/ /g,'\u00a0')}, ${nice(t).replace(/ /g,'\u00a0')}`;
  $('asof').textContent='';
  for(const[id,v,where,d]of[['lup',X.u[i],'top',r&&r.u],['llo',X.l[i],'bottom',r&&r.l]])$(id).innerHTML=`<b>${f1(temp(v))}${deg()}</b>at the ${where}${change(d)}`;
  $('old').textContent=stale?'The collector may have stopped. Run “nwp500 status” on the computer that logs.':'';
  if(key===seen)return;seen=key;const w=X.w[i],last=(N?N.data.uses:findUses(X)).filter(isUse).at(-1),since=last?t-last.t1:0,day=x=>Math.floor(x/DAY);
  $('nl').innerHTML=[['Time since last detected hot water use',!last?'None found':since<3e5?'Under 5 min':hm(since),last?`${sizeOf(last)}, ended about ${clock(Math.min(last.t1,t)%DAY/36e5)}${day(last.t1)===day(t)?'':', '+nice(last.t1)}`:'in the last few days'],
    ['Mode',X.nomode||!X.m[i]?'Not recorded':MODES[X.m[i]][0]],
    ['Heating',`${f&2?(f&1?'Heat pump and heating element':'Heating element'):f&1?'Heat pump':'Off'}, ${(w/1000).toFixed(2)} kW`]].map(([a,b,c])=>`<div><dt>${a}</dt><dd>${b}${c?`<small>${c}</small>`:''}</dd></div>`).join('');
  hero(X)}

/* ---------- paging ---------- */
const dayList=()=>LIST;
const near=dir=>{const L=dayList(),one=S.from===S.to;return dir<0?L.filter(x=>one?x<S.from:x<=S.to).at(-1):L.find(x=>x>S.to)};
// The zooms along dates and air belong to the dates chosen; the hours are kept, to compare the same ones across days.
const unzoomDates=()=>{Z.dates=Z.air=null};
function page(dir){const x=near(dir);if(!x)return;unzoomDates();S.from=S.to=x;S.n=x===dayList().at(-1)?1:null;go()}

/* ---------- page ---------- */
const keyLine=(cls,t)=>`<span><i class="line ${cls}"></i>${t}</span>`;
const leftM=()=>narrow()?44:76;
const bounds=()=>[LIST[0],LIST.at(-1)];
const yesterday=()=>iso(todayK()-DAY);
// The quick ranges' names and states. They depend on the date, so they are also checked between new readings.
function quickRanges(){if(!LIST)return;const y=yesterday(),b=$('yest'),none=!LIST.includes(y);b.disabled=none;b.title=none?'There are no readings for yesterday':'';
  b.setAttribute('aria-pressed',S.from===y&&S.to===y);document.querySelector('#pre [data-n="1"]').textContent=LIST.at(-1)===iso(todayK())?'Today':'Latest day';
  document.querySelectorAll('#pre [data-n]').forEach(x=>x.setAttribute('aria-pressed',S.n!=null&&+x.dataset.n===S.n))}
// Long ranges: totals from the full readings replace those from the averages.
function exact(){const x=D.totals;if(!x)return;for(const k of['H','low','hp','el','ph','pe','wh','wa','wb','min','mt','hh','ha','hb','mh','mk','me'])Q[k]=x[k];typSlots(Q);for(const d of Q.list){const y=x.days.get(d.k);if(y)Object.assign(d,y)}}
const tankLines=()=>keyLine('hot','Top of tank')+keyLine('cold','Bottom of tank'),lowLine=()=>keyLine('dash',`Your ${degrees(S.thr)} line`);
const pumpKey=(pr,note='')=>pr.length?`<span><i class="box shade"></i>Recirculation pump hours you entered${note}</span>`:'';
// A day chart's Plan row can show a mode the heater never ran, so the legend lists those too.
const planned=()=>SC?Q.list.map(d=>SC.day[new Date(d.k).getUTCDay()]):[];
// Now's chart names its own lines and rows, except that a narrow one has no room for the names at the line ends.
const nowKey=pr=>modeKey(planned())+(narrow()?tankLines()+lowLine():'')+pumpKey(pr)+`<span><i class="box cold"></i>Heat pump alone, or standby</span><span><i class="box hatch"></i>While the heating element runs</span>`+keyLine('ink','Running total, kWh');
const dayKey=pr=>modeKey(planned())+tankLines()+lowLine()+pumpKey(pr)+(D.use?`<span><i class="box inkbox"></i>Heater’s Hot Water Use signal (faint means on and off)</span>`:'')+`<span><i class="box hatch"></i>Heating element on</span><span><i class="box cold"></i>Heat pump on</span>`;
// Temperature fields, with their limits and steps in °F as the page has them. diff: a difference between two temperatures.
const FIELD=Object.fromEntries(['thr','cold','uMin','uFast','uBot','uPump'].map(k=>[k,{diff:k!=='thr'&&k!=='cold',places:k==='uFast'?2:1,min:+$(k).min,max:+$(k).max,step:+$(k).step}]));
const fieldValue=(k,v)=>FIELD[k]?+(FIELD[k].diff?delta(v):temp(v)).toFixed(FIELD[k].places):v;
// Sets a field's value, limits and step for the chosen unit, with a step that the value shown fits.
function setField(k){const e=$(k),f=FIELD[k],v=fieldValue(k,S[k]);
  if(f){const min=fieldValue(k,f.min),n=(v-min)/f.step;e.min=min;e.max=fieldValue(k,f.max);e.step=S.unit==='F'&&Math.abs(n-Math.round(n))<1e-9?f.step:10**-f.places}
  e.value=v}
// A typed figure in °F, or the old setting when it is outside the field's limits.
function typed(k){const e=$(k),f=FIELD[k],v=+e.value;
  if(e.value===''||!(v>=+e.min&&v<=+e.max))e.value=fieldValue(k,S[k]);else S[k]=f?Math.max(f.min,Math.min(f.max,(f.diff?fromDelta:fromTemp)(v))):v}
// The controls show the saved settings. A field being typed in is left alone.
function syncControls(){
  for(const i of['from','to'])if(document.activeElement!==$(i)||!auto)$(i).value=S[i];
  for(const k of['thr','cold',...Object.keys(DET)])if(document.activeElement!==$(k))setField(k);
  showEstimates();
  for(const e of document.querySelectorAll('.u'))e.textContent=deg();
  for(const e of document.querySelectorAll('[data-temp]'))e.textContent=degrees(+e.dataset.temp);
  document.querySelectorAll('#unit button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.u===S.unit));
  document.querySelectorAll('#wkd button').forEach(b=>b.setAttribute('aria-pressed',isWeekend(+b.dataset.w)));
  const wk=weekdays(),wn=`Weekdays: ${dayRange(wk)}. Weekend: ${dayRange(S.weekend)}.${wk.length&&S.weekend.length?'':' Typical day in History then has nothing to split.'}`;if($('wkn').textContent!==wn)$('wkn').textContent=wn;
  const X=N?N.data:D,np=!S.runs.length;$('pon').checked=S.pon&&!np;$('pon').disabled=$('uPump').disabled=np;$('ponn').textContent=np?'Add a recirculation pump run to use this.':'';$('uPumph').textContent=np?'Only used when recirculation pump runs are entered.':'Taken off any drop at the start of a recirculation pump run. What is left counts as use if it is big enough. 0 turns this off.';$('uon').checked=S.use;$('tim').checked=S.tim;$('only').checked=S.only;$('dhw').checked=S.dhw&&!(X&&X.nodhw);$('dhw').disabled=!!(X&&X.nodhw);$('aon').checked=S.air;
  $('an').textContent=!X||X.am.some(v=>v===v)?'':'The loaded days have no ambient air temperature.';$('gn').textContent=X&&X.nodhw?'These readings have no domestic hot water (DHW) %.':''}
function render(){
  save();if(!D||tab!=='history'||hold(render))return;
  renders++;
  drawnW=document.body.clientWidth;hide();M.l=leftM();M.r=10;M.b=26;nowState();$('prev').disabled=!near(-1);$('next').disabled=!near(1);$('pgl').textContent=S.from===S.to?nice(Date.parse(S.from)):`${nice(Date.parse(S.from)).slice(4)} – ${nice(Date.parse(S.to)).slice(4)}`;calc();exact();if(Z.dates&&Q.list.length&&(Z.dates[0]<Q.list[0].k/DAY||Z.dates[1]>Q.list.at(-1).k/DAY+1))Z.dates=null;const pr=pumps();PD=Q.typ.list.map(d=>d.k);const prTyp=pumps();PD=null;
  syncControls();
  document.querySelectorAll('#view button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.v===S.view));
  quickRanges();
  const n=Q.list.length,days_=Math.round((Date.parse(S.to)-Date.parse(S.from))/DAY)+1;$('body').hidden=!n;$('kpi').hidden=!n;
  if(!n){$('find').textContent='No readings between these dates';$('cov').textContent=`The log runs from ${bounds().map(x=>nice(Date.parse(x))).join(' to ')}. Choose dates in that range.`;return}
  const pc=Q.H?Q.low/Q.H*100:0,tot=Q.hp+Q.el;
  $('find').textContent=Q.low<.02?`The top of the tank stayed above ${degrees(S.thr)}`:`The top of the tank was below ${degrees(S.thr)} for ${pc<1?'under 1':Math.round(pc)}% of the time`;
  $('cov').textContent=`${f1(Q.H)} hours logged on ${n} date${n>1?'s':''}${days_>n?`. ${days_-n} date${days_-n>1?'s have':' has'} no data`:''}.${D.coarse?' Over '+LONG+' days, the lines are drawn from 5-minute averages.':''}`;
  $('kpi').innerHTML=[[`Below ${degrees(S.thr)}`,f1(Q.low)+' h'],['Lowest top',f1(temp(Q.min))+deg(),`${nice(Q.mt)} ${clock(Q.mt%DAY/36e5)}`],['Per 24 hours logged',(Q.H?f1(tot/Q.H*24):'0')+' kWh'],['Used with the heating element on',(tot?Math.round(Q.el/tot*100):0)+'%']].map(([a,b,c])=>`<div><dt>${a}</dt><dd>${b}${c?`<small>${c}</small>`:''}</dd></div>`).join('');
  $('agg').hidden=S.view!=='agg';$('day').hidden=S.view!=='day';
  const no=!D.nomode?'':'These readings have no heater mode, so it is not shown.';
  const bands=!SC?'The band above each chart is the mode the heater was set to.':'Ran is the mode the heater was in. '+(SC.src==='srv'?'Plan is the schedule for that weekday, read from your heater. The current schedule is shown on every date, even if it was different then.':`Usual is worked out from mode changes that repeat at the same time in this log${D.coarse?' (the latest 14 logged days)':''}. It treats Monday to Friday alike, and Saturday and Sunday alike.`)+' A red bar marks where they differ, such as a manual change.';
  $('dn').textContent=(no||bands)+(S.use?' L, M and S mark a large, medium or small estimated use of hot water; paler ones are less certain.'+(S.runs.length?' P marks a drop as a recirculation pump run starts.':'')+' T marks a drop that repeats at the same time most days, likely something automatic such as a recirculation pump.':'')+(D.use?' In the Hot Water Use row, which shows the heater’s own signal rather than an estimate, a solid block is steady use. A faint, broken one is an on-and-off signal, which a running recirculation pump can cause.':' These readings have no Hot Water Use signal.');$('mn').textContent=no||'The mode is the setting in effect, including your schedule. The heater can be idle in any mode.';$('mw').hidden=D.nomode;
  if(S.view==='day'){markup($('k2'),dayKey(pr));byDay();return}
  markup($('k1'),modeKey()+tankLines()+keyLine('dot','Coldest top logged')+lowLine()+pumpKey(prTyp,prTyp.some(x=>x[2]<1)?' (lighter where only some days have them)':''));
  const kind=Q.typ.kind;$('typk').hidden=!Q.typ.both;document.querySelectorAll('#typk button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.t===kind));
  $('tn').textContent=`The middle reading across ${kind==='all'?'the selected dates':`${groupDates()} (${dayRange(Q.typ.days)})`}, minute by minute.`;
  heat();byDate();typChart();airChart();useByHour();power();hpSection();stopTable();rows();
  markup($('mb'),Q.mh.map((h,i)=>[h,i]).filter(x=>x[0]>0).sort((a,b)=>b[0]-a[0]).map(([h,i])=>`<tr><td><i class="dot" data-bg="${i}"></i>${MODES[i][0]}</td><td>${f1(h)}</td><td>${h/Q.H<.005?'under 1':Math.round(h/Q.H*100)}%</td><td>${f1(Q.mk[i])}</td><td>${f1(Q.me[i])}</td></tr>`).join(''));$('tl').textContent=`Hours below ${degrees(S.thr)}`;
  $('tb').innerHTML=Q.list.map(d=>`<tr><td><button data-k="${d.k}">${nice(d.k)}</button></td>${[d.H,temp(d.min),d.low,d.ph,d.pe,d.hp+d.el].map(x=>`<td>${f1(x)}</td>`).join('')}</tr>`).join('')}
function load(d,keep){const me=turn;if(hold(()=>{if(me===turn)load(d,keep)}))return;D=d;const[a,b]=bounds();for(const i of['from','to']){$(i).min=a;$(i).max=b}
  if(!keep||!S.from||S.from>b||S.to<a||S.from>S.to){S.to=b;S.from=iso(Math.max(Date.parse(a),Date.parse(b)-6*DAY))}
  if(D.coarse){D.stops=[];D.uses=[];D.heat=[];D.pending=true;useLast();setSchedLong();render();if(D.partial){$('work').hidden=false;$('workp').value=D.partial[0]/D.partial[1];$('workt').textContent=`Loading readings: ${D.partial[0]} of ${D.partial[1]} days`}else if(tab==='history')scan();else hstale=true} // worked out when History is in view
  else{stopScan();D.stops=findStops();D.uses=findUses();D.heat=heatSteps(D,D.uses);setSched();render()}}
const say=s=>{$('msg').hidden=!s;$('msg').firstElementChild.textContent=s||''};

/* ---------- reading days from the server ---------- */
/* days/index.json lists them, and only the days being shown are downloaded. */
const got=new Map(),coarse=new Map(),marksOf=new Map();
async function loadDay(x,step=0,signal){const q=await fetch(`days/${x}.csv${step?'?step='+step:''}`,{cache:'no-cache',signal});if(!q.ok)throw Error(await why(q,`days/${x}.csv could not be loaded`));
  const t=await q.text();try{return parse(t,x)}catch{return null}}
const why=async(q,what)=>{const t=(await q.text().catch(()=>'')).trim();return q.status===503&&t&&t.length<200?t:`${what} (${q.status}).`};
async function inParallel(need,f){const me=turn;await Promise.all(Array.from({length:6},async()=>{for(let x;me===turn&&(x=need.shift());)await f(x)}))}
function progressBar(n){const pr=$('prog');let done=0;if(n){pr.hidden=false;pr.value=0;$('body').classList.add('loading')}return()=>{pr.value=++done/n}}
const endBar=()=>{$('prog').hidden=true;$('body').classList.remove('loading')};
// The newest days in full, for the tank at the top and the current state.
// Not cancelled by a change of dates in History: Now needs these whatever is chosen there.
const need=async xs=>{await Promise.all(xs.filter(x=>!got.has(x)).map(async x=>got.set(x,await loadDay(x))))};
const recent=list=>need(list.slice(-7));
// Uses, stops and schedule for the newest days, worked out the way History does it.
function analyse(X){const keep=[D,SC];D=X;try{X.stops=findStops();X.uses=findUses(X);setSched();N={data:X,sc:SC}}finally{[D,SC]=keep}}
async function loadNow(){const want=LIST.slice(-NOW_DAYS);await need(want);const ps=want.map(x=>got.get(x)).filter(Boolean);if(!ps.length)throw Error('The daily files have no readable rows.');
  analyse(joinDays(ps,LIST,got.get(LIST.at(-1))?.t.at(-1)))}
async function daysFor(list){ // the chosen dates, topped up to 14 logged days so daily patterns can be recognized
  await recent(list);
  const T=x=>Date.parse(x),far=x=>x<S.from?T(S.from)-T(x):x>S.to?T(x)-T(S.to):0,out=new Set(list.filter(x=>!far(x)));
  if((T(S.to)-T(S.from))/DAY+1>LONG&&out.size)return coarseFor(list,[...out]);
  for(const x of list.filter(far).sort((a,b)=>far(a)-far(b)))if(out.size<14)out.add(x);
  const need=[...out].filter(x=>!got.has(x)),step=progressBar(need.length);
  try{await inParallel(need,async x=>{got.set(x,await loadDay(x));step()})}finally{endBar()}
  const ps=[...out].sort().map(x=>got.get(x)).filter(Boolean);if(!ps.length)throw Error('The daily files have no readable rows.');
  return joinDays(ps,list,got.get(list.at(-1))?.t.at(-1))}
// Charts fill in as the averages arrive, newest days first.
async function coarseFor(list,out){out.sort();const need=out.filter(x=>!coarse.has(x)).reverse(),step=progressBar(need.length),me=turn,last=()=>got.get(list.at(-1))?.t.at(-1);
  const make=()=>{const have=out.filter(x=>coarse.get(x));return have.length?Object.assign(joinDays(have.map(x=>coarse.get(x)),list,last()),{coarse:true,range:out}):null};
  let shown=Date.now(),done=0;
  try{await inParallel(need,async x=>{const d=widen(await loadDay(x,300));coarse.set(x,d);step();done++;
    if(me===turn&&done<need.length&&Date.now()-shown>1000){const part=make();if(part){$('body').classList.remove('loading');load(Object.assign(part,{partial:[out.filter(y=>coarse.has(y)).length,out.length]}),true);shown=Date.now()}}})}finally{endBar()}
  const all=make();if(!all)throw Error('The daily files have no readable rows.');return all}

/* ---------- long ranges ---------- */
const scans=new Map();let scanN=0,scanStop=null,lastDone=null;
const stopScan=()=>{scanN++;scanStop?.abort();scanStop=null;$('work').hidden=true};
// Without a schedule from the heater, one is learned from the latest 14 days in full.
let learned=null;
function setSchedLong(){if(SRV){setSched();return}const d=D;if(learned){D=learned;setSched();D=d}else SC=null}
function useLast(){const x=lastDone;if(x&&x.id===D.range.join()+S.from+S.to)Object.assign(D,{stops:x.r.stops,uses:x.r.uses,heat:x.r.heat,totals:x.r,pending:false})}
const scanKey=()=>JSON.stringify([S.thr,...Object.keys(DET).map(k=>S[k]),S.runs]);
async function scan(){const me=++scanN,d=D,from=S.from,to=S.to;scanStop?.abort();const ab=scanStop=new AbortController(),alive=()=>me===scanN;
  const quiet=!d.pending; // a refresh that already has results updates them without a progress bar
  const show_=(i,n)=>{if(quiet)return;$('work').hidden=false;$('workp').value=i/n;$('workt').textContent=`Working out hot water uses and heat pump figures: ${i} of ${n} days`};
  try{show_(0,d.range.length);
    if(!SRV){const ps=[];for(const x of d.range.slice(-14)){ps.push(await loadDay(x,0,ab.signal));if(!alive())return}learned=joinDays(ps.filter(Boolean),d.days);setSchedLong()}
    const r=await longScan({days:d.range,from,to,load:x=>loadDay(x,0,ab.signal),cache:scans,key:scanKey(),mark:x=>marksOf.get(x)||'',progress:show_,alive});
    if(!r||!alive())return;lastDone={id:d.range.join()+from+to,r};
    const done=()=>{if(!alive())return;$('work').hidden=true;if(D!==d)return;Object.assign(D,{stops:r.stops,uses:r.uses,heat:r.heat,totals:r,pending:false});seen='';const was=auto;auto=true;try{render()}finally{auto=was}};
    if(!hold(done))done()}
  catch(e){if(alive()){$('work').hidden=false;$('workt').textContent=`Could not finish working out uses and stops: ${e.message} Trying again shortly.`;setTimeout(()=>{if(alive())scan()},EVERY)}}}

/* ---------- refreshing ---------- */
const listDays=async()=>{const q=await fetch('days/index.json',{cache:'no-store'});if(!q.ok)throw Error(await why(q,'The list of days could not be loaded'));const a=(await q.json()).days;return Array.isArray(a)&&a.length?a.filter(x=>/^\d{4}-\d\d-\d\d$/.test(x)).sort():null};
async function go(){if(!LIST)return;const me=++turn;stopScan();save();try{const d=await daysFor(LIST);if(me===turn){say('');load(d,true)}}catch(e){if(me===turn)say(e.message)}}
let sched=null;
const place=list=>{const b=list.at(-1);S.to=b;S.from=S.n?iso(Date.parse(b)-(S.n-1)*DAY):list[0];if(S.from<list[0])S.from=list[0]};
async function readSched(){try{const q=await fetch('schedule.json',{cache:'no-cache'});if(!q.ok&&q.status!==404)return false;const t=q.ok?await q.text():'';if(t===sched)return false;sched=t;SRV=t?parseSched(t):null;return true}catch(e){if(e instanceof TypeError)return false;SRV=null;console.warn('schedule.json: '+e.message);return true}}
// Reads the newest day and says how old it is, from the server's own clock.
async function latest(x){const q=await fetch(`days/${x}.csv`,{cache:'no-cache'});if(!q.ok)throw Error(await why(q,`days/${x}.csv could not be loaded`));
  const a=Date.parse(q.headers.get('date')),c=Date.parse(q.headers.get('last-modified'));AGE=a>=c?a-c:null;return q.text()}
const take=(x,t)=>{try{got.set(x,parse(t,x))}catch{got.set(x,null)}};
// Both return false when nothing changed, else the History data to show (true when History has not been opened).
async function server(){await readSched();const list=await listDays();if(!list)return false;take(list.at(-1),await latest(list.at(-1)));await recent(list);
  LIST=list;S.n=7;place(list);document.body.classList.remove('nodata');nowState();if(tab==='now')draw();
  const bar=progressBar(1);try{await loadNow()}finally{bar();endBar()}
  return wantH?daysFor(list):true}
let size='',busy=false,wait=0;
async function fresh(){
  const news=await readSched(),list=await listDays();if(!list)return false;
  const old=LIST.at(-1),b=list.at(-1),t=await latest(b),z=b+t.length+t.slice(-200);
  if(z===size&&LIST.length===list.length&&N&&!(wantH&&!D)){if(!news)return false;analyse(N.data);return D||true}
  take(b,t);coarse.delete(b);forget(b);marksOf.set(b,z);
  if(old&&old!==b){for(const x of list)if(x>=old&&x!==b){got.set(x,await loadDay(x));coarse.delete(x);forget(x);marksOf.set(x,z)}if(S.n!=null)place(list)}
  LIST=list;await loadNow();const d=wantH?await daysFor(list):true;size=z;return d}
const footer=()=>{$('src').textContent=`${LIST.length} day${LIST.length===1?'':'s'} of readings, ${bounds().map(x=>nice(Date.parse(x))).join(' to ')}. Checks for new readings every 10 seconds.`};
const EVERY=1e4; // every 10 seconds: look for new readings and redraw only when there are some
async function tick(){if(busy||document.hidden)return;
  if(tab==='settings'||tab==='advice')readHeater();
  if(!tip.hidden&&wait++<6)return;wait=0; // do not pull a chart away from someone reading it, for up to a minute
  busy=true;const me=turn;
  try{const again_=!!N,d=N?await fresh():await server();
    if(d){auto=again_;try{if(d!==true&&me===turn)load(d,true);if(tab!=='history'||!D)draw()}finally{auto=false}footer()}
    say('');
    if(!LIST){$('say').textContent=$('sst').textContent='No readings yet';$('sas').textContent='';$('asof').textContent='The collector has not saved anything. Run “nwp500 status” on the computer that logs. This page checks again every 10 seconds.'}
    else nowState();
    if(N)readHeater(); // for the tank size; not awaited, so it delays nothing
    $('live').textContent=''}
  catch(e){const why_=e instanceof TypeError?'The server did not answer.':e.message;
    if(LIST){$('live').textContent=`${why_} Last tried ${new Date().toLocaleTimeString()}. Still trying every 10 seconds.`;say(`${why_} The charts show the last readings received.`)}
    else{$('say').textContent=$('sst').textContent='Waiting for the readings';$('sas').textContent='';$('asof').textContent=`${why_} This page tries again every 10 seconds.${why_.includes('nwp500 status')?'':' If this goes on, run “nwp500 status” on the computer that logs.'}`}}
  finally{busy=false;quickRanges()}}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()});

/* ---------- controls ---------- */
for(const i of['from','to'])$(i).onchange=e=>{const v=e.target.value;if(!LIST||!v){e.target.value=S[i];return}unzoomDates();S[i]=v;S.n=null;if(S.from>S.to)S[i==='from'?'to':'from']=v;go()};
// After a setting changes: work out again what depends on it, then redraw the tab in view. History redraws all of
// itself when it is next in view.
function apply(recompute){save();drawnW=0;if(N)analyse(N.data);
  if(D){if(D.coarse){setSchedLong();hstale=true}else{if(recompute){D.uses=findUses();D.heat=heatSteps(D,D.uses)}setSched()}}
  seen='';syncControls();draw();if(LIST)nowState()}
const redo=()=>apply(true);
$('unit').onclick=e=>{const u=e.target.dataset.u;if(u){S.unit=u;apply(false)}};
const flag=(id,key,then=()=>apply(false))=>{$(id).onchange=e=>{S[key]=e.target.checked;then()}};
$('thr').onchange=()=>{typed('thr');apply(false)};
flag('tim','tim',redo);flag('uon','use');flag('aon','air');flag('dhw','dhw');flag('pon','pon');flag('only','only');
for(const k of Object.keys(DET))$(k).onchange=()=>{typed(k);redo()};
$('urs').onclick=()=>{Object.assign(S,DET,{only:false,tim:true});redo()};
$('wkd').innerHTML=WEEK.map((n,w)=>`<button data-w="${w}" aria-label="${n}">${n.slice(0,2)}</button>`).join('');
$('wkd').onclick=e=>{const b=e.target.closest('button');if(!b)return;const w=+b.dataset.w;S.weekend=isWeekend(w)?S.weekend.filter(v=>v!==w):[...S.weekend,w].sort();apply(false)};
function runRows(){$('runs').innerHTML=S.runs.map((r,i)=>`<div class="run" role="group" aria-label="Pump run ${i+1}"><label>Starts<input type="time" data-i="${i}" data-f="a" value="${esc(r.a)}"></label><label>Ends<input type="time" data-i="${i}" data-f="b" value="${esc(r.b)}"></label><div class="dys">${WD.map((n,w)=>`<button data-i="${i}" data-w="${w}" aria-label="${n}" aria-pressed="${r.d.includes(w)}">${n.slice(0,2)}</button>`).join('')}</div><button data-i="${i}" data-x="1" aria-label="Remove pump run ${i+1}">Remove</button></div>`).join('')||'<p class="sub">No pump runs yet. That is right if you have no external recirculation pump.</p>'}
$('runs').onchange=e=>{const{i,f}=e.target.dataset;if(f&&S.runs[i]){if(!e.target.value){e.target.value=S.runs[i][f];return}S.runs[i][f]=e.target.value;redo()}};
$('runs').onclick=e=>{const b=e.target.closest('button');if(!b)return;const r=S.runs[b.dataset.i];if(b.dataset.x){S.runs.splice(+b.dataset.i,1);runRows();$('radd').focus()}else{const w=+b.dataset.w;r.d=r.d.includes(w)?r.d.filter(v=>v!==w):[...r.d,w];b.setAttribute('aria-pressed',r.d.includes(w))}redo()};
$('radd').onclick=()=>{S.runs.push({a:'12:00',b:'13:00',d:[0,1,2,3,4,5,6]});runRows();$('runs').lastElementChild.querySelector('input').focus();redo()};
$('pre').onclick=e=>{if(!LIST)return;if(e.target.id==='yest'){unzoomDates();S.n=null;S.from=S.to=yesterday();return go()}const n=e.target.dataset.n;if(n==null)return;const[a,b]=bounds().map(x=>Date.parse(x));unzoomDates();S.n=+n;S.to=iso(b);S.from=iso(+n?Math.max(a,b-(n-1)*DAY):a);go()};
$('prev').onclick=()=>LIST&&page(-1);$('next').onclick=()=>LIST&&page(1);$('pw').onclick=e=>{if(e.target.dataset.p){S.pw=e.target.dataset.p;D&&render()}};$('typk').onclick=e=>{if(e.target.dataset.t){S.typ=e.target.dataset.t;D&&render()}};$('view').onclick=e=>{if(e.target.dataset.v){endGesture();S.view=e.target.dataset.v;D&&render()}};
// A date in a table opens all of its day: the use or stop may be outside the hours zoomed to.
$('wb').onclick=$('ub').onclick=$('tb').onclick=e=>{const k=e.target.closest('button')?.dataset.k;if(k){Z.hours=null;open(+k)}};
$('whenb').onclick=()=>{const on=document.body.classList.toggle('whenopen');$('whenb').setAttribute('aria-expanded',on)};

/* ---------- Now and Settings: one day, drawn the way History > By day draws it ---------- */
// Runs f with the selection set to one date of the newest days, then puts History's own selection back.
function onDay(k,f){const keep=[D,Q,SC,S.from,S.to];D=N.data;SC=N.sc;S.from=S.to=iso(k);M.l=leftM();M.r=10;M.b=26;
  try{calc();return f(Q.list[0])}finally{[D,Q,SC,S.from,S.to]=keep}}
function dayChart(id,d,brief,lead='',power=false){const e=$(id),p=e.previousElementSibling;p.dataset.t=lead+about(d,brief);oneDay(e,d,range(),D,power?zoom:null,power);e.setAttribute('aria-label',`Tank temperatures on ${nice(d.k)}`)}
const nowDay=()=>Math.floor(N.data.last/DAY)*DAY;
const nowChart=(d,k=nowDay())=>dayChart('tchart',d,true,k===todayK()?'':`${nice(k)}. `,true);
function drawToday(){$('sofar').hidden=$('tbox').hidden=$('tusec').hidden=!N;if(!N)return;const k=nowDay(),now_=todayK();
  if(k!==zoomDay){zoom=null;zoomDay=k;chart.reader=null} // the zoom belongs to the day it was made on
  onDay(k,d=>{const tot=d.hp+d.el;
    $('h-today').textContent=k===now_?'So far today':nice(k);$('h-tu').textContent=k===now_?'Hot water uses today':`Hot water uses on ${nice(k)}`;
    $('tk').innerHTML=[[`Below ${degrees(S.thr)}`,f1(d.low)+' h'],['Lowest top',f1(temp(d.min))+deg(),clock(d.mt%DAY/36e5)],['Electricity',f1(tot)+' kWh'],['Used with the heating element on',(tot?Math.round(d.el/tot*100):0)+'%']].map(([a,b,c])=>`<div><dt>${a}</dt><dd>${b}${c?`<small>${c}</small>`:''}</dd></div>`).join('');
    markup($('tkey'),nowKey(pumps()));
    if(gest)gest.held=true;else nowChart(d,k)}); // a drag or pinch in progress keeps its chart, and draws it when it ends
  todayTable();
  if(!gest)zoomBar()}
// Apart from the chart, so a new tank size redraws just this.
function todayTable(){const k=nowDay(),X=N.data,u=X.uses.filter(o=>o.t0>=k&&o.t0<k+DAY&&isUse(o));
  $('tuo').textContent=u.length?found(u):'None found so far.';$('tuw').hidden=$('tur').hidden=!u.length;useNote('tug',u.length>0);
  $('tur').textContent=`Recovery time is how long after the use stopped until the average tank temperature was back within ${+delta(1).toFixed(1)}${deg()} of where it was before.`;
  $('tub').innerHTML=biggest(u).map(o=>useRow(o,`<td class="wrap">${recoveryText(recovery(X,o,X.uses))}</td>`)).join('')}

/* ---------- zoom ---------- */
// One set of controls for every chart that zooms. A chart's zoomer says how: its window (get, set), the range and
// smallest width it can show (dom, least), a window in words, and how to redraw it (draw) and what goes with it (done).
const chart=$('tchart');
let zoom=null,zoomDay=null,frameAsked=0,swiped=false;
// The row above a chart: the hint, or the window with the button that goes back.
function barState(e){const o=e.zoomer,d=o.dom(e);if(!d)return;const v=o.get(e),b=e.zrow,text=v?`Showing ${o.words(v)}`:'',s=b.querySelector('.zs');
  b.querySelector('.zhint').hidden=!!v||d[1]-d[0]<=o.least;b.querySelector('.zr').hidden=!v;if(s.textContent!==text)s.textContent=text}
const rows=()=>{for(const e of document.querySelectorAll('#p-history svg.zoom'))barState(e)};
const rezoom=(e,view)=>{const o=e.zoomer;o.set(view);hide();o.draw(e);o.done(e);o.say?.(e)};
// A key on a focused chart. at of n is where its reader is, pos gives a reading's place along the axis, and index the
// reading at a place once redrawn.
function zoomKey(e,v,at,n,pos,index){if(v.ctrlKey||v.metaKey||v.altKey||gest)return false;const k=v.key,o=e.zoomer,view=o.get(e),dom=o.dom(e),fit=x=>o.fit?o.fit(x,dom):x;
  if(k==='+'||k==='='||k==='-'){v.preventDefault();const read=!tip.hidden,h=pos(at);rezoom(e,fit(zoomAt(view,h,k==='-'?2:.5,dom,o.least)));if(read)e.read?.(index(h));return true}
  if(k==='0'||(k==='Escape'&&tip.hidden)){if(!view)return false;v.preventDefault();rezoom(e,null);return true}
  const to=at+({ArrowLeft:-1,ArrowRight:1}[k]||0);if(!view||to===at||to<0||to>=n)return false;
  const h=pos(to);if(h>=view[0]&&h<=view[1])return false;
  v.preventDefault();rezoom(e,fit(panTo(view,h,dom,o.least)));e.read(index(h));return true}
// For a chart read along the hours of a day.
const hourKey=e=>(v,at,n)=>zoomKey(e,v,at,n,i=>(i+.5)*24/n,h=>Math.round(h*n/24-.5));
// A screen position as a share of the plot's width.
const share=(e,v)=>(new DOMPoint(v.clientX,v.clientY).matrixTransform(e.getScreenCTM().inverse()).x-e.plot.l)/e.plot.w;
const along=f=>{const[a,b]=gest.view;return a+Math.max(0,Math.min(1,f))*(b-a)};
// The window a drag from a to b gives. span widens them first, to whole dates.
const dragged=(o,a,b,dom)=>{const v=zoomTo(...(o.span?.(a,b)||[a,b]),dom,o.least);return o.fit?o.fit(v,dom):v};
// What would replace a History chart under a gesture waits for its end, and then runs with auto as it was.
function hold(f){if(!gest||gest.el===chart)return false;const was=auto;gest.queue.push(()=>{const now_=auto;auto=was;try{f()}finally{auto=now_}});return true}
const release=g=>{for(const f of g.queue)f()};
// Ends the gesture, zooms to view unless Now's day changed under it, and draws what was held back.
function settle(view){const g=gest,e=g.el,o=e.zoomer,news=view!==undefined||g.kind==='pinch';gest=null;hide();
  if(view!==undefined&&g.day===o.stamp?.())o.set(view);
  const was=renders;release(g);if(renders===was){o.draw(e);o.done(e)} // a full redraw has already drawn them
  if(news)o.say?.(e)}
function dropDrag(){if(gest?.kind!=='drag')return;const g=gest,e=g.el;e.busy=false;if(g.moved)settle();else{gest=null;e.zoomer.draw(e);release(g)}}
const endGesture=()=>{if(gest?.kind==='pinch')settle();else dropDrag()};
function zoomable(e,o){e.zoomer=o;e.classList.add('zoom');
  // Mouse or pen: dragging sideways picks the window. Under 6 px it is a click.
  e.addEventListener('pointerdown',v=>{if(gest||e.busy||v.pointerType==='touch'||v.button!==0||!v.isPrimary||!e.plot)return;const dom=o.dom(e),f=share(e,v);if(!dom||f<0||f>1)return;
    gest={kind:'drag',el:e,id:v.pointerId,x:v.clientX,f,view:o.get(e)||dom,dom,day:o.stamp?.(),moved:false,queue:[]};e.setPointerCapture(v.pointerId)});
  e.addEventListener('pointermove',v=>{if(gest?.el!==e||gest.kind!=='drag'||v.pointerId!==gest.id||(!gest.moved&&Math.abs(v.clientX-gest.x)<6))return;
    if(!gest.moved){gest.moved=e.busy=swiped=true;hide()}
    const{dom}=gest;if(dom[1]-dom[0]<=o.least)return; // nothing narrower to show
    let band=e.querySelector('.zb');
    if(!band){band=document.createElementNS('http://www.w3.org/2000/svg','rect');for(const[k,x]of Object.entries({class:'zb',y:e.plot.y||0,height:e.plot.h,fill:'var(--ink)','fill-opacity':.14,stroke:'var(--ink)','stroke-opacity':.55}))band.setAttribute(k,x);e.append(band)}
    const[a,b]=[gest.f,share(e,v)].map(f=>Math.max(0,Math.min(1,f))).sort((p,q)=>p-q);
    band.setAttribute('x',e.plot.l+a*e.plot.w);band.setAttribute('width',(b-a)*e.plot.w);
    show(o.words(o.span?dragged(o,along(a),along(b),dom)||dom:[along(a),along(b)]),v.clientX,v.clientY)});
  e.addEventListener('pointerup',v=>{if(gest?.el!==e||gest.kind!=='drag'||v.pointerId!==gest.id)return;
    if(gest.moved&&Math.abs(v.clientX-gest.x)>=6){e.busy=false;const[a,b]=[along(gest.f),along(share(e,v))].sort((p,q)=>p-q);settle(dragged(o,a,b,gest.dom))}
    else if(gest.moved)dropDrag();
    else{const g=gest;gest=null;if(g.held){hide();o.draw(e);o.done(e)}release(g)}});
  for(const type of['pointercancel','lostpointercapture'])e.addEventListener(type,v=>{if(gest?.el===e&&v.pointerId===gest.id)dropDrag()});
  // Two fingers: what is under them stays under them. The chart's children take no pointer events (style.css), so the
  // fingers' target is the chart itself and lasts through the redraws.
  const fingers=v=>[...v.touches].filter(t=>e.contains(t.target));
  e.addEventListener('touchstart',v=>{const t=fingers(v);if(t.length<2)return;v.preventDefault();if(gest&&(gest.kind==='pinch'||gest.el!==e))return;
    dropDrag();const dom=e.isConnected&&e.plot&&o.dom(e);if(!dom)return;
    gest={kind:'pinch',el:e,ids:[t[0].identifier,t[1].identifier],f:[share(e,t[0]),share(e,t[1])],view:o.get(e)||dom,dom,day:o.stamp?.(),queue:[]};e.busy=swiped=true;hide()},{passive:false});
  e.addEventListener('touchmove',v=>{if(fingers(v).length<2)return;v.preventDefault();if(gest?.kind!=='pinch'||gest.el!==e)return;
    const now_=gest.ids.map(i=>[...v.touches].find(t=>t.identifier===i));if(now_.some(t=>!t)||gest.day!==o.stamp?.())return;
    const view=pinchZoom(gest.view,...gest.f,...now_.map(t=>share(e,t)),gest.dom,o.least);o.set(o.fit?o.fit(view,gest.dom):view);
    frameAsked||=requestAnimationFrame(()=>{frameAsked=0;if(gest?.kind==='pinch')gest.el.zoomer.draw(gest.el)})},{passive:false});
  for(const type of['touchend','touchcancel'])e.addEventListener(type,v=>{const left=fingers(v);
    if(gest?.kind==='pinch'&&gest.el===e&&!gest.ids.every(i=>left.some(t=>t.identifier===i)))settle();
    if(!left.length)e.busy=false})}
// A drag or pinch is never also a click, which on some charts opens a day.
let downX=0;
document.addEventListener('pointerdown',v=>{swiped=false;downX=v.clientX},true);
document.addEventListener('click',v=>{if(v.target.closest?.('svg.zoom')&&(swiped||(v.detail&&Math.abs(v.clientX-downX)>=6))){swiped=false;v.stopPropagation()}},true);
document.addEventListener('keydown',v=>{if(v.key==='Escape'&&gest?.kind==='drag'&&gest.moved){v.preventDefault();v.stopPropagation();dropDrag()}},true);

/* Now's chart */
const hourWords=([a,b])=>`${clock(a)} to ${clock(b)}`;
const zoomBar=()=>barState(chart);
const redrawChart=()=>{if(N&&tab==='now')onDay(nowDay(),d=>nowChart(d))};
chart.zrow=$('zbar');
zoomable(chart,{get:()=>zoom,set:v=>{zoom=v},dom:()=>[0,24],least:1,words:hourWords,stamp:()=>zoomDay,draw:redrawChart,done:zoomBar});
$('zr').onclick=()=>{rezoom(chart,null);chart.focus({preventScroll:true})};

/* History's charts */
// Charts with the same axis zoom together. Their rows do not announce; this one line says what the chart used shows.
const DRAW={heat,eld:byDate,typ:typChart,airt:airChart,kwh:power,use:useChart,hps0:()=>hpDraw(0),hps1:()=>hpDraw(1)};
// The margins the drawing functions start from, when one is drawn without render().
const draws=f=>{M.l=leftM();M.r=10;M.b=26;f()};
const announce=e=>{const v=e.zoomer.get(e);putText('zsay',v?`Showing ${e.zoomer.words(v)}`:'')};
const HOURS={get:()=>Z.hours,set:v=>{Z.hours=v},dom:()=>[0,24],least:1,words:hourWords,all:'Show all 24 hours',say:announce,
  draw:e=>draws(DRAW[e.id]),done:e=>{for(const id of['heat','typ','airt','kwh','use'])if(id!==e.id)draws(DRAW[id]);rows()}};
// By day can hold hundreds of charts: only those near the screen are drawn again now, the rest as they scroll in.
const BYDAY={...HOURS,draw:e=>draws(()=>drawDay(e,by.get(e))),done:e=>{for(const v of $('days').querySelectorAll('svg'))if(v!==e&&v.childElementCount)io?.observe(v);rows()}};
// Dates are day numbers, the end left out.
const DATES={get:()=>{const d=DATES.dom();return d&&snapDates(Z.dates,d)},set:v=>{Z.dates=v},dom:()=>Q?.list.length?[Q.list[0].k/DAY,Q.list.at(-1).k/DAY+1]:null,least:3,fit:snapDates,
  span:(a,b)=>[Math.floor(a+1e-6),Math.ceil(b-1e-6)],words:([a,b])=>`${nice(a*DAY).slice(4)} to ${nice((b-1)*DAY).slice(4)}`,all:'Show all dates',say:announce,draw:e=>draws(DRAW[e.id]),done:rows};
// The stored window is put inside the present axis only to draw it, so a change of unit keeps it.
const AIRS={get:e=>{const d=AIRS.dom(e);return Z.air&&d?zoomTo(...Z.air,d,2):null},set:v=>{Z.air=v},dom:e=>{if(!HP)return null;const a=airAxis(e.clientWidth);return[fromTemp(a.lo),fromTemp(a.hi)]},least:2,
  words:([a,b])=>`${degrees(a)} to ${degrees(b)}`,all:'Show all temperatures',say:announce,draw:e=>draws(DRAW[e.id]),done:e=>{draws(DRAW[e.id==='hps0'?'hps1':'hps0']);rows()}};
// Puts a row above a chart, or before another element there, and makes the chart zoom.
function zrow(e,o,before=e){const d=document.createElement('div');d.className='zbar';d.innerHTML=`<span class="zhint">${$('zhint').innerHTML}</span><span class="zs"></span><button class="btn zr" hidden>${o.all}</button>`;
  d.lastChild.onclick=()=>{rezoom(e,null);e.focus({preventScroll:true})};before.before(d);e.zrow=d;zoomable(e,o)}
for(const[id,o]of[['heat',HOURS],['eld',DATES],['typ',HOURS],['kwh',HOURS],['use',HOURS],['hps0',AIRS],['hps1',AIRS]])zrow($(id),o);
$('airt').zrow=$('use').zrow;zoomable($('airt'),HOURS);

// A date in Now's table: that day in History > By day. The new address entry lets Back return to Now.
$('tub').onclick=async e=>{const k=e.target.closest('button')?.dataset.k;if(!k)return;const x=iso(+k);
  Z.hours=null;unzoomDates();
  S.view='day';S.from=S.to=x;S.n=x===dayList().at(-1)?1:null;delete place_.history;
  wantH=true;await go(); // read the date before showing History
  addEventListener('hashchange',()=>$('d-'+x)?.scrollIntoView({block:'start'}),{once:true});
  location.hash='history';$('t-history').focus({preventScroll:true})};
// The newest date with about half a day or more logged, so there is something to tune against just after midnight.
const previewDay=()=>{const X=N.data,end=Math.floor(X.last/DAY)*DAY;for(let k=end;k>X.t[0]-DAY;k-=DAY){const a=at24(X.t,k),b=at24(X.t,k+DAY)-1;if(b>a&&X.t[b]-X.t[a]>=11.5*36e5)return k}return end};
const counts=(o,from,to)=>{const c=k=>o.filter(x=>x.t0>=from&&x.t0<to&&x.kind===k).length;return`${c('use')} likely, ${c('maybe')} less certain${S.only?' (not counted)':''}, ${S.runs.length?`recirculation pump starts: ${c('pump')}, `:''}daily repeats: ${c('timer')}.`};
function drawPreview(){$('pv').hidden=!N;if(!N){$('ur').textContent='';return}const k=previewDay();
  let text=`Found on ${nice(k)}: ${counts(N.data.uses,k,k+DAY)}`;
  if(D&&!D.pending&&!hstale&&S.from!==S.to){const[A,B]=dates();text+=` In the dates chosen in History: ${counts(D.uses,A,B)}`}
  if($('ur').textContent!==text)$('ur').textContent=text;
  onDay(k,d=>{$('h-pv').textContent=`One day, ${nice(k)}`;markup($('pkey'),dayKey(pumps()));dayChart('pchart',d)})}

/* ---------- the heater, in Settings ---------- */
let heater=null,heaterAt=0,heaterBusy=false;
function showHeater(){const h=heater||{},model=h.model?h.model+(h.tank_gallons?`, ${h.tank_gallons}-gallon`:''):'',serial=h.serial||'';
  $('hfacts').hidden=!model&&!serial;$('hmodel').textContent=model||'Not reported yet';$('hserial').textContent=serial||'Not reported yet';
  $('hnote').textContent=[serial&&'Reported by the heater’s control board. It may differ from the serial number on the heater’s label.',(!model||!serial)&&`${model||serial?'The':'Not reported yet. The'} collector asks when it connects, then once a day.`].filter(Boolean).join(' ')}
// Asked for while there is nothing, then once an hour. Now and History, which want only the tank size, take "nothing"
// as an answer for the hour too. A failure only leaves what is shown.
async function readHeater(){const size=tab==='now'||tab==='history';if(heaterBusy||((heater||size)&&Date.now()-heaterAt<36e5))return;heaterBusy=true;
  try{const q=await fetch('heater.json',{cache:'no-cache'});if(q.ok||q.status===404){heater=q.ok?await q.json():null;heaterAt=Date.now();showHeater();if(tab==='advice')adPrompt();
    const t=heater?.tank_gallons??null;if(t!==HEATER_TANK){HEATER_TANK=t;redrawUses();showEstimates()}}}
  catch(e){console.warn('heater.json: '+e.message)}finally{heaterBusy=false}}

/* ---------- hot water estimates ---------- */
const putText=(id,t)=>{if($(id).textContent!==t)$(id).textContent=t};
let calOptions='',calRows='';
// The fields, notes and calibration in Settings. A field being typed in is left alone, as is an open list of uses.
function showEstimates(){
  const size=tankSize(),rep=reportedTank();if(document.activeElement!==$('tsize'))$('tsize').value=size??'';
  putText('tsizen',S.tank!=null?`Entered by you.${rep!=null?` The heater reports ${rep}. Clear the field to use that.`:''}`:rep!=null?'Reported by the heater.':'The heater has not reported a size. Enter it to see gallons.');
  if(N&&N.low===undefined){N.low=Infinity;for(const v of N.data.l)if(v<N.low)N.low=v} // once for each set of readings
  putText('coldn',N&&N.low<=80?`The bottom of the tank has been as low as ${degrees(N.low)} lately, so yours is probably no warmer than that.`:'');
  const uses=N?calUses(N.data):[],sel=$('caluse'),options=uses.map(o=>`<option value="${o.t0}">${nice(o.t0)}, ${clock(o.t0%DAY/36e5)}, about ${Math.round(rawGallons(o))} gal</option>`).join('');
  if(options!==calOptions&&document.activeElement!==sel){const was=sel.value;calOptions=sel.innerHTML=options;if(uses.some(o=>String(o.t0)===was))sel.value=was}
  $('calform').hidden=!uses.length;$('calno').hidden=!!uses.length;
  putText('calno',size==null?'Enter your tank size to calibrate.':'There is no hot water use to pick yet. A use is offered 5 minutes after it ends, if the log has no gap around it.');
  const rows=S.cals.map(c=>{const g=gallonsAt(c.F,c.hot),at=`${nice(c.t)}, ${clock(c.t%DAY/36e5)}`;return`<li><span>${at}: ${+c.gal.toFixed(1)} gal measured, ${g==null?'no estimate':`about ${Math.round(g)} gal estimated`}</span><button class="btn" aria-label="Remove the measurement from ${at}">Remove</button></li>`}).join('');
  if(rows!==calRows)calRows=$('callist').innerHTML=rows;
  putText('calst',calText())}
// The tables of uses in view. History draws all of itself when it is next shown.
function redrawUses(){if(tab==='now'&&N)todayTable();else if(tab==='history'&&D)useTable()}
// Gallons and flow depend on these settings but the uses do not, so nothing is worked out again.
function estimates(){save();syncControls();redrawUses()}
$('cold').onchange=()=>{typed('cold');estimates()};
// An emptied field goes back to the size the heater reports; one outside the limits keeps the old size.
$('tsize').onchange=e=>{const f=e.target,v=+f.value;if(f.value===''&&!f.validity.badInput)S.tank=null;else if(f.value!==''&&v>=20&&v<=200)S.tank=v;estimates();f.value=tankSize()??''};
$('caladd').onclick=()=>{const o=N&&calUses(N.data).find(o=>String(o.t0)===$('caluse').value),v=$('calgal').value,
  error=o?addCal(o,v===''?NaN:+v):'That use is no longer in the list. Pick another.';
  $('calerr').textContent=error;if(!error){$('calgal').value='';estimates()}};
$('callist').onclick=e=>{const b=e.target.closest('button');if(!b)return;const i=[...$('callist').querySelectorAll('button')].indexOf(b);
  S.cals.splice(i,1);$('calerr').textContent='';estimates();
  const left=$('callist').querySelectorAll('button');(left[Math.min(i,left.length-1)]||($('calform').hidden?$('h-cal'):$('caluse'))).focus()};

/* ---------- advice ---------- */
// Worked out from the finished dates, and again only when those, the schedule or a setting it uses change.
let AD=null,adKey='',adDrawn='',adBusy=false;
// The schedule the dates give, or the heater's own, leaving History's selection as it was.
function adSchedule(ps,dates){const keep=[D,SC];D=joinDays(ps.slice(-NOW_DAYS),dates);try{setSched();return SC}finally{[D,SC]=keep}}
function adShow(title,sub,error=''){$('ah').textContent=title;$('asub').textContent=sub;$('aerr').textContent=error;$('aerr').hidden=!error}
async function drawAdvice(){
  if(!LIST||adBusy)return;
  const dates=adviceDates(LIST,todayK()),want=dates.filter(x=>!got.has(x));
  if(want.length){adBusy=true;const pr=$('prog');let done=0;pr.value=0;pr.hidden=false;
    if(!AD)adShow('Advice','Loading readings…');
    try{await Promise.all(Array.from({length:6},async()=>{for(let x;(x=want.shift());){got.set(x,await loadDay(x));pr.value=++done/(done+want.length)}}))}
    catch(e){adShow('Advice','',`The readings for advice could not be loaded. ${e.message} It is tried again with the next new readings.`);$('abody').hidden=!AD;return}
    finally{adBusy=false;pr.hidden=true}
    if(tab!=='advice')return}
  const ps=dates.map(x=>got.get(x)).filter(Boolean),
    key=JSON.stringify([dates,ps.map(p=>p.t.length),sched,S.thr,S.unit,S.only,S.tim,S.weekend,Object.keys(DET).map(k=>S[k]),S.runs]);
  try{
    if(key!==adKey){AD=ps.length?advise(joinDays(ps,dates),adSchedule(ps,dates)):null;adKey=key}
    adPaint(dates)}
  catch(e){console.error(e);AD=null;adKey=adDrawn='';$('abody').hidden=true;adShow('Advice','',`Advice could not be worked out: ${e.message}`)}}
function adPaint(dates){
  const f=AD,now_=adKey+document.body.clientWidth;
  if(!f){adShow(`0 of ${ADVICE.minDays} days logged so far`,`A day counts when at least ${ADVICE.goodHours} hours were logged. Today counts once it is over.`);$('abody').hidden=true;return}
  const on=k=>nice(k).slice(4);
  adShow(headline(f),`From ${count(f.dates.length,'date')}, ${on(f.dates[0].k)} to ${on(f.dates.at(-1).k)}. ${f.enough?'':`A day counts when at least ${ADVICE.goodHours} hours were logged. `}This is advice only: you make changes in Navien’s app, and this program never changes the heater.`);
  $('abody').hidden=false;adPrompt();
  if(now_===adDrawn)return;adDrawn=now_;
  $('asug').hidden=!f.suggestions.length;
  $('asug').innerHTML=f.suggestions.map(s=>`<li><h3>${esc(s.title)}</h3><p>${esc(s.why)}</p>${s.change?`<p class="do"><b>Change:</b> ${esc(s.change)}</p>`:''}<p><b>${s.change?'Trade-off':'What you can do'}:</b> ${esc(s.tradeoff)}</p>${s.saves>=.5?`<p class="sub">The heating element runs described here used about ${Math.round(s.saves)} kWh a week. A change may not save all of it.</p>`:''}</li>`).join('');
  $('a-times').hidden=$('a-why').hidden=$('a-hours').hidden=!f.describe;
  if(!f.describe)return;
  $('atimes').innerHTML=f.need.groups.map(g=>(f.need.split?`<h4>${g.label}</h4>`:'')+(g.windows.length?`<div class="scroll" tabindex="0" role="region" aria-label="Usual hot water times, ${g.name.toLowerCase()}"><table><thead><tr><th>Time</th><th>Used on</th><th>Size</th><th>Water low on</th></tr></thead><tbody>${g.windows.map(w=>`<tr><td>${usualTime(w)}</td><td>${w.used} of ${w.of}</td><td>${sizeOf({F:w.size})}</td><td>${w.low} of ${w.lowOf}</td></tr>`).join('')}</tbody></table></div>`
    :`<p class="sub">No time of day stands out: hot water use does not start at the same time on enough dates.</p>`)).join('')+(f.need.split?'':`<p class="sub">${f.need.oneKind?'All days are shown together, because Settings counts every day of the week as the same kind.':'Weekdays and weekends are shown together until there are enough of each.'}</p>`);
  $('awn').textContent=f.causes.length?`${f1(f.total)} kWh in all was used while the heating element ran. The heat pump often runs at the same time, and its share is included.`:'The heating element did not run on these dates.';
  $('aww').hidden=!f.causes.length;
  $('awb').innerHTML=f.causes.map(c=>`<tr><td>${c.label}</td><td>${c.times}</td><td>${f1(c.hours)}</td><td>${f1(c.kwh)}</td><td>${c.share<.005?'under 1':Math.round(c.share*100)}%</td></tr>`).join('');
  $('a-hours').hidden=!f.total;if(f.total)adChart(f)}
const AD_KINDS=[['scheduled','var(--hot)','At a scheduled change'],['draw','var(--cold)','During or after hot water use'],['other','var(--mut)','Anything else']];
function adChart(f){const e=$('achart'),w=e.clientWidth,H=240,keep=[M.l,M.r,M.t,M.b];M.l=40;M.r=10;M.t=14;M.b=26;
  const tot=f.hourly.map(h=>h.scheduled+h.draw+h.other),mx=Math.max(1,...tot),st=[.5,1,2,5,10,20,50,100].find(v=>mx/v<=5)||200,F=frame(w,H,0,mx*1.08,st,'',false),bw=F.X(1)-F.X(0),usual=f.need.groups.flatMap(g=>g.windows);
  let s=F.s;
  // Usual times are shaded behind the bars, in two parts when one runs past midnight.
  for(const u of usual){const a=u.from/60,b=a+u.length/60;for(const[x,y]of b>24?[[a,24],[0,b-24]]:[[a,b]])s+=`<rect x="${F.X(x)}" y="${M.t}" width="${F.X(y)-F.X(x)}" height="${H-M.t-M.b}" fill="var(--shade)"/>`}
  f.hourly.forEach((h,i)=>{let base=0;for(const[k,c]of AD_KINDS){if(h[k]>mx*.004)s+=`<rect x="${F.X(i)+1}" y="${F.Y(base+h[k])}" width="${Math.max(1,bw-2)}" height="${F.Y(base)-F.Y(base+h[k])}" fill="${c}"/>`;base+=h[k]}});
  markup($('akey'),AD_KINDS.filter(([k])=>f.hourly.some(h=>h[k]>0)).map(([,c,n])=>`<span><i class="box" data-style="background:${c}"></i>${n}</span>`).join('')+(usual.length?'<span><i class="box shade"></i>Usual hot water times</span>':''));
  $('ahn').textContent=`kWh in each hour of the day, added up over ${count(f.dates.length,'date')}.`;
  put(e,w,H,s+hours(F.X,H-7,w));
  hover(e,F.X,H,24,i=>`${clock(i)}–${clock(i+1)}\n${f1(tot[i])} kWh in all${AD_KINDS.filter(([k])=>f.hourly[i][k]>0).map(([k,,n])=>`\n${n} ${f1(f.hourly[i][k])}`).join('')}`);
  [M.l,M.r,M.t,M.b]=keep}
// The goal, the notes and the prompt made from them.
function adPrompt(){
  document.querySelectorAll('#agoal button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.g===S.goal));
  if(document.activeElement!==$('anotes'))$('anotes').value=S.notes;
  const text=AD?aiPrompt(AD,S.goal,S.notes,heater):'';
  $('apbox').hidden=!text;$('acopy').disabled=!text;
  if(!text)$('acs').textContent=`Available after ${ADVICE.minDays} logged days.`;
  else if($('aprompt').value!==text){$('aprompt').value=text;$('acs').textContent=''}}
$('agoal').onclick=e=>{const g=e.target.dataset.g;if(g){S.goal=g;save();adPrompt()}};
$('anotes').oninput=e=>{S.notes=e.target.value;save();adPrompt()};
// navigator.clipboard only exists over https or on this computer itself; the page is often served over plain http.
$('acopy').onclick=async()=>{const t=$('aprompt'),done=()=>{$('acs').textContent='Copied. Paste it into your assistant.'};
  try{if(navigator.clipboard){await navigator.clipboard.writeText(t.value);return done()}}catch{}
  t.focus({preventScroll:true});t.select();let ok=false;try{ok=document.execCommand('copy')}catch{}
  if(ok)done();else $('acs').textContent='Could not copy. The prompt is selected: press Ctrl+C, or Cmd+C on a Mac.'};

/* ---------- tabs ---------- */
const TABS=['now','history','advice','settings'],tabOf=h=>TABS.includes(h.slice(1))?h.slice(1):'now',place_={};
function drawHistory(){if(!LIST)return;if(!D){if(!wantH){wantH=true;$('find').textContent='Loading readings…';go()}return}
  if(hstale){hstale=false;if(D.coarse)scan()}render()}
function draw(){
  if(tab==='history')return drawHistory();
  if(!gest)hide();syncControls();
  if(tab==='advice'){readHeater();return drawAdvice()}
  if(tab==='settings'){showHeater();readHeater();return drawPreview()}
  if(LIST)nowState();drawTank();drawToday()}
function showTab(name){if(name===tab)return;endGesture();if(tab)place_[tab]=scrollY;hide();tab=name;document.body.dataset.tab=name;
  for(const n of TABS){const b=$('t-'+n),on=n===name;b.setAttribute('aria-selected',on);b.tabIndex=on?0:-1;$('p-'+n).hidden=!on}
  tops();const was=auto;auto=drawnW===document.body.clientWidth;try{draw()}finally{auto=was}
  scrollTo({top:place_[name]||0,behavior:'instant'})}
// How much of the window the rows that stick to the top cover, so that jumps land below them.
function tops(){const a=$('tabs').offsetHeight,d=document.documentElement.style;d.setProperty('--tabh',a+'px');d.setProperty('--barh',a+(tab==='history'?$('bar').offsetHeight:0)+8+'px')}
$('tabs').onclick=e=>{const n=e.target.closest('[role=tab]')?.dataset.tab;if(n&&n!==tab)location.hash=n};
$('tabs').onkeydown=e=>{const i=TABS.indexOf(e.target.dataset.tab);if(i<0)return;const n=TABS.length,j={ArrowRight:(i+1)%n,ArrowLeft:(i+n-1)%n,Home:0,End:n-1}[e.key];if(j==null)return;e.preventDefault();$('t-'+TABS[j]).focus({preventScroll:true});location.hash=TABS[j]};
history.scrollRestoration='manual';
addEventListener('hashchange',()=>showTab(tabOf(location.hash)));
addEventListener('scroll',hide,{passive:true});
restore(lsGet());runRows();
$('body').hidden=true;syncControls();
{const o=new ResizeObserver(tops);o.observe($('tabs'));o.observe($('bar'))}
// Redraw when the width, the pixel density or the colors change.
let width=0,tm;const again=()=>{clearTimeout(tm);tm=setTimeout(()=>{seen='';const was=auto;auto=false;try{draw()}finally{auto=was}},120)};
new ResizeObserver(()=>{const w=document.body.clientWidth;if(w===width)return;const first=!width;width=w;if(!first)again()}).observe(document.body);
const retheme=()=>{PAL=null;if(NX){palette();drawTank()}};
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',retheme);new MutationObserver(retheme).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
addEventListener('resize',drawTank);
showTab(tabOf(location.hash));
tick();setInterval(tick,EVERY);
