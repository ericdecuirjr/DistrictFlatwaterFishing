import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {indexedDB} from 'fake-indexeddb';
const elements=new Map();
const $=id=>{if(!elements.has(id))elements.set(id,{disabled:false,value:'',textContent:''});return elements.get(id);};
const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('restore-tests');r.onupgradeneeded=()=>{r.result.createObjectStore('catches',{keyPath:'id'});r.result.createObjectStore('trips',{keyPath:'id'});r.result.createObjectStore('spots',{keyPath:'id'});};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const write=record=>new Promise((r,j)=>{const tx=db.transaction('catches','readwrite');tx.objectStore('catches').put(record);tx.oncomplete=r;tx.onabort=()=>j(tx.error);});
const getAll=()=>new Promise(r=>{const q=db.transaction('catches').objectStore('catches').getAll();q.onsuccess=()=>r(q.result);});
const source=readFileSync('app.js','utf8');
const messages=[];let confirmed=true;
const context=vm.createContext({db,URL,STORE:'catches',TRIPS:'trips',SPOTS:'spots',Event:class{},renderTrips:async()=>{},$,getAll,Blob,Uint8Array,atob,confirm:()=>confirmed,notify:(...m)=>messages.push(m),refreshStats:async()=>{},tab:()=>{},document:{dispatchEvent(){}},CustomEvent:class{}});
vm.runInContext(source.slice(source.indexOf('function validSpotCoordinates'),source.indexOf('let spotEditingId')),context);
vm.runInContext(source.slice(source.indexOf('function dataUrlToBlob'),source.indexOf('async function storageHealth')),context);
const row=(id,species='Bass')=>({id,species,capturedAt:'2026-01-01T12:00:00Z',photoDataUrl:'data:image/png;base64,aGVsbG8=',latitude:0,longitude:0,spotName:'Cove',favoriteSpot:true,photoMeasurement:{estimated:true}});
const restore=rows=>context.importBackup({size:100,text:async()=>JSON.stringify({application:'district-flatwater-fishing',formatVersion:1,catches:rows})});
await write({id:'old',species:'Original',photo:new Blob(['original']),unknownField:'preserve'});
await restore([row('new'),{...row('bad'),photoDataUrl:'invalid'}]);
assert.equal((await getAll()).length,1,'invalid late row must prevent every write');
await restore([row('duplicate'),row('duplicate')]);assert.equal((await getAll()).length,1);
confirmed=false;await restore([row('cancelled')]);assert.equal((await getAll()).length,1);confirmed=true;
await restore([row('old','Overwritten'),row('new')]);
let rows=await getAll();assert.equal(rows.length,2);assert.equal(rows.find(r=>r.id==='old').unknownField,'preserve');assert.equal(rows.find(r=>r.id==='old').species,'Original');assert.equal(rows.find(r=>r.id==='new').favoriteSpot,true);
await restore([row('new')]);assert.equal((await getAll()).length,2);
// Inject a failure after the first add: the whole transaction must roll back.
const originalDb=context.db;
context.db={transaction(...args){const tx=originalDb.transaction(...args),original=tx.objectStore.bind(tx);tx.objectStore=(name)=>{const store=original(name),add=store.add.bind(store);store.add=record=>{if(record.id==='rollback-b'){tx.abort();return;}return add(record);};return store;};return tx;}};
await restore([row('rollback-a'),row('rollback-b')]);assert.equal((await getAll()).length,2);
const mapContext=vm.createContext({window:{}});vm.runInContext(readFileSync('map-utils.js','utf8'),mapContext);
const locs=mapContext.window.DistrictFlatwaterMapUtils.locations;
assert.equal(locs([row('a'),{...row('b'),favoriteSpot:false}], 'bass',{favoriteOnly:true,spot:'cOvE'}).length,1);
assert.equal(locs([{...row('a'),lure:'Spinnerbait'}],'',{lure:'spinner'}).length,1);
assert.equal(locs([row('a')],'',{spot:'unknown'}).length,0);
await context.importBackup({size:100,text:async()=>JSON.stringify({application:'district-flatwater-fishing',formatVersion:1,catches:[],trips:[{id:'restored-trip',name:'Restored',startedAt:'2026-01-01T12:00:00Z',endedAt:null}]})});
const trips=await new Promise(r=>{const q=db.transaction('trips').objectStore('trips').getAll();q.onsuccess=()=>r(q.result);});assert.equal(trips.length,1);assert.ok(trips[0].endedAt,'restored trips cannot silently become active');
await context.importBackup({size:100,text:async()=>JSON.stringify({application:'district-flatwater-fishing',formatVersion:1,catches:[row('must-not-save')],spots:[{id:'bad'}]})});assert.ok(!(await getAll()).some(c=>c.id==='must-not-save'));
const legacySpot={id:'spot',name:'Launch',waterbody:'Lake',status:'want',access:'Trail',launch:'Ramp',latitude:39,longitude:-77};
const plannedSpot={...legacySpot,id:'planned',plan:{
 trailhead:'North parking',latitude:39.1,longitude:-77.2,hikeMiles:2.5,
 gaugeUrl:'https://waterdata.usgs.gov/example',regulationsUrl:'https://dwr.virginia.gov/fishing/regulations/'
}};
const restoreSpots=(spots,catches=[])=>context.importBackup({size:100,text:async()=>JSON.stringify({
 application:'district-flatwater-fishing',formatVersion:1,catches,spots
})});
const getSpots=()=>new Promise(r=>{const q=db.transaction('spots').objectStore('spots').getAll();q.onsuccess=()=>r(q.result);});
await restoreSpots([legacySpot,plannedSpot]);
let spots=await getSpots();
assert.deepEqual(spots.find(s=>s.id==='spot'),legacySpot,'Older backups restore without a trip plan');
assert.deepEqual(spots.find(s=>s.id==='planned'),plannedSpot,'Trip planning fields survive restore');
await restoreSpots([{...plannedSpot,plan:{...plannedSpot.plan,hikeMiles:3}}]);
assert.deepEqual((await getSpots()).find(s=>s.id==='planned'),plannedSpot,'Restore keeps the plan already on the device');
await restoreSpots([{...plannedSpot,id:'unsafe',plan:{...plannedSpot.plan,gaugeUrl:'javascript:alert(1)'}}],[row('unsafe-catch')]);
assert.equal((await getSpots()).length,2,'Unsafe imported links reject the entire restore');
assert.ok(!(await getAll()).some(c=>c.id==='unsafe-catch'));
console.log('Validation, cancellation, conflicts, repeat restore, atomic rollback, legacy spots and trip plans passed');


