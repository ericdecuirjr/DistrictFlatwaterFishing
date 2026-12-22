/* District Flatwater Fishing Phase 3: local analytics, GPS fishing map, mobile navigation.
   Read-only against the existing IndexedDB database; do not migrate or delete records. */
(()=>{
'use strict';
const DB_NAME='district-flatwater-catches-v1', STORE='catches';
const $=id=>document.getElementById(id);
const el=(tag,cls,value)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(value!==undefined)node.textContent=String(value);return node;};
const niceDate=iso=>{const d=new Date(iso);return Number.isNaN(d.valueOf())?'Unknown date':d.toLocaleDateString();};
let savedSpotPins=[],mapMode='catches';
const spotSymbols=new Map([
 ['trout',{symbol:'T',label:'Trout'}],
 ['bass',{symbol:'B',label:'Bass'}],
 ['both',{symbol:'T+B',label:'Trout and bass'}],
 ['',{symbol:'★',label:'Unspecified'}]
]);
function spotSymbol(spot){return spotSymbols.get(spot.targetSpecies)||spotSymbols.get('');}
function activeLocations(){return mapMode==='spots'?savedSpotPins:filteredLocations();}
let catches=[],map=null,markers=null,loadingMap=false;
let markerByKey=new Map();
let refreshSequence=0;
let liveSyncMessage='';
function readCatches(){if(!window.__DF_CATCH_APP_BOOT?.initialized)return Promise.resolve([]);return new Promise((resolve,reject)=>{const request=indexedDB.open(DB_NAME);request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result;if(!db.objectStoreNames.contains(STORE)){db.close();resolve([]);return;}const tx=db.transaction(STORE,'readonly'),rows=[];
 const get=tx.objectStore(STORE).openCursor();
 get.onsuccess=()=>{
  const cursor=get.result;
  if(!cursor){resolve(rows);return;}
  const {photo,...metadata}=cursor.value;
  rows.push(metadata);
  cursor.continue();
 };
 get.onerror=()=>reject(get.error);
 tx.onabort=()=>{db.close();reject(tx.error);};
 tx.oncomplete=()=>db.close();};});}
