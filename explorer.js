(()=>{
'use strict';
const sites=[
 {name:'Morgan Run · Klee Mill Road',latitude:39.466411,longitude:-76.970677,water:'Freshwater',access:'Bank · trout',source:'Maryland DNR',listed:true,url:'https://dnr.maryland.gov/publiclands/pages/central/morganrun.aspx'},
 {name:'Sherando Lake Recreation Area',latitude:37.9198,longitude:-79.01,water:'Freshwater',access:'Fishing area',source:'Recreation.gov · guide',url:'https://www.recreation.gov/camping/campgrounds/234688'},
 {name:'Cypremort Point State Park',latitude:29.732,longitude:-91.854,water:'Saltwater',access:'Bank · fishing pier',url:'https://www.lastateparks.com/nearby-itineraries/things-to-do-near-cypremort-point-state-park'},
 {name:'Seneca Creek State Park · Clopper Lake',latitude:39.15,longitude:-77.252,water:'Freshwater',access:'Bank · kayak',url:'https://dnr.maryland.gov/publiclands/Pages/parkinfo.aspx?parkname=Seneca+Creek'}
];
const point=s=>[s.latitude,s.longitude];
const valid=s=>point(s).every(Number.isFinite)&&Math.abs(s.latitude)<=90&&Math.abs(s.longitude)<=180;
function miles(a,b){
 const rad=Math.PI/180;
 return 7918*Math.asin(Math.min(1,Math.sqrt(Math.sin((a.latitude-b.latitude)*rad/2)**2+
 Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin((a.longitude-b.longitude)*rad/2)**2)));
}
function candidates(rows,start,time,water,access,stations=[]){
 const out=[];
 for(const s of rows){
  if(!valid(s)||water&&water!==s.water||access&&!s.access?.toLowerCase().includes(access.toLowerCase()))continue;
  const distance=miles(start,s);
  if(distance>time*1.4)continue;
  const source=s.id?'Saved':s.source||'Park guide';
  const same=out.find(x=>!!x.area===!!s.area&&miles(x,s)<.05&&(x.name===s.name||miles(x,s)<.009));
  if(same){
   if(!same.sources.includes(source))same.sources.push(source);
   if(!same.url&&s.url)same.url=s.url;
   continue;
  }
  out.push({...s,distance,sources:[source]});
 }
 return out.sort((a,b)=>Number(!!a.area)-Number(!!b.area)||a.distance-b.distance).slice(0,48).map(s=>({...s,
  originLabel:s.sources.join(' + ')+' · '+(s.listed?'Public fishing listed by agency':s.area?'Map lead only · verify fishing and access':s.publicBoat?'Public boating listed · verify fishing':'Access unverified'),
  nearby:stationLinks(s,stations)}));
}
function rank(rows,time){
 return rows.filter(s=>s.seconds==null||s.seconds<=time*60)
 .sort((a,b)=>Number(a.seconds==null)-Number(b.seconds==null)||(b.score??-1)-(a.score??-1)||a.distance-b.distance);
}
async function discover(start,time){
 const radius=Math.min(250000,time*2100);
 const lat=radius/110500,lon=lat/Math.max(.05,Math.cos(start.latitude*Math.PI/180));
 const box=[Math.max(-180,start.longitude-lon),Math.max(-90,start.latitude-lat),Math.min(180,start.longitude+lon),Math.min(90,start.latitude+lat)];
 const intersects=([w,s,e,n])=>box[0]<=e&&box[2]>=w&&box[1]<=n&&box[3]>=s;
 const tasks=[];
 function run(source,fn){tasks.push({source,promise:fn()});}
 run('OpenStreetMap',()=>community(start,time));
 function layer(source,region,url,field,access,water,where='1=1',info=url){
  if(!intersects(region))return;
  run(source,async()=>{
   const params=new URLSearchParams({f:'json',geometry:box.join(','),geometryType:'esriGeometryEnvelope',inSR:4326,outSR:4326,
    spatialRel:'esriSpatialRelIntersects',where,outFields:field,returnGeometry:true});
   const data=await get(url+'/query?'+params);
   if(!Array.isArray(data.features))throw Error('Layer unavailable');
   return data.features.map(({geometry:g,attributes:a})=>({
    name:(field==='TPWAID'?'Texas public ramp · ':'')+String(a?.[field]||a?.[field.toUpperCase()]||access),latitude:g?.y,longitude:g?.x,access,water,source,url:info,publicBoat:source==='Virginia DWR'||source==='TPWD ramps'
   })).filter(valid);
  });
 }
 const texas=[-106.7,25.7,-93.4,36.6];
 layer('TPWD ramps',texas,'https://services1.arcgis.com/1mtXwieMId59thmg/arcgis/rest/services/BoatRamps_Public/FeatureServer/0',
  'TPWAID','Boat ramp · possible kayak launch','Water unknown','1=1','https://tpwd.texas.gov/fishboat/fish/recreational/lakes/');
 layer('TPWD rivers',texas,'https://tpwd.texas.gov/server/rest/services/Inland/River_Access_and_Conservation_Areas/MapServer/0',
  'RACA_site_name','River access · check terms','Freshwater');
 layer('USACE boating',[-180,17,-65,72],'https://geospatial.sec.usace.army.mil/server/rest/services/Recreation/Recreation_Site/FeatureServer/0',
  'featureName','Boat recreation area · verify launch','Water unknown',"UPPER(Boat) IN ('YES','Y','TRUE','1')");
 layer('Maryland DNR',[-79.5,38,-75.4,39.8],'https://dnr.geodata.md.gov/dnrdata/rest/services/Fisheries/TroutStockingActivities/MapServer/0',
  'LOCATION','Trout stocking location','Freshwater','1=1','https://dnr.maryland.gov/fisheries/Pages/trout/stocking.aspx');
 layer('Virginia DWR',[-83.8,36.5,-75.2,39.5],'https://services.dwr.virginia.gov/arcgis/rest/services/Public/BoatingAccessSites/FeatureServer/0',
  'SITENAME','Boat access · possible kayak launch','Water unknown');
 layer('Louisiana SONRIS',[-94.1,28.8,-88.7,33.1],'https://sonris-gis.dnr.la.gov/arcgis/rest/services/DNRSvc/COMMON/MapServer/5',
  'GNISNAME','Boat ramp · possible kayak launch','Water unknown');
 layer('National forest launches',[-180,17,-65,72],'https://apps.fs.usda.gov/ArcX/rest/services/EDW/EDW_RecreationAreaActivities_01/MapServer/0',
  'recareaname','Boat launch · possible kayak launch','Water unknown',"UPPER(activityname) LIKE '%BOAT LAUNCH%'");
 layer('US Forest Service',[-180,17,-65,72],'https://apps.fs.usda.gov/ArcX/rest/services/EDW/EDW_RecreationAreaActivities_01/MapServer/0',
  'recareaname','Fishing area','Water unknown',"activityname LIKE '%Fishing%'");
 // Stations are context only. Never route to a monitoring site as an access point.
 if(intersects([-180,17,-65,72])){
  run('USGS',async()=>{
   const data=await get('https://api.waterdata.usgs.gov/ogcapi/v1/collections/monitoring-locations/items?f=json&agency_code=USGS&site_type_code=ST&limit=500&bbox='+box.map(x=>x.toFixed(5)).join(','));
   return data.features.map(f=>({latitude:f.geometry?.coordinates?.[1],longitude:f.geometry?.coordinates?.[0],
    station:'USGS',code:String(f.id||f.properties?.monitoring_location_number).replace(/^USGS-/,'')})).filter(s=>valid(s)&&/^\d{5,15}$/.test(s.code));
  });
  run('NOAA',async()=>{
   const data=await get('https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=waterlevels');
   return data.stations.map(s=>({latitude:s.lat,longitude:s.lng,station:'NOAA',code:String(s.id)})).filter(s=>valid(s)&&/^\d{7}$/.test(s.code));
  });
 }
 const settled=await Promise.allSettled(tasks.map(t=>t.promise));
 const all=settled.flatMap(r=>r.value||[]),rows=all.filter(s=>!s.station);
 rows.stations=all.filter(s=>s.station);
 const failed=tasks.filter((_,i)=>settled[i].status==='rejected').map(t=>t.source);
 rows.summary=tasks.map(({source},i)=>{
  const result=settled[i];
  const count=result.value?.length;
  return source+(['USGS','NOAA'].includes(source)?' stations':'')+' '+(count??'offline');
 }).join(' · ');
 rows.warning=failed.length?'Unavailable: '+failed.join(', ')+'. ':'';
 return rows;
}
function stationLinks(s,stations=[]){
 const links=[];
 for(const type of ['USGS','NOAA']){
  let nearest,distance=10;
  for(const p of stations){
   if(p.station!==type)continue;
   const d=miles(s,p);
   if(d<distance){distance=d;nearest=p;}
  }
  if(nearest)links.push([type+' '+nearest.code+' · '+distance.toFixed(1)+' mi away',
   type==='USGS'?'https://waterdata.usgs.gov/monitoring-location/USGS-'+nearest.code+'/':'https://tidesandcurrents.noaa.gov/stationhome.html?id='+nearest.code]);
 }
 return links;
}
if(typeof document==='undefined'){globalThis.exTests={rank,candidates,discover,stationLinks,sites};return;}
const el=id=>document.getElementById('ex-'+id);
async function get(url){
 const r=await fetch(url,{signal:AbortSignal.timeout(12500)});
 if(!r.ok)throw Error('Unavailable');
 return r.json();
}
async function locate(q){
 const parts=q.split(',');
 if(parts.length===2&&parts.every(x=>x.trim()&&Number.isFinite(+x))){
  return {latitude:+parts[0],longitude:+parts[1]};
 }
 const [p]=await get('https://nominatim.openstreetmap.org/search?format=json&limit=1&q='+encodeURIComponent(q));
 return {latitude:+p.lat,longitude:+p.lon,name:p.display_name};
}
async function community(start,time){
 const around='(around:'+Math.round(Math.min(250000,time*2100))+','+point(start)+')';
 const local='(around:'+Math.min(30000,time*1500)+','+point(start)+')';
 const query='[out:json][timeout:10];(nwr[leisure~"^(fishing|slipway)$"]'+around+';nwr[fishing~"^(yes|designated|permissive)$"]'+around+';nwr[canoe=put_in]'+around+';nwr[whitewater=put_in]'+around+';);out center 500;'+
  '(way[water~"^(lake|reservoir|river)$"][name]'+local+';way[waterway=river][name]'+local+';way[man_made=pier][name]'+local+';node[natural=beach][name]'+local+';);out center 120;';
 const request=q=>get('https://overpass-api.de/api/interpreter?data='+encodeURIComponent(q));
 let data;
 try{
  data=await request(query);
  if(data.remark&&!data.elements?.length)throw Error('Partial query');
 }catch{
  const near='(around:20000,'+point(start)+')';
  data=await request('[out:json][timeout:8];(nwr[leisure~"^(fishing|slipway)$"]'+near+';nwr[fishing=yes]'+near+';);out center 150;');
 }
 if(data.remark&&!data.elements?.length)throw Error('Incomplete community search');
 return data.elements.filter(({tags:t,type})=>!['private','no','customers','permit','members'].includes(t.access)&&!['no','private'].includes(t.fishing)&&(t.leisure||t.man_made==='pier'||type==='node'||t.canoe||t.whitewater||t.name)).map(p=>{
  const t=p.tags,c=p.center||p;
  const paddle=t.canoe==='put_in'||t.whitewater==='put_in';
  const launch=t.leisure==='slipway'||paddle;
  return {source:'OpenStreetMap',latitude:c.lat,longitude:c.lon,area:!launch&&(!!(t.water||t.waterway||t.natural==='water'||t.landuse==='reservoir')||(!t.fishing&&t.leisure!=='fishing')),name:t.name||(launch?'Boat ramp' :'Fishing site'),
   access:paddle?'Kayak put-in':launch?'Boat ramp · possible kayak launch':t.man_made==='pier'?'Bank · pier':t.highway==='path'?'Trail · check shoreline access':t.wading==='yes'?'Wading':'Access unknown',
   water:t.salt==='yes'?'Saltwater':t.salt==='no'?'Freshwater':'Water unknown',
   url:'https://www.openstreetmap.org/'+p.type+'/'+p.id};
 });
}
async function routes(start,rows,roundTrip=false){
 const path=[start,...rows].map(s=>point(s).reverse().join(',')).join(';');
 const data=await get('https://router.project-osrm.org/table/v1/driving/'+path+'?annotations=duration,distance'+(roundTrip?'':'&sources=0'));
 rows.forEach((s,i)=>{
  if(data.sources[0].distance<2000&&data.destinations[i+1].distance<2000){
   if(roundTrip)s.back=data.durations[i+1]?.[0];
   s.seconds=data.durations[0][i+1];
   s.meters=data.distances[0][i+1];
  }
 });
}
async function weather(rows,target){
 const params=new URLSearchParams({latitude:rows.map(s=>s.latitude),longitude:rows.map(s=>s.longitude),
  hourly:'temperature_2m,wind_speed_10m,precipitation_probability,pressure_msl',temperature_unit:'fahrenheit',wind_speed_unit:'mph',past_hours:1,forecast_hours:12,timeformat:'unixtime'});
 const data=await get('https://api.open-meteo.com/v1/forecast?'+params);
 [data].flat().forEach(({hourly:h},j)=>{
  const hours=h.time.map((t,i)=>{
   const row={wind:h.wind_speed_10m[i],temp:h.temperature_2m[i],rain:h.precipitation_probability[i],pressure:h.pressure_msl[i],previousPressure:h.pressure_msl[i-1]};
   return {...DistrictForecast.score(row,target),...row,t};
  }).filter(x=>x.value!=null&&x.t*1000>=Date.now()+(rows[j].seconds||0)*1000);
  const best=hours.sort((a,b)=>b.value-a.value)[0];
  if(best)Object.assign(rows[j],{score:best.value,best});
 });
}
window.initExplorer=({gps,spots,save,forecast})=>{
 window.initPlanner?.({gps,spots,forecast,get,sites,valid,locate,discover,candidates,routes});
 let revision=0,map,pins=[],generation=0;
 function dispose(){
  generation++;
  map?.remove();map=null;
  el('map').hidden=true;
  el('view').disabled=false;
 }
 const state=el('state'),list=el('list');
 function clear(){
  revision++;
  dispose();pins=[];list.hidden=false;list.replaceChildren();state.textContent='';
 }
 el('form').oninput=clear;
 el('water').onchange=()=>{
  if(el('water').value==='Saltwater')el('target').value='saltwater';
  if(el('water').value==='Freshwater'&&el('target').value==='saltwater')el('target').value='bass';
 };
 el('gps').onclick=async()=>{
  clear();const rev=revision;state.textContent='Finding GPS…';
  try{const {coords:c}=await gps();if(rev!==revision)return;el('origin').value=c.latitude.toFixed(5)+', '+c.longitude.toFixed(5);state.textContent='GPS ready';}
  catch{if(rev===revision)state.textContent='GPS unavailable. Enter a city or coordinates.';}
 };
 el('show').onclick=dispose;
 document.addEventListener('df-tab-change',e=>{if(e.detail.name!=='explorer')dispose();});
 el('view').onclick=async()=>{
  if(!pins.length){state.textContent='Search for fishing spots first. The map needs at least one result.';return;}
  const id=++generation;
  el('view').disabled=true;
  try{
   await window.dfLoadLeaflet();
   if(id!==generation)return;
   const host=el('map');
   host.hidden=false;
   await new Promise(resolve=>requestAnimationFrame(resolve));
   if(id!==generation)return;
   if(!host.clientWidth||!host.clientHeight)throw Error('No map area');
   map=L.map(host,{maxZoom:19,zoomAnimation:false});
   map.fitBounds(pins.map(({s})=>point(s)),{maxZoom:14,padding:[24,24],animate:false});
   let failures=0;
   L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,keepBuffer:1,attribution:'© OpenStreetMap contributors'})
    .on('tileerror',()=>{if(id===generation&&++failures===2)state.textContent='Map tiles unavailable. Pins and list remain available. Check your connection and retry.';})
    .addTo(map);
   for(const {s,i,details,card} of pins){
    const label=document.createElement('span');label.textContent=(i+1)+'. '+s.name;
    L.circleMarker(point(s),{radius:10,color:'#075bbc',fillOpacity:.8}).addTo(map).bindTooltip(label).on('click',()=>{details.open=true;card.scrollIntoView({block:'center'});});
   }
   host.scrollIntoView({block:'center'});
  }catch(err){
   if(id!==generation)return;
   dispose();
   state.textContent='Could not load map. Tap Map to retry or use the list.';
  }
 };
 function render(rows,target){
  pins=[];
  rows.forEach((s,i)=>{
   const card=document.createElement('article'),details=document.createElement('details');
   card.append(details);list.append(card);
   function add(tag,text,parent=details){
    const node=document.createElement(tag);node.textContent=text;parent.append(node);return node;
   }
   const title=add('summary',(i+1)+'. '+s.name);
   add('b',s.score==null?'—':s.score+'/100',title);
   add('small',s.seconds==null?'Drive unknown · '+s.distance.toFixed(1)+' mi straight line':Math.ceil(s.seconds/60)+' min · '+(s.meters/1609.344).toFixed(1)+' mi',title);
   add('small',[s.water,s.access].filter(Boolean).join(' · '),title);
   add('small',s.originLabel,title);
   const h=s.best;
   if(h)add('p','Best forecast hour · '+new Date(h.t*1000).toLocaleString([], {weekday:'short',hour:'numeric',timeZoneName:'short'})+' · '+(h.temp??'—')+'°F · '+(h.wind??'—')+' mph wind · '+(h.rain??'—')+'% rain · '+h.coverage+'% of scoring factors by weight');
   add('p','Approximate pin. Check public access, local rules and launch or wading conditions before leaving.');
   const actions=add('div','');actions.className='ex-row';
   function link(label,url){const a=add('a',label,actions);a.href=url;a.target='_blank';a.rel='noopener noreferrer';}
   if(!s.area)link('Directions','https://www.google.com/maps/dir/?api=1&destination='+point(s));
   if(s.url)link('Site info',s.url);
   for(const [label,url] of s.nearby)link(label,url);
   if(s.nearby.length)add('small','Nearby stations may monitor different water.');
   link('Find regulations','https://www.google.com/search?q='+encodeURIComponent(s.name+' '+point(s)+' fishing regulations site:gov'));
   const btn=add('button',s.id?'Saved':'Save spot',actions);btn.disabled=!!s.id;btn.hidden=!!s.area;
   btn.onclick=async()=>{
    btn.disabled=true;
    try{await save({id:'explorer-'+point(s).join(','),name:s.name.slice(0,100),latitude:s.latitude,longitude:s.longitude,access:s.access||'',launch:'',waterbody:s.water||'',status:'want',targetSpecies:'',updatedAt:new Date().toISOString()});btn.textContent='Saved';}
    catch{btn.textContent='Save failed · retry';btn.disabled=false;}
   };
   pins.push({s,i,details,card});
  });
 }
 el('form').onsubmit=async e=>{
  e.preventDefault();clear();const rev=revision;
  const time=parseInt(el('time').value),target=el('target').value;
  state.textContent='Finding nearby sites…';
  let start;
  try{start=await locate(el('origin').value.trim());if(!valid(start))throw Error();}
  catch{if(rev===revision)state.textContent='Location unavailable. Try latitude, longitude.';return;}
  if(rev!==revision)return;
  const [local,osm]=await Promise.allSettled([spots(),discover(start,time)]);
  if(rev!==revision)return;
  const saved=(local.value||[]).filter(s=>!s.targetSpecies||s.targetSpecies===target||(s.targetSpecies==='both'&&target!=='saltwater')).map(s=>({...s,water:s.waterbody,access:[s.access,s.launch].filter(Boolean).join(' · ')}));
  const rows=candidates([...saved,...sites,...(osm.value||[])],start,time,el('water').value,el('access').value,osm.value?.stations);
  state.textContent='Checking routes and hourly forecasts…';
  const routable=rows.filter(s=>!s.area);
  if(rows.length)await Promise.allSettled([routable.length&&routes(start,routable),weather(rows,target)]);
  if(rev!==revision)return;
  const results=rank(rows,time),unknown=results.filter(s=>s.seconds==null).length;
  state.textContent=(start.name||point(start).join(', '))+' · '+(results.length-unknown)+' within '+time+' min · '+unknown+' unverified listed last. '+(osm.value?.warning||'')+(osm.status==='rejected'?'Community search unavailable. ':'')+(local.status==='rejected'?'Saved spots unavailable. ':'')+'Weather scores for '+target+' use the next 12 hours. Species presence unverified. — means no forecast. Filters exclude missing tags. © OpenStreetMap contributors · OSRM · Open-Meteo';
  if(osm.value?.summary)state.textContent+=' Before filters · '+osm.value.summary;
  render(results,target);
 };
};
})();