const tracked={id:'route-trip',name:'Morning',startedAt:'2026-07-02T12:00:00Z',endedAt:null,
 notes:'Wind dropped',rating:'4',events:[{at:Date.parse('2026-07-02T12:00:00Z'),lure:'Jig',paused:false}],
 route:[{seq:1,segment:'a',at:Date.parse('2026-07-02T12:01:00Z'),latitude:39,longitude:-77,accuracy:7}]};
const routeBackup=trip=>context.importBackup({size:100,text:async()=>JSON.stringify({
 application:'district-flatwater-fishing',formatVersion:1,catches:[],trips:[trip],exportedAt:'2026-07-02T13:00:00Z'
})});
const readTrip=id=>new Promise(resolve=>{
 const q=db.transaction('trips').objectStore('trips').get(id);
 q.onsuccess=()=>resolve(q.result);
});
await routeBackup(tracked);
const restoredRoute=await readTrip(tracked.id);
assert.deepEqual(restoredRoute.route,tracked.route);
assert.equal(restoredRoute.notes,tracked.notes);
assert.equal(restoredRoute.endedAt,'2026-07-02T13:00:00Z');
await routeBackup({...tracked,id:'bad-route',route:[{...tracked.route[0],latitude:100}]});
assert.equal(await readTrip('bad-route'),undefined);
console.log('Trip route and notes restored without reactivating GPS, invalid route rejected');

const coastalSpot={...legacySpot,id:'coast',tideId:'8765251'};
const tideReading={id:'8765251',phase:'Falling',next:{type:'L',t:Date.parse('2026-01-01T16:00:00Z'),v:-0.3}};
const waterReading={id:'07387040',role:'direct',values:{'00480':{v:0,t:Date.parse('2026-01-01T11:45:00Z')}}};
await restoreSpots([coastalSpot],[{...row('coastal'),waterReading,tideReading}]);
assert.deepEqual((await getSpots()).find(s=>s.id==='coast'),coastalSpot);
const coastalCatch=(await getAll()).find(c=>c.id==='coastal');
assert.deepEqual(coastalCatch.tideReading,tideReading);
assert.deepEqual(coastalCatch.waterReading,waterReading);
await restoreSpots([{...legacySpot,id:'invalid',tideId:'1234'}],[row('invalid-station')]);
await restore([{...row('invalid-tide'),tideReading:{...tideReading,next:null}}]);
assert(!(await getAll()).some(c=>c.id.startsWith('invalid-')));
console.log('Coastal spot, salinity and predicted tide restore validation passed');
