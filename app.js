/* App globals are scoped to prevent duplicate native/web script declaration crashes. */
(function districtFlatwaterCatchApp(){
'use strict';
if(window.__DF_CATCH_APP_BOOT) return;
window.__DF_CATCH_APP_BOOT={initialized:false,version:'4.8.4'};
/* District Flatwater Fishing — Phase 1. No frameworks or tracking. */
'use strict';
const VERSION = '4.8.4';
const DB_NAME = 'district-flatwater-catches-v1';
const STORE = 'catches';
const TRIPS = 'trips';
const SPOTS = 'spots';
const nativeBridge = () => window.DistrictFlatwaterNative;
const $ = id => document.getElementById(id);
let db, photoBlob = null, previewUrl = null, editingId = null, draft = emptyDraft();
let galleryUrls = [], toastTimer = null, contextToken = 0, aiPending = false, selectedMetadata = null, photoSelectionToken = 0;
let historicalCandidate = null, historicalRequest = null, historicalGeneration = 0;
function emptyDraft(){return {capturedAt:new Date().toISOString(),latitude:null,longitude:null,accuracy:null,weather:null,aiSuggestion:null,aiConfidence:null,scientificName:null,timeSource:'phone',locationSource:null};}
function notify(msg,error=false){const t=$('toast');t.textContent=msg;t.className='toast show'+(error?' error':'');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.className='toast',error?9500:4300);if(error){console.warn('[District Flatwater]',msg);const diag=$('diagnostic-output');if(diag){diag.hidden=false;diag.textContent=msg;}}}
function nowLocal(iso){const d=new Date(iso);const shift=d.getTimezoneOffset()*60000;return new Date(d.getTime()-shift).toISOString().slice(0,16);}
function localToIso(str){const d=new Date(str);return Number.isNaN(d.getTime())?null:d.toISOString();}
function prettyDate(iso){const d=new Date(iso);return Number.isNaN(d.getTime())?'Unknown date':d.toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});}
function shortDate(iso){const d=new Date(iso);return Number.isNaN(d.getTime())?'—':d.toLocaleDateString(undefined,{month:'short',day:'numeric'});}
/* Open without pinning version 1: prior native builds could create an empty
   IndexedDB database before the catch store existed. A version upgrade adds
   the missing store WITHOUT deleting the database or any other object stores. */