function button(id,label,cls='button secondary'){const b=el('button',cls,label);b.id=id;b.type='button';return b;}
function panel(title){const p=el('div','panel');p.append(el('h3','',title));return p;}
function screen(name,title,eyebrow){const s=el('section','screen');s.id='screen-'+name;s.hidden=true;const head=el('div','section-title'),inner=el('div');inner.append(el('div','eyebrow',eyebrow),el('h2','',title));head.append(inner);s.append(head);return s;}
/* Navigation is centralized by app.js; this module reacts to navigation events. */
function stat(grid,label,value){const box=el('div','df-kpi');box.append(el('strong','',value),el('span','',label));grid.append(box);}
function chart(title,rows){const p=panel(title);if(!rows.length){p.append(el('div','df-empty','Log catches to see this chart.'));return p;}const max=Math.max(1,...rows.map(r=>r[1]));for(const [label,value] of rows){const line=el('div','df-chart-row'),cap=el('div','df-chart-label');cap.append(el('span','',label),el('strong','',value));const track=el('div','df-chart-track'),fill=el('div','df-chart-fill');fill.style.width=(value/max*100).toFixed(1)+'%';track.append(fill);line.append(cap,track);p.append(line);}return p;}
function counts(data,keyFn){const m=new Map();for(const item of data){const key=keyFn(item);if(key!==null&&key!==undefined&&key!=='')m.set(key,(m.get(key)||0)+1);}return [...m].sort((a,b)=>b[1]-a[1]);}
async function refresh(){
 const sequence=++refreshSequence;
 let rows,spots;
 try{rows=await readCatches();spots=(await window.DistrictFlatwaterSpots?.getAll?.()||[]).filter(s=>Number.isFinite(s.latitude)&&Number.isFinite(s.longitude));}
 catch(e){
  if(sequence===refreshSequence){
   console.error('Unable to read catch log',e);
   const status=$('df-map-status');
   if(status)status.textContent='Unable to read saved catches: '+e.message;
  }
  return false;
 }
 // Prevent an older async IndexedDB read from overwriting newer saved catches.
 if(sequence!==refreshSequence)return false;
 catches=rows;savedSpotPins=spots;
 if(!$('screen-analytics').hidden)renderAnalytics();
 if(!$('screen-map').hidden)renderLocations();
 return true;
}
function renderAnalytics(){const root=$('df-analytics-data');if(!root)return;root.replaceChildren();const grid=el('div','df-kpi-grid'),geo=catches.filter(c=>Number.isFinite(c.latitude)&&Number.isFinite(c.longitude)),pressure=catches.filter(c=>Number.isFinite(c.weather?.surfaceHpa));const species=counts(catches,c=>String(c.species||'').trim().toLowerCase());const months=counts(catches,c=>{const d=new Date(c.capturedAt);return Number.isNaN(d.getTime())?null:d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');});stat(grid,'Total catches',catches.length);stat(grid,'Unique species',species.length);stat(grid,'GPS-tagged catches',geo.length);stat(grid,'Weather records',catches.filter(c=>c.weather).length);stat(grid,'Average surface pressure',pressure.length?(pressure.reduce((sum,c)=>sum+c.weather.surfaceHpa,0)/pressure.length*0.0295299830714).toFixed(2)+' inHg':'—');stat(grid,'Most recent catch',catches.length?niceDate([...catches].sort((a,b)=>Date.parse(b.capturedAt)-Date.parse(a.capturedAt))[0].capturedAt):'—');root.append(grid);
root.append(chart('Most caught species',counts(catches,c=>String(c.species||'Unknown').trim()||'Unknown').slice(0,12)));
root.append(chart('Catches by month',months.sort((a,b)=>a[0].localeCompare(b[0])).slice(-12)));
root.append(chart('Time of day',counts(catches,c=>{const d=new Date(c.capturedAt);return Number.isNaN(d.getTime())?null:String(d.getHours()).padStart(2,'0')+':00';}).sort((a,b)=>a[0].localeCompare(b[0]))));
const ranges=[['Below 29.80',0],['29.80–29.99',0],['30.00–30.19',0],['30.20 and above',0]];for(const c of pressure){const x=c.weather.surfaceHpa*0.0295299830714;ranges[x<29.8?0:x<30?1:x<30.2?2:3][1]++;}root.append(chart('Catches by surface pressure (inHg)',ranges));root.append(el('p','df-analysis-note','Charts count logged catches only. They do not establish that particular times, weather conditions, or pressure readings cause fish to bite. Weather values are model estimates.'));
}
function filteredLocations(){return window.DistrictFlatwaterMapUtils.locations(catches,($('df-map-search')?.value||'').trim(),{lure:$('df-map-lure')?.value,spot:$('df-map-spot')?.value,favoriteOnly:$('df-map-favorite')?.checked});}
function canLoadMap(){return !!window.DistrictFlatwaterNative||navigator.onLine;}
function renderLocations(){
 const list=$('df-map-list'),status=$('df-map-status');
 if(!list||!status)return;
 list.replaceChildren();
 if(mapMode==='spots'){renderSpotLocations(list,status);return;}
 const rows=filteredLocations();
 const groups=window.DistrictFlatwaterMapUtils.groupPins(rows);
 const counts=window.DistrictFlatwaterMapUtils.sourceCounts(rows);
 let summary=rows.length+' saved GPS-tagged catch'+(rows.length===1?'':'es')+' at '+groups.length+' distinct location'+(groups.length===1?'':'s')+'. ';
 if(rows.length)summary+='Source: '+counts.photoExif+' photo EXIF, '+counts.manual+' manual, '+counts.phone+' phone, '+counts.unspecified+' unspecified.';
 else summary+='No saved GPS coordinates match this filter. The map does not use your current phone location.';
 status.textContent=summary;
 const live=$('df-map-live-status');
 if(live)live.textContent=liveSyncMessage||'Map synchronized with saved catch records.';
 const intro=$('df-map-source-note');
 if(intro)intro.textContent=rows.length?
  'Pins below are built only from coordinates in SAVED catch records. Phone-derived GPS means the phone location was saved when that catch was logged; it is not a fresh location lookup.':
  'No pins to display. Open a saved catch in Gallery → Edit to add or correct GPS coordinates.';

 if(!rows.length){
   list.append(el('div','df-empty','No saved catch locations match. There is no automatic phone-location fallback.'));
 }
 for(const record of rows.slice(0,100)){
   const item=el('div','df-map-item'),info=el('div');
   const label=window.DistrictFlatwaterMapUtils.sourceLabel(record.locationSource);
   info.append(el('strong','',(record.favoriteSpot?'★ ':'')+(record.spotName?record.spotName+' · ':'')+(record.species||'Unidentified fish')),
     el('small','',niceDate(record.capturedAt)+' · '+record.latitude.toFixed(6)+', '+record.longitude.toFixed(6)),
     el('small','', 'GPS source: '+label));
   const controls=el('div','df-map-item-controls');
   const focus=button('','Show pin','button secondary compact');
   focus.addEventListener('click',()=>focusSavedPin(record));
   const google=el('a','', 'Open Maps');
   google.href='https://www.google.com/maps?q='+encodeURIComponent(record.latitude+','+record.longitude);
   google.target='_blank';google.rel='noopener noreferrer';
   const edit=button('','Edit GPS','button secondary compact');
   edit.addEventListener('click',()=>{
     if(typeof record.id==='string'&&record.id)
       document.dispatchEvent(new CustomEvent('df-edit-catch',{detail:{id:record.id}}));
   });
   controls.append(focus,edit,google);
   item.append(info,controls);list.append(item);
 }
 if(rows.length>100)list.append(el('p','df-analysis-note','Showing 100 recent catches in the list. The map includes every matching saved catch.'));
 if(map)updateMarkers();
}
function renderSpotLocations(list,status){
 status.textContent=savedSpotPins.length+' saved fishing spot'+(savedSpotPins.length===1?'':'s')+' with GPS coordinates.';
 $('df-map-source-note').textContent='Green pins: Fished. Yellow pins: Want to try. Only saved spot coordinates are used.';
 $('df-map-live-status').textContent='Map synchronized with saved fishing spots.';
 if(!savedSpotPins.length)list.append(el('div','df-empty','No saved spots with GPS yet. Add coordinates in Saved spots & kayak launches.'));
 for(const spot of savedSpotPins){
  const item=el('div','df-map-item'),info=el('div');
  info.append(el('strong','',spot.name),el('small','',(spot.status==='fished'?'Fished':'Want to try')+' · '+spotSymbol(spot).label+(spot.waterbody?' · '+spot.waterbody:'')),el('small','',spot.latitude.toFixed(6)+', '+spot.longitude.toFixed(6)));
  const focus=button('','Show pin','button secondary compact');focus.onclick=()=>focusSavedPin(spot);
  item.append(info,focus);list.append(item);
 }
 if(map)updateMarkers();
}
let requestedSpot=null;
function setMapMode(mode){
 workspace?.close();
 mapMode=mode;
 for(const value of ['catches','spots'])$('df-mode-'+value).setAttribute('aria-pressed',String(value===mode));
 $('df-map-heading').textContent=mode==='spots'?'Saved fishing spots map':'Catch map';
 $('df-map-filters').hidden=mode==='spots';$('df-spot-legend').hidden=mode!=='spots';
 renderLocations();
 refresh().then(current=>{if(current&&!map&&activeLocations().length&&canLoadMap())loadMap();});
}
async function focusSavedPin(record){
 workspace?.close();
 const lat=window.DistrictFlatwaterMapUtils.coordinate(record.latitude,90);
 const lon=window.DistrictFlatwaterMapUtils.coordinate(record.longitude,180);
 if(lat===null||lon===null)return;
 if(!map){
   await loadMap();
   if(!map)return;
 }
 invalidateMap();
 requestAnimationFrame(()=>requestAnimationFrame(()=>{
   if(!map)return;
   map.setView([lat,lon],15,{animate:false});
   const key=mapMode==='spots'?'spot:'+record.id:window.DistrictFlatwaterMapUtils.pinKey(lat,lon);
   const pin=markerByKey.get(key);
   if(pin)pin.showDetails?pin.showDetails():pin.openPopup();
 }));
}
function loadAsset(url,style=false){
 return new Promise((resolve,reject)=>{
  const tag=el(style?'link':'script');
  if(style){tag.rel='stylesheet';tag.href=url;}else tag.src=url;
  function finish(error){
   clearTimeout(timer);
   tag.onload=tag.onerror=null;
   if(error){tag.remove();reject(error);}else resolve();
  }
  const timer=setTimeout(()=>finish(Error('Map library timed out')),12000);
  tag.onload=()=>finish();
  tag.onerror=()=>finish(Error('Map library unavailable'));
  document.head.append(tag);
 });
}
let mapStyleReady=false,overlays,workspace;
let displayed=[],clusterZoom;
// Keep Leaflet's hit box, geographic anchor and visible circle concentric.
function pinIcon(label,variant='',cluster=false){
 const size=label.length>=3?48:44;
 const glyph=label==='●'?'dot':label==='★'?'star':label.length>=3?'wide':'letter';
 const style=cluster?'df-cluster-face':'df-map-pin '+variant;
 const html='<span class="df-pin-face '+style+'" aria-hidden="true"><span class="df-glyph df-'+glyph+'">'+label+'</span></span>';
 return L.divIcon({className:cluster?'df-cluster':'df-location-icon',html,
  iconSize:[size,size],iconAnchor:[size/2,size/2],popupAnchor:[0,-size/2]});
}
function pinCount(n){return n>999?'999+':String(n);}
function clusterPins(){
 if(!map||!markers||clusterZoom===map.getZoom())return;
 const z=clusterZoom=map.getZoom();
 const cells=new Map();
 for(const pin of displayed){
  const point=map.project(pin.getLatLng(),z);
  const key=z>=15||(z>=8&&displayed.length<10)?pin:Math.floor(point.x/38)+','+Math.floor(point.y/38);
  if(!cells.has(key))cells.set(key,[]);
  cells.get(key).push(pin);
 }
 markers.clearLayers();
 for(const pins of cells.values()){
  if(pins.length===1){markers.addLayer(pins[0]);continue;}
  const bounds=L.latLngBounds(pins.map(p=>p.getLatLng()));
  const icon=pinIcon(pinCount(pins.length),'',true);
  const pin=L.marker(bounds.getCenter(),{icon,title:pins.length+' locations · zoom in'});
  pin.on('click',()=>map?.setView(bounds.getCenter(),Math.min(15,z+3),{animate:false}));
  markers.addLayer(pin);
 }
}
function releaseMap(){
 workspace?.detach();displayed=[];clusterZoom=undefined;
 overlays?.detach();
 const old=map;
 map=null;markers=null;markerByKey.clear();
 old?.remove();
}
function updateMarkers(){
 if(!map||!window.L||$('screen-map').hidden)return;
 if(markers)map.removeLayer(markers);
 markers=L.featureGroup();markerByKey=new Map();
 const groups=mapMode==='catches'?window.DistrictFlatwaterMapUtils.groupPins(filteredLocations()):[];
 for(const group of groups){
   const count=group.items.length;
   const icon=pinIcon(count>1?pinCount(count):'●');
   const marker=L.marker([group.latitude,group.longitude],{icon,title:count+' saved catch'+(count===1?'':'es')});
   const popup=el('div','df-map-popup');
   popup.append(el('strong','',count+' saved catch'+(count===1?'':'es')+' at this spot'),
     el('div','',group.latitude.toFixed(6)+', '+group.longitude.toFixed(6)));
   for(const record of group.items.slice(0,12)){
     popup.append(el('div','',(record.species||'Unidentified fish')+' · '+niceDate(record.capturedAt)+' · '+window.DistrictFlatwaterMapUtils.sourceLabel(record.locationSource)));
   }
   if(count>12)popup.append(el('div','',(count-12)+' additional catches at this spot'));
   marker.bindPopup(popup,{autoPan:false});workspace?.bind(marker,popup,group.latitude,group.longitude);markerByKey.set(group.key,marker);markers.addLayer(marker);
 }
 for(const spot of (mapMode==='spots'?savedSpotPins:[])){
  const {symbol,label}=spotSymbol(spot);
  const status=spot.status==='fished'?'Fished':'Want to try';
  const popup=el('div');
  popup.append(el('strong','',spot.name),el('p','',status+' · '+spot.waterbody),el('p','','Ideal for: '+label),el('p','',spot.access),el('p','',spot.launch));
  const pinClass=spot.status==='fished'?'df-pin-fished':'df-pin-want';
  const title=[spot.name,status,label].join(' · ');
  const icon=pinIcon(symbol,pinClass);
  const marker=L.marker([spot.latitude,spot.longitude],{icon,title}).bindPopup(popup,{autoPan:false});
  workspace?.bind(marker,popup,spot.latitude,spot.longitude);
  markerByKey.set('spot:'+spot.id,marker);
  markers.addLayer(marker);
 }

 markers.addTo(map);
 if(workspace){displayed=markers.getLayers();clusterZoom=undefined;}
 // Fit only after the visible container has completed layout. A hidden map
 // has zero dimensions, which makes Leaflet choose a world-scale zoom.
 const fittedMarkers=markers;
 requestAnimationFrame(()=>requestAnimationFrame(()=>{
  if(!map||$('screen-map').hidden||markers!==fittedMarkers)return;
  map.invalidateSize({pan:false});
  if(requestedSpot&&mapMode==='spots'){
   const selected=requestedSpot;requestedSpot=null;
   map.setView([selected.latitude,selected.longitude],15,{animate:false});
   const pin=markerByKey.get('spot:'+selected.id);
   if(pin)pin.showDetails?pin.showDetails():pin.openPopup();
   return;
  }
  // Never center on phone GPS or a hard-coded fallback.
  if(mapMode==='spots'&&savedSpotPins.length)map.fitBounds(markers.getBounds().pad(.22),{maxZoom:14,animate:false});
  else if(groups.length===1)map.setView([groups[0].latitude,groups[0].longitude],13,{animate:false});
  else if(groups.length>1)map.fitBounds(markers.getBounds().pad(.22),{maxZoom:14,animate:false});
  if(workspace)clusterPins();
 }));
}
function invalidateMap(){
 if(!map)return;
 requestAnimationFrame(()=>requestAnimationFrame(()=>{if(map)map.invalidateSize({pan:false});}));
}
let leafletPending;
window.dfLoadLeaflet=function(){
 if(!leafletPending)leafletPending=(async()=>{
  // Native APK bundles Leaflet so marker rendering does not depend on an external JS CDN.
  if(!window.L){
   const local=!!window.DistrictFlatwaterNative;
   if(!mapStyleReady)await loadAsset(local?'./vendor/leaflet.css':'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',true);
   mapStyleReady=true;
   await loadAsset(local?'./vendor/leaflet.js':'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js');
  }
  if(!window.L)throw Error('Map library did not initialize');
 })().finally(()=>{leafletPending=null;});
 return leafletPending;
};
async function loadMap(origin){
 if(loadingMap||$('screen-map').hidden)return;
 if(map){await refresh();invalidateMap();return;}
 loadingMap=true;
 const b=$('df-load-map');b.disabled=true;b.textContent='Loading map...';
 try{
  await window.dfLoadLeaflet();
  // Fetch the committed records before deciding where to create the map.
  await refresh();
  if($('screen-map').hidden)return;
  const selected=origin?[origin]:activeLocations();
  if(!selected.length){
    $('df-map-status').textContent='No saved GPS pins to plot. The map does not substitute the phone location.';
    b.disabled=false;b.textContent='Load interactive map';
    return;
  }
  map=L.map('df-map',{scrollWheelZoom:false,zoomControl:true,zoomAnimation:false});
  map.setView([selected[0].latitude,selected[0].longitude],13,{animate:false});
  overlays?.attach(map);
  workspace?.attach(map);
  const owner=map;
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,keepBuffer:1,attribution:'&copy; OpenStreetMap contributors'})
   .on('tileerror',()=>{
     if(map!==owner)return;
     $('df-map-status').textContent='Map background unavailable. Saved GPS pins and locations are still available.';
     b.hidden=false;b.disabled=false;b.textContent='Retry map tiles';
   })
   .addTo(map);
  b.hidden=true;
  updateMarkers();invalidateMap();
 }catch(e){
  releaseMap();b.hidden=false;
  $('df-map-status').textContent='Unable to display map: '+e.message+'. Saved fishing locations remain listed below.';
  b.disabled=false;b.textContent='Try loading map again';
 }finally{loadingMap=false;}
}
function mountWorkspace(screen,mp,toggle,filters,list){
 const canvas=$('df-map'),layers=$('df-layers'),load=$('df-load-map');
 const header=document.querySelector('.df-sticky-brand-shell'),nav=$('app-bottom-nav');
 const tools=el('div','map-tools'),dock=el('div','map-dock');
 const sheet=el('section','map-sheet'),bar=el('div','map-sheet-bar'),title=el('strong');
 const dismiss=button('df-dismiss','Close'),content=el('div','map-sheet-body');
 const info=el('div'),directory=el('div'),detail=el('div','map-location');
 const note=el('div','map-note'),empty=el('div','map-empty');
 note.setAttribute('role','status');empty.textContent='Choose a saved location or tap GPS to explore nearby water.';
 const key=el('div','map-key');
 key.append(el('strong','','Your pins'),el('p','','● Catch · A number groups catches or nearby pins. Tap a group to zoom in.'),
  el('p','','🟢 Fished · 🟡 Want to try'),el('p','','T Trout · B Bass · T+B Both · ★ Unspecified'),
  el('strong','','Map layers'),el('p','','Q Gauge · °F Temperature · S Salinity · T Tide · ↑ Downwind · A Fishing access · K Kayak launch'));
 info.append(key,mp.querySelector('.df-privacy'),$('df-map-source-note'),$('df-map-live-status'));
 directory.append($('df-map-status'),filters,$('df-open-spots'),list);
 const showLayers=button('df-show-layers','Layers'),legend=button('df-show-key','Legend');
 const gps=button('df-center','◎ GPS'),browse=button('df-browse','Locations');
 gps.setAttribute('aria-label','Center map on my phone location');
 const panels=[layers,directory,info,detail];
 const controls=[showLayers,browse,legend];
 let last,serial=0,timer,position;
 sheet.id='df-map-sheet';sheet.hidden=true;sheet.setAttribute('aria-labelledby','df-sheet-title');
 title.id='df-sheet-title';bar.append(title,dismiss);content.append(...panels);sheet.append(bar,content);
 tools.append(showLayers,legend,gps);dock.append(browse,load);
 screen.append(canvas,empty,toggle,tools,dock,sheet,note);
 mp.hidden=true;
 function resize(){
  if(screen.hidden)return;
  screen.style.top=header.offsetHeight+'px';
  screen.style.bottom=nav.offsetHeight+'px';
  invalidateMap();
 }
 const observer=new ResizeObserver(resize);
 observer.observe(header);observer.observe(nav);
 function message(text){
  clearTimeout(timer);note.textContent=text;
  timer=setTimeout(()=>{note.textContent='';},4200);
 }
 function close(){
  sheet.hidden=true;layers.open=false;
  for(const b of controls)b.setAttribute('aria-expanded','false');
  if(last&&sheet.contains(document.activeElement))last.focus({preventScroll:true});
  last=null;
 }
 function open(panel,label,trigger){
  if(last&&last===trigger&&!sheet.hidden){close();return;}
  if(panel!==detail)map?.closePopup();
  last=trigger;title.textContent=label;
  for(const b of controls)b.setAttribute('aria-expanded',String(b===trigger));
  for(const x of panels)x.hidden=x!==panel;
  layers.open=panel===layers;
  sheet.hidden=false;content.scrollTop=0;
  dismiss.focus({preventScroll:true});
 }
 for(const b of controls){b.setAttribute('aria-controls',sheet.id);b.setAttribute('aria-expanded','false');}
 dismiss.onclick=close;
 showLayers.onclick=()=>open(layers,'Map layers',showLayers);
 legend.onclick=()=>open(info,'Map legend',legend);
 browse.onclick=()=>open(directory,mapMode==='spots'?'Saved spots':'Catches & filters',browse);
 let start;
 bar.addEventListener('touchstart',e=>{start=e.touches[0].clientY;},{passive:true});
 bar.addEventListener('touchend',e=>{if(e.changedTouches[0].clientY-start>45)close();},{passive:true});
 dock.addEventListener('touchstart',e=>{start=e.touches[0].clientY;},{passive:true});
 dock.addEventListener('touchend',e=>{if(start-e.changedTouches[0].clientY>35)browse.click();},{passive:true});
 screen.addEventListener('keydown',e=>{if(e.key==='Escape')close();});
 gps.onclick=async()=>{
  close();const id=++serial;gps.disabled=true;message('Finding phone GPS…');
  try{
   const {coords:c}=await window.dfMapPosition();
   if(id!==serial||screen.hidden)return;
   if(!Number.isFinite(c.latitude)||!Number.isFinite(c.longitude))throw Error();
   if(!map)await loadMap(c);
   if(id!==serial||screen.hidden)return;
   if(!map){message('Map unavailable. Try GPS again when connected.');return;}
   const point=[c.latitude,c.longitude];
   map.setView(point,14,{animate:false});
   position?.remove();
   position=L.circleMarker(point,{radius:8,color:'#fff',weight:3,fillColor:'#1268d8',fillOpacity:1}).addTo(map);
   message('Phone position · No saved pins changed');
  }catch{if(id===serial)message('GPS unavailable. Check location access and try again.');}
  finally{if(id===serial)gps.disabled=false;}
 };
 function bind(pin,popup,lat,lon){
  pin.unbindPopup();
  pin.showDetails=()=>{
   detail.replaceChildren(popup);
   const link=el('a','button primary','Directions');
   link.href='https://www.google.com/maps/dir/?api=1&destination='+lat+','+lon;
   link.target='_blank';link.rel='noopener noreferrer';
   detail.append(link);
   open(detail,mapMode==='spots'?'Saved location':'Catch details');
   overlays.reveal([lat,lon],-sheet.offsetHeight/2);
   return pin;
  };
  pin.on('click',()=>pin.showDetails());
 }
 return {resize,close,bind,
  attach(owner){
   empty.hidden=true;
   owner.on('zoomend',clusterPins);
   owner.on('click',close);
   owner.on('popupopen',close);

   resize();
  },
  detach(){
   serial++;gps.disabled=false;position=null;empty.hidden=false;
   close();note.textContent='';clearTimeout(timer);
  }};
}
function init(){
 const main=document.querySelector('main');if(!main)return;
 const analytics=screen('analytics','Catch analytics','FISHING PATTERNS'),locations=screen('map','Fishing locations','YOUR WATER');
 const data=el('div');data.id='df-analytics-data';analytics.append(data);
 const mp=panel('Catch map');mp.children[0].id='df-map-heading';
 const toggle=el('div','df-map-toggle');toggle.setAttribute('role','group');toggle.setAttribute('aria-label','Map view');
 for(const [value,label] of [['catches','Catch map'],['spots','Saved spots']]){const b=button('df-mode-'+value,label);b.setAttribute('aria-pressed',String(value==='catches'));b.onclick=()=>setMapMode(value);toggle.append(b);}mp.append(toggle);
 const legend=el('p','df-spot-legend');legend.id='df-spot-legend';legend.hidden=true;legend.append(el('span','df-legend-fished','● Fished'),el('span','df-legend-want','● Want to try'));for(const {symbol,label} of spotSymbols.values())legend.append(el('span','',symbol+' '+label));mp.append(legend);
 mp.append(el('p','df-privacy','Opening the Map tab loads map tiles when online. Tiles come from OpenStreetMap and can reveal the area shown to the provider. Your catch database and photos are not uploaded.'));
 const provenance=el('p','df-privacy');provenance.id='df-map-source-note';
 provenance.textContent='Catch pins use saved catch GPS. Switch to Saved spots to view planned and fished locations.';
 mp.append(provenance);
 overlays=window.dfMapLayers?.(mp);
 mp.append(button('df-load-map','Load interactive map'));
 const m=el('div');m.id='df-map';mp.append(m);
 const status=el('div');status.id='df-map-status';mp.append(status);
 const live=el('p','df-map-live-status');live.id='df-map-live-status';live.setAttribute('role','status');
 live.textContent='Map synchronized with saved catch records.';mp.append(live);
 const spotsButton=button('df-open-spots','Saved spots & kayak launches');spotsButton.onclick=()=>document.querySelector('[data-tab=spots]').click();mp.append(spotsButton);locations.append(mp);
 const search=el('details','panel map-filters');search.id='df-map-filters';const filterTitle=el('summary','','Filter saved locations');search.append(filterTitle);const label=el('label','','Filter by species'),input=el('input');
 label.htmlFor='df-map-search';input.id='df-map-search';input.placeholder='e.g. Largemouth bass';
 const list=el('div','df-map-list');list.id='df-map-list';search.append(label,input);locations.append(search,list);
 const back=button('','← More','button secondary compact');analytics.children[0].append(back);back.addEventListener('click',()=>document.querySelector('#tab-more').click());
 main.insertBefore(analytics,$('screen-settings'));main.insertBefore(locations,$('screen-settings'));
 if(window.dfMapLayers)workspace=mountWorkspace(locations,mp,toggle,search,list);
 $('df-load-map').addEventListener('click',()=>{releaseMap();loadMap();});document.addEventListener('df-spots-changed',refresh);
 input.addEventListener('input',renderLocations);
 for(const [id,title,type] of [['df-map-lure','Filter by bait / lure','text'],['df-map-spot','Filter by spot name','text'],['df-map-favorite','Favorite spots only','checkbox']]){const label=el('label','',title),control=el('input');control.id=id;control.type=type;label.htmlFor=id;search.append(label,control);control.addEventListener('input',renderLocations);}
 const reload=button('df-refresh-map','Refresh saved locations','button secondary compact');reload.addEventListener('click',refresh);search.append(reload);
 document.addEventListener('df-focus-spot',event=>{
   requestedSpot=event.detail;
   setMapMode('spots');
   $('df-map').scrollIntoView?.({block:'center'});
 });
 document.addEventListener('df-tab-change',event=>{
   if(event.detail?.name!=='map'){
     requestedSpot=null;
     releaseMap();
     const button=$('df-load-map');
     button.hidden=false;button.disabled=false;button.textContent='Load interactive map';
   }
   if(event.detail?.name==='analytics')renderAnalytics();
   if(event.detail?.name==='map'){
     workspace?.resize();
     refresh().then(current=>{
       if(!current)return;
       if(map){invalidateMap();return;}
       // Opening Map is an explicit request to view map tiles and saved pins.
       // No live phone GPS is ever requested by this feature.
       if(activeLocations().length&&canLoadMap()&&!loadingMap)loadMap();
     });
   }
 });
 $('more-gallery')?.addEventListener('click',refresh);
 document.addEventListener('df-catches-changed',event=>{
   // Receipt is after an IndexedDB commit; update the in-memory pin data NOW.
   // An older pending read cannot roll the markers back after this change.
   ++refreshSequence;
   const change=event.detail||{};
   const filter=$('df-map-search');
   if((change.kind==='save'||change.kind==='update')&&filter?.value){
     // A stale species filter can make a new saved location look absent.
     filter.value='';
   }
   catches=window.DistrictFlatwaterMapUtils.reconcileCommitted(catches,change);
   const locs=filteredLocations();
   liveSyncMessage='Latest committed change: '+(change.kind||'updated')+
     '. '+locs.length+' GPS-tagged catches; '+
     window.DistrictFlatwaterMapUtils.groupPins(locs).length+' map pin locations.';
   if(!$('screen-map').hidden)renderLocations();
   if(!$('screen-analytics').hidden)renderAnalytics();
   // Reconcile against the full authoritative database (metadata only)
   // after applying the immediate marker update.
   refresh().then(current=>{
     if(!current||$('screen-map').hidden)return;
     if(map){invalidateMap();return;}
     if(activeLocations().length&&canLoadMap()&&!loadingMap)loadMap();
   });
 });
 window.addEventListener('focus',()=>{if(window.__DF_CATCH_APP_BOOT?.initialized)refresh();});
 if(window.__DF_CATCH_APP_BOOT?.initialized)refresh();
 else document.addEventListener('df-catch-ready',refresh,{once:true});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
