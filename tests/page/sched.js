// Used by test_schedule.py: reads a schedule.json text on stdin and prints what the page makes of it.
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const c=vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../../src/nwp500_monitor/page/calc.js'),'utf8')+';globalThis.parseSched=parseSched',c);
try{console.log(JSON.stringify({entries:c.parseSched(fs.readFileSync(0,'utf8'))}))}catch(e){console.log(JSON.stringify({error:e.message}))}