function openDb(){
  return new Promise((resolve,reject)=>{
    const boot=window.__DF_CATCH_APP_BOOT||{};
    function ensureStore(request){
      const database=request.result;
      if(!database.objectStoreNames.contains(SPOTS))database.createObjectStore(SPOTS,{keyPath:'id'});
      if(!database.objectStoreNames.contains(TRIPS))database.createObjectStore(TRIPS,{keyPath:'id'});
      let store;
      if(!database.objectStoreNames.contains(STORE)){
        store=database.createObjectStore(STORE,{keyPath:'id'});
      }else{
        store=request.transaction.objectStore(STORE);
      }
      if(!store.indexNames.contains('capturedAt'))store.createIndex('capturedAt','capturedAt');
      if(!store.indexNames.contains('species'))store.createIndex('species','species');
    }
    function finish(request,wasRepair){
      const database=request.result;
      if(!database.objectStoreNames.contains(STORE)){
        database.close();
        reject(Error('Catch storage setup did not create the catches store.'));
        return;
      }
      database.onversionchange=()=>database.close();
      boot.databaseVersion=database.version;
      if(wasRepair)boot.databaseRepair='Created missing catches store without clearing other storage.';
      resolve(database);
    }
    const request=indexedDB.open(DB_NAME);
    request.onupgradeneeded=()=>ensureStore(request);
    request.onerror=()=>reject(request.error||Error('Cannot open catch database.'));
    request.onsuccess=()=>{
      const database=request.result;
      if(database.objectStoreNames.contains(STORE)&&database.objectStoreNames.contains(TRIPS)&&database.objectStoreNames.contains(SPOTS)){
        finish(request,false);
        return;
      }
      const nextVersion=database.version+1;
      database.close();
      const repair=indexedDB.open(DB_NAME,nextVersion);
      repair.onupgradeneeded=()=>ensureStore(repair);
      repair.onerror=()=>reject(repair.error||Error('Could not repair missing catch storage.'));
      repair.onblocked=()=>{boot.storageWarning='Close other fishing app windows to finish a safe storage upgrade.';};
      repair.onsuccess=()=>finish(repair,true);
    };
  });
}
function getAll(){return new Promise((resolve,reject)=>{const req=db.transaction(STORE,'readonly').objectStore(STORE).getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function getOne(id){return new Promise((resolve,reject)=>{const req=db.transaction(STORE,'readonly').objectStore(STORE).get(id);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function putCatch(record){return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put(record);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}
function removeCatch(id){return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).delete(id);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}
function spotRows(){return new Promise((resolve,reject)=>{const r=db.transaction(SPOTS).objectStore(SPOTS).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
function writeSpot(record,remove=false){return new Promise((resolve,reject)=>{const tx=db.transaction(SPOTS,'readwrite'),store=tx.objectStore(SPOTS);if(remove)store.delete(record.id);else store.put(record);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>{};});}
const spotFields = {
 name:'spot-title', waterbody:'spot-waterbody', access:'spot-access', launch:'spot-launch',
 latitude:'spot-lat', longitude:'spot-lon', status:'spot-status', targetSpecies:'spot-target'
};
const spotPlanFields = {
 trailhead:'spot-trailhead', latitude:'spot-trailhead-lat', longitude:'spot-trailhead-lon',
 hikeMiles:'spot-hike', gaugeUrl:'spot-gauge-url', regulationsUrl:'spot-regulations-url'
};

function validSpotCoordinates(latitude,longitude){
 return (latitude===null&&longitude===null)||
  (Number.isFinite(latitude)&&Math.abs(latitude)<=90&&Number.isFinite(longitude)&&Math.abs(longitude)<=180);
}

// Stage A keeps an ordered log of fishing, tackle changes and pauses.
function tripEvents(t){
 return t.events?.length?t.events:[{at:Date.parse(t.startedAt),lure:'',paused:false}];
}
function tripStats(t,rows,now=Date.now()){
 const end=t.endedAt?Date.parse(t.endedAt):now,events=tripEvents(t);
 const tackle=new Map(),species=new Map(),periods=new Map();
 let elapsed=0,longest=null;
 function rig(name){
  const key=(name||'').trim().toLowerCase();
  if(!tackle.has(key))tackle.set(key,{name:name||'Unspecified',ms:0,count:0});
  return tackle.get(key);
 }
 events.forEach((e,i)=>{
  if(e.paused)return;
  const ms=Math.max(0,Math.min(end,events[i+1]?.at??end)-e.at);
  rig(e.lure).ms+=ms;elapsed+=ms;
 });
 for(const row of rows){
  rig(row.lure).count++;
  species.set(row.species,(species.get(row.species)||0)+1);
  const hour=new Date(row.capturedAt);hour.setMinutes(0,0,0);
  periods.set(+hour,(periods.get(+hour)||0)+1);
  if(row.lengthIn>(longest?.lengthIn||0))longest=row;
 }
 const best=[...tackle.values()].filter(v=>v.count&&v.name!=='Unspecified').sort((a,b)=>b.count-a.count)[0];
 const peak=[...periods].sort((a,b)=>b[1]-a[1])[0];
 return {elapsed,tackle,species,longest,best,peak,rate:elapsed? (rows.length*3600000/elapsed).toFixed(2):'—'};
}
function tripClock(ms){
 return [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,'0')).join(':');
}
// Route points are archived with their trip, never with general catch GPS.
function validFix(p){
 return p&&typeof p.segment==='string'&&p.segment.length>0&&p.segment.length<=64&&
  Number.isSafeInteger(p.seq)&&p.seq>0&&Number.isSafeInteger(p.at)&&p.at>0&&p.at<8640000000000000&&
  Number.isFinite(p.latitude)&&validSpotCoordinates(p.latitude,p.longitude)&&
  Number.isFinite(p.accuracy)&&p.accuracy>=0&&p.accuracy<=35;
}
function appendFixes(t,batch){
 const points=t.route??=[];
 let prev=points.at(-1);
 const latest=new Map();
 for(const p of points)latest.set(p.segment,p.seq);
 for(const p of batch){
  if(!validFix(p)||p.seq<=(latest.get(p.segment)||0))continue;
  if(prev&&prev.segment===p.segment){
   const seconds=(p.at-prev.at)/1000;
   const metres=milesBetween(prev.latitude,prev.longitude,p.latitude,p.longitude)*1609.344;
   if(seconds<=0||metres<Math.max(4,(p.accuracy+prev.accuracy)/2))continue;
   if(seconds<=180&&metres/seconds>20)continue;
  }
  points.push(p);prev=p;latest.set(p.segment,p.seq);
 }
}
function routeStats(points=[]){
 const legs=[];
 let miles=0,prev;
 for(const p of points){
  if(!prev||p.segment!==prev.segment||p.at<=prev.at||p.at-prev.at>180000)legs.push([]);
  else miles+=milesBetween(prev.latitude,prev.longitude,p.latitude,p.longitude);
  legs.at(-1).push(p);prev=p;
 }
 return {legs,miles};
}
function validateFishingTrip(t){
 if(t.route!==undefined&&(!Array.isArray(t.route)||!t.route.every(validFix)))throw Error('Invalid GPS route');
 const invalid=()=>{throw Error('Invalid fishing trip details');};
 const time=n=>Number.isFinite(n)&&Math.abs(n)<8640000000000000;
 if(t.events!==undefined){
  if(!Array.isArray(t.events)||!t.events.length)invalid();
  let last=Date.parse(t.startedAt);
  for(const e of t.events){
   if(!time(e?.at)||e.at<last||typeof e.paused!=='boolean'||typeof e.lure!=='string'||e.lure.length>120)invalid();
   last=e.at;
  }
 }
 for(const k of ['marks','snapshots']){
  if(t[k]===undefined)continue;
  if(!Array.isArray(t[k]))invalid();
  for(const entry of t[k]){
   if(!time(entry?.at))invalid();
   if(k==='marks'&&(!Number.isFinite(entry.latitude)||!validSpotCoordinates(entry.latitude,entry.longitude)))invalid();
   if(k==='snapshots'&&(typeof entry.text!=='string'||entry.text.length>1500))invalid();
  }
 }
 for(const k of ['target','notes','rating','siteName','siteId'])if(t[k]!=null&&typeof t[k]!=='string')invalid();
}

function spotLinkUrl(value,label){
 if(value==='')return '';
 let url;
 try{url=new URL(value);}catch{}
 if(typeof value!=='string'||!/^https?:\/\//i.test(value)||!url||url.href.length>2048||url.username||url.password){
  throw Error(label+' must be a valid web link starting with https:// or http://.');
 }
 return url.href;
}

// USGS station assignments and observations. Keep station numbers as strings.
const hourMs=3600000,dayMs=24*hourMs;
const metrics={'00060':['Flow','cfs'],'00065':['Gauge height','ft'],'00010':['Water temperature','°F'],'00480':['Salinity','ppt']};
const roles={unknown:'Unconfirmed',direct:'Same reach',proxy:'Proxy gauge'};
function gaugeNumber(input){
 let value=String(input||'').trim();
 if(/^https?:/i.test(value)){
  try{
   const u=new URL(value);
   if(!u.hostname.endsWith('.usgs.gov'))return '';
   value=u.pathname.match(/\/monitoring-location\/(?:USGS-)?(\d{7,15})(?:\/|$)/i)?.[1]||
    u.searchParams.get('site_no')||u.searchParams.get('site_no_selection')||u.searchParams.get('sites')||'';
  }catch{return '';}
 }
 return value.match(/^(?:USGS-)?(\d{7,15})$/i)?.[1]||'';
}
function station(s){return s?.gauge?.id||gaugeNumber(s?.plan?.gaugeUrl);}
function stationLabel(s){return station(s)+' · '+roles[s.gauge?.role||'unknown'];}
function stationUrl(id){return 'https://waterdata.usgs.gov/monitoring-location/USGS-'+id+'/';}
function validateGauge(g){
 if(!g||typeof g.id!=='string'||!/^\d{7,15}$/.test(g.id)||!Object.hasOwn(roles,g.role)||typeof g.role!=='string')
  throw Error('Enter a valid USGS gauge number or monitoring link.');
 if(!(g.min===null&&g.max===null)&&!(Number.isFinite(g.min)&&Number.isFinite(g.max)&&g.min>=0&&g.max>g.min))
  throw Error('Provide both flow limits, with maximum above minimum, or leave both blank.');
 return g;
}
function readGauge(plan){
 const raw=$('gauge-id').value.trim(),role=$('gauge-role').value;
 function limit(id){
  const field=$(id);
  if(field.validity.badInput)throw Error('Check the flow limits.');
  return field.value===''?null:Number(field.value);
 }
 const min=limit('flow-min'),max=limit('flow-max');
 if(!raw&&!gaugeNumber(plan?.gaugeUrl)&&(role!=='unknown'||min!==null||max!==null))
  throw Error('Choose a USGS station before setting its relationship or limits.');
 if(!raw&&min===null&&max===null&&role==='unknown')return null;
 return validateGauge({id:gaugeNumber(raw||plan?.gaugeUrl),role,min,max});
}
let searchGeneration=0;
function fillGauge(s){
 searchGeneration++;
 $('find-gauge').disabled=false;
 $('gauge-results').replaceChildren();
 $('gauge-id').value=s.gauge?.id||'';
 $('gauge-role').value=s.gauge?.role||'unknown';
 $('flow-min').value=s.gauge?.min??'';
 $('flow-max').value=s.gauge?.max??'';
 $('tide-id').value=s.tideId||'';
 $('gauge-settings').open=Boolean(s.gauge||tideStation(s));
}
// NOAA high/low predictions use MLLW, independent of the USGS gauge datum.
// Only pair a known station. Nearby waters can have very different tides.
function tideStation(s){
 return s?.tideId||(station(s)==='07387040'?'8765251':'');
}
function validTideId(id){return typeof id==='string'&&/^\d{7}$/.test(id);}
function tideName(id){return id==='8765251'?'Cypremort Point · '+id:id;}
const tideCache=new Map();
async function tideEvents(id,at){
 if(!validTideId(id))throw Error('Invalid NOAA station');
 const date=t=>new Date(t).toISOString().slice(0,10).replaceAll('-','');
 const key=id+'/'+date(at);
 if(tideCache.has(key))return tideCache.get(key);
 const params=new URLSearchParams({product:'predictions',application:'DistrictFlatwaterFishing',
  station:id,begin_date:date(at-dayMs),end_date:date(at+2*dayMs),
  datum:'MLLW',time_zone:'gmt',units:'english',interval:'hilo',format:'json'});
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),12000);
 const request=(async()=>{
  const response=await fetch('https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?'+params,
   {signal:ctrl.signal,credentials:'omit'});
  if(!response.ok)throw Error('NOAA '+response.status);
  const {predictions}=await response.json();
  if(!Array.isArray(predictions))throw Error('Missing tide predictions');
  const rows=[];
  for(const p of predictions){
   if(!['H','L'].includes(p?.type)||!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(p.t)||!String(p.v??'').trim())continue;
   const t=Date.parse(p.t.replace(' ','T')+':00Z'),v=Number(p.v);
   if(Number.isFinite(t)&&Number.isFinite(v)&&Math.abs(v)<100)rows.push({t,v,type:p.type});
  }
  if(!rows.length)throw Error('No valid predictions');
  return rows.sort((a,b)=>a.t-b.t);
 })();
 if(tideCache.size>=20)tideCache.delete(tideCache.keys().next().value);
 tideCache.set(key,request);
 try{return await request;}
 catch(e){if(tideCache.get(key)===request)tideCache.delete(key);throw e;}
 finally{clearTimeout(timer);}
}
function tideWindow(rows,at){
 const i=rows.findIndex(r=>r.t>at);
 if(i<0||rows[i].t-at>dayMs)throw Error('No upcoming tide');
 const previous=rows[i-1],next=rows[i];
 let phase='';
 if(previous&&previous.type!==next.type&&next.t-previous.t<=dayMs){
  if(previous.t===at)phase=previous.type==='H'?'High':'Low';
  else if(next.type==='H'&&previous.v<next.v)phase='Rising';
  else if(next.type==='L'&&previous.v>next.v)phase='Falling';
 }
 return {phase,next,following:rows[i+1]};
}
function tideTime(event){
 return new Date(event.t).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
}
function tideKind(event){return event.type==='H'?'High':'Low';}
function tideText({phase,next}){
 return (phase?phase+' · ':'')+'Next '+tideKind(next).toLowerCase()+' '+tideTime(next)+' · '+waterNum(next.v)+' ft MLLW';
}
async function tideReading(s,at){
 const id=tideStation(s);
 if(!id)return;
 const {phase,next}=tideWindow(await tideEvents(id,at),at);
 return {id,phase,next};
}
function validTideReading(r){
 const e=r?.next;
 return validTideId(r?.id)&&['','Rising','Falling','High','Low'].includes(r.phase)&&
  ['H','L'].includes(e?.type)&&Number.isFinite(e.t)&&Math.abs(e.t)<8640000000000000&&Number.isFinite(e.v)&&Math.abs(e.v)<100;
}
let tideTimer;
function mountTides(detail,id,tideOnly){
 clearTimeout(tideTimer);
 const strip=$('tide-strip');
 strip.hidden=!id;
 if(!id)return;
 const section=node('div','tide-forecast'),body=node('div');
 section.append(node('h3',null,'Predicted tides'));
 appendSpotLink(section,'NOAA · '+tideName(id),'https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id='+id);
 section.append(body);
 detail.append(section);
 strip.onclick=()=>section.scrollIntoView({block:'center'});
 async function refresh(){
  body.textContent=strip.textContent='Checking NOAA tides…';
  try{
   const events=await tideEvents(id,Date.now());
   if(!section.isConnected)return;
   const {phase,next,following}=tideWindow(events,Date.now());
   if(tideOnly)$('flow-val').textContent=phase||'See below';
   strip.textContent='Predicted tide · '+(phase?phase.toLowerCase()+' · ':'')+tideKind(next).toLowerCase()+' '+tideTime(next);
   const grid=node('div','forecast-grid');
   for(const event of [next,following].filter(Boolean)){
    const cell=node('div',null,(event===next?'Next · ':'')+tideKind(event)+' tide');
    cell.append(node('strong',null,waterNum(event.v)+' ft'),node('small',null,tideTime(event)));
    grid.append(cell);
   }
   body.replaceChildren(grid,node('small',null,'Heights above mean lower low water (MLLW). USGS gauge height uses a separate reference. Wind can change actual levels.'));
   tideTimer=setTimeout(refresh,Math.max(1000,next.t-Date.now()+1000));
  }catch{
   if(!section.isConnected)return;
   strip.textContent='Predicted tides unavailable · See details';
   body.replaceChildren(node('p',null,'NOAA predictions unavailable. Check the station and connection.'),waterButton('Retry tides',refresh));
  }
 }
 refresh();
}
const waterApi='https://api.waterdata.usgs.gov/ogcapi/v1/collections/';
async function usgs(collection,params){
 const endpoint=waterApi+collection+'/items';
 let url=endpoint+'?'+new URLSearchParams({f:'json',limit:10000,...params});
 const rows=[];
 for(let page=0;url&&page<12;page++){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  try{
   const response=await fetch(url,{signal:controller.signal,credentials:'omit'});
   if(!response.ok)throw Error('USGS '+response.status);
   const data=await response.json();
   if(!Array.isArray(data.features))throw Error('Missing observations');
   rows.push(...data.features);
   const next=data.links?.find(l=>l.rel==='next')?.href;
   url=next?new URL(next,url).href:null;
   if(url&&url.startsWith(endpoint+'?')){
    const pageUrl=new URL(url);pageUrl.searchParams.set('f','json');url=pageUrl.href;
   }
   if(url&&!url.startsWith(endpoint+'?'))throw Error('Unexpected page');
  }finally{clearTimeout(timer);}
 }
 if(url)throw Error('Too many observations');
 return rows;
}
function milesBetween(lat,lon,y,x){
 const r=Math.PI/180;
 return 7918*Math.asin(Math.min(1,Math.sqrt(Math.sin((y-lat)*r/2)**2+Math.cos(lat*r)*Math.cos(y*r)*Math.sin((x-lon)*r/2)**2)));
}
async function findNearbyGauges(){
 const generation=++searchGeneration,host=$('gauge-results');
 $('find-gauge').disabled=true;
 host.textContent='Searching USGS…';
 try{
  let p=readSpotCoordinates($('spot-lat').value.trim(),$('spot-lon').value.trim(),'Fishing spot');
  if(p.latitude===null)p=readSpotCoordinates($('spot-trailhead-lat').value.trim(),$('spot-trailhead-lon').value.trim(),'Trailhead');
  if(p.latitude===null){host.textContent='Enter spot or trailhead coordinates first.';return;}
  const {latitude:y,longitude:x}=p;
  const dx=.3/Math.max(.1,Math.cos(y*Math.PI/180));
  const bbox=[Math.max(-180,x-dx),Math.max(-90,y-.3),Math.min(180,x+dx),Math.min(90,y+.3)].map(n=>n.toFixed(2)).join(',');
  const features=await usgs('monitoring-locations',{bbox,site_type_code:'ST',agency_code:'USGS'});
  if(generation!==searchGeneration)return;
  const near=[];
  for(const f of features){
   const [lon,lat]=f.geometry?.coordinates||[],id=gaugeNumber(f.id||f.properties.monitoring_location_number);
   if(!id||!Number.isFinite(lat)||!Number.isFinite(lon))continue;
   const distance=milesBetween(y,x,lat,lon);
   if(distance<=20)near.push({distance,id,name:f.properties.monitoring_location_name});
  }
  host.textContent=near.length?'Nearest stream stations within 20 miles':'No stream stations found within 20 miles. Try a station number.';
  for(const g of near.sort((a,b)=>a.distance-b.distance).slice(0,12)){
   const row=node('div'),use=node('button','button secondary','Choose '+g.id);
   use.type='button';
   use.onclick=()=>{
    $('gauge-id').value=g.id;
    $('gauge-role').value='unknown';
    $('flow-min').value=$('flow-max').value='';
    host.textContent=g.name+' · '+g.id;
    $('gauge-role').focus();
   };
   row.append(node('p',null,g.name+' · '+g.distance.toFixed(1)+' mi'),use);
   appendSpotLink(row,'USGS',stationUrl(g.id));
   host.append(row);
  }
 }catch{if(generation===searchGeneration)host.textContent='Check coordinates and connection, or enter the station number manually.';}
 finally{if(generation===searchGeneration)$('find-gauge').disabled=false;}
}
function observation(p){
 const code=p.parameter_code,t=Date.parse(p.time),v=Number(p.value);
 if(typeof code!=='string'||!Object.hasOwn(metrics,code)||!Number.isFinite(t)||!String(p.value??'').trim()||!Number.isFinite(v)||v<=-9999)return;
 const unit=String(p.unit_of_measure||'').toLowerCase().replaceAll(' ','');
 if(code==='00060'&&!['ft3/s','ft^3/s','ft³/s','cfs'].includes(unit))return;
 if(code==='00480'&&(v<0||!['ppt','ppth','pth','partsperthousand','‰'].includes(unit)))return;
 if(code==='00065'&&unit!=='ft')return;
 if(code==='00010'&&!['degc','°c','degf','°f'].includes(unit))return;
 return {t,v:code==='00010'&&unit.endsWith('c')?v*1.8+32:v};
}
if(typeof window!=='undefined')window.dfLayerWater={observation,metrics,stationUrl,
 prediction:async id=>tideText(await tideReading({tideId:id},Date.now()))};
const gaugeCache=new Map();
async function series(id,days,code='',at=null){
 const end=at??Date.now(),start=end-days*dayMs;
 const key=[id,days,code,at].join('/');
 const cached=gaugeCache.get(key);
 if(cached&&Date.now()-cached.time<300000)return cached.promise;
 const iso=t=>new Date(t).toISOString().split('.')[0]+'Z';
 const promise=usgs('continuous',{monitoring_location_id:'USGS-'+id,...(code?{parameter_code:code}:{}),datetime:iso(start)+'/'+iso(end)}).then(features=>{
  const result=Object.fromEntries(Object.keys(metrics).map(k=>[k,[]]));
  for(const {properties:p} of features){
   if(p.monitoring_location_id!=='USGS-'+id)continue;
   const reading=observation(p);
   if(reading&&reading.t>=start&&reading.t<=end)result[p.parameter_code].push(reading);
  }
  for(const rows of Object.values(result))rows.sort((a,b)=>a.t-b.t);
  return result;
 });
 if(gaugeCache.size>=20)gaugeCache.delete(gaugeCache.keys().next().value);
 gaugeCache.set(key,{time:Date.now(),promise});
 try{return await promise;}catch(e){gaugeCache.delete(key);throw e;}
}
function rating(s,flow,now=Date.now()){
 if(!flow||now-flow.t>2*hourMs||flow.t>now||s.gauge?.min==null)return 'Unknown';
 const {min,max}=s.gauge;
 if(flow.v>=min&&flow.v<=max)return 'Preferred';
 return Math.max(min-flow.v,flow.v-max)<=(max-min)*.2?'Marginal':'Unfavorable';
}
function flowChange(rows,hours){
 const last=rows.at(-1);
 if(!last)return null;
 const target=last.t-hours*hourMs;
 const prev=rows.reduce((a,b)=>Math.abs(b.t-target)<Math.abs(a.t-target)?b:a);
 return Math.abs(prev.t-target)<=hourMs/2?last.v-prev.v:null;
}
const waterNum=v=>v.toLocaleString(undefined,{maximumFractionDigits:2});
function waterSummary(host,s,data,compact=false){
 const rows=data['00060'],flow=rows.at(-1),status=rating(s,flow);
 const grid=node('div','forecast-grid');
 for(const [key,[label,unit]] of Object.entries(metrics)){
  if(key==='00480'&&!data[key].length&&!tideStation(s))continue;
  if(!flow&&key==='00060'&&(data['00480'].length||data['00065'].length||tideStation(s)))continue;
  if(compact&&key!=='00480'&&key!==(flow?'00060':'00065'))continue;
  const last=data[key].at(-1),cell=node('div',null,label);
  cell.append(node('strong',null,last?waterNum(last.v)+' '+unit:'Unavailable'));
  if(last)cell.append(node('small',null,(Date.now()-last.t>2*hourMs?'Stale · ':'')+new Date(last.t).toLocaleString()));
  grid.append(cell);
 }
 host.append(grid);
 if(!flow){
  const levels=data['00065'],delta=flowChange(levels,3);
  if(delta!=null&&Date.now()-levels.at(-1).t<=2*hourMs)
   host.append(node('p',null,'Observed gauge change · '+(delta>0?'+':'')+waterNum(delta)+' ft in 3h'));
  return;
 }
 host.append(node('span','gauge-rating '+status.toLowerCase(),status));
 const delta=flowChange(rows,24),recent=flowChange(rows,3);
 const trend=recent==null||Date.now()-flow.t>2*hourMs?'Unknown':Math.abs(recent)<=Math.abs(flow.v)*.02?'Stable':recent>0?'Rising':'Falling';
 host.append(node('p',null,'3h trend · '+trend+'   /   24h change · '+(delta==null?'Unknown':(delta>0?'+':'')+waterNum(delta)+' cfs')));
 if(!compact)host.append(node('small',null,s.gauge?.min==null?'Set preferred flow limits in Saved spots.':s.gauge.min+'–'+s.gauge.max+' cfs preferred. Marginal extends 20% of the range width beyond each limit. Readings over two hours old are unrated.'));
}
async function seasonal(id,flow){
 const date=new Date(flow.t),year=date.getUTCFullYear();
 const history=await usgs('daily',{monitoring_location_id:'USGS-'+id,parameter_code:'00060',statistic_id:'00003',datetime:(year-5)+'-01-01/'+(year-1)+'-12-31'});
 const years=new Set(),days=new Map();
 for(const {properties:p} of history){
  const obs=observation(p);
  if(!obs||p.parameter_code!=='00060'||p.monitoring_location_id!=='USGS-'+id)continue;
  const d=new Date(obs.t);
  const offset=Math.abs(Date.UTC(2000,d.getUTCMonth(),d.getUTCDate())-Date.UTC(2000,date.getUTCMonth(),date.getUTCDate()))/dayMs;
  if(Math.min(offset,366-offset)>7)continue;
  days.set(p.time,obs.v);years.add(d.getUTCFullYear());
 }
 const values=[...days.values()].sort((a,b)=>a-b),n=values.length;
 if(years.size<3||n<30)return 'Too little daily history for a seasonal comparison.';
 const median=(values[Math.floor(n/2)]+values[Math.floor((n-1)/2)])/2;
 return (median>0?Math.round(flow.v/median*100)+'% of seasonal median · ':'Seasonal median · ')+waterNum(median)+' cfs. Based on '+n+' daily means within 7 days of this calendar date, '+(year-5)+'–'+(year-1)+'.';
}
function waterButton(label,click){
 const b=node('button','button secondary',label);b.type='button';b.onclick=click;return b;
}
function waterChart(host,s,initial){
 const metric=node('select'),period=node('select'),plot=node('div');
 metric.setAttribute('aria-label','Water measurement');
 period.setAttribute('aria-label','Chart period');
 for(const [k,[label]] of Object.entries(metrics))metric.add(new Option(label,k));
 if(!initial['00060'].length)metric.value=initial['00480'].length?'00480':initial['00065'].length?'00065':'00010';
 for(const d of [1,7,30])period.add(new Option(d===1?'24 hours':d+' days',String(d)));
 const controls=node('div','two-col');controls.append(metric,period);
 host.append(node('h3',null,'Gauge history'),controls,plot);
 let request=0;
 async function draw(){
  const seq=++request,key=metric.value,days=Number(period.value),unit=metrics[key][1];
  plot.textContent='Loading chart…';
  try{
   const data=days===1?initial:await series(station(s),days,key);
   if(seq!==request)return;
   const end=Date.now(),start=end-days*dayMs,rows=data[key].filter(r=>r.t>=start);
   if(!rows.length){plot.textContent='No readings for this period.';return;}
   const range=key==='00060'&&s.gauge?.min!=null?s.gauge:null;
   let low=range?.min??Infinity,high=range?.max??-Infinity;
   for(const r of rows){low=Math.min(low,r.v);high=Math.max(high,r.v);}
   const pad=(high-low||1)*.08;
   const x=t=>10+340*(t-start)/(end-start),y=v=>130-120*(v-low+pad)/(high-low+2*pad);
   function svg(tag,attrs){
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
    return el;
   }
   const chart=svg('svg',{viewBox:'0 0 360 140',role:'img','aria-label':metrics[key][0]+' over '+days+' days'});
   if(range)chart.append(svg('rect',{x:10,y:y(range.max),width:340,height:y(range.min)-y(range.max),fill:'#bde6c8'}));
   const path=rows.map((r,i)=>(i&&r.t-rows[i-1].t<=2*hourMs?'L':'M')+x(r.t).toFixed(2)+' '+y(r.v).toFixed(2)).join(' ');
   chart.append(svg('path',{d:path,fill:'none',stroke:'#146477','stroke-width':2}));
   const dot=svg('circle',{r:5,fill:'#b65a11'}),scrub=node('input'),value=node('strong');
   chart.append(dot);
   scrub.type='range';scrub.min=0;scrub.max=rows.length-1;scrub.value=scrub.max;
   scrub.setAttribute('aria-label','Inspect gauge readings');
   scrub.oninput=()=>{
    const r=rows[Number(scrub.value)];
    dot.setAttribute('cx',x(r.t));dot.setAttribute('cy',y(r.v));
    value.textContent=waterNum(r.v)+' '+unit+' · '+new Date(r.t).toLocaleString();
    scrub.setAttribute('aria-valuetext',value.textContent);
   };
   scrub.oninput();
   plot.replaceChildren(chart,value,scrub,node('small',null,'Vertical scale '+waterNum(low)+'–'+waterNum(high)+' '+unit+' · Drag to inspect'+(range?' · Green shows preferred flow':'')));
  }catch{if(seq===request)plot.textContent='Chart unavailable. Try another period.';}
 }
 metric.onchange=period.onchange=draw;draw();
}
// In-memory diagnostics only: never record coordinates, station IDs or catch data.
function conditionStatus(service,state){
 const boot=window.__DF_CATCH_APP_BOOT;
 (boot.conditions??={})[service]={state,at:new Date().toISOString()};
}
function waterPanel(s,spots){
 $('home-temp').hidden=true;
 const detail=$('water-detail'),compare=$('water-compare'),linked=spots.filter(station);
 detail.replaceChildren();compare.replaceChildren();
 $('water-title').textContent=s?.name||'On the water';
 const tideId=tideStation(s);
 mountTides(detail,tideId,!station(s));
 $('flow-label').textContent=tideId?(station(s)?'Salinity':'Tides'):'Flow';
 if(!station(s)){
  conditionStatus('water','No linked station');
  detail.append(node('p',null,'Link a USGS station in Saved spots for flow, salinity, temperature and gauge height.'));
  detail.append(waterButton('Saved spots',()=>tab('spots')));
 }else{
  appendSpotLink(detail,stationLabel(s),stationUrl(station(s)));
  const body=node('div');
  let attempt=0,retryTimer;
  async function loadWater(retry=false){
   clearTimeout(retryTimer);
   const generation=++attempt;
   load.disabled=true;body.textContent='Checking USGS…';
   $('home-temp').hidden=true;
   $('flow-val').textContent='—';
   conditionStatus('water','Checking');
   try{
    if(navigator.onLine===false)throw Error('Offline');
    const data=await series(station(s),1.125);
    if(!body.isConnected||generation!==attempt)return;
    body.replaceChildren();waterSummary(body,s,data);
    const temp=data['00010']?.at(-1);
    if(temp&&temp.t<=Date.now()&&Date.now()-temp.t<=2*hourMs){
     $('home-temp-val').textContent=Math.round(temp.v)+'°F';
     $('home-temp').hidden=false;
    }
    const flow=data['00060'].at(-1);
    const key=flow?'00060':data['00480'].length?'00480':data['00065'].length?'00065':tideId?'00480':'00060';
    const reading=data[key].at(-1);
    const fresh=reading&&reading.t<=Date.now()&&Date.now()-reading.t<=2*hourMs;
    $('flow-label').textContent=key==='00065'?'Level':metrics[key][0];
    $('flow-val').textContent=fresh?waterNum(reading.v)+' '+metrics[key][1]:'—';
    conditionStatus('water',fresh?'Current reading':reading?'Stale reading':'No reading');
    if(flow){
     const normal=node('p',null,'Checking seasonal flow…');
     body.append(normal);
     seasonal(station(s),flow).then(text=>normal.textContent=text).catch(()=>normal.textContent='Seasonal history unavailable.');
    }
    waterChart(body,s,data);
    load.textContent='Check again';
   }catch(e){
    if(!body.isConnected||generation!==attempt)return;
    const offline=navigator.onLine===false;
    conditionStatus('water',offline?'Offline':'Unavailable');
    body.textContent=offline?'Offline. Water readings will retry when connected.':'USGS unavailable. Check your connection or station number and retry.';
    if(!retry&&!offline&&(!/^USGS 4\d\d$/.test(e.message)||e.message==='USGS 429')){
     retryTimer=setTimeout(()=>{if(body.isConnected&&generation===attempt&&!document.hidden&&!$('screen-home').hidden&&navigator.onLine!==false)loadWater(true);},10000);
    }
   }finally{if(generation===attempt)load.disabled=false;}
  }
  const load=waterButton('Check water',()=>loadWater());
  load.dataset.action='check-usgs';
  detail.append(load,body,node('small',null,'USGS observations are reused for up to five minutes.'));
  loadWater();
 }
 if(linked.length<2)return;
 const list=node('div');
 const button=waterButton('Compare '+linked.length+' gauges',async()=>{
  button.disabled=true;list.replaceChildren();
  for(const spot of linked){
   if(!list.isConnected)break;
   const row=node('div','gauge-row'),summary=node('div',null,'Checking…');
   row.append(node('strong',null,spot.name),node('small',null,stationLabel(spot)),summary);
   list.append(row);
   try{
    const data=await series(station(spot),1.125);
    summary.replaceChildren();waterSummary(summary,spot,data,true);
   }catch{summary.textContent='Unknown · USGS unavailable';}
  }
  button.disabled=false;
 });
 compare.append(button,list);
}
function validReading(r){
 return typeof r.id==='string'&&/^\d{7,15}$/.test(r.id)&&typeof r.role==='string'&&Object.hasOwn(roles,r.role)&&
  r.values&&typeof r.values==='object'&&Object.keys(r.values).length>0&&Object.entries(r.values).every(([k,v])=>
   Object.hasOwn(metrics,k)&&Number.isFinite(v?.v)&&Number.isFinite(v.t)&&Math.abs(v.t)<8640000000000000);
}
function showReading(box,r){
 if(!validReading(r))return;
 appendInfo(box,'USGS',r.id+' · '+roles[r.role]);
 for(const [k,obs] of Object.entries(r.values))
  appendInfo(box,metrics[k][0],waterNum(obs.v)+' '+metrics[k][1]+' · '+new Date(obs.t).toLocaleString());
}
async function attachWater(record){
 const matches=(await spotRows()).filter(s=>s.name.trim().toLowerCase()===record.spotName.trim().toLowerCase());
 if(matches.length!==1)return;
 const s=matches[0],id=station(s),at=Date.parse(record.capturedAt);
 if(!Number.isFinite(at)||at>Date.now()+60000)return;
 const [data,tide]=await Promise.all([
  id?series(id,1/24,'',at).catch(()=>null):null,tideReading(s,at).catch(()=>null)
 ]);
 const values={};
 for(const [k,rows] of Object.entries(data||{}))if(rows.length)values[k]=rows.at(-1);
 const hasWater=Object.keys(values).length>0;
 if(!hasWater&&!tide)return;
 // Update only the same committed revision. Never recreate a deleted catch.
 const store=db.transaction(STORE,'readwrite').objectStore(STORE);
 const read=store.get(record.id);
 read.onsuccess=()=>{
  const current=read.result;
  if(!current||current.updatedAt!==record.updatedAt||current.capturedAt!==record.capturedAt||current.spotName!==record.spotName)return;
  if(hasWater)current.waterReading={id,role:s.gauge?.role||'unknown',values};
  if(tide)current.tideReading=tide;
  store.put(current);
 };
}

function validateSpot(s){
 if(!s||typeof s.id!=='string'||!s.id||typeof s.name!=='string'||!s.name.trim()||s.name.length>100||!['want','fished'].includes(s.status))throw Error('Invalid saved spot');
 if(s.targetSpecies!=null&&!['','trout','bass','both'].includes(s.targetSpecies))throw Error('Invalid spot target species');
 for(const [k,max] of [['waterbody',100],['access',1500],['launch',1500]])if(typeof s[k]!=='string'||s[k].length>max)throw Error('Invalid spot notes');
 if(!validSpotCoordinates(s.latitude,s.longitude))throw Error('Invalid spot coordinates');
 if(s.gauge!=null)validateGauge(s.gauge);
 if(s.tideId!=null&&!validTideId(s.tideId))throw Error('Enter a seven-digit NOAA tide station number.');
 const plan=s.plan;
 if(plan!=null){
  if(typeof plan!=='object'||typeof plan.trailhead!=='string'||plan.trailhead.length>100)throw Error('Invalid trailhead name.');
  if(!validSpotCoordinates(plan.latitude,plan.longitude))throw Error('Invalid trailhead coordinates.');
  if(plan.hikeMiles!==null&&(!Number.isFinite(plan.hikeMiles)||plan.hikeMiles<0))throw Error('Enter a one-way hike distance of zero or more miles.');
  spotLinkUrl(plan.gaugeUrl,'Stream gauge link');
  spotLinkUrl(plan.regulationsUrl,'Fishing regulations link');
 }
 return s;
}

let spotEditingId=null;
function fillSpot(spot={}){
 fillGauge(spot);
 for(const [key,id] of Object.entries(spotFields))$(id).value=spot[key]??(key==='status'?'want':'');
 for(const [key,id] of Object.entries(spotPlanFields))$(id).value=spot.plan?.[key]??'';
 $('spot-plan').open=Boolean(spot.plan);
 $('spot-save').textContent=spotEditingId?'Update spot':'Save spot';
}
function clearSpot(){
 spotEditingId=null;fillSpot();$('spot-editor').hidden=true;$('add-spot').textContent='＋ Add spot';
}

function spotMapUrl(latitude,longitude){
 return Number.isFinite(latitude)?'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(latitude+','+longitude):'';
}

function appendSpotLink(parent,label,url){
 if(!url)return;
 const link=node('a','button ghost compact',label);
 link.href=url;link.target='_blank';link.rel='noopener noreferrer';
 parent.append(link);
}

async function renderSpots(){
 const rows=await spotRows(),host=$('saved-spots-list');host.replaceChildren();
 const query=$('spot-search').value.trim().toLowerCase();
 if(!rows.length)host.append(node('p',null,'Save a place you want to try—even before your first catch.'));
 for(const spot of rows.filter(s=>(!spotFilter||s.status===spotFilter)&&[s.name,s.waterbody,s.access,s.launch,s.plan?.trailhead].join(' ').toLowerCase().includes(query)).sort((a,b)=>a.name.localeCompare(b.name))){
  const shell=node('article','panel spot-tile');
  const cover=node('div','spot-cover'+(scenicWater(spot)?' lake':''));
  cover.append(node('span',spot.status==='want'?'want':'done',spot.status==='want'?'★ Want to try':'✓ Fished'));
  const card=node('details','spot-info'),heading=node('summary');
  const info=[{both:'Trout & bass',trout:'Trout',bass:'Bass'}[spot.targetSpecies],spot.launch?'Kayak launch':'',
    spot.plan?.hikeMiles!=null?'Hike '+spot.plan.hikeMiles+' mi':''].filter(Boolean).join(' · ');
  heading.append(node('strong',null,spot.name),node('small',null,info||spot.waterbody||'View details'));
  card.append(heading);
  appendInfo(card,'Waterbody',spot.waterbody);
  if(station(spot))appendInfo(card,'USGS',stationLabel(spot));
  if(tideStation(spot))appendInfo(card,'NOAA tides',tideName(tideStation(spot)));
  appendInfo(card,'Status',spot.status==='want'?'Want to try':'Fished');
  appendInfo(card,'Access notes',spot.access);
  appendInfo(card,'Kayak launch',spot.launch);
  const plan=spot.plan;
  if(plan){
   appendInfo(card,'Trailhead',plan.trailhead);
   if(Number.isFinite(plan.latitude))appendInfo(card,'Trailhead GPS',plan.latitude+', '+plan.longitude);
   if(plan.hikeMiles!==null)appendInfo(card,'One-way hike',plan.hikeMiles+(plan.hikeMiles===1?' mile':' miles'));
  }
  const links=node('div','photo-buttons');
  appendSpotLink(links,'Fishing spot in Maps',spotMapUrl(spot.latitude,spot.longitude));
  if(plan){
   appendSpotLink(links,'Trailhead in Maps',spotMapUrl(plan.latitude,plan.longitude));
   appendSpotLink(links,'Stream gauge',plan.gaugeUrl);
   appendSpotLink(links,'Fishing regulations',plan.regulationsUrl);
  }
  if(links.childElementCount)card.append(links);
  const actions=node('div','photo-buttons');
  const edit=node('button','button secondary compact','Edit spot');edit.type='button';
  edit.onclick=()=>{spotEditingId=spot.id;fillSpot(spot);openSpotEditor();};
  const remove=node('button','button ghost compact','Delete spot');remove.type='button';
  remove.onclick=async()=>{if(!confirm('Delete '+spot.name+'? Your catches and trips will stay saved.'))return;try{await writeSpot(spot,true);if(spotEditingId===spot.id)clearSpot();await renderSpots();document.dispatchEvent(new Event('df-spots-changed'));}catch(e){notify('Could not delete spot: '+e.message,true);}};
  actions.append(edit,remove);card.append(actions);
  shell.append(cover,card);
  const shortcuts=node('div','spot-links');
  if(Number.isFinite(spot.latitude)){
   const map=waterButton('Map',()=>{tab('map');document.dispatchEvent(new CustomEvent('df-focus-spot',{detail:spot}));});
   shortcuts.append(map);
  }
  const pin=Number.isFinite(plan?.latitude)?plan:spot;
  if(Number.isFinite(pin.latitude))appendSpotLink(shortcuts,plan===pin?'Trailhead directions':'Directions',
   'https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(pin.latitude+','+pin.longitude));
  if(shortcuts.childElementCount)shell.append(shortcuts);
  host.append(shell);
 }
 if(!host.childElementCount)host.append(node('p','empty','No spots match those filters.'));
}

function readSpotCoordinates(latitude,longitude,label){
 if(!latitude&&!longitude)return {latitude:null,longitude:null};
 try{return window.DistrictFlatwaterCoordinates.parse(latitude,longitude);}
 catch(e){throw Error(label+': '+e.message);}
}

async function saveSpot(){
 const button=$('spot-save');if(button.disabled)return;button.disabled=true;
 try{
  const fields=Object.fromEntries(Object.entries(spotFields).map(([key,id])=>[key,$(id).value.trim()]));
  const planFields=Object.fromEntries(Object.entries(spotPlanFields).map(([key,id])=>[key,$(id).value.trim()]));
  const coords=readSpotCoordinates(fields.latitude,fields.longitude,'Fishing spot');
  let plan;
  if(Object.values(planFields).some(Boolean)||$('spot-hike').validity.badInput){
   if($('spot-hike').validity.badInput)throw Error('Enter a one-way hike distance in miles.');
   plan={
    trailhead:planFields.trailhead,
    ...readSpotCoordinates(planFields.latitude,planFields.longitude,'Trailhead'),
    hikeMiles:planFields.hikeMiles===''?null:Number(planFields.hikeMiles),
    gaugeUrl:spotLinkUrl(planFields.gaugeUrl,'Stream gauge link'),
    regulationsUrl:spotLinkUrl(planFields.regulationsUrl,'Fishing regulations link')
   };
  }
  const gauge=readGauge(plan),tideId=$('tide-id').value.trim();
  const record=validateSpot({
   ...(gauge?{gauge}:{}),...(tideId?{tideId}:{}),
   id:spotEditingId||crypto.randomUUID(),...fields,...coords,
   ...(plan?{plan}:{}),updatedAt:new Date().toISOString()
  });
  await writeSpot(record);
  clearSpot();
  await renderSpots();
  document.dispatchEvent(new Event('df-spots-changed'));
  notify('Fishing spot saved.');
 }catch(e){notify(e.message,true);}finally{button.disabled=false;}
}
function tripRows(){return new Promise((resolve,reject)=>{const r=db.transaction(TRIPS).objectStore(TRIPS).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
function putTrip(record){return new Promise((resolve,reject)=>{const tx=db.transaction(TRIPS,'readwrite');tx.objectStore(TRIPS).put(record);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>{};});}
// Detach catches and delete their trip in one transaction; photos and details stay intact.
function removeTrip(id){return new Promise((resolve,reject)=>{
 const tx=db.transaction([STORE,TRIPS],'readwrite');
 tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('Trip deletion rolled back'));tx.onerror=()=>{};
 const catches=tx.objectStore(STORE),cursor=catches.openCursor();
 cursor.onsuccess=()=>{const row=cursor.result;if(!row)return;if(row.value.tripId===id)row.update({...row.value,tripId:null});row.continue();};
 tx.objectStore(TRIPS).delete(id);
});}
async function deleteTrip(trip,button){
 if(routeBusy||tripBusy)return;
 if(!confirm(`Delete trip “${trip.name}” and its route? Trip notes and route pins will also be removed. Catches, photos, catch coordinates and weather will stay in your log.`))return;
 button.disabled=true;
 tripBusy=true;
 try{
  if(!trip.endedAt)await flushRoute(trip,true);
  await removeTrip(trip.id);await renderTrips();await refreshStats();notify('Trip deleted. All catches and photos kept.');}
 catch(e){notify('Could not delete trip: '+e.message,true);}
 finally{button.disabled=false;tripBusy=false;}
}
let activeTrip=null;
// Read the latest trip inside the write transaction. Delayed network and GPS
// responses must never revive a deleted trip or overwrite newer tackle.
function changeTrip(id,apply){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(TRIPS,'readwrite'),store=tx.objectStore(TRIPS),read=store.get(id);
  let saved;
  read.onsuccess=()=>{
   const t=read.result;
   if(t&&apply(t)!==false){store.put(t);saved=t;}
  };
  tx.oncomplete=()=>resolve(saved);
  tx.onabort=()=>reject(tx.error);
 });
}
let tripCount=0,tripRevision=0,tripBusy=false,tripPhotos=[],draftTripId=null;
const collecting=new Set();
function currentRig(t){return tripEvents(t).at(-1);}
function fishingView(on){
 $('screen-log').classList.toggle('fishing',on);
 $('screen-name').textContent=on?'Fishing mode':'Log catch';
 $('trip-panel').hidden=!on;
 $('trip-tools').setAttribute('aria-expanded',String(on));
 $('log-heading').textContent=on?'Fishing mode':'Log a catch';
 window.scrollTo(0,0);
}
function updateClock(){
 if(!activeTrip)return;
 const t=activeTrip,e=currentRig(t),{elapsed}=tripStats(t,[]);
 $('trip-clock').textContent=tripClock(elapsed);
 $('trip-caption').textContent=[e.paused?'PAUSED':'FISHING',t.target,t.siteName].filter(Boolean).join(' · ');
 $('trip-rate').textContent=tripCount+' caught · '+(elapsed?(tripCount*3600000/elapsed).toFixed(2):'—')+' per hour';
 $('trip-rig').textContent=e.lure||'No lure selected';
 $('trip-pause').textContent=e.paused?'Resume':'Pause';
 $('trip-change').disabled=e.paused;
 $('trip-log').disabled=e.paused;
 const last=t.snapshots?.at(-1);
 $('trip-weather').textContent=last?prettyDate(last.at)+' · '+last.text:
  collecting.has(t.id)?'Checking conditions…':t.siteId?'No readings yet':'No saved spot linked';
}
async function snapshot(t,phase){
 if(!t?.siteId||(!phase&&currentRig(t).paused))return;
 const at=Date.now(),id=t.id;
 if(!phase&&(document.hidden||collecting.has(id)||at-(t.snapshots?.at(-1)?.at??0)<1800000))return;
 collecting.add(id);
 try{
  const spot=(await spotRows()).find(s=>s.id===t.siteId);
  if(!spot)return;
  const point=Number.isFinite(spot.latitude)?spot:spot.plan;
  async function air(){
   if(!Number.isFinite(point?.latitude)||!Number.isFinite(point.longitude))return '';
   const params=new URLSearchParams({latitude:point.latitude.toFixed(2),longitude:point.longitude.toFixed(2),
    current:'temperature_2m,pressure_msl,wind_speed_10m,wind_direction_10m,cloud_cover',temperature_unit:'fahrenheit',wind_speed_unit:'mph'});
   const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),12000);
   try{
    const res=await fetch('https://api.open-meteo.com/v1/forecast?'+params,{signal:ctrl.signal});
    if(!res.ok)return '';
    const c=(await res.json()).current;
    return [['temperature_2m','°F air'],['pressure_msl',' hPa'],['wind_speed_10m',' mph wind'],['wind_direction_10m','°'],['cloud_cover','% cloud']]
     .filter(([k])=>Number.isFinite(c?.[k])).map(([k,u])=>Math.round(c[k])+u).join(' · ');
   }finally{clearTimeout(timer);}
  }
  async function water(){
   if(!station(spot))return '';
   const data=await series(station(spot),2/24,'',at);
   const values=[];
   for(const [k,[label,unit]] of Object.entries(metrics)){
    const r=data[k].at(-1);
    if(r)values.push(label+' '+waterNum(r.v)+' '+unit+' at '+new Date(r.t).toLocaleTimeString());
   }
   return values.length?stationLabel(spot)+' · '+values.join(' · '):'';
  }
  async function tides(){
   const tide=await tideReading(spot,at);
   return tide?'NOAA '+tide.id+' predicted tide · '+tideText(tide):'';
  }
  const readings=await Promise.all([air().catch(()=>''),water().catch(()=>''),tides().catch(()=>'')]);
  const text=(phase||'Update')+' · '+(readings.filter(Boolean).join(' · ')||'Readings unavailable');
  const saved=await changeTrip(id,row=>{
   if(row.endedAt&&phase!=='End'&&at>Date.parse(row.endedAt))return false;
   row.snapshots=[...(row.snapshots||[]),{at,text}].sort((a,b)=>a.at-b.at);
  });
  if(saved&&activeTrip?.id===id){activeTrip.snapshots=saved.snapshots;updateClock();}
  const report=$('trip-history').querySelectorAll('.trip-conditions');
  for(const el of report)if(el.dataset.trip===id&&saved)fillConditions(el,saved);
 }catch{notify('Trip saved. Conditions could not be recorded.');}
 finally{collecting.delete(id);}
}
function fillConditions(el,t){
 el.replaceChildren(node('summary',null,'Conditions · '+(t.snapshots?.length||0)));
 for(const item of t.snapshots||[])el.append(node('p',null,prettyDate(item.at)+' · '+item.text));
}
function tripReport(card,t,rows,stats){
 const details=node('details'),summary=node('summary',null,'Trip report');
 details.append(summary);
 const facts=[t.siteName,t.target&&'Target · '+t.target,t.rating&&t.rating+'/5',tripClock(stats.elapsed)+' fished',stats.rate+' catches/hr',
  [...stats.species].map(([name,count])=>name+' × '+count).join(', ')||'No catches recorded',
  stats.longest&&'Longest · '+stats.longest.species+' '+stats.longest.lengthIn+' in',
  stats.best&&'Most catches · '+stats.best.name+' ('+stats.best.count+')',
  stats.peak&&'Top hour · '+prettyDate(stats.peak[0])+' ('+stats.peak[1]+')',t.notes];
 details.append(node('p',null,facts.filter(Boolean).join('\n')));
 const table=node('table','trip-effort'),head=node('tr');
 for(const label of ['Lure / fly','Time','Caught'])head.append(node('th',null,label));
 table.append(head);
 for(const entry of stats.tackle.values()){
  const tr=node('tr');
  for(const value of [entry.name,tripClock(entry.ms),entry.count])tr.append(node('td',null,value));
  table.append(tr);
 }
 details.append(table);
 if(t.route?.length){
  const distance=routeStats(t.route).miles.toFixed(2);
  details.append(waterButton('View route · '+distance+' mi',()=>showRoute(t,rows)));
 }
 if(t.siteId||t.snapshots?.length){
  const conditions=node('details','trip-conditions');conditions.dataset.trip=t.id;
  fillConditions(conditions,t);details.append(conditions);
 }
 for(const mark of t.marks||[])appendSpotLink(details,'Pin · '+prettyDate(mark.at),spotMapUrl(mark.latitude,mark.longitude));
 const photos=node('div');details.append(photos);
 details.ontoggle=()=>{
  if(!details.open||photos.childElementCount||!details.isConnected)return;
  for(const row of rows){
   const b=waterButton(row.species+' · '+prettyDate(row.capturedAt),()=>showCatch(row));
   if(row.photo instanceof Blob){
    const image=node('img');image.loading='lazy';image.alt='';image.src=URL.createObjectURL(row.photo);
    tripPhotos.push(image.src);b.prepend(image);
   }
   photos.append(b);
  }
 };
 card.append(details);
 return details;
}
function saveTripNotes(t){
 t.notes=$('trip-notes').value.trim();t.rating=$('trip-rating').value;
}
async function tripAction(kind){
 if(!activeTrip||tripBusy)return;
 if(routeBusy){notify('Wait for the GPS request to finish.');return;}
 const id=activeTrip.id;
 tripBusy=true;
 try{
  if(kind==='end'||kind==='pause')await flushRoute(activeTrip,true);
  const next=$('trip-next').value.trim();
  if(kind==='switch'&&!next){$('trip-next').focus();return;}
  const saved=await changeTrip(id,t=>{
   if(t.endedAt)return false;
   const e=currentRig(t),at=Math.max(Date.now(),e.at);
   if(kind==='end'){t.endedAt=new Date(at).toISOString();saveTripNotes(t);}
   else if(kind==='notes')saveTripNotes(t);
   else{
    if(kind==='switch'&&e.paused)return false;
    t.events=[...tripEvents(t),{at,paused:kind==='pause'?!e.paused:false,lure:kind==='switch'?next:e.lure}];
   }
  });
  if(!saved)return;
  if(kind==='pause'&&!currentRig(saved).paused&&!editingId&&!photoBlob){activeTrip=saved;applyRig();}
  if(kind==='switch'){$('trip-next').value='';if(!editingId)$('lure').value=next;}
  if(kind==='end'){
   if(!editingId&&!photoBlob&&$('spot-name').value===saved.siteName)$('spot-name').value='';
   $('trip-site').value=$('trip-name').value=$('trip-target').value=$('trip-first').value='';
  }
  await renderTrips(kind==='end'?id:null);
  if(kind==='end'){snapshot(saved,'End');notify('Trip completed. Report saved.');}
  if(kind==='notes')notify('Trip notes saved.');
  if(kind==='pause'&&!currentRig(saved).paused)snapshot(saved);
 }catch(e){notify('Trip change failed. '+e.message,true);}
 finally{tripBusy=false;}
}
async function markTrip(){
 if(!activeTrip)return;
 const id=activeTrip.id,b=$('trip-mark');
 b.disabled=true;
 try{
  const p=nativeBridge()?.getPosition?await nativeBridge().getPosition():await new Promise((ok,fail)=>navigator.geolocation.getCurrentPosition(ok,fail,{enableHighAccuracy:true,timeout:20000}));
  const {latitude,longitude}=p.coords;
  if(!Number.isFinite(latitude)||!validSpotCoordinates(latitude,longitude))throw Error();
  const saved=await changeTrip(id,t=>{
   if(t.endedAt)return false;
   t.marks=[...(t.marks||[]),{latitude,longitude,at:Date.now()}];
  });
  if(saved){await renderTrips();notify('Location saved in the trip report.');}
 }catch{notify('Could not mark location. Check GPS permission.',true);}
 finally{b.disabled=false;}
}
let routeQueue=Promise.resolve(),routeBusy=false,recording='',routeMap=null;
function serializeRoute(fn){
 const result=routeQueue.then(fn);
 routeQueue=result.catch(()=>{});
 return result;
}
function routeStatus(t,result){
 if(activeTrip?.id!==t.id)return;
 const on=recording===t.id,last=t.route?.at(-1);
 $('route-toggle').textContent=on?'Stop recording':'Record route';
 $('route-toggle').disabled=routeBusy||(!on&&currentRig(t).paused);
 $('route-mode').disabled=on||routeBusy;
 if(on)$('route-mode').value=result.saver?'saver':'standard';
 $('route-preview').hidden=!last;
 $('route-state').textContent=on?(last?'Recording':'Recording · Waiting for GPS'):
  (result.problem||'Recording off');
 $('route-distance').textContent=last?routeStats(t.route).miles.toFixed(2)+' mi · '+t.route.length+' fixes · Last '+new Date(last.at).toLocaleTimeString():'';
}
async function drainRoute(t,stop=false){
 const api=nativeBridge()?.routes;
 if(!api||!t)return;
 const trip=t.id;
 if(stop)await api.finish({trip});
 let state;
 do{
  state=await api.readFixes({trip});
  recording=state.active;
  const points=state.points;
  if(!points.length)break;
  const saved=await changeTrip(trip,row=>{appendFixes(row,points);});
  if(!saved)throw Error('Trip no longer available');
  t.route=saved.route;
  if(activeTrip?.id===trip)activeTrip.route=saved.route;
  // A crash between commit and acknowledgement safely replays the same sequence.
  await api.acknowledge({trip,upto:String(points.at(-1).seq)});
 }while(state.points.length===1000);
 routeStatus(t,state);
}
function flushRoute(t=activeTrip,stop=false){
 return serializeRoute(()=>drainRoute(t,stop));
}
function routeError(e){
 $('route-state').textContent=e?.message||'Unable to sync GPS. Use the notification to stop recording.';
 notify($('route-state').textContent,true);
}
async function toggleRoute(){
 const t=activeTrip,api=nativeBridge()?.routes;
 if(!api||!t||tripBusy||routeBusy)return;
 routeBusy=true;
 $('route-toggle').disabled=true;
 try{
  await serializeRoute(async()=>{
   const wasRecording=recording===t.id;
   await drainRoute(t);
   if(recording===t.id)await drainRoute(t,true);
   else if(!wasRecording&&activeTrip?.id===t.id&&!currentRig(activeTrip).paused){
    await api.begin({trip:t.id,saver:$('route-mode').value==='saver'});
    await drainRoute(t);
   }
  });
 }catch(e){routeError(e);}
 finally{
  routeBusy=false;
  $('route-mode').disabled=recording===t.id;
  $('route-toggle').disabled=!!activeTrip&&currentRig(activeTrip).paused&&recording!==t.id;
 }
}
function wireRoutes(){
 const api=nativeBridge()?.routes;
 $('route-controls').hidden=!api;
 $('route-close').onclick=()=>$('route-dialog').close();
 $('route-dialog').onclose=()=>{routeMap?.remove();routeMap=null;};
 if(!api)return;
 window.flushFishingRoute=()=>flushRoute();
 $('route-toggle').onclick=toggleRoute;
 $('route-preview').onclick=async()=>{
  const t=activeTrip;
  if(!t)return;
  try{
   await flushRoute(t);
   showRoute(t,(await getAll()).filter(c=>c.tripId===t.id));
  }catch(e){routeError(e);}
 };
 const sync=()=>{
  if(activeTrip&&!routeBusy&&!tripBusy&&!document.hidden)flushRoute().catch(routeError);
 };
 document.addEventListener('visibilitychange',sync);
 setInterval(sync,15000);
 sync();
}
function showRoute(t,catches){
 const dialog=$('route-dialog'),box=$('route-plot'),points=t.route||[];
 if(!points.length)return;
 const {legs,miles}=routeStats(points);
 const pins=catches.filter(p=>Number.isFinite(p.latitude)&&validSpotCoordinates(p.latitude,p.longitude));
 $('route-title').textContent=t.name;
 $('route-summary').textContent=miles.toFixed(2)+' mi estimated · '+legs.length+' segments · '+pins.length+' geotagged catches';
 box.replaceChildren();
 const first=points[0],last=points.at(-1);
 const markers=[[first,'Start','#215943'],[last,'Finish','#b44228'],...pins.map(p=>[p,p.species,'#1169bb']),...(t.marks||[]).map(p=>[p,'Marked spot','#a56b0e'])];
 const all=[...points,...markers.map(m=>m[0])];
 const latScale=Math.max(.01,Math.cos(first.latitude*Math.PI/180));
 const xy=p=>[((p.longitude-first.longitude+540)%360-180)*latScale,first.latitude-p.latitude];
 let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
 for(const p of all){
  const [x,y]=xy(p);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
 }
 const scale=Math.min(316/Math.max(.0001,x1-x0),236/Math.max(.0001,y1-y0));
 const pos=p=>{const [x,y]=xy(p);return [180+(x-(x0+x1)/2)*scale,140+(y-(y0+y1)/2)*scale];};
 function svg(tag,attrs){
  const e=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
  return e;
 }
 const plot=svg('svg',{viewBox:'0 0 360 280',role:'img','aria-label':'Route, north up, with catch and marked locations'});
 for(const leg of legs){
  plot.append(svg('polyline',{points:leg.map(p=>pos(p).join(',')).join(' '),fill:'none',stroke:'#167572','stroke-width':3,'stroke-linejoin':'round'}));
  if(leg.length===1){const [cx,cy]=pos(leg[0]);plot.append(svg('circle',{cx,cy,r:3,fill:'#167572'}));}
 }
 for(const [p,label,fill] of markers){
  const [cx,cy]=pos(p),dot=svg('circle',{cx,cy,r:6,fill,stroke:'white','stroke-width':2});
  const title=svg('title',{});title.textContent=label;dot.append(title);plot.append(dot);
 }
 box.append(plot);
 const mapButton=$('route-map-button');
 mapButton.hidden=!nativeBridge();mapButton.disabled=false;
 function resetButton(){
  mapButton.textContent='Load OpenStreetMap tiles';
  mapButton.onclick=loadRoute;
 }
 resetButton();
 async function loadRoute(){
  let started=false;
  mapButton.disabled=true;
  try{
   await window.dfLoadLeaflet();
   if(!dialog.open||!plot.isConnected)return;
   const coords=p=>[p.latitude,p.longitude];
   box.replaceChildren();
   started=true;
   routeMap=window.L.map(box,{zoomAnimation:false});
   const owner=routeMap;
   routeMap.fitBounds(all.map(coords),{padding:[22,22],maxZoom:17});
   window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,keepBuffer:1,attribution:'© OpenStreetMap contributors'})
    .on('tileerror',()=>{
     if(routeMap!==owner)return;
     mapButton.hidden=false;mapButton.disabled=false;
     mapButton.textContent='Return to offline route';
     mapButton.onclick=()=>{owner.remove();routeMap=null;box.replaceChildren(plot);resetButton();};
    }).addTo(routeMap);
   for(const leg of legs)window.L.polyline(leg.map(coords),{color:'#096c65',weight:5}).addTo(routeMap);
   for(const [p,label,color] of markers)window.L.circleMarker(coords(p),{color,fillOpacity:1,radius:7}).bindPopup(node('span',null,label)).addTo(routeMap);
   mapButton.hidden=true;
  }catch{
   if(!dialog.open||(!started&&!plot.isConnected))return;
   routeMap?.remove();routeMap=null;box.replaceChildren(plot);mapButton.disabled=false;
   mapButton.textContent='Retry loading map';
  }
 };
 dialog.showModal();
}
function wireFishing(){
 wireRoutes();
 $('home-trip').onclick=()=>{
  const site=$('home-water').value;
  tab('log');fishingView(true);
  if(!activeTrip&&site){
   $('trip-site').value=site;
   $('trip-site').onchange();
  }
 };
 $('trip-site').onchange=()=>{
  const sel=$('trip-site');
  $('trip-name').value=sel.value?sel.selectedOptions[0].text:'';
 };
 $('trip-exit').onclick=()=>fishingView(false);
 $('trip-log').onclick=()=>{
  fishingView(false);
  document.querySelector('.photo-panel').scrollIntoView({block:'start'});
 };
 $('trip-change').onclick=()=>tripAction('switch');
 $('trip-pause').onclick=()=>tripAction('pause');
 $('trip-save-notes').onclick=()=>tripAction('notes');
 $('trip-mark').onclick=markTrip;
 const tick=()=>{if(activeTrip&&!document.hidden){updateClock();snapshot(activeTrip);}};
 setInterval(()=>{if(!document.hidden&&!$('screen-log').hidden)updateClock();},1000);
 setInterval(tick,60000);
 document.addEventListener('visibilitychange',tick);
 tick();
}

async function renderTrips(openId=null){
 const revision=++tripRevision;
 const [spots,trips,catches]=await Promise.all([spotRows(),tripRows(),getAll()]);
 if(revision!==tripRevision)return;
 $('known-waters').replaceChildren(...spots.map(s=>new Option(s.name,s.name)));
 const site=$('trip-site'),selected=site.value;
 site.replaceChildren(new Option('No saved spot',''),...spots.map(s=>new Option(s.name,s.id)));
 if(spots.some(s=>s.id===selected))site.value=selected;
 activeTrip=trips.find(t=>!t.endedAt)||null;
 $('trip-start-fields').hidden=!!activeTrip;
 $('trip-live').hidden=$('use-trip-context').hidden=!activeTrip;
 const paused=activeTrip&&currentRig(activeTrip).paused;
 $('trip-status').textContent=activeTrip?(paused?'Paused · ':'Fishing · ')+activeTrip.name+(paused?' · New catches stay separate.':' · New catches join this trip.'):'No active trip. Catches can also be logged on their own.';
 if(draftTripId!==(activeTrip?.id||null)){
  draftTripId=activeTrip?.id||null;
  if(activeTrip&&nativeBridge()?.routes){
   $('route-state').textContent='Recording off';
   $('route-distance').textContent='';
   $('route-preview').hidden=true;
   $('route-mode').value='standard';
   flushRoute(activeTrip).catch(routeError);
  }
  $('trip-notes').value=activeTrip?.notes||'';
  $('trip-rating').value=activeTrip?.rating||'';
  $('trip-next').value='';
  if(activeTrip&&!editingId&&!photoBlob)applyRig();
 }
 $('trip-tools').textContent=activeTrip?'Trip · '+activeTrip.name+' →':'Fishing trips →';
 tripCount=activeTrip?catches.filter(c=>c.tripId===activeTrip.id).length:0;
 updateClock();
 if(activeTrip&&nativeBridge()?.routes){
  $('route-toggle').disabled=routeBusy||!!paused;
  if(!recording&&paused)$('route-state').textContent='Paused · Restart recording after resuming.';
 }
 for(const url of tripPhotos)URL.revokeObjectURL(url);
 tripPhotos=[];
 const host=$('trip-history');host.replaceChildren();
 for(const trip of trips.sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt))){
  const rows=catches.filter(c=>c.tripId===trip.id),card=node('div','trip-summary');
  const stats=tripStats(trip,rows);
  card.append(node('strong',null,trip.name),node('p',null,prettyDate(trip.startedAt)+' · '+(trip.endedAt?'Completed':'Active')+' · '+Math.round(stats.elapsed/60000)+' min · '+rows.length+' catches'));
  const report=tripReport(card,trip,rows,stats);
  const remove=node('button','button ghost compact','Delete trip');remove.type='button';remove.setAttribute('aria-label','Delete trip '+trip.name);remove.onclick=()=>deleteTrip(trip,remove);card.append(remove);host.append(card);
  if(openId===trip.id){
   $('past-trips').open=report.open=true;
   card.scrollIntoView({block:'center'});
  }
 }
}
function applyRig(){
 if(!activeTrip||currentRig(activeTrip).paused)return;
 const lure=currentRig(activeTrip).lure;
 if(lure)$('lure').value=lure;
 if(activeTrip.siteName)$('spot-name').value=activeTrip.siteName;
}
async function startTrip(){
 const button=$('start-trip');
 if(button.disabled)return;
 if(editingId||batch){notify('Finish editing or importing before starting a trip.',true);return;}
 const name=$('trip-name').value.trim();
 if(!name){$('trip-name').focus();notify('Enter a trip or waterbody name.',true);return;}
 button.disabled=true;
 try{
  if((await tripRows()).some(t=>!t.endedAt)){await renderTrips();return;}
  const site=(await spotRows()).find(s=>s.id===$('trip-site').value);
  const at=Date.now();
  const trip={id:crypto.randomUUID(),name,startedAt:new Date(at).toISOString(),endedAt:null,
   siteId:site?.id||'',siteName:site?.name||'',target:$('trip-target').value.trim(),
   events:[{at,lure:$('trip-first').value.trim(),paused:false}]};
  await putTrip(trip);
  snapshot(trip,'Start');
  await renderTrips();
  notify('Trip started. New catches will join this trip.');
 }catch(e){notify('Could not start trip. '+e.message,true);}
 finally{button.disabled=false;}
}
function endTrip(){return tripAction('end');}
function useTripContext(){
 if(!activeTrip?.context||!Number.isFinite(activeTrip.context.latitude)||!Number.isFinite(activeTrip.context.longitude)){notify('Save a catch with a location on this trip first.');return;}
 if(editingId){notify('Shared trip conditions apply to new catches only.',true);return;}
 const c=activeTrip.context;draft.latitude=c.latitude;draft.longitude=c.longitude;draft.accuracy=null;draft.weather=c.weather;draft.locationSource='trip';updateLocationUI();notify('Using the last saved trip location and conditions. Check them if you have moved.');
}
function rememberTackle(){try{localStorage.setItem('df-last-tackle',JSON.stringify({lure:$('lure').value.trim(),technique:$('technique').value.trim()}));}catch{}}
function fillTackle(){try{const t=JSON.parse(localStorage.getItem('df-last-tackle')||'{}');$('lure').value=t.lure||'';$('technique').value=t.technique||'';}catch{}}
function tab(name){
  const requested=$('screen-'+name)?name:'log';
  document.body.dataset.screen=requested;
 $('screen-name').textContent=({home:'District Flatwater Fishing',gallery:'Catch gallery',spots:'Saved spots',map:'Fishing map',more:'More',settings:'Settings',diagnostics:'Diagnostics',analytics:'Catch analytics',forecast:'Fishing Forecast',plan:'Fishing planner',planner:'Best places to fish',explorer:'Nearby fishing'})[requested]||'Log catch';
 if(requested==='log')fishingView(false);
  const navName=['planner','forecast','explorer','spots'].includes(requested)?'plan':
    ['settings','diagnostics','analytics','gallery'].includes(requested)?'more':requested;
  document.querySelectorAll('main > .screen').forEach(screen=>{screen.hidden=screen.id!=='screen-'+requested;});
  // The branded banner now sits outside main and remains visible on every tab.
  document.querySelectorAll('#app-bottom-nav .bottom-nav-item').forEach(button=>{
    const active=button.dataset.tab===navName;
    button.classList.toggle('active',active);
    if(active)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  if(requested==='spots')renderSpots();if(requested==='home')renderHome();if(requested==='log')renderTrips();if(requested==='gallery')renderGallery();if(requested==='settings')storageHealth();
  const heading=$('screen-'+requested)?.querySelector('h2');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
  document.dispatchEvent(new CustomEvent('df-tab-change',{detail:{name:requested}}));
  window.scrollTo({top:0,behavior:'instant'});
}

let ffSpots=[],ffPoint=null,ffRequest=null,ffRevision=0;
function ffCancel(){ffRevision++;ffRequest?.abort();ffRequest=null;}
async function ffOpen(){
 const rev=++ffRevision;
 try{ffSpots=await spotRows();if(rev!==ffRevision)return;const select=$('ff-spot'),old=select.value;select.replaceChildren(new Option('Choose saved spot',''),...ffSpots.map(s=>new Option(s.name,s.id)));if(ffSpots.some(s=>s.id===old))select.value=old;}catch{$('ff-status').textContent='Saved spots unavailable. Try phone GPS.';}
}
function ffCard(host,title){const p=node('div','panel ff-card');p.append(node('h3',null,title));host.append(p);return p;}
function ffLabel(v){return v===null?'Unavailable':v>=75?'Very good':v>=60?'Good':v>=45?'Fair':'Poor';}
async function ffLoad(){
 ffCancel();const rev=ffRevision,ctrl=ffRequest=new AbortController(),host=$('ff-results'),status=$('ff-status'),species=$('ff-species').value;
 host.replaceChildren();const spot=ffSpots.find(s=>s.id===$('ff-spot').value),point=spot?(Number.isFinite(spot.latitude)?spot:spot.plan):ffPoint;
 if(!Number.isFinite(point?.latitude)||!Number.isFinite(point?.longitude)){status.textContent='Choose a saved spot with coordinates or use phone GPS.';return;}
 status.textContent='Checking '+(spot?.name||'phone GPS location')+'…';
 const timer=setTimeout(()=>ctrl.abort(),18000);
 try{
 const params=new URLSearchParams({latitude:point.latitude,longitude:point.longitude,hourly:'temperature_2m,pressure_msl,wind_speed_10m,precipitation_probability,weather_code',temperature_unit:'fahrenheit',wind_speed_unit:'mph',timezone:'auto',timeformat:'unixtime',forecast_days:7,past_days:1});
 const weather=fetch('https://api.open-meteo.com/v1/forecast?'+params,{signal:ctrl.signal}).then(r=>{if(!r.ok)throw Error('Weather unavailable');return r.json();});
 const [w,g,t]=await Promise.all([weather,spot&&station(spot)?series(station(spot),1).catch(()=>null):null,spot&&tideStation(spot)?tideEvents(tideStation(spot),Date.now()).catch(()=>null):null]);
 if(rev!==ffRevision)return;
 const h=w.hourly;if(!Array.isArray(h?.time))throw Error('No hourly data');
 const now=Date.now(),fresh=code=>{const x=g?.[code]?.at(-1);return x&&now-x.t<=2*hourMs&&x.t<=now?x:null;};
 const temp=fresh('00010'),flow=fresh('00060'),sal=fresh('00480'),direct=spot?.gauge?.role==='direct';
 const fmt=(ms,opts)=>new Intl.DateTimeFormat('en-US',{timeZone:w.timezone,...opts}).format(ms);
 const rows=h.time.map((s,i)=>{const ms=s*1000;let tide='';if(t)try{tide=tideWindow(t,ms).phase;}catch{}const row={temp:h.temperature_2m?.[i],wind:h.wind_speed_10m?.[i],rain:h.precipitation_probability?.[i],pressure:h.pressure_msl?.[i],previousPressure:h.pressure_msl?.[i-3]};const near=ms-now<6*hourMs;const result=DistrictForecast.score(row,species,{temp:near&&direct?temp?.v:undefined,flowRating:near&&direct?rating(spot,flow):undefined,tide});return {ms,row,tide,...result};}).filter(r=>r.ms>=now-hourMs&&r.value!==null);
 if(!rows.length)throw Error('No usable forecast hours');
 const today=fmt(now,{month:'short',day:'numeric'}),daily=rows.filter(r=>fmt(r.ms,{month:'short',day:'numeric'})===today),current=rows[0],best=[...daily].sort((a,b)=>b.value-a.value)[0]||current;
 status.textContent=(spot?.name||point.name||'Phone GPS')+' · '+w.timezone+' · Updated '+fmt(now,{hour:'numeric',minute:'2-digit'});
 const overview=ffCard(host,'Fishing suitability');const gauge=node('div','ff-score',best.value+' / 100');overview.append(gauge,node('strong',null,ffLabel(best.value)),node('p',null,'Best remaining hour today · data coverage '+best.coverage+'%. Heuristic estimate, not a catch probability.'));
 const windows=ffCard(host,'Best fishing windows');for(const r of [...daily].sort((a,b)=>b.value-a.value).slice(0,3).sort((a,b)=>a.ms-b.ms))windows.append(node('p',null,fmt(r.ms,{hour:'numeric',minute:'2-digit'})+' – '+fmt(r.ms+hourMs,{hour:'numeric',minute:'2-digit'})+' · '+r.value+'/100'));
 const conditions=ffCard(host,'Conditions at a glance');for(const [label,value] of [['Air temperature',current.row.temp==null?'Unavailable':current.row.temp+' °F'],['Wind',current.row.wind==null?'Unavailable':current.row.wind+' mph'],['Pressure',current.row.pressure==null?'Unavailable':(current.row.pressure*.02953).toFixed(2)+' inHg'],['Rain chance',current.row.rain==null?'Unavailable':current.row.rain+'%'],['Water temperature',temp?temp.v.toFixed(1)+' °F':'Unavailable'],['Flow',flow?flow.v+' cfs':'Unavailable'],['Salinity',sal?sal.v+' ppt':'Unavailable'],['Predicted tide',current.tide||'Unavailable']])conditions.append(node('p',null,label+' · '+value));
 conditions.append(node('small',null,'Open-Meteo weather; linked USGS observations and NOAA tide predictions where available. Only same-reach fresh water observations affect near-term scores. Salinity is informational.'));
 const factors=ffCard(host,'Key factors');for(const f of best.factors)factors.append(node('p',null,f.name+' · '+Math.round(f.value)+'/100'));
 const hourly=ffCard(host,'Hourly outlook');for(const r of rows.slice(0,24))hourly.append(node('p',null,fmt(r.ms,{weekday:'short',hour:'numeric'})+' · '+r.value+'/100 · '+ffLabel(r.value)));
 const week=ffCard(host,'Seven-day outlook'),days=new Map();for(const r of rows){const day=fmt(r.ms,{weekday:'short',month:'short',day:'numeric'});if(!days.has(day)||days.get(day).value<r.value)days.set(day,r);}for(const [day,r] of days)week.append(node('p',null,day+' · best '+r.value+'/100 at '+fmt(r.ms,{hour:'numeric'})));
 const tackle=ffCard(host,'Recommended tackle');tackle.append(node('p',null,species==='trout'?'Small nymphs, inline spinners or small spoons; check local tackle restrictions.':species==='saltwater'?'Soft-plastic paddle tail or shrimp imitation; match local forage and target species.':current.row.wind>8?'Spinnerbait or chatterbait; follow with a Texas-rig worm.':'Texas-rig worm, finesse jig or suspending jerkbait.'));tackle.append(node('small',null,'General starting suggestions. Check regulations, weather hazards and safe access independently.'));
 }catch(e){if(rev===ffRevision)status.textContent='Forecast unavailable. Check connection and refresh.';}finally{clearTimeout(timer);}
}
function ffInit(){
 $('ff-spot').onchange=()=>{ffPoint=null;ffLoad();};$('ff-species').onchange=ffLoad;$('ff-refresh').onclick=ffLoad;
 $('ff-gps').onclick=async()=>{ffCancel();const rev=ffRevision;$('ff-status').textContent='Finding phone GPS…';try{const p=nativeBridge()?.getPosition?await nativeBridge().getPosition():await new Promise((ok,fail)=>navigator.geolocation.getCurrentPosition(ok,fail,{timeout:20000,enableHighAccuracy:true}));if(rev!==ffRevision)return;ffPoint={latitude:p.coords.latitude,longitude:p.coords.longitude};$('ff-spot').value='';ffLoad();}catch{if(rev===ffRevision)$('ff-status').textContent='GPS unavailable. Check permission or choose a saved spot.';}};
 document.addEventListener('df-tab-change',e=>{if(e.detail.name==='forecast')ffOpen();else ffCancel();});
}
ffInit();
window.dfMapPosition=()=>nativeBridge()?.getPosition?nativeBridge().getPosition():new Promise((ok,fail)=>navigator.geolocation.getCurrentPosition(ok,fail,{timeout:15000}));
document.addEventListener('df-catch-ready',()=>window.initExplorer({
 forecast:(site,target)=>{
  tab('forecast');
  $('ff-species').value=target;
  $('ff-spot').replaceChildren(new Option(site.name,site.id||''));
  ffSpots=site.id?[site]:[];
  ffPoint=site;
  ffLoad();
 },
 spots:spotRows,
 gps:window.dfMapPosition,
 save:async record=>{
  await new Promise((ok,fail)=>{
   const tx=db.transaction(SPOTS,'readwrite');
   tx.oncomplete=ok;
   tx.onabort=()=>fail(tx.error);
   tx.objectStore(SPOTS).add(validateSpot(record));
  });
  document.dispatchEvent(new Event('df-spots-changed'));
 }
}));

function showNetwork(){const online=navigator.onLine;$('network-dot').classList.toggle('online',online);$('network-label').textContent=online?'Online':'Offline';}
function updateLocationUI(){const lat=draft.latitude,lon=draft.longitude;$('location-value').textContent=Number.isFinite(lat)&&Number.isFinite(lon)?`${lat.toFixed(5)}, ${lon.toFixed(5)}`:'Not captured';$('weather-btn').disabled=!(Number.isFinite(lat)&&Number.isFinite(lon));const w=draft.weather;$('temperature-value').textContent=w&&Number.isFinite(w.temperatureF)?`${Math.round(w.temperatureF)} °F`:'—';$('pressure-value').textContent=w&&Number.isFinite(w.surfaceHpa)?`${(w.surfaceHpa*.0295299830714).toFixed(2)} inHg`:'—';$('conditions-value').textContent=w?.conditions||'—';$('forecast-value').hidden=!w?.forecast;$('forecast-value').textContent=w?.forecast||'';
  const valid=Number.isFinite(lat)&&Number.isFinite(lon);
  $('gps-latitude').value=valid?String(lat):'';
  $('gps-longitude').value=valid?String(lon):'';
  $('gps-source').textContent=valid?(
    draft.locationSource==='photo-exif'?'Using original photo GPS coordinates.':
    draft.locationSource==='manual'?'Using manually entered coordinates.':
    draft.locationSource==='phone'?'Using current phone GPS coordinates.':
    draft.locationSource==='trip'?'Shared trip location; check if you have moved.':
    'Using saved GPS coordinates.'
  ):'No GPS location selected.';
  updateHistoricalControls();}
function updateHistoricalControls(){
  const iso=localToIso($('caught-at').value);
  const service=window.DistrictFlatwaterHistoricalWeather;
  const error=service?service.check(iso,draft.latitude,draft.longitude):'Historical weather service unavailable';
  $('historical-lookup-btn').disabled=!!error||!!historicalRequest;
  if(!historicalCandidate && !historicalRequest)$('historical-status').textContent=error||'Ready to request weather for the selected time and coordinates.';
}
function cancelHistoricalPreview(){
  historicalGeneration++;
  if(historicalRequest){historicalRequest.abort();historicalRequest=null;}
  historicalCandidate=null;
  $('historical-preview').hidden=true;
  $('historical-preview-details').textContent='';
  $('historical-lookup-btn').textContent='◷ Look up historical weather';
  updateHistoricalControls();
}
function describeHistorical(weather){
  const labels=[
    'Matched observation: '+new Date(weather.observedAt).toLocaleString(),
    'Distance from selected time: '+weather.matchedMinutes+' minutes',
    Number.isFinite(weather.temperatureF)?'Temperature: '+Math.round(weather.temperatureF)+' °F':null,
    Number.isFinite(weather.surfaceHpa)?'Surface pressure: '+(weather.surfaceHpa*.0295299830714).toFixed(2)+' inHg':null,
    'Conditions: '+weather.conditions,
    'Source: '+weather.source
  ];
  return labels.filter(Boolean).join('\n');
}
async function lookupHistoricalWeather(){
  const service=window.DistrictFlatwaterHistoricalWeather;
  const iso=localToIso($('caught-at').value);
  const lat=draft.latitude,lon=draft.longitude;
  const err=service?service.check(iso,lat,lon):'Historical weather is unavailable.';
  if(err){notify(err,true);updateHistoricalControls();return;}
  if(!navigator.onLine){notify('Historical weather requires internet. Your catch can be saved without weather.',true);return;}
  cancelHistoricalPreview();
  const generation=++historicalGeneration;
  const controller=new AbortController();
  historicalRequest=controller;
  $('historical-lookup-btn').disabled=true;
  $('historical-lookup-btn').textContent='Loading historical weather...';
  $('historical-status').textContent='Looking up the selected date and GPS coordinates. No changes to your catch yet.';
  const timeout=setTimeout(()=>controller.abort(),18000);
  try{
    const result=await service.lookup(iso,lat,lon,controller.signal);
    if(generation!==historicalGeneration||iso!==localToIso($('caught-at').value)||draft.latitude!==lat||draft.longitude!==lon)return;
    historicalCandidate={weather:result,iso,lat,lon};
    $('historical-preview-details').textContent=describeHistorical(result);
    $('historical-preview').hidden=false;
    $('historical-status').textContent='Historical estimate found. Review it, then choose Use or Discard.';
  }catch(e){
    if(generation===historicalGeneration){
      $('historical-status').textContent='No historical estimate applied. '+(e?.name==='AbortError'?'Request timed out or was cancelled.':e?.message||String(e));
    }
  }finally{
    clearTimeout(timeout);
    if(generation===historicalGeneration){
      historicalRequest=null;
      $('historical-lookup-btn').textContent='◷ Look up historical weather';
      updateHistoricalControls();
    }
  }
}
function applyHistoricalWeather(){
  const candidate=historicalCandidate;
  if(!candidate)return;
  if(candidate.iso!==localToIso($('caught-at').value)||candidate.lat!==draft.latitude||candidate.lon!==draft.longitude){
    cancelHistoricalPreview();notify('The catch date or location changed; look up historical weather again.',true);return;
  }
  draft.weather={...candidate.weather};
  $('historical-status').textContent='Historical weather applied. Save or update the catch to retain it.';
  cancelHistoricalPreview();
  $('historical-status').textContent='Historical weather applied. Save or update the catch to retain it.';
  updateLocationUI();
  notify('Historical weather added to this catch. Review before saving.');
}
function wmoName(code){if(code===0)return'Clear skies';if(code===1)return'Mostly clear';if(code===2)return'Partly cloudy';if(code===3)return'Overcast';if([45,48].includes(code))return'Fog';if([51,53,55,56,57].includes(code))return'Drizzle';if([61,63,65,66,67,80,81,82].includes(code))return'Rain';if([71,73,75,77,85,86].includes(code))return'Snow';if([95,96,99].includes(code))return'Thunderstorms';return'Conditions unavailable';}
async function fetchWeather(token=contextToken){cancelHistoricalPreview();if(!Number.isFinite(draft.latitude)||!Number.isFinite(draft.longitude)){notify('Capture GPS first.',true);return;}if(!navigator.onLine){notify('Saved location. Weather will need internet.',true);return;}
  $('weather-btn').disabled=true;$('weather-btn').textContent='Loading weather...';
  try{const p=new URLSearchParams({latitude:String(draft.latitude),longitude:String(draft.longitude),current:'temperature_2m,pressure_msl,surface_pressure,weather_code',daily:'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',temperature_unit:'fahrenheit',timezone:'auto',forecast_days:'2'});
    const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),12000);let response;try{response=await fetch('https://api.open-meteo.com/v1/forecast?'+p,{signal:controller.signal});}finally{clearTimeout(timer);}if(!response.ok)throw Error('Weather service unavailable');const j=await response.json();if(token!==contextToken)return;const c=j.current||{},d=j.daily||{};let forecast='';if(Array.isArray(d.weather_code)&&d.weather_code.length){const chance=Number.isFinite(d.precipitation_probability_max?.[0])?` · ${Math.round(d.precipitation_probability_max[0])}% chance of precipitation`:'';const hi=Number.isFinite(d.temperature_2m_max?.[0])?` · High ${Math.round(d.temperature_2m_max[0])}°F`:'';forecast=`Today's forecast: ${wmoName(d.weather_code[0])}${hi}${chance}`;}
    draft.weather={temperatureF:Number.isFinite(c.temperature_2m)?c.temperature_2m:null,surfaceHpa:Number.isFinite(c.surface_pressure)?c.surface_pressure:null,seaLevelHpa:Number.isFinite(c.pressure_msl)?c.pressure_msl:null,weatherCode:c.weather_code??null,conditions:wmoName(c.weather_code),forecast,observedAt:c.time||new Date().toISOString(),source:'Open-Meteo model'};updateLocationUI();notify('Weather recorded.');
  }catch(e){notify(`Could not load weather: ${e.message}`,true);}finally{$('weather-btn').textContent='↻ Refresh weather';updateLocationUI();}}
