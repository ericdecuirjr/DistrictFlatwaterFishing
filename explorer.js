(()=>{
'use strict';
const sites=[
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
function candidates(rows,start,time,water,access){
 const out=[];
 for(const s of rows){
  if(!valid(s)||water&&water!==s.water||access&&!s.access?.toLowerCase().includes(access.toLowerCase()))continue;
  const distance=miles(start,s);
  if(distance<=time*1.4&&!out.some(x=>miles(x,s)<.05))out.push({...s,distance});
 }
 return out.sort((a,b)=>a.distance-b.distance).slice(0,24);
}
function rank(rows,time){
 return rows.filter(s=>s.seconds==null||s.seconds<=time*60)
 .sort((a,b)=>Number(a.seconds==null)-Number(b.seconds==null)||(b.score??-1)-(a.score??-1)||a.distance-b.distance);
}
if(typeof document==='undefined'){globalThis.exTests={rank,candidates};return;}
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
async function discover(start,time){
 const around='(around:'+Math.round(Math.min(110000,time*2100))+','+point(start)+')';
 const query='[out:json][timeout:10];(nwr[leisure~"^(fishing|slipway)$"]'+around+';nwr[fishing=yes][man_made=pier]'+around+';);out center 300;';
 const data=await get('https://overpass-api.de/api/interpreter?data='+encodeURIComponent(query));
 return data.elements.filter(({tags:t})=>!['private','no','customers'].includes(t.access)&&t.fishing!=='no').map(p=>{
  const t=p.tags,c=p.center||p;
  const launch=t.leisure==='slipway';
  return {latitude:c.lat,longitude:c.lon,name:t.name||(launch?'Boat ramp':'Fishing site'),
   access:launch?'Boat ramp · possible kayak launch':t.man_made==='pier'?'Bank · pier':t.wading==='yes'?'Wading':'Access unknown',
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
   const h=s.best;
   if(h)add('p','Best forecast hour · '+new Date(h.t*1000).toLocaleString([], {weekday:'short',hour:'numeric',timeZoneName:'short'})+' · '+(h.temp??'—')+'°F · '+(h.wind??'—')+' mph wind · '+(h.rain??'—')+'% rain · '+h.coverage+'% of scoring factors by weight');
   add('p','Approximate pin. Check public access, local rules and launch or wading conditions before leaving.');
   const actions=add('div','');actions.className='ex-row';
   function link(label,url){const a=add('a',label,actions);a.href=url;a.target='_blank';a.rel='noopener noreferrer';}
   link('Directions','https://www.google.com/maps/dir/?api=1&destination='+point(s));
   if(s.url)link('Site info',s.url);
   link('Find regulations','https://www.google.com/search?q='+encodeURIComponent(s.name+' '+point(s)+' fishing regulations site:gov'));
   const btn=add('button',s.id?'Saved':'Save spot',actions);btn.disabled=!!s.id;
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
  const rows=candidates([...saved,...sites,...(osm.value||[])],start,time,el('water').value,el('access').value);
  state.textContent='Checking routes and hourly forecasts…';
  if(rows.length)await Promise.allSettled([routes(start,rows),weather(rows,target)]);
  if(rev!==revision)return;
  const results=rank(rows,time),unknown=results.filter(s=>s.seconds==null).length;
  state.textContent=(start.name||point(start).join(', '))+' · '+(results.length-unknown)+' within '+time+' min · '+unknown+' unverified listed last. '+(osm.status==='rejected'?'Community search unavailable. ':'')+(local.status==='rejected'?'Saved spots unavailable. ':'')+'Weather scores for '+target+' use the next 12 hours. Species presence unverified. — means no forecast. Filters exclude missing tags. © OpenStreetMap contributors · OSRM · Open-Meteo';
  render(results,target);
 };
};
})();
