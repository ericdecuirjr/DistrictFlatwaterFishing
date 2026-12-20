import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {indexedDB} from 'fake-indexeddb';

const source=readFileSync(new URL('./app.js',import.meta.url),'utf8');
const db=await new Promise((ok,fail)=>{
 const req=indexedDB.open('fishing-mode');
 req.onupgradeneeded=()=>req.result.createObjectStore('trips',{keyPath:'id'});
 req.onsuccess=()=>ok(req.result);
 req.onerror=()=>fail(req.error);
});
const ctx=vm.createContext({db,TRIPS:'trips',URLSearchParams,AbortController,setTimeout,clearTimeout,
 document:{hidden:false},activeTrip:null,$:()=>({querySelectorAll:()=>[]}),notify:msg=>assert.fail(msg)});
function load(a,b){
 const begin=source.indexOf(a),end=source.indexOf(b,begin);
 assert(begin>=0&&end>begin);
 vm.runInContext(source.slice(begin,end),ctx);
}
load('function validSpotCoordinates','function spotLinkUrl');
load('function tripRows','function removeTrip');
load('function changeTrip','function fillConditions');
const min=60000,at=Date.UTC(2026,11,1,12),iso=m=>new Date(at+m*min).toISOString();
const t={id:'1',name:'Creek',startedAt:iso(0),endedAt:iso(80),siteId:'s',
 events:[[0,'Fly',false],[20,'Fly',true],[40,'Fly',false],[50,'Worm',false],[70,'Fly',false]]
 .map(([m,lure,paused])=>({at:at+m*min,lure,paused}))};
ctx.validateFishingTrip(t);
assert.throws(()=>ctx.validateFishingTrip({...t,events:[...t.events].reverse()}));
assert.throws(()=>ctx.validateFishingTrip({...t,marks:[{at,latitude:99,longitude:1}]}));
const rows=[12,18].map((lengthIn,i)=>({lure:'Fly',lengthIn,species:'Trout',capturedAt:iso(i*10)}));
const stats=ctx.tripStats(t,rows);
assert.equal(stats.rate,'2.00');
assert.equal(ctx.tripClock(stats.elapsed),'01:00:00');
assert.equal(stats.tackle.get('fly').ms,40*min);
assert.equal(stats.tackle.get('worm').count,0);
assert.equal(stats.tackle.get('worm').ms,20*min);
assert.equal(stats.longest.lengthIn,18);
assert.equal(stats.peak[1],2);
assert.equal(ctx.tripStats(t,[]).rate,'0.00');
assert.equal(ctx.tripStats({...t,endedAt:null,events:t.events.slice(0,2)},[],at+80*min).elapsed,20*min);
assert.equal(ctx.tripStats({...t,events:undefined},[]).elapsed,80*min);
await ctx.putTrip({...t,endedAt:null});
await Promise.all([ctx.changeTrip('1',r=>{r.notes='Good day';}),ctx.changeTrip('1',r=>{r.rating='5';})]);
const [saved]=await ctx.tripRows();
assert.equal(saved.rating,'5');assert.equal(saved.notes,'Good day');
assert.equal(await ctx.changeTrip('deleted',()=>{}),undefined);
ctx.spotRows=async()=>[{id:'s',latitude:39.1234,longitude:-77.1234}];
load('// USGS station assignments','function validateSpot(');
let requests=0;
ctx.fetch=async url=>{
 requests++;
 assert.equal(new URL(url).searchParams.get('latitude'),'39.12');
 return {ok:true,json:async()=>({current:{temperature_2m:50,wind_speed_10m:4,cloud_cover:0}})};
};
await ctx.snapshot(saved,'Start');
const [updated]=await ctx.tripRows();
assert.match(updated.snapshots[0].text,/50°F air.*4 mph wind.*0% cloud/);
await ctx.snapshot(updated);
assert.equal(requests,1);
ctx.fetch=async()=>{throw Error('offline');};
await ctx.snapshot(updated,'End');
const [final]=await ctx.tripRows();
assert.match(final.snapshots[1].text,/unavailable/);
assert.equal(final.rating,'5');
ctx.spotRows=async()=>[{id:'s',gauge:{id:'07387040',role:'direct'}}];
ctx.fetch=async url=>{
 const u=new URL(url);
 if(u.hostname==='api.tidesandcurrents.noaa.gov'){
  const predictions=[-2,4].map((h,i)=>({type:i?'H':'L',v:i?'1.2':'-0.25',t:new Date(Date.now()+h*3600000).toISOString().slice(0,16).replace('T',' ')}));
  return {ok:true,json:async()=>({predictions})};
 }
 const properties={monitoring_location_id:'USGS-07387040',time:new Date(Date.now()-60000).toISOString(),parameter_code:'00480',unit_of_measure:'ppt',value:'3'};
 return {ok:true,json:async()=>({features:[{properties}]})};
};
await ctx.snapshot(final,'End');
assert.match((await ctx.tripRows())[0].snapshots.at(-1).text,/Salinity 3 ppt.*NOAA 8765251 predicted tide .*Rising/);
db.close();
console.log('Fishing mode timing, reports, legacy records, atomic updates and snapshots passed');