async function captureLocation(withWeather=false){
  cancelHistoricalPreview();
  if(!nativeBridge()?.getPosition&&!navigator.geolocation){notify('Phone GPS is unavailable on this device.',true);return;}
  const token=++contextToken;
  const button=withWeather?$('location-btn'):$('phone-gps-btn');
  button.disabled=true;
  button.textContent='Finding phone GPS...';
  try{
    const p=nativeBridge()?.getPosition?await nativeBridge().getPosition():await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,timeout:20000,maximumAge:0}));
    if(token!==contextToken)return;
    const latitude=p.coords?.latitude,longitude=p.coords?.longitude;
    if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180)throw Error('Phone returned invalid GPS coordinates.');
    draft.latitude=latitude;draft.longitude=longitude;draft.accuracy=p.coords.accuracy;
    draft.weather=null;draft.locationSource='phone';
    updateLocationUI();
    notify(withWeather?'Phone GPS captured; loading current weather.':'Phone GPS captured. Weather was not changed.');
    if(withWeather)await fetchWeather(token);
  }catch(e){
    if(token===contextToken)notify('GPS unavailable: '+(e?.message||'Check Location permission and device settings')+'. You can still enter coordinates manually.',true);
  }finally{
    button.disabled=false;button.textContent=withWeather?'◎ Capture GPS & weather':'⌖ Use phone GPS only';
  }
}
function applyManualGps(){
  let coords;
  try{coords=window.DistrictFlatwaterCoordinates.parse($('gps-latitude').value,$('gps-longitude').value);}
  catch(e){notify(e.message,true);return false;}
  cancelHistoricalPreview();
  ++contextToken; // Cancel any outstanding phone GPS/current-weather operation.
  draft.latitude=coords.latitude;draft.longitude=coords.longitude;
  draft.accuracy=null;draft.weather=null;draft.locationSource='manual';
  updateLocationUI();
  notify('Manual GPS coordinates applied. Use historical weather lookup for older catches.');
  return true;
}
function discardPreview(){if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=null;}}
function updatePhotoPreview(){if($('measure-photo'))$('measure-photo').disabled=!photoBlob;updateMeasurementLabel();discardPreview();if(photoBlob){previewUrl=URL.createObjectURL(photoBlob);$('photo-preview').src=previewUrl;$('photo-preview').hidden=false;$('photo-placeholder').hidden=true;}else{$('photo-preview').removeAttribute('src');$('photo-preview').hidden=true;$('photo-placeholder').hidden=false;}updateIdentifyEnabled();}
function updateIdentifyEnabled(){$('identify-btn').disabled=!photoBlob||aiPending;}
async function optimizePhoto(file){
  if(!file||!(file.type||'').startsWith('image/'))throw Error('Please select an image.');
  if(file.size>35*1024*1024)throw Error('That image is too large (35 MB maximum).');
  let bitmap=null,objectUrl=null,image=null;
  try{
    if(typeof createImageBitmap==='function'){
      try{bitmap=await createImageBitmap(file);}catch(e){console.warn('ImageBitmap fallback:',e);}
    }
    if(!bitmap){
      objectUrl=URL.createObjectURL(file);
      image=await new Promise((resolve,reject)=>{
        const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error('Image is not supported by this phone. Try JPG or PNG.'));img.src=objectUrl;
      });
    }
    const width=bitmap?.width||image.naturalWidth,height=bitmap?.height||image.naturalHeight;
    if(!width||!height)throw Error('Photo has invalid dimensions.');
    const scale=Math.min(1,1600/Math.max(width,height));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('Photo processing unavailable on this device.');
    ctx.drawImage(bitmap||image,0,0,canvas.width,canvas.height);
    const result=await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Unable to convert photo to JPEG.')),'image/jpeg',0.84));
    return result;
  }finally{bitmap?.close?.();if(objectUrl)URL.revokeObjectURL(objectUrl);}
}
function describeMetadata(meta){
  const items=[];
  if(meta?.date)items.push('Photo taken: '+(meta.date.offsetKnown?new Date(meta.date.iso).toLocaleString():meta.date.input.replace('T',' '))+(meta.date.offsetKnown?' (EXIF timezone)':' (camera time; no timezone)'));
  if(Number.isFinite(meta?.latitude)&&Number.isFinite(meta?.longitude))items.push('Photo GPS: '+meta.latitude.toFixed(5)+', '+meta.longitude.toFixed(5));
  if(!(Number.isFinite(meta?.latitude)&&Number.isFinite(meta?.longitude))&&meta?.reason)items.push(meta.reason);
  return items.length?items.join(' · '):meta?.reason||'No usable capture date or GPS metadata found.';
}
function displayMetadata(meta){
  const box=$('metadata-panel'),actions=$('metadata-actions');
  box.hidden=false;selectedMetadata=meta;
  $('metadata-summary').textContent=describeMetadata(meta);
  const hasGps=Number.isFinite(meta?.latitude)&&Number.isFinite(meta?.longitude);
  const usable=!!meta?.date||hasGps;
  $('choose-original').hidden=hasGps||!nativeBridge()?.pickOriginalFile;
  actions.hidden=!usable;
  $('metadata-apply').disabled=!usable;
}
function applyMetadata(){
  const meta=selectedMetadata;
  if(!meta)return;
  let used=[];
  cancelHistoricalPreview();
  if(meta.date){
    draft.weather=null;
    $('caught-at').value=meta.date.offsetKnown?nowLocal(meta.date.iso):meta.date.input;
    draft.capturedAt=localToIso($('caught-at').value)||meta.date.iso;
    draft.timeSource='photo-exif';
    updateLocationUI();used.push('capture date/time');
  }
  if(Number.isFinite(meta.latitude)&&Number.isFinite(meta.longitude)){
    ++contextToken; // invalidate any outstanding live GPS/weather request
    draft.latitude=meta.latitude;draft.longitude=meta.longitude;
    draft.accuracy=null;draft.weather=null;draft.locationSource='photo-exif';
    updateLocationUI();used.push('photo GPS');
  }
  $('metadata-actions').hidden=true;
  if(used.length){$('metadata-summary').textContent+=' · Applied: '+used.join(' and ')+'.';notify('Photo metadata applied. Review before saving.');}
}
async function selectPhoto(file){
  if(!file)return;
  const selection=++photoSelectionToken;
  try{
    // Read EXIF from the ORIGINAL image first: canvas processing removes it.
    const metadataPromise=window.DistrictFlatwaterPhotoMetadata?.read(file).catch(e=>({reason:'Cannot read photo metadata: '+(e?.message||String(e))}));
    const optimized=await optimizePhoto(file);
    if(selection!==photoSelectionToken)return;
    ++contextToken;
    cancelHistoricalPreview();
    photoBlob=optimized;draft.photoMeasurement=null;$('length').value='';draft.aiSuggestion=null;draft.aiConfidence=null;draft.scientificName=null;
    $('ai-result').hidden=true;
    if(!editingId){
      draft.capturedAt=new Date().toISOString();
      // Keep only explicitly selected trip context when adding its photo.
      if(draft.locationSource!=='trip'){draft.latitude=null;draft.longitude=null;draft.accuracy=null;draft.weather=null;draft.locationSource=null;}
      draft.timeSource='phone';
      $('caught-at').value=nowLocal(draft.capturedAt);
      updateLocationUI();
    }
    updatePhotoPreview();
    displayMetadata({reason:'Reading original photo metadata...'});
    const meta=await metadataPromise||{reason:'Photo metadata reader unavailable'};
    if(selection!==photoSelectionToken)return;
    displayMetadata(meta);
    notify('Photo ready. Review EXIF metadata or capture current GPS.');
  }catch(e){if(selection===photoSelectionToken)notify(e?.message||String(e),true);}
}
function blobBase64(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>{const result=String(reader.result);resolve(result.substring(result.indexOf(',')+1));};reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});}
function configuredProxy(){return localStorage.getItem('df-gemini-proxy')||'';}
async function identify(){const selection=photoSelectionToken;const url=configuredProxy();if(!url){notify('Set the Gemini service URL in Settings first.',true);tab('settings');return;}if(!navigator.onLine){notify('Gemini identification requires internet.',true);return;}if(!photoBlob)return;aiPending=true;updateIdentifyEnabled();$('identify-btn').textContent='✦ Identifying...';
  try{const imageBase64=await blobBase64(photoBlob);const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),30000);let response;try{response=await fetch(url.replace(/\/$/,'')+'/identify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mimeType:'image/jpeg',imageBase64}),signal:controller.signal});}finally{clearTimeout(timeout);}const result=await response.json().catch(()=>({}));if(!response.ok)throw Error(result.error||`Service returned ${response.status}`);
    if(selection!==photoSelectionToken)return;
    const species=String(result.species||'').trim().slice(0,100),confidence=String(result.confidence||'low'),scientific=String(result.scientificName||'').trim().slice(0,120),note=String(result.note||'').trim().slice(0,250);draft.aiSuggestion=species;draft.aiConfidence=confidence;draft.scientificName=scientific;
    const r=$('ai-result');r.hidden=false;r.textContent=`Gemini suggests: ${species||'Unable to identify'}${scientific?' ('+scientific+')':''}. Confidence: ${confidence}.${note?' '+note:''}`;if(species && species.toLowerCase()!=='unknown'&&species.toLowerCase()!=='unidentified fish')$('species').value=species;notify('Review the AI suggestion before saving.');
  }catch(e){notify('Identification failed: '+e.message,true);}finally{aiPending=false;updateIdentifyEnabled();$('identify-btn').textContent='✦ Identify with Gemini';}}
