/* Browser-like integration regression for saved catch -> visible Leaflet pins.
 * Runs in Node with faked DOM, IndexedDB and Leaflet; never accesses user data.
 */
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const listeners=new Map(), registry=new Map();
class Element {
 constructor(tag){this.tagName=tag;this.children=[];this.hidden=false;this.value='';this.textContent='';this.style={};this.className='';this.disabled=false;}
 set id(v){this._id=v;if(v)registry.set(v,this);}
 get id(){return this._id||'';}
 append(...items){this.children.push(...items);}
 replaceChildren(...items){this.children=[...items];}
 insertBefore(item){this.children.push(item);}
 addEventListener(type,fn){this['on'+type]=fn;}
 setAttribute(key,val){this[key]=val;}
 get classList(){return {add(){},remove(){},toggle(){}};}
}
const main=new Element('main');
for(const id of ['screen-settings','screen-log','screen-gallery','df-map-search','df-map-status']){
 const el=new Element('div');el.id=id;
}
const fakeDocument={
 readyState:'complete',
 createElement(tag){return new Element(tag);},
 getElementById(id){return registry.get(id)||null;},
 querySelector(sel){return sel==='main'?main:null;},
 addEventListener(type,fn){(listeners.get(type)||listeners.set(type,[]).get(type)).push(fn);},
 dispatchEvent(event){for(const fn of listeners.get(event.type)||[])fn(event);}
};
const saved=[{id:'first',species:'Bass',latitude:38.8895,longitude:-77.0353,
 capturedAt:'2026-10-01T10:00:00Z',locationSource:'manual'}];
const indexedDB={
 open(){
  const req={};
  queueMicrotask(()=>{
   req.result={
    objectStoreNames:{contains:()=>true},close(){},
    transaction(){
     const tx={objectStore(){return {openCursor(){
      const get={},rows=[...saved];let i=0;
      function next(){queueMicrotask(()=>{
       get.result=i<rows.length?{value:rows[i++],continue:next}:null;
       get.onsuccess?.();if(!get.result)tx.oncomplete?.();
      });}
      next();
      return get;
     }};}};
     return tx;
    }
   };
   req.onsuccess?.();
  });
  return req;
 }
};
const spots=[];
const calls={created:0,markers:0,center:null,fit:0,icons:[],viewport:[]};
const leaflet={
 map(){calls.created++;return {remove(){calls.removed=(calls.removed||0)+1;},
  setView(coords){calls.center=coords;return this;},
  fitBounds(){calls.fit++;calls.viewport.push('fit');return this;},
  removeLayer(){},invalidateSize(){calls.viewport.push('size');},
 };},
 featureGroup(){const layer={pins:[],addLayer(pin){this.pins.push(pin);},
  addTo(){calls.markers=this.pins.length;return this;},
  getBounds(){return {pad(){return this;}}}
 };return layer;},
 marker(coords){return {coords,bindPopup(){return this;},openPopup(){return this;}};},
 divIcon(opts){calls.icons.push(opts.html);return opts;},
 tileLayer(){return {on(name,fn){calls[name]=fn;return this;},addTo(){return this;}};}
};
const windowObj={__DF_CATCH_APP_BOOT:{initialized:true},L:leaflet,
 DistrictFlatwaterSpots:{getAll:async()=>spots},DistrictFlatwaterNative:{isNative:true},addEventListener(){}};
const sandbox={window:windowObj,document:fakeDocument,indexedDB,
 navigator:{onLine:true},console,Date,Map,Number,String,Array,Math,Promise,
 requestAnimationFrame:fn=>fn(),CustomEvent:class {constructor(type,opts){this.type=type;this.detail=opts?.detail;} },
 L:leaflet};
vm.runInNewContext(readFileSync('map-utils.js','utf8'),sandbox,{filename:'map-utils.js'});
vm.runInNewContext(readFileSync('phase3.js','utf8'),sandbox,{filename:'phase3.js'});
const flush=async()=>{for(let i=0;i<18;i++)await new Promise(resolve=>setImmediate(resolve));};
await flush();
const mapScreen=registry.get('screen-map');
assert.ok(mapScreen,'Map screen initialized');
mapScreen.hidden=false;
fakeDocument.dispatchEvent({type:'df-tab-change',detail:{name:'map'}});
await flush();
assert.equal(calls.created,1,'Map initializes when opened');
assert.equal(calls.markers,1,'Initial saved catch creates one marker');
assert.ok(registry.get('df-map-list'),'Saved location list has the DOM ID required by renderLocations');
assert.equal(registry.get('df-map-list').children.length,1,'Initial GPS location appears in saved list');

const newer={id:'second',species:'Trout',latitude:35.11,longitude:-80.92,
 capturedAt:'2026-11-04T12:00:00Z',locationSource:'manual'};
saved.push(newer);
fakeDocument.dispatchEvent({type:'df-catches-changed',detail:{
 kind:'save',id:newer.id,catch:{...newer}
}});
assert.equal(calls.markers,2,'New saved GPS pin added synchronously while app remains open');
assert.equal(registry.get('df-map-list').children.length,2,'New saved location appears in list without restart');
await flush();
assert.equal(calls.created,1,'Existing Leaflet map is retained');
assert.equal(calls.markers,2,'Database reconciliation does not remove the new pin');

