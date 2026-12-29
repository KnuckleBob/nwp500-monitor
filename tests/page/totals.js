// Used by test_averages.py: totals the page's calc() gives for full readings and for 5-minute averages.
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const dir=process.argv[2],page=path.join(__dirname,'../../src/nwp500_monitor/page');
const c=vm.createContext({});
vm.runInContext(['calc.js','long.js'].map(f=>fs.readFileSync(path.join(page,f),'utf8')).join('\n')+
  ';globalThis.run=(texts,days,coarse)=>{const ps=texts.map(t=>coarse?widen(parse(t)):parse(t));D=joinDays(ps,days);S.from=days[0];S.to=days.at(-1);calc();'+
  'const sum=a=>a.reduce((x,y)=>x+y,0);return{hours:Q.H,low:Q.low,hp:Q.hp,el:Q.el,kwh:Q.hp+Q.el,slots:sum(Q.hh),mh:Q.mh,mk:Q.mk,min:Q.min,days:Q.list.map(d=>[d.H,d.hp+d.el])}}',c);
const days=fs.readdirSync(path.join(dir,'full')).sort().map(f=>f.slice(0,10));
const read=kind=>days.map(d=>fs.readFileSync(path.join(dir,kind,d+'.csv'),'utf8'));
console.log(JSON.stringify({full:c.run(read('full'),days,false),coarse:c.run(read('coarse'),days,true)}));