// Auto imports use independent records, never the editable catch draft or live GPS.
async function identifyBatchPhoto(photo){
  const url=configuredProxy();
  if(!url||!navigator.onLine)return {species:'Unidentified fish'};
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),30000);
  try{
    const imageBase64=await blobBase64(photo);
    const response=await fetch(url.replace(/\/$/,'')+'/identify',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({mimeType:'image/jpeg',imageBase64}),signal:controller.signal
    });
    if(!response.ok)throw Error('Identification service unavailable');
    const result=await response.json(),suggestion=String(result.species||'').trim().slice(0,100);
    const known=suggestion&&!/^(unknown|unidentified fish|unable to identify|unknown fish|no fish|no fish detected)$/i.test(suggestion);
    return {species:known?suggestion:'Unidentified fish',aiSuggestion:suggestion||null,
      aiConfidence:['low','medium','high'].includes(result.confidence)?result.confidence:'low',
      scientificName:known?String(result.scientificName||'').trim().slice(0,120)||null:null};
  }catch(e){return {species:'Unidentified fish'};}
  finally{clearTimeout(timeout);}
}
async function runAutomaticBatch(){
  const job=batch;batchBusy=true;renderBatch();
  try{
    while(!job.stop&&job.index<job.items.length){
      const item=job.items[job.index];renderBatch();
      let photo,meta;
      try{
        const file=item.load?await item.load():item;
        try{meta=await window.DistrictFlatwaterPhotoMetadata?.read(file);}catch{}
        photo=await optimizePhoto(file);
      }catch(e){job.failed++;job.items[job.index++]=null;continue;}
      if(job.stop)break;
      const importedAt=new Date().toISOString();
      const validDate=typeof meta?.date?.iso==='string'&&Number.isFinite(Date.parse(meta.date.iso));
      const gps=Number.isFinite(meta?.latitude)&&Math.abs(meta.latitude)<=90&&Number.isFinite(meta?.longitude)&&Math.abs(meta.longitude)<=180;
      const identity=await identifyBatchPhoto(photo);
      if(job.stop)break;
      const record={id:job.ids[job.index],species:identity.species,photo,
        capturedAt:validDate?meta.date.iso:importedAt,timeSource:validDate?'photo-exif':'phone',
        latitude:gps?meta.latitude:null,longitude:gps?meta.longitude:null,
        accuracy:null,locationSource:gps?'photo-exif':null,weather:null,
        aiSuggestion:identity.aiSuggestion||null,aiConfidence:identity.aiConfidence||null,scientificName:identity.scientificName||null,
        tripId:null,technique:'',lure:'',spotName:'',favoriteSpot:false,notes:'',
        photoMeasurement:null,lengthIn:null,weightLb:null,createdAt:importedAt,updatedAt:importedAt};
      try{await putCatch(record);}catch(e){job.storageError=true;break;}
      job.saved++;if(record.species==='Unidentified fish')job.unidentified++;
      job.items[job.index++]=null;
      document.dispatchEvent(new CustomEvent('df-catches-changed',{detail:{kind:'save',id:record.id,
        catch:{id:record.id,species:record.species,capturedAt:record.capturedAt,latitude:record.latitude,longitude:record.longitude,
          locationSource:record.locationSource,weather:null,lure:'',spotName:'',favoriteSpot:false,updatedAt:record.updatedAt}}}));
    }
  }finally{
    batch=null;batchBusy=false;resetForm(true);renderBatch();
    try{await refreshStats();await renderTrips();}catch{}
    tab('gallery');
    notify(`Automatic import ${job.storageError?'stopped (storage error)':job.stop?'stopped':'complete'}: ${job.saved} saved, ${job.unidentified} unidentified, ${job.failed} unreadable. ${job.items.length-job.index} not processed.`,!!job.storageError);
  }
}
let batch=null,batchBusy=false;
function renderBatch(){
 const active=!!batch,automatic=!!batch?.automatic;$('batch-panel').hidden=!active;
 $('screen-log').classList.toggle('auto-importing',automatic);
 $('batch-automatic').disabled=active;
 $('batch-title').textContent=automatic?'Automatically importing catches':'Review photo batch';
 $('batch-help').textContent=automatic?'Reading original photo metadata and identifying species. Keep the app open. Stop keeps catches already saved.':'Review species and date/GPS for each photo, then save to continue. Lure and technique carry forward; GPS and species do not. Saved catches join the active trip.';
 for(const id of ['take-photo','choose-photo','choose-original','choose-batch'])$(id).disabled=active;
 $('save-another').hidden=active||!!editingId;
 for(const id of ['batch-skip','batch-stop'])$(id).disabled=batchBusy||$('save-btn').disabled;
 $('batch-skip').hidden=automatic;
 if(automatic){
   $('batch-stop').disabled=!!batch.stop;
   $('batch-status').textContent=`Photo ${Math.min(batch.index+1,batch.items.length)} of ${batch.items.length} · ${batch.saved} saved · ${batch.unidentified} unidentified · ${batch.failed} unreadable${batch.stop?' · Stopping…':''}`;
   return;
 }
 if(active){$('batch-status').textContent=`Photo ${batch.index+1} of ${batch.items.length}: ${batch.items[batch.index]?.name||'Catch photo'} · ${batch.saved} saved · ${batch.skipped} skipped · ${batch.failed} unreadable`;$('save-btn').textContent='Save catch & review next';}
}
async function startBatch(items){
 if(batch||batchBusy)return;
 if(!items?.length)return;
 if(items.length>10){notify('Select up to 10 photos per batch.',true);return;}
 if((photoBlob||editingId)&&!confirm('Replace the current unsaved form with this photo batch? Saved catches will stay unchanged.'))return;
 const automatic=$('batch-automatic').checked;
 if(automatic&&!confirm('Automatically import these photos? Optimized photos will be sent to your configured Gemini identification service when online. Missing GPS stays blank. Unidentified photos are saved for later correction.'))return;
 resetForm(true);batch={items:Array.from(items),index:0,saved:0,skipped:0,failed:0,unidentified:0,automatic,stop:false,ids:Array.from(items,()=>crypto.randomUUID())};
 if(automatic)await runAutomaticBatch();else await loadBatchPhoto();
}
async function loadBatchPhoto(){
 batchBusy=true;renderBatch();$('save-btn').disabled=true;
 try{while(batch&&batch.index<batch.items.length){
 resetForm(true);const item=batch.items[batch.index];renderBatch();
 try{const file=item.load?await item.load():item;await selectPhoto(file);if(!photoBlob)throw Error('Unreadable image');return;}
 catch{batch.failed++;batch.items[batch.index]=null;batch.index++;}
 }
 if(batch)finishBatch();
 }finally{batchBusy=false;$('save-btn').disabled=false;renderBatch();}
}
function finishBatch(){const result=batch;batch=null;resetForm(true);renderBatch();notify(`Batch complete: ${result.saved} saved, ${result.skipped} skipped, ${result.failed} unreadable. Saved catches are in Gallery.`);tab('gallery');}
async function skipBatch(){if(!batch||batchBusy||$('save-btn').disabled)return;batch.skipped++;batch.items[batch.index]=null;batch.index++;await loadBatchPhoto();}
function stopBatch(){if(batch?.automatic){if(confirm('Stop automatic import? Already saved catches will be kept.')){batch.stop=true;renderBatch();}return;}if(!batch||batchBusy||$('save-btn').disabled)return;if(!confirm('Stop importing the remaining photos? Already saved catches will be kept; the current unsaved catch will be discarded.'))return;const saved=batch.saved;batch=null;resetForm(true);renderBatch();notify(`Import stopped. Kept ${saved} saved catches.`);tab('gallery');}
let favoriteEdited=false;
function resetForm(force=false){if(batch&&!force){notify('Finish or stop the photo batch before starting another catch.');return;}cancelHistoricalPreview();++contextToken;++photoSelectionToken;selectedMetadata=null;$('metadata-panel').hidden=true;$('choose-original').hidden=true;editingId=null;draft=emptyDraft();photoBlob=null;favoriteEdited=false;$('log-favorite').setAttribute('aria-pressed','false');updatePhotoPreview();$('species').value='';$('length').value='';$('weight').value='';$('lure').value='';$('notes').value='';$('location-section').open=false;$('details-section').open=false;$('spot-name').value='';$('favorite-spot').checked=false;$('caught-at').value=nowLocal(draft.capturedAt);$('ai-result').hidden=true;$('edit-label').hidden=true;$('cancel-edit').hidden=true;$('save-btn').textContent='Save catch';$('save-another').hidden=false;fillTackle();applyRig();updateLocationUI();}
function reconcileEnteredGpsBeforeSave(){
  const latitude=$('gps-latitude').value.trim(),longitude=$('gps-longitude').value.trim();
  // Existing values are prefilled. If the user edits them, commit the edited
  // coordinates as manual GPS instead of silently retaining older phone GPS.
  if(!latitude&&!longitude){
    if(Number.isFinite(draft.latitude)&&Number.isFinite(draft.longitude)){
      notify('GPS fields are blank but this catch has a stored location. Enter both coordinates and select Use entered GPS before saving.',true);
      return false;
    }
    return true;
  }
  let coords;
  try{coords=window.DistrictFlatwaterCoordinates.parse(latitude,longitude);}
  catch(e){notify(e.message,true);return false;}
  if(draft.latitude===coords.latitude&&draft.longitude===coords.longitude)return true;
  return applyManualGps();
}
async function saveCatch(logAnother=false){if(batch?.automatic||batchBusy||$('save-btn').disabled)return;const species=$('species').value.trim();const iso=localToIso($('caught-at').value);if(!photoBlob){notify('Add a catch photo first.',true);return;}if(!species){notify('Enter or confirm the fish species.',true);$('species').focus();return;}if(!iso){notify('Enter a valid catch date/time.',true);return;}
  if(!reconcileEnteredGpsBeforeSave())return;
  const length=$('length').value.trim(),weight=$('weight').value.trim();if((length&&(!Number.isFinite(+length)||+length<=0||+length>200))||(weight&&(!Number.isFinite(+weight)||+weight<=0||+weight>2000))){notify('Check the length or weight values.',true);return;}
  $('save-btn').disabled=true;$('save-another').disabled=true;try{const old=editingId?await getOne(editingId):null;const record={...old,favoriteCatch:old&&!favoriteEdited?!!old.favoriteCatch:$('log-favorite').getAttribute('aria-pressed')==='true',id:editingId||(batch?batch.ids[batch.index]:null)||(typeof crypto.randomUUID==='function'?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')),species,tripId:old?.tripId||(!old&&activeTrip&&!currentRig(activeTrip).paused?activeTrip.id:null)||null,technique:$('technique').value.trim(),spotName:$('spot-name').value.trim(),favoriteSpot:$('favorite-spot').checked,capturedAt:iso,photo:photoBlob,latitude:draft.latitude,longitude:draft.longitude,accuracy:draft.accuracy,weather:draft.weather,aiSuggestion:draft.aiSuggestion,aiConfidence:draft.aiConfidence,scientificName:draft.scientificName,timeSource:draft.timeSource||null,locationSource:draft.locationSource||null,photoMeasurement:draft.photoMeasurement||null,lengthIn:length?Number(length):null,weightLb:weight?Number(weight):null,lure:$('lure').value.trim(),notes:$('notes').value.trim(),createdAt:old?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};
  const changed=!old||old.spotName!==record.spotName||Date.parse(old.capturedAt)!==Date.parse(record.capturedAt);
  if(changed){delete record.waterReading;delete record.tideReading;}
  await putCatch(record);
  // Commit is complete: send the authoritative saved GPS to the map immediately.
  // Do not transfer photo data or request the phone's current location.
  document.dispatchEvent(new CustomEvent('df-catches-changed',{detail:{
    kind:old?'update':'save',id:record.id,
    catch:{id:record.id,species:record.species,capturedAt:record.capturedAt,
      latitude:record.latitude,longitude:record.longitude,locationSource:record.locationSource,
      weather:record.weather,lure:record.lure,spotName:record.spotName,favoriteSpot:record.favoriteSpot,updatedAt:record.updatedAt}
  }}));rememberTackle();
    if(changed&&record.spotName)attachWater(record).catch(()=>{});
if(!old&&activeTrip&&record.tripId===activeTrip.id&&Number.isFinite(record.latitude)&&Number.isFinite(record.longitude)){try{await changeTrip(record.tripId,t=>{
 if(t.endedAt)return false;
 t.context={latitude:record.latitude,longitude:record.longitude,weather:record.weather};
});}catch{notify('Catch saved; shared trip conditions could not be updated.',true);}}
if(batch){batch.saved++;batch.items[batch.index]=null;batch.index++;await loadBatchPhoto();try{await refreshStats();await renderTrips();}catch{notify('Catch saved. Reopen the app to refresh summaries.');}return;}
notify(editingId?'Catch updated.':'Catch saved to this device.');resetForm();await refreshStats();await renderTrips();if(logAnother){window.scrollTo(0,0);}else tab('gallery');}catch(e){notify('Saving failed: '+(e?.message||String(e))+'. Check device storage and try a smaller photo.',true);}finally{$('save-btn').disabled=false;$('save-another').disabled=false;renderBatch();}}
async function refreshStats(){const data=await getAll();$('total-catches').textContent=String(data.length);$('total-species').textContent=String(new Set(data.map(x=>String(x.species||'').trim().toLowerCase()).filter(Boolean)).size);data.sort((a,b)=>Date.parse(b.capturedAt)-Date.parse(a.capturedAt));renderRecentSpecies(data);$('latest-date').textContent=data.length?shortDate(data[0].capturedAt):'—';}
let homeUrls=[];
let forecastRequest,forecastRetry;
let homeRevision=0;
let conditionsRecoveryPending=false;
function cancelForecast(){clearTimeout(forecastRetry);forecastRequest?.abort();forecastRequest=null;}
function recoverHomeConditions(){
 conditionsRecoveryPending=true;
 if(document.hidden||$('screen-home').hidden)return;
 conditionsRecoveryPending=false;
 renderHome().catch(()=>conditionStatus('weather','Home refresh failed'));
}
function renderOutlook(spots,trips,catches){
 const target=$('home-target'),water=$('home-water'),pattern=$('home-pattern');
 const weather=$('home-weather'),check=$('home-fetch');
 const trip=trips.find(t=>!t.endedAt);
 $('home-trip-label').textContent=trip?'Open trip · '+trip.name+' →':'Start fishing →';
 const normalize=value=>String(value||'').trim().toLowerCase();
 const history=new Map();
 for(const row of catches){
  const key=normalize(row.spotName);
  if(!key)continue;
  if(!history.has(key))history.set(key,[]);
  history.get(key).push(row);
 }
 function list(keepSelection){
  const previous=water.value;
  const species=target.value;
  const ranked=spots.filter(s=>!species||s.targetSpecies===species||s.targetSpecies==='both')
   .map(spot=>({spot,rows:(history.get(normalize(spot.name))||[]).filter(c=>!species||normalize(c.species).split(/\s+/).includes(species))}))
   .sort((a,b)=>b.rows.length-a.rows.length||a.spot.name.localeCompare(b.spot.name));
  water.replaceChildren(...ranked.map(({spot})=>new Option(spot.name,spot.id)));
  if(keepSelection&&ranked.some(r=>r.spot.id===previous))water.value=previous;
  water.disabled=!ranked.length;
  if(!ranked.length)water.add(new Option(spots.length?'No matching spots':'Fishing logbook',''));
  function select(){
   cancelForecast();
   conditionStatus('weather','No forecast location');
   pattern.replaceChildren();weather.replaceChildren();
   check.hidden=$('home-source').hidden=true;
   const selected=ranked[water.selectedIndex];

   for(const id of ['wind-val','pressure-val','flow-val'])$(id).textContent='—';
   $('hourly-strip').replaceChildren();
   $('sky').textContent=$('window-pick').textContent='';
   $('wind-button').disabled=true;
   $('flow-button').disabled=!station(selected?.spot)&&!tideStation(selected?.spot);
   waterPanel(selected?.spot,ranked.map(r=>r.spot));
   if(!selected){
    $('sky').textContent=spots.length?'Try all species':'Add a saved spot to check conditions';
    pattern.append(node('p',null,spots.length?'Choose All species or update your saved spot targets.':'Add a location in Saved spots to see your catch history and local forecast.'));
    return;
   }
   const {spot,rows}=selected;
   const tags=[spot.status==='want'?'Want to try':'Fished',({both:'Trout & bass',bass:'Bass',trout:'Trout'})[spot.targetSpecies],spot.waterbody];
   if(spot.plan?.hikeMiles!=null)tags.push(spot.plan.hikeMiles+' mi one way');
   pattern.append(node('p',null,tags.filter(Boolean).join(' · ')));
   const latest=rows[0];
   pattern.append(node('strong',null,rows.length+' matching '+(rows.length===1?'catch':'catches')));
   if(latest)pattern.append(node('p',null,['Last catch on '+shortDate(latest.capturedAt),latest.species,latest.lure].filter(Boolean).join(' · ')));
   pattern.append(node('small',null,'Sorted by catch count for the selected species. Matches use the saved spot name.'));
   if(spot.plan){
    appendSpotLink(pattern,'Stream gauge',spot.plan.gaugeUrl);
    appendSpotLink(pattern,'Regulations',spot.plan.regulationsUrl);
   }
   const point=Number.isFinite(spot.latitude)?spot:spot.plan;
   if(!Number.isFinite(point?.latitude)||!Number.isFinite(point.longitude)){
    pattern.append(node('p',null,'Add spot or trailhead coordinates in Saved spots for a forecast.'));
    return;
   }
   check.hidden=$('home-source').hidden=false;
   check.disabled=false;$('wind-button').disabled=false;
   check.textContent=point===spot?'Check forecast':'Check trailhead forecast';
   check.onclick=()=>loadOutlook(point,weather,check);
   loadOutlook(point,weather,check);
  }
  water.onchange=select;
  select();
 }
 target.onchange=()=>list(false);
 list(true);
}

function showHomeWeather(c,h,hour,best,day){
 const pick=$('window-pick'),strip=$('hourly-strip');
 const clock=time=>{
  const n=Number(time.slice(11,13));
  return (n%12||12)+(n<12?' AM':' PM');
 };
 if(Number.isFinite(c.wind_speed_10m)&&Number.isFinite(h?.precipitation_probability?.[hour])){
  // No temperature preference when the angler has selected All species.
  const target=$('home-target').value;
  const score=DistrictForecast.score({wind:c.wind_speed_10m,rain:h.precipitation_probability[hour],
   temp:target?c.temperature_2m:undefined,pressure:c.pressure_msl,previousPressure:h.pressure_msl?.[hour-3]},target);
  const dial=node('div','home-dial');
  dial.style.setProperty('--rating',score.value+'%');
  const number=node('strong',null,score.value);
  number.append(node('small',null,' / 100'));dial.append(number);
  pick.append(dial);
 }
 const copy=node('div','home-rating');
 copy.append(node('small',null,pick.childElementCount?'WEATHER RATING NOW':'FISHING OUTLOOK'),
  node('strong',null,best?(best.time.startsWith(day)?'Today':'Tomorrow')+' · '+clock(best.time)+' – '+clock(best.end):'No daylight pick'),
  node('span',null,best?'Best daylight hour for wind and rain':'Check the detailed forecast'));
 pick.append(copy);
 if(hour<0)return;
 for(let i=hour;i<Math.min(hour+12,h.time.length);i++){
  const temp=h.temperature_2m?.[i],rain=h.precipitation_probability?.[i];
  if(!Number.isFinite(temp))continue;
  const cell=node('div','hour-cell');
  cell.append(node('span',null,i===hour?'Now':clock(h.time[i])),
   node('strong',null,Math.round(i===hour?c.temperature_2m:temp)+'°F'),
   node('small',null,Number.isFinite(rain)?Math.round(rain)+'% rain':'—'));
  strip.append(cell);
 }
 strip.scrollLeft=0;
}

async function loadOutlook(point,host,button,retry=false){
 cancelForecast();
 const request=forecastRequest=new AbortController();
 conditionStatus('weather','Checking');
 const timer=setTimeout(()=>request.abort(),12000);
 button.disabled=true;
 $('hourly-strip').replaceChildren();
  $('window-pick').textContent=$('sky').textContent='';
 $('pressure-val').textContent=$('wind-val').textContent='—';
 host.replaceChildren(node('p',null,'Checking conditions…'));
 const params=new URLSearchParams({
  latitude:point.latitude.toFixed(2),longitude:point.longitude.toFixed(2),
  current:'temperature_2m,wind_speed_10m,weather_code,pressure_msl',
  hourly:'temperature_2m,pressure_msl,precipitation_probability,wind_speed_10m,weather_code',
  daily:'sunrise,sunset,temperature_2m_max,temperature_2m_min',
  timezone:'auto',temperature_unit:'fahrenheit',wind_speed_unit:'mph',forecast_days:2,past_days:1
 });
 try{
  if(navigator.onLine===false)throw Error('Offline');
  const response=await fetch('https://api.open-meteo.com/v1/forecast?'+params,{signal:request.signal});
  if(!response.ok)throw Error('HTTP '+response.status);
  const {current:c,daily:d,hourly:h}=await response.json();
  if(forecastRequest!==request)return;
  if(request.signal.aborted)throw Error('Timeout');
  if(!Number.isFinite(c?.temperature_2m)||!c.time)throw Error();
  const day=c.time.slice(0,10),i=d?.time?.indexOf(day)??-1;
  const hour=h?.time?.indexOf(c.time.slice(0,13)+':00')??-1;
  const delta=c.pressure_msl-h?.pressure_msl?.[hour-3];
  const trend=hour>=3&&Number.isFinite(c.pressure_msl)&&Number.isFinite(h?.pressure_msl?.[hour-3])?
   (Math.abs(delta)<1?'Steady':delta>0?'Rising':'Falling')+' over 3h':'';
  const grid=node('div','forecast-grid');
  function metric(label,value){
   const cell=node('div',null,label);
   cell.append(node('strong',null,value));grid.append(cell);
  }
  $('sky').textContent=wmoName(c.weather_code)+' · '+Math.round(c.temperature_2m)+'°F · '+c.time.slice(11);
  $('wind-val').textContent=Number.isFinite(c.wind_speed_10m)?Math.round(c.wind_speed_10m)+' mph':'—';
  $('pressure-val').textContent=Number.isFinite(c.pressure_msl)?(c.pressure_msl*.0295299830714).toFixed(2)+' inHg':'—';
  metric(wmoName(c.weather_code),Math.round(c.temperature_2m)+'°F air');
  if(Number.isFinite(c.wind_speed_10m))metric('Wind',Math.round(c.wind_speed_10m)+' mph');
  if(Number.isFinite(c.pressure_msl))metric(trend||'Pressure',Math.round(c.pressure_msl)+' hPa');
  if(Number.isFinite(d?.temperature_2m_max?.[i])&&Number.isFinite(d?.temperature_2m_min?.[i]))
   metric('High / low',Math.round(d.temperature_2m_max[i])+'° / '+Math.round(d.temperature_2m_min[i])+'°F');
  if(d?.sunrise?.[i]&&d?.sunset?.[i])metric('Sunrise / sunset',d.sunrise[i].slice(11)+' / '+d.sunset[i].slice(11));
  host.replaceChildren(grid);
  // Compare full daylight hours, favoring lower precipitation and lighter winds.
  const options=[];
  for(const [j,time] of (h?.time||[]).entries()){
   const k=d?.time?.indexOf(time.slice(0,10))??-1;
   const rain=h.precipitation_probability?.[j],wind=h.wind_speed_10m?.[j];
   if(time<c.time||k<0||!(time>=d.sunrise?.[k]&&h.time[j+1]<=d.sunset?.[k]))continue;
   if(!Number.isFinite(rain)||!Number.isFinite(wind)||!Number.isFinite(h.weather_code?.[j]))continue;
   if(rain>40||wind>15||h.weather_code[j]>=95)continue;
   options.push({time,end:h.time[j+1],rain,wind,score:rain+2*wind});
  }
  const best=options.sort((a,b)=>a.score-b.score)[0];
  showHomeWeather(c,h,hour,best,day);
  if(best){
   // The summary above uses this same daylight window.
   host.append(node('strong',null,'Daylight pick'+' · '+(best.time.startsWith(day)?'Today':'Tomorrow')+' '+best.time.slice(11)+'–'+best.end.slice(11)),
    node('p',null,Math.round(best.rain)+'% precipitation · '+Math.round(best.wind)+' mph wind. Based on wind and precipitation only.'));
  }else host.append(node('p',null,'No light-wind, lower-rain daylight hour found through tomorrow.'));
  host.append(node('small',null,'Forecast for '+c.time.replace('T',' · ')));
  button.textContent='Refresh forecast';
  conditionStatus('weather',Number.isFinite(c.wind_speed_10m)&&Number.isFinite(c.pressure_msl)?'Available':'Partial response');
 }catch(e){
  if(forecastRequest===request){
   const offline=navigator.onLine===false;
   $('hourly-strip').replaceChildren();
  $('window-pick').textContent=$('sky').textContent='';
   $('pressure-val').textContent=$('wind-val').textContent='—';
   conditionStatus('weather',offline?'Offline':request.signal.aborted?'Timed out':'Unavailable');
   host.replaceChildren(node('p',null,offline?'Offline. Forecast will retry when connected.':'Forecast unavailable. Check your connection and try again.'));
   if(!retry&&!offline&&(!/^HTTP 4\d\d$/.test(e.message)||e.message==='HTTP 429')){
    forecastRetry=setTimeout(()=>{if(forecastRequest===request&&!document.hidden&&!$('screen-home').hidden&&navigator.onLine!==false)loadOutlook(point,host,button,true);},10000);
   }
  }
 }finally{
  clearTimeout(timer);
  if(forecastRequest===request)button.disabled=false;
 }
}

async function renderHome(){
 const host=$('home-recent');if(!host)return;
 const revision=++homeRevision;
 conditionsRecoveryPending=false;
 cancelForecast();
 $('home-water').onchange=null;$('home-target').onchange=null;
 $('home-fetch').onclick=null;$('home-fetch').disabled=true;
 $('wind-button').disabled=$('flow-button').disabled=true;
 for(const id of ['wind-val','pressure-val','flow-val'])$(id).textContent='—';
 $('sky').textContent=$('window-pick').textContent='';
 $('hourly-strip')?.replaceChildren();
 if($('home-temp'))$('home-temp').hidden=true;
 $('home-weather').replaceChildren();
 // Retire the old gauge buttons before yielding to IndexedDB. A fast tap
 // must never load readings into a panel that is about to be replaced.
 $('tide-strip').hidden=true;
 $('water-detail').textContent='Loading saved spots…';
 $('water-compare').replaceChildren();
 const [all,spots,trips]=await Promise.all([getAll(),spotRows(),tripRows()]);
 if(revision!==homeRevision)return;
 all.sort((a,b)=>Date.parse(b.capturedAt)-Date.parse(a.capturedAt));
 renderOutlook(spots,trips,all);
 const rows=all.slice(0,3);
 for(const url of homeUrls)URL.revokeObjectURL(url);homeUrls=[];host.replaceChildren();
 if(!rows.length){const empty=node('div','empty');empty.append(node('h3',null,'Your first catch starts here'),node('p',null,'Add a photo to build your private fishing logbook.'));host.append(empty);return;}
 for(const item of rows){const button=node('button','recent-catch');button.type='button';const img=node('img');const url=URL.createObjectURL(item.photo);homeUrls.push(url);img.src=url;img.alt='';const copy=node('span');copy.append(node('strong',null,item.species),node('small',null,shortDate(item.capturedAt)+(item.spotName?' · '+item.spotName:'')),node('small',null,item.lengthIn?(item.photoMeasurement?'~':'')+item.lengthIn+' in':'View catch →'));button.append(img,copy);button.onclick=()=>showCatch(item);host.append(button);}
}
function node(tag,cls,content){const el=document.createElement(tag);if(cls)el.className=cls;if(content!==undefined)el.textContent=String(content);return el;}
function appendInfo(parent,label,value){if(value===null||value===undefined||value==='')return;const p=node('p');const strong=node('strong',null,label+': ');p.append(strong,document.createTextNode(String(value)));parent.append(p);}
function releaseGalleryUrls(){for(const u of galleryUrls)URL.revokeObjectURL(u);galleryUrls=[];}
let galleryFilter='',spotFilter='',galleryRevision=0;
function groupMatch(item,group){
 if(!group)return true;
 if(group==='favorites')return item.favoriteCatch===true;
 return String(item.species).toLowerCase().split(/[^a-z]+/).includes(group);
}
function recordLengths(list){
 const longest=new Map();
 for(const c of list){
  const key=c.species.trim().toLowerCase();
  if(Number.isFinite(c.lengthIn)&&c.lengthIn>0)longest.set(key,Math.max(longest.get(key)||0,c.lengthIn));
 }
 return longest;
}
function scenicWater(spot){
 return /lake|reservoir|pond|bay/i.test([spot?.name,spot?.waterbody].join(' '))||spot?.targetSpecies==='bass';
}
function chipGroup(id,apply){
 const host=$(id);
 host.onclick=event=>{
  const button=event.target.closest('button');
  if(!button)return;
  for(const b of host.children)b.setAttribute('aria-pressed',String(b===button));
  apply(button.dataset.filter);
 };
}
function renderRecentSpecies(rows){
 const host=$('recent-species'),choices=new Set();
 host.replaceChildren();
 for(const row of rows){
  const name=String(row.species||'').trim(),key=name.toLowerCase();
  if(!name||choices.has(key)||key==='unidentified fish')continue;
  choices.add(key);
  const b=node('button',null,name);b.type='button';
  b.onclick=()=>{$('species').value=name;$('species').dispatchEvent(new Event('input',{bubbles:true}));};
  host.append(b);
  if(choices.size===4)break;
 }
}
function wireRedesign(){
 $('log-favorite').onclick=event=>{
  favoriteEdited=true;
  const b=event.currentTarget;
  b.setAttribute('aria-pressed',String(b.getAttribute('aria-pressed')!=='true'));
 };
 $('log-jumps').onclick=event=>{
  const id=event.target.closest('button')?.dataset.jump;
  if(!id)return;
  const section=$(id);
  if(section.tagName==='DETAILS')section.open=true;
  section.scrollIntoView({block:'start'});
  section.querySelector('summary,h3')?.focus({preventScroll:true});
 };
 $('gallery-month').onchange=renderGallery;
 $('clear-gallery').onclick=()=>{
  $('gallery-month').value='';
  $('gallery-chips').querySelector('button').click();
 };

 const syncHeader=()=>document.body.classList.toggle('past-cover',window.scrollY>270);
 window.addEventListener('online',recoverHomeConditions);
 window.addEventListener('offline',recoverHomeConditions);
 document.addEventListener('visibilitychange',()=>{if(conditionsRecoveryPending&&!document.hidden)recoverHomeConditions();});
 window.addEventListener('scroll',syncHeader,{passive:true});
 syncHeader();
 chipGroup('gallery-chips',value=>{
  galleryFilter=value;
  $('species-filter').value='';
  if(!value)$('catch-search').value='';
  renderGallery();
 });
 chipGroup('spot-chips',value=>{spotFilter=value;renderSpots();});
 $('add-spot').onclick=()=>{
  if(!$('spot-editor').hidden){clearSpot();return;}
  clearSpot();openSpotEditor();
 };
 $('trip-tools').onclick=()=>{
  const expanded=$('trip-panel').hidden;
  $('trip-panel').hidden=!expanded;
  $('trip-tools').setAttribute('aria-expanded',String(expanded));
 };
 $('wind-button').onclick=()=>{if(!$('home-fetch').disabled)$('home-fetch').click();};
 $('flow-button').onclick=()=>{
  const load=$('water-detail').querySelector('[data-action=check-usgs]');
  if(load&&!load.disabled)load.click();
  $('water-title').scrollIntoView({block:'center'});
 };
}
function openSpotEditor(){
 $('spot-editor').hidden=false;$('add-spot').textContent='Cancel';
 $('spot-title').focus();
}
function toggleCatchFavorite(id){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),q=store.get(id);
  q.onsuccess=()=>{
   const row=q.result;
   if(!row){tx.abort();return;}
   row.favoriteCatch=!row.favoriteCatch;
   store.put(row);
  };
  tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
 });
}
function openPhoto(rows,index){
 const dialog=$('photo-viewer'),img=$('viewer-image');
 let url,start;
 function paint(delta){
  index=(index+delta+rows.length)%rows.length;
  const row=rows[index];
  if(url)URL.revokeObjectURL(url);
  url=URL.createObjectURL(row.photo);
  img.src=url;img.alt=row.species;
  $('viewer-caption').textContent=row.species+(row.lengthIn?' · '+(row.photoMeasurement?'~':'')+row.lengthIn+' in':'')+' · '+shortDate(row.capturedAt)+' · '+(index+1)+' / '+rows.length;
 }
 $('viewer-back').onclick=()=>paint(-1);
 $('viewer-next').onclick=()=>paint(1);
 $('viewer-close').onclick=()=>dialog.close();
 $('viewer-details').onclick=()=>{dialog.close();showCatch(rows[index]);};
 dialog.onkeydown=e=>{if(e.key==='ArrowLeft')paint(-1);if(e.key==='ArrowRight')paint(1);};
 img.ontouchstart=e=>{start=e.touches.length===1?e.touches[0]:null;};
 img.ontouchend=e=>{
  if(!start)return;
  const end=e.changedTouches[0],dx=end.clientX-start.clientX;
  if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(end.clientY-start.clientY))paint(dx<0?1:-1);
  start=null;
 };
 dialog.onclose=()=>{
  URL.revokeObjectURL(url);img.removeAttribute('src');
  dialog.onclose=dialog.onkeydown=img.ontouchstart=img.ontouchend=null;
  for(const b of dialog.querySelectorAll('button'))b.onclick=null;
 };
 paint(0);dialog.showModal();
}
const monthFormat=new Intl.DateTimeFormat(undefined,{month:'long',year:'numeric'});
function galleryMonth(item){
 const date=new Date(item.capturedAt);
 return Number.isFinite(+date)?monthFormat.format(date):'Undated';
}
async function renderGallery(){
 const rev=++galleryRevision,list=await getAll();if(rev!==galleryRevision)return;
 const select=$('species-filter'),currentFilter=select.value,uniques=[...new Set(list.map(x=>x.species).filter(Boolean))].sort((a,b)=>a.localeCompare(b));select.replaceChildren(new Option('All species',''));for(const sp of uniques)select.add(new Option(sp,sp));if(uniques.includes(currentFilter))select.value=currentFilter;
  const month=$('gallery-month'),previous=month.value;
  const months=new Map();
  for(const row of list){
   const name=galleryMonth(row);
   if(!months.has(name))months.set(name,Date.parse(row.capturedAt)||0);
  }
  const labels=[...months.keys()].sort((a,b)=>months.get(b)-months.get(a));
  month.replaceChildren(new Option('All months',''),...labels.map(name=>new Option(name,name)));
  if(months.has(previous))month.value=previous;
  const f=select.value.toLowerCase();const query=$('catch-search').value.trim().toLowerCase();let rows=list.filter(x=>(!month.value||galleryMonth(x)===month.value)&&groupMatch(x,galleryFilter)&&(!f||x.species.toLowerCase()===f)&&(!query||[x.species,x.spotName,x.lure,x.technique,x.notes].some(v=>String(v||'').toLowerCase().includes(query))));const sort=$('sort-by').value;rows.sort((a,b)=>sort==='az'?a.species.localeCompare(b.species):sort==='za'?b.species.localeCompare(a.species):sort==='oldest'?Date.parse(a.capturedAt)-Date.parse(b.capturedAt):Date.parse(b.capturedAt)-Date.parse(a.capturedAt));
  const filtered=!!(query||f||month.value||galleryFilter);
  $('filter-summary').textContent=[query&&'“'+query+'”',select.value,month.value].filter(Boolean).join(' · ')||'Search & filters';
  $('gallery-count').textContent=(filtered?rows.length+' of '+list.length:list.length)+(list.length===1?' catch':' catches');
  $('clear-gallery').hidden=!filtered;
  $('gallery-hint').textContent=list.length?'Clear filters to see your other catches.':'Photograph your first catch to begin your logbook.';
 const grid=$('gallery-grid');releaseGalleryUrls();grid.replaceChildren();$('gallery-empty').hidden=rows.length>0;
  const longest=recordLengths(list);
  let section='';
  for(const [i,item] of rows.entries()){
   const label=galleryMonth(item);
   if((sort==='newest'||sort==='oldest')&&label!==section){
    section=label;
    grid.append(node('h3','gallery-period',label));
   }
   const card=node('article','catch-card'),view=node('button','tile'),img=node('img','photo');
   view.type='button';view.onclick=()=>showCatch(item);
   const url=URL.createObjectURL(item.photo);galleryUrls.push(url);img.src=url;img.alt='';img.loading='lazy';
   const body=node('span','catch-body');
   body.append(node('strong',null,item.species));
   const meta=[item.lengthIn?(item.photoMeasurement?'~':'')+item.lengthIn+' in':'',item.weightLb?item.weightLb+' lb':''].filter(Boolean).join(' · ');
   if(meta)body.append(node('span','catch-size',meta));
   body.append(node('small',null,shortDate(item.capturedAt)));
   view.append(img,body);
   if(item.lengthIn&&longest.get(item.species.trim().toLowerCase())===item.lengthIn){
    const badge=node('span','best','★ Personal best');
    badge.title='Longest logged length for this species, including estimates';view.append(badge);
   }
   const favorite=node('button','heart',item.favoriteCatch?'♥':'♡');
   favorite.type='button';favorite.setAttribute('aria-label','Favorite '+item.species);favorite.setAttribute('aria-pressed',String(!!item.favoriteCatch));
   favorite.onclick=async()=>{
    favorite.disabled=true;
    try{await toggleCatchFavorite(item.id);await renderGallery();}
    catch{favorite.disabled=false;notify('Could not update favorite.',true);}
   };
   const zoom=node('button','zoom');
   zoom.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5"/></svg>';
   zoom.type='button';zoom.setAttribute('aria-label','Full screen '+item.species);zoom.onclick=()=>openPhoto(rows,i);
   card.append(view,favorite,zoom);grid.append(card);
  }
}
function showCatch(item){const box=$('dialog-content');box.replaceChildren();const img=node('img');const url=URL.createObjectURL(item.photo);img.src=url;img.alt=item.species;box.append(img,node('h3',null,item.species));appendInfo(box,'Date',prettyDate(item.capturedAt));if(item.timeSource==='photo-exif')appendInfo(box,'Date source','Original photo EXIF');if(item.locationSource==='photo-exif')appendInfo(box,'GPS source','Original photo EXIF');if(item.locationSource==='manual')appendInfo(box,'GPS source','Manual coordinates');if(item.locationSource==='phone')appendInfo(box,'GPS source','Phone at time of capture');if(Number.isFinite(item.latitude)&&Number.isFinite(item.longitude)){const p=node('p');p.append(node('strong',null,'GPS: '));const a=node('a',null,`${item.latitude.toFixed(5)}, ${item.longitude.toFixed(5)}`);a.href=`https://www.google.com/maps?q=${encodeURIComponent(item.latitude+','+item.longitude)}`;a.target='_blank';a.rel='noopener noreferrer';p.append(a);box.append(p);}if(item.waterReading)showReading(box,item.waterReading);
if(validTideReading(item.tideReading))appendInfo(box,'Predicted tide at catch · NOAA '+item.tideReading.id,tideText(item.tideReading));
if(item.weather){appendInfo(box,'Weather source',item.weather.source||'Not specified');if(item.weather.historical&&item.weather.observedAt)appendInfo(box,'Historical hour',prettyDate(item.weather.observedAt));appendInfo(box,'Temperature',Number.isFinite(item.weather.temperatureF)?Math.round(item.weather.temperatureF)+' °F':null);appendInfo(box,'Surface pressure',Number.isFinite(item.weather.surfaceHpa)?(item.weather.surfaceHpa*.0295299830714).toFixed(2)+' inHg':null);appendInfo(box,'Conditions',item.weather.conditions);appendInfo(box,'Forecast',item.weather.forecast);}appendInfo(box,item.photoMeasurement?'Estimated length (photo reference)':'Length',item.lengthIn?item.lengthIn+' in':null);const measure=node('button',null,'Measure photo');measure.type='button';measure.addEventListener('click',async()=>{$('catch-dialog').close();await editCatch(item.id);openPhotoMeasurement();});box.append(measure);appendInfo(box,'Weight',item.weightLb?item.weightLb+' lb':null);appendInfo(box,'Bait / lure',item.lure);appendInfo(box,'Technique',item.technique);if(item.tripId)tripRows().then(rows=>appendInfo(box,'Trip',rows.find(t=>t.id===item.tripId)?.name));if(item.locationSource==='trip')appendInfo(box,'GPS source','Shared trip location');appendInfo(box,'Spot',item.spotName);appendInfo(box,'Favorite spot',item.favoriteSpot?'Yes':null);appendInfo(box,'Notes',item.notes);const actions=node('div','detail-actions');for(const [label,action] of [['Edit catch',()=>editCatch(item.id)],['Delete catch',()=>deleteCatch(item.id)]]){const button=node('button','button secondary',label);button.type='button';button.onclick=()=>{$('catch-dialog').close();action();};actions.append(button);}box.append(actions);if(item.aiSuggestion)appendInfo(box,'Gemini suggestion',item.aiSuggestion+' ('+(item.aiConfidence||'unknown')+' confidence)');$('catch-dialog').showModal();$('catch-dialog').addEventListener('close',()=>URL.revokeObjectURL(url),{once:true});}
async function editCatch(id){if(batch){notify('Finish or stop the photo batch before editing another catch.',true);return;}const item=await getOne(id);if(!item)return;cancelHistoricalPreview();editingId=id;favoriteEdited=false;$('log-favorite').setAttribute('aria-pressed',String(!!item.favoriteCatch));++contextToken;draft={photoMeasurement:item.photoMeasurement||null,capturedAt:item.capturedAt,latitude:item.latitude,longitude:item.longitude,accuracy:item.accuracy,weather:item.weather,aiSuggestion:item.aiSuggestion||null,aiConfidence:item.aiConfidence||null,scientificName:item.scientificName||null,timeSource:item.timeSource||null,locationSource:item.locationSource||null};selectedMetadata=null;$('metadata-panel').hidden=true;photoBlob=item.photo;$('species').value=item.species;$('caught-at').value=nowLocal(item.capturedAt);$('length').value=item.lengthIn??'';$('weight').value=item.weightLb??'';$('lure').value=item.lure||'';$('technique').value=item.technique||'';$('save-another').hidden=true;$('notes').value=item.notes||'';$('spot-name').value=item.spotName||'';$('favorite-spot').checked=!!item.favoriteSpot;$('ai-result').hidden=!item.aiSuggestion;if(item.aiSuggestion)$('ai-result').textContent='Previous Gemini suggestion: '+item.aiSuggestion;updatePhotoPreview();updateLocationUI();$('location-section').open=true;$('details-section').open=true;$('edit-label').hidden=false;$('cancel-edit').hidden=false;$('save-btn').textContent='Update catch';tab('log');}
async function deleteCatch(id){const item=await getOne(id);if(!item||!confirm(`Delete the ${item.species} catch from ${shortDate(item.capturedAt)}? This cannot be undone.`))return;await removeCatch(id);document.dispatchEvent(new CustomEvent('df-catches-changed',{detail:{kind:'delete',id}}));notify('Catch deleted.');await refreshStats();await renderGallery();}
async function exportBackup(){const catches=await getAll();$('export-btn').disabled=true;try{const rows=[];for(const c of catches){const {photo,...details}=c;rows.push({...details,photoDataUrl:`data:${photo.type||'image/jpeg'};base64,${await blobBase64(photo)}`});}const payload={application:'district-flatwater-fishing',formatVersion:1,exportedAt:new Date().toISOString(),trips:await tripRows(),spots:await spotRows(),catches:rows};const blob=new Blob([JSON.stringify(payload)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='district-flatwater-backup-'+new Date().toISOString().slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);localStorage.setItem('df-last-backup',new Date().toISOString());storageHealth();notify(`Backup download requested for ${rows.length} catches, ${payload.trips.length} trips and ${payload.spots.length} spots. Keep the downloaded file somewhere safe.`);}catch(e){notify('Backup failed: '+e.message,true);}finally{$('export-btn').disabled=false;}}
function dataUrlToBlob(uri){const match=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(uri||'');if(!match)throw Error('Invalid photo in backup');const bin=atob(match[2]);const bytes=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);return new Blob([bytes],{type:match[1]});}
async function importBackup(file){
 if(!file)return;
 $('import-btn').disabled=true;
 try{
  if(file.size>120*1024*1024)throw Error('Backup too large for this import.');
  const data=JSON.parse(await file.text());
  if(data.application!=='district-flatwater-fishing'||data.formatVersion!==1||!Array.isArray(data.catches)||data.catches.length>2000)throw Error('Unsupported backup format or catch count');
  // Validate and decode EVERY record before opening any write transaction.
  const ids=new Set(),rows=data.catches.map(c=>{
   if(!c||typeof c.id!=='string'||!c.id.trim()||ids.has(c.id)||typeof c.species!=='string'||!c.species.trim()||!Number.isFinite(Date.parse(c.capturedAt)))throw Error('Invalid catch or duplicate ID in backup');
   ids.add(c.id);const {photoDataUrl,...record}=c;record.photo=dataUrlToBlob(photoDataUrl);
   if(record.tideReading!=null&&!validTideReading(record.tideReading))throw Error('Invalid catch tide prediction');
   if(record.waterReading!=null&&!validReading(record.waterReading))throw Error('Invalid catch water reading');
   if(!record.photo.size)throw Error('Empty photo in backup');
   return record;
  });
  const trips=data.trips||[];const tripIds=new Set();if(!Array.isArray(trips)||trips.length>10000)throw Error('Invalid trips');for(const t of trips){if(!t||typeof t.id!=='string'||!t.id||tripIds.has(t.id)||typeof t.name!=='string'||!t.name.trim()||t.name.length>100||!Number.isFinite(Date.parse(t.startedAt))||(t.endedAt!==null&&!Number.isFinite(Date.parse(t.endedAt))))throw Error('Invalid trip');validateFishingTrip(t);tripIds.add(t.id);}
  const spots=data.spots??[];if(!Array.isArray(spots)||spots.length>10000)throw Error('Invalid saved spots');const spotIds=new Set();for(const spot of spots){validateSpot(spot);if(spotIds.has(spot.id))throw Error('Duplicate spot ID');spotIds.add(spot.id);}
  const existing=new Set((await getAll()).map(c=>c.id));
  const added=rows.filter(c=>!existing.has(c.id)).length;
  if(!confirm(`Backup checked: ${rows.length} catches with photos and ${trips.length} trips and ${spots.length} saved spots. Add ${added} new catches? Existing matching catches will be kept. Nothing will be deleted.`))return;
  // The read and add are in one transaction: concurrent saves cannot be overwritten.
  let count=0;
  await new Promise((resolve,reject)=>{
   const tx=db.transaction([STORE,TRIPS,SPOTS],'readwrite'),store=tx.objectStore(STORE);
   const spotStore=tx.objectStore(SPOTS);for(const spot of spots){const r=spotStore.get(spot.id);r.onsuccess=()=>{if(!r.result)spotStore.add(spot);};}
   const tripStore=tx.objectStore(TRIPS);for(const trip of trips){const req=tripStore.get(trip.id);req.onsuccess=()=>{if(!req.result)tripStore.add({...trip,endedAt:trip.endedAt||(Number.isFinite(Date.parse(data.exportedAt))?data.exportedAt:new Date().toISOString()),context:null});};}
   tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('Restore rolled back'));tx.onerror=()=>{};
   for(const record of rows){const req=store.get(record.id);req.onsuccess=()=>{if(!req.result){store.add(record);count++;}};}
  });
  document.dispatchEvent(new CustomEvent('df-catches-changed',{detail:{kind:'import',count}}));
  document.dispatchEvent(new Event('df-spots-changed'));await renderTrips();await refreshStats();notify(`Restored ${count} catches. Kept ${rows.length-count} existing matches.`);tab('gallery');
 }catch(e){notify('Import failed; no partial restore: '+e.message,true);}
 finally{$('import-file').value='';$('import-btn').disabled=false;}
}
async function storageHealth(){
 const status=$('backup-status');if(!status)return;
 try{const rows=await getAll(),estimate=await navigator.storage?.estimate?.(),persistent=await navigator.storage?.persisted?.();
 const last=localStorage.getItem('df-last-backup');
 status.textContent=`${rows.length} catches on this device. Last backup download requested: ${last?prettyDate(last):'Never'}. `+(estimate?.quota?`Storage: ${Math.round(estimate.usage/1048576)} MB of ${Math.round(estimate.quota/1048576)} MB. `:'')+(persistent?'Persistent storage enabled.':'Export regularly to protect against device or browser data loss.');
 }catch{status.textContent='Storage status unavailable. Export a backup regularly.';}
}
function saveProxy(){const value=$('proxy-url').value.trim().replace(/\/$/,'');if(value){let u;try{u=new URL(value);}catch(_){notify('Enter a valid HTTPS service URL.',true);return;}if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash){notify('Use only the HTTPS service base URL (no password or query).',true);return;}localStorage.setItem('df-gemini-proxy',u.href.replace(/\/$/,''));}else localStorage.removeItem('df-gemini-proxy');notify(value?'Gemini service URL saved.':'Gemini service URL cleared.');}

