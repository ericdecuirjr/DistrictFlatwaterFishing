import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const source=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const id='01646500',gauge={id,min:100,max:150,role:'proxy'},spot={name:'Lake',gauge};
const now=Date.UTC(2026,5,15,12);
const context={URL,URLSearchParams,AbortController,setTimeout,clearTimeout,$:()=>({}),spotRows:async()=>[spot],STORE:'catches'};
vm.runInNewContext(source.slice(source.indexOf('// USGS station assignments'),source.indexOf('function validateSpot(')),context);
const {gaugeNumber,validateGauge,observation,rating,flowChange,series,seasonal,attachWater,validReading,milesBetween}=context;
assert.equal(gaugeNumber('https://waterdata.usgs.gov/monitoring-location/USGS-01646500/'),id);
assert.equal(gaugeNumber('https://waterdata.usgs.gov/nwis/uv?site_no=01646500'),id);
assert.equal(gaugeNumber('https://fakeusgs.gov/monitoring-location/01646500/'),'');
assert.throws(()=>validateGauge({...gauge,min:151}));
assert.equal(milesBetween(39,-77,39,-77),0);
for(const [v,label] of [[95,'Marginal'],[150,'Preferred'],[161,'Unfavorable']])
 assert.equal(rating(spot,{v,t:now},now),label);
assert.equal(rating(spot,{v:130,t:now-7200001},now),'Unknown');
assert.equal(rating({},null),'Unknown');
const point=(h,v)=>({t:now-h*3600000,v});
assert.equal(flowChange([point(24,10),point(0,15)],24),5);
assert.equal(flowChange([point(21,10),point(0,15)],24),null);
const sample={monitoring_location_id:'USGS-'+id,parameter_code:'00060',unit_of_measure:'ft3/s',time:new Date(now).toISOString(),value:'120'};
assert.equal(observation({...sample,parameter_code:'00010',unit_of_measure:'deg C',value:'10'}).v,50);
assert.equal(observation({...sample,value:'Ice'}),undefined);
assert.equal(observation({...sample,value:null}),undefined);
const response=rows=>({ok:true,json:async()=>({features:rows.map(properties=>({properties}))})});
context.fetch=async url=>{
 assert.equal(new URL(url).searchParams.get('monitoring_location_id'),'USGS-'+id);
 return response([sample,{...sample,time:new Date(now+60000).toISOString()},{...sample,monitoring_location_id:'USGS-12345678'}]);
};
assert.equal((await series(id,1/24,'',now))['00060'].length,1);
const catchRow={id:'x',spotName:'lake',capturedAt:sample.time,updatedAt:'a'};
let saved,existing=catchRow;
context.db={transaction:()=>({objectStore:()=>({get:()=>{const req={result:existing};queueMicrotask(()=>req.onsuccess());return req;},put:r=>saved=r})})};
await attachWater(catchRow);
assert(validReading(saved.waterReading));
assert.equal(saved.waterReading.values['00060'].v,120);
existing=null;saved=null;await attachWater(catchRow);assert.equal(saved,null);
context.fetch=async()=>response(Array.from({length:45},(_,i)=>({...sample,value:'100',time:new Date(Date.UTC(2021+Math.floor(i/15),5,8+i%15)).toISOString().slice(0,10)})));
assert.match(await seasonal(id,point(0,120)),/120% of seasonal median/);
context.fetch=async()=>({ok:false,status:429});
await assert.rejects(series(id,7,'00060'),/429/);
console.log('Water checks passed');

// With a pending IndexedDB read, stale gauge actions must already be gone.
const detail={textContent:'Check water'},compare={replaceChildren(){this.cleared=true;}};
let release;
const pending=new Promise(resolve=>{release=resolve;});
const controls={'water-detail':detail,'water-compare':compare,'home-recent':{},
 'home-water':{},'home-target':{},'home-fetch':{},'wind-button':{},'flow-button':{},
 'wind-val':{},'pressure-val':{},'flow-val':{},sky:{},'window-pick':{},
 'home-weather':{replaceChildren(){}}};
const home=vm.createContext({
 $:key=>controls[key],cancelForecast:()=>{},getAll:()=>pending,spotRows:async()=>[],tripRows:async()=>[],
 renderOutlook:()=>{detail.textContent='Fresh controls';}
});
vm.runInContext('let homeRevision=0,conditionsRecoveryPending=false;'+source.slice(source.indexOf('async function renderHome()'),source.indexOf(' const rows=all.slice(0,3);'))+'}',home);
const loading=home.renderHome();
assert.equal(detail.textContent,'Loading saved spots…');
assert.equal(compare.cleared,true);
release([]);
await loading;
assert.equal(detail.textContent,'Fresh controls');
console.log('Previous gauge controls retired before asynchronous Home refresh');