const relocated={...newer,latitude:29.76,longitude:-95.36};
saved[1]=relocated;
fakeDocument.dispatchEvent({type:'df-catches-changed',detail:{
 kind:'update',id:newer.id,catch:relocated
}});
assert.equal(calls.markers,2,'Edited catch has exactly two unique pins');
await flush();
assert.equal(calls.markers,2);

const filter=registry.get('df-map-search');
filter.value='bass';
const latest={id:'third',species:'Pike',latitude:42.36,longitude:-71.06,
 capturedAt:'2026-11-04T13:00:00Z',locationSource:'photo-exif'};
saved.push(latest);
fakeDocument.dispatchEvent({type:'df-catches-changed',detail:{kind:'save',id:latest.id,catch:latest}});
assert.equal(filter.value,'','Stale species filter cleared for new catch');
assert.equal(calls.markers,3,'New species pin is visible immediately');
assert.equal(registry.get('df-map-list').children.length,3,'Species filter reset keeps all saved locations listed');
await flush();
assert.equal(calls.markers,3);

saved.splice(1,1);
fakeDocument.dispatchEvent({type:'df-catches-changed',detail:{kind:'delete',id:'second'}});
assert.equal(calls.markers,2,'Deleted catch pin removed without restart');
await flush();
assert.equal(calls.created,1);
console.log('Live catch save/edit/delete -> visible GPS map integration passed');

spots.push({id:'green',name:'Fished lake',status:'fished',latitude:39,longitude:-77},{id:'yellow',name:'New lake',status:'want',latitude:40,longitude:-78});
fakeDocument.dispatchEvent({type:'df-spots-changed'});await flush();
assert.equal(calls.markers,2,'Catch map excludes saved spot pins');
calls.icons=[];registry.get('df-mode-spots').onclick();await flush();
assert.equal(calls.markers,2,'Saved spots map excludes catch pins');
assert.ok(calls.icons.some(x=>x.includes('df-pin-fished')),'Fished pin uses green class');
assert.ok(calls.icons.some(x=>x.includes('df-pin-want')),'Want to try pin uses yellow class');
assert.equal(registry.get('df-map-filters').hidden,true);
assert.equal(registry.get('df-mode-spots')['aria-pressed'],'true');
// Saving a spot happens on another screen: never fit a zero-sized hidden map.
mapScreen.hidden=true;
const fitBeforeHiddenSave=calls.fit;
spots.push({id:'added',name:'Added while hidden',status:'want',latitude:38.9,longitude:-77.1});
fakeDocument.dispatchEvent({type:'df-spots-changed'});await flush();
assert.equal(calls.fit,fitBeforeHiddenSave,'Saving a spot must not fit the hidden map');
mapScreen.hidden=false;calls.viewport=[];
fakeDocument.dispatchEvent({type:'df-tab-change',detail:{name:'map'}});await flush();
assert.equal(calls.markers,3,'New spot appears on returning to Map without retoggling');
assert.ok(calls.fit>fitBeforeHiddenSave,'Returning to Map fits all saved spots');
const fitIndex=calls.viewport.indexOf('fit');
assert.ok(fitIndex>0&&calls.viewport[fitIndex-1]==='size','Refresh visible map size before fitting bounds');
spots.pop();fakeDocument.dispatchEvent({type:'df-spots-changed'});await flush();
spots[1].status='fished';calls.icons=[];
fakeDocument.dispatchEvent({type:'df-spots-changed'});await flush();
assert.ok(calls.icons.every(x=>x.includes('df-pin-fished')),'Status edit recolors pins immediately');
spots.splice(0);fakeDocument.dispatchEvent({type:'df-spots-changed'});await flush();
assert.equal(calls.markers,0,'Deleting saved spots clears map');
registry.get('df-mode-catches').onclick();await flush();
assert.equal(calls.markers,2,'Switching back restores catch pins');
assert.equal(registry.get('df-map-filters').hidden,false);
assert.equal(calls.created,1,'Toggle reuses map');
console.log('Map toggle, status colors, live spot edits/deletes and catch isolation passed');

const retry=registry.get('df-load-map');
const lateError=calls.tileerror;
lateError();
assert.equal(retry.hidden,false);
assert.equal(retry.disabled,false);
retry.onclick();await flush();
assert.equal(calls.removed,1);
assert.equal(calls.created,2);
lateError();
assert.equal(retry.hidden,true,'Old tile failures cannot affect the replacement');
const navigate=async name=>{
 mapScreen.hidden=name!=='map';
 fakeDocument.dispatchEvent({type:'df-tab-change',detail:{name}});await flush();
};
await navigate('log');
assert.equal(calls.removed,2);
const realLoader=windowObj.dfLoadLeaflet;
let finish;
windowObj.dfLoadLeaflet=()=>new Promise(resolve=>{finish=resolve;});
await navigate('map');
await navigate('log');
finish();await flush();
assert.equal(calls.created,2,'Never initialize a hidden map');
windowObj.dfLoadLeaflet=realLoader;
await navigate('map');
assert.equal(calls.created,3);
assert.equal(calls.markers,2);
console.log('Tile retry, cleanup, delayed launch and return passed');