function updateMeasurementLabel(){if($('measurement-status'))$('measurement-status').textContent=draft.photoMeasurement?'Length estimated from a photo reference. Save the catch to keep it.':'Length may be entered manually or estimated using a known-size photo reference.';}
async function openPhotoMeasurement(){
 if(!photoBlob)return;
 try{const {measurePhoto}=await import('./photo-measurement-ui.mjs');const result=await measurePhoto(photoBlob,draft.photoMeasurement);if(!result)return;
 const inches=result.unit==='cm'?result.length/2.54:result.length;
 if(inches>200){notify('Estimated length exceeds 200 inches. Check the reference and endpoints.',true);return;}
 $('details-section').open=true;draft.photoMeasurement=result;$('length').value=String(Math.round(inches*10)/10);updateMeasurementLabel();notify('Estimated length applied. Save the catch to keep it.');
 }catch(e){notify('Measurement: '+e.message,true);}
}

function homeScene(hour){
 if(hour<5||hour>=20)return 'night';
 if(hour<10)return 'morning';
 return hour<17?'midday':'evening';
}
let sceneTimer;
function refreshScene(){
 clearTimeout(sceneTimer);
 if(document.hidden)return;
 const now=new Date();
 $('screen-home').dataset.scene=homeScene(now.getHours());
 $('home-day').textContent=now.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'}).toUpperCase();
 const next=new Date(now);
 next.setMinutes(60,0,0);
 sceneTimer=setTimeout(refreshScene,next-now);
}

