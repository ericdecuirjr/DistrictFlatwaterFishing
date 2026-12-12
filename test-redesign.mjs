import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {indexedDB} from 'fake-indexeddb';
const read=path=>readFileSync(path,'utf8');
const html=read('index.html'),app=read('app.js');
const ids=[...html.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
assert.equal(ids.length,new Set(ids).size);
for(const [,id] of app.matchAll(/\$\('([^']+)'\)/g))assert(ids.includes(id),id);
assert.deepEqual(ids.filter(id=>id.startsWith('tab-')),['tab-home','tab-map','tab-log','tab-gallery','tab-more']);
for(const file of ['stream.webp','lake.webp','midday.webp','moonlight.webp']){
 assert(read('build-web.mjs').includes(file)&&read('sw.js').includes(file));
 assert.equal(readFileSync(file).toString('ascii',8,12),'WEBP');
}
const db=await new Promise((ok,bad)=>{
 const r=indexedDB.open('redesign');
 r.onupgradeneeded=()=>r.result.createObjectStore('catches',{keyPath:'id'});
 r.onsuccess=()=>ok(r.result);r.onerror=()=>bad(r.error);
});
const ctx=vm.createContext({db,STORE:'catches'});
for(const [start,end] of [['function groupMatch','function chipGroup'],['function toggleCatchFavorite','function openPhoto']])
 vm.runInContext(app.slice(app.indexOf(start),app.indexOf(end)),ctx);
const a={id:'1',species:'Brown trout',lengthIn:12,photo:new Blob(['photo']),favoriteSpot:true,tripId:'trip1',latitude:39};
assert(ctx.groupMatch(a,'trout')&&!ctx.groupMatch(a,'bass')&&!ctx.groupMatch(a,'favorites'));
assert(ctx.groupMatch({species:'Largemouth bass'},'bass'));
const best=ctx.recordLengths([a,{species:'brown TROUT',lengthIn:14},{species:'Trout',lengthIn:null}]);
assert.equal(best.get('brown trout'),14);assert(!best.has('trout'));
assert(ctx.scenicWater({name:'Sleeter Lake'}));assert(!ctx.scenicWater({name:'Morgan Run'}));
db.transaction('catches','readwrite').objectStore('catches').put(a);
const get=()=>new Promise(ok=>{const q=db.transaction('catches').objectStore('catches').get('1');q.onsuccess=()=>ok(q.result);});
await ctx.toggleCatchFavorite('1');
const saved=await get();
assert(ctx.groupMatch(saved,'favorites'));assert.equal(saved.tripId,a.tripId);assert.equal(saved.latitude,a.latitude);
assert.equal(await saved.photo.text(),'photo');assert(saved.favoriteSpot);
await ctx.toggleCatchFavorite('1');assert.equal((await get()).favoriteCatch,false);
await assert.rejects(ctx.toggleCatchFavorite('missing'));
db.close();
console.log('Navigation, assets, filters, records and favorite updates passed');

const scene=vm.runInNewContext('('+app.match(/function homeScene[^]+?\n}/)[0]+')');
assert.deepEqual(Array.from({length:24},(_,i)=>scene(i)),
 ['night','morning','midday','evening','night'].flatMap((v,i)=>Array([5,5,7,3,4][i]).fill(v)));