async function init(){
 document.addEventListener('visibilitychange',refreshScene);
 window.addEventListener('pageshow',refreshScene);
 refreshScene();
 $('find-gauge').onclick=findNearbyGauges;
 try{db=await openDb();}catch(e){window.__DF_CATCH_APP_BOOT.storageError=String(e?.message||e);notify('Storage unavailable. Check private browsing settings.',true);return;}window.DistrictFlatwaterSpots={getAll:spotRows};$('choose-batch').onclick=async()=>{if(batch)return;if(!nativeBridge()?.pickPhotos){$('batch-input').click();return;}try{await startBatch(await nativeBridge().pickPhotos());}catch(e){if(!/cancel/i.test(e?.message||''))notify('Photo batch: '+e.message,true);}};$('batch-input').onchange=e=>{startBatch(Array.from(e.target.files));e.target.value='';};$('batch-skip').onclick=skipBatch;$('batch-stop').onclick=stopBatch;$('spot-save').onclick=saveSpot;$('spot-clear').onclick=clearSpot;$('spot-search').oninput=renderSpots;$('spot-phone').onclick=()=>{if(!navigator.geolocation){notify('Phone GPS unavailable.',true);return;}navigator.geolocation.getCurrentPosition(p=>{$('spot-lat').value=p.coords.latitude;$('spot-lon').value=p.coords.longitude;},e=>notify('GPS: '+e.message,true),{enableHighAccuracy:true,timeout:15000});};$('version').textContent=VERSION;resetForm();showNetwork();$('proxy-url').value=configuredProxy();for(const button of document.querySelectorAll('[data-tab]'))button.addEventListener('click',()=>tab(button.dataset.tab));$('home-log').addEventListener('click',()=>{resetForm();tab('log');});$('catch-search').addEventListener('input',renderGallery);$('new-from-gallery').addEventListener('click',()=>{resetForm();tab('log');});$('take-photo').addEventListener('click',async()=>{if(!nativeBridge()?.pickPhoto){$('camera-input').click();return;}try{await selectPhoto(await nativeBridge().pickPhoto('camera'));}catch(e){notify('Camera: '+(e?.message||String(e)),true);}});
$('choose-photo').addEventListener('click',async()=>{if(!nativeBridge()?.pickPhoto){$('upload-input').click();return;}try{await selectPhoto(await nativeBridge().pickPhoto('gallery'));}catch(e){notify('Photo selection: '+(e?.message||String(e)),true);}});$('choose-original').addEventListener('click',async()=>{if(!nativeBridge()?.pickOriginalFile)return;try{await selectPhoto(await nativeBridge().pickOriginalFile());}catch(e){if(!/cancel/i.test(String(e?.message||e)))notify('Original photo: '+(e?.message||String(e)),true);}});$('camera-input').addEventListener('change',e=>{selectPhoto(e.target.files[0]);e.target.value='';});$('upload-input').addEventListener('change',e=>{selectPhoto(e.target.files[0]);e.target.value='';});$('historical-lookup-btn').addEventListener('click',lookupHistoricalWeather);$('historical-apply-btn').addEventListener('click',applyHistoricalWeather);$('historical-discard-btn').addEventListener('click',()=>{$('historical-status').textContent='Historical weather result discarded; no changes made.';cancelHistoricalPreview();$('historical-status').textContent='Historical weather result discarded; no changes made.';});$('caught-at').addEventListener('input',()=>{cancelHistoricalPreview();if(draft.weather){draft.weather=null;updateLocationUI();}});$('metadata-apply').addEventListener('click',applyMetadata);$('metadata-skip').addEventListener('click',()=>{$('metadata-actions').hidden=true;$('metadata-summary').textContent+=' · Kept existing values. Use Capture GPS & weather for current location.';});$('manual-gps-btn').addEventListener('click',applyManualGps);$('phone-gps-btn').addEventListener('click',()=>captureLocation(false));$('location-btn').addEventListener('click',()=>captureLocation(true));$('weather-btn').addEventListener('click',()=>fetchWeather());$('identify-btn').addEventListener('click',identify);$('measure-photo').addEventListener('click',openPhotoMeasurement);$('length').addEventListener('input',()=>{draft.photoMeasurement=null;updateMeasurementLabel();});$('save-btn').addEventListener('click',()=>saveCatch(false));$('save-another').addEventListener('click',()=>saveCatch(true));$('start-trip').addEventListener('click',startTrip);$('end-trip').addEventListener('click',endTrip);$('use-trip-context').addEventListener('click',useTripContext);$('cancel-edit').addEventListener('click',()=>{resetForm();tab('gallery');});$('species-filter').addEventListener('change',renderGallery);$('sort-by').addEventListener('change',renderGallery);$('save-proxy').addEventListener('click',saveProxy);$('protect-storage').addEventListener('click',async()=>{try{await navigator.storage?.persist?.();await storageHealth();}catch{notify('Storage protection unavailable; export a backup.',true);}});$('export-btn').addEventListener('click',exportBackup);$('import-btn').addEventListener('click',()=>$('import-file').click());$('import-file').addEventListener('change',e=>importBackup(e.target.files[0]));document.addEventListener('df-edit-catch',event=>{const id=event.detail?.id;if(typeof id==='string'&&id)editCatch(id).catch(e=>notify('Cannot open catch: '+e.message,true));});window.addEventListener('online',showNetwork);window.addEventListener('offline',showNetwork);await renderTrips();await refreshStats();await renderHome();wireFishing();wireRedesign();window.__DF_CATCH_APP_BOOT.initialized=true;document.dispatchEvent(new Event('df-catch-ready'));if('serviceWorker'in navigator&&location.protocol==='https:')navigator.serviceWorker.register('./sw.js').catch(()=>{});}
document.addEventListener('DOMContentLoaded',init);

})();

