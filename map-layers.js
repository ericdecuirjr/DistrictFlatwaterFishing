(()=>{
'use strict';
const layers={
 flow:['USGS gauges','#1465ae','Q'],temp:['Water temperature','#b64618','°F'],
 wind:['Wind direction','#48556e','↑'],tide:['Tide stations','#69489d','T'],
 salt:['Salinity','#096872','S'],access:['Fishing access','#167341','A'],
 launch:['Kayak launches','#884966','K']
};
const ids={flow:['00060','00065'],temp:['00010'],salt:['00480']};
function valid(lat,lon){return Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180;}
function waterRows(data,selected,api,now){
 const stations=new Map();
 for(const feature of data.features){
  const p=feature.properties||{},id=String(p.monitoring_location_id||'').replace(/^USGS-/,'');
  const [lon,lat]=feature.geometry?.coordinates||[];
  const key=selected.find(k=>ids[k]?.includes(p.parameter_code));
  if(!key||!valid(lat,lon)||!/^\d{5,15}$/.test(id))continue;
  const v=api.observation(p);
  if(!v||v.t>now+300000||now-v.t>86400000)continue;
  const station=stations.get(id)||{lat,lon,key,title:p.monitoring_location_name||'USGS '+id,url:api.stationUrl(id),values:{}};
  const code=p.parameter_code;
  if(!station.values[code]||station.values[code].t<v.t)station.values[code]=v;
  stations.set(id,station);
 }
 return [...stations.values()].map(s=>{
  s.lines=Object.entries(s.values).map(([code,r])=>{
   const [name,unit]=api.metrics[code];
   return name+' '+Number(r.v.toFixed(2))+' '+unit+' · '+(now-r.t>7200000?'Older reading · ':'')+new Date(r.t).toLocaleString();
  });
  return s;
 });
}
function accessRows(data,selected){
 const rows=[];
 for(const {type,id,tags:t={},center,...point} of data.elements){
  const {lat,lon}=center||point;
  if(!valid(lat,lon)||!['node','way','relation'].includes(type)||!Number.isInteger(id))continue;
  if(t.access&&!['yes','public','permissive','designated'].includes(t.access))continue;
  const launch=t.leisure==='slipway'||t.canoe==='put_in'||t.whitewater==='put_in';
  const key=launch?'launch':'access';
  if(!selected.includes(key)||(!launch&&['no','private'].includes(t.fishing))||
    (launch&&[t.canoe,t.kayak,t.boat].some(x=>x==='no')))continue;
  rows.push({key,lat,lon,title:t.name||(launch?'Possible launch':'Fishing site'),
   lines:[launch?'Potential kayak access':'Potential fishing access',t.access?'Mapped access · '+t.access:'Access unverified','Check public entry, permits and posted restrictions.'],
   url:'https://www.openstreetmap.org/'+type+'/'+id});
 }
 return rows;
}
function windRow(w,lat,lon){
 const c=w.current;
 if(!c||!Number.isFinite(c.wind_speed_10m)||!Number.isFinite(c.wind_direction_10m)||!Number.isFinite(c.time))throw Error();
 const from=c.wind_direction_10m;
 return {key:'wind',lat,lon,title:'Wind at search center',angle:(from+180)%360,
 lines:[c.wind_speed_10m+' mph from '+from+'°','Arrow points downwind · Open-Meteo model',new Date(c.time*1000).toLocaleString()]};
}
if(typeof document==='undefined'){globalThis.layerTests={waterRows,accessRows,windRow,valid};return;}
function add(parent,tag,label=''){
 const n=document.createElement(tag);n.textContent=label;parent.append(n);return n;
}
function control(parent,text){
 const b=add(parent,'button',text);b.type='button';b.className='button secondary';return b;
}
let tides;
function install(panel){
 const box=add(panel,'details');box.id='df-layers';
 const summary=add(box,'summary','Map layers');
 summary.style.cssText='cursor:pointer;font-weight:700;padding:12px 0';
 const grid=add(box,'div');
 grid.style.cssText='display:flex;flex-wrap:wrap;gap:6px';
 const checks=new Map();
 let map,group,controller,revision=0;
 for(const [k,[label,color,symbol]] of Object.entries(layers)){
  const b=control(grid,symbol+'  '+label);
  b.id='layer-'+k;b.setAttribute('aria-pressed','false');
  b.style.cssText='width:auto;min-height:44px;padding:8px;border-radius:18px;border:2px solid '+color+';background:white;color:'+color;
  checks.set(k,b);
  b.onclick=()=>{
   const on=b.getAttribute('aria-pressed')!=='true';
   b.setAttribute('aria-pressed',String(on));b.style.background=on?color:'white';b.style.color=on?'white':color;
   b.textContent=(on?'✓ ':'')+symbol+'  '+label;
   clear();
   summary.textContent='Map layers'+(chosen().length?' · '+chosen().length+' selected':'');
   status.textContent=chosen().length?'Tap Update this area to apply.':'Layers off';
  };
 }
 const chosen=()=>[...checks].filter(([,b])=>b.getAttribute('aria-pressed')==='true').map(([k])=>k);
 add(box,'p','Update shares the map area with selected providers. USGS readings up to 24 hours old. NOAA predictions. OpenStreetMap access and launches need verification.').className='df-privacy';
 const update=control(box,'Update this area');
 update.id='df-layer-update';
 const status=add(box,'p');status.setAttribute('role','status');
 const list=add(box,'div');list.id='df-layer-list';list.style.cssText='max-height:170px;overflow:auto';
 function clear(){
  revision++;controller?.abort();group?.remove();group=null;list.replaceChildren();update.disabled=false;
 }
 // A programmatic reveal keeps the search results. User pans still retire them.
 function reveal(point,offsetY=0){
  const owner=map;
  if(!owner)return;
  const pixel=owner.latLngToContainerPoint(point),size=owner.getSize();
  owner.off('moveend',moved);
  try{owner.panBy([pixel.x-size.x/2,pixel.y-size.y/2-offsetY],{animate:false});}
  finally{if(map===owner)owner.on('moveend',moved);}
 }
 function moved(){
  if(group||update.disabled){
   clear();status.textContent='Map moved. Update this area to reload layers.';
  }
 }
 function pin(row,rev){
  const [label,color,symbol]=layers[row.key];
  const popup=add(document.createDocumentFragment(),'div');
  add(popup,'strong',row.title);
  for(const line of row.lines)add(popup,'p',line);
  if(row.url){
   const a=add(popup,'a','Open source');a.href=row.url;a.target='_blank';a.rel='noopener noreferrer';
  }
  const glyph=row.key==='wind'?
   '<svg class="df-glyph df-arrow" viewBox="0 0 24 24" style="transform:rotate('+row.angle+'deg)"><path d="M12 21V3M4 11l8-8 8 8"/></svg>':
   '<span class="df-glyph">'+symbol+'</span>';
  const icon=L.divIcon({className:'df-overlay',iconSize:[40,40],iconAnchor:[20,20],popupAnchor:[0,-20],
   html:'<span class="df-pin-face" aria-hidden="true" style="background:'+color+'">'+glyph+'</span>'});
  const marker=L.marker([row.lat,row.lon],{icon,title:label+' · '+row.title,zIndexOffset:-100}).bindPopup(popup,{autoPan:false}).addTo(group);
  const b=control(list,symbol+' '+row.title+' · '+row.lines[0]);
  b.style.cssText='width:100%;height:auto;white-space:normal;overflow-wrap:anywhere;text-align:left;margin:3px 0';
  marker.on('popupopen',()=>{
   if(rev===revision)reveal(marker.getLatLng(),Math.min(105,map.getSize().y*.22));
  });
  b.onclick=()=>marker.openPopup();
  if(row.tide){
   const p=add(popup,'p','Checking next tide…');
   marker.once('popupopen',async()=>{
    try{const value=await window.dfLayerWater.prediction(row.tide);if(rev===revision)p.textContent=value;}
    catch{if(rev===revision)p.textContent='Prediction unavailable. Check NOAA.';}
    if(rev===revision)marker.getPopup().update();
   });
  }
 }
 update.onclick=async()=>{
  clear();
  const selected=chosen(),rev=revision;
  if(!map){status.textContent='Load a catch or saved spot map first.';return;}
  if(!selected.length){status.textContent='Select a layer first.';return;}
  if(map.getZoom()<9){status.textContent='Zoom in to level 9 or closer and update.';return;}
  const bounds=map.getBounds(),center=map.getCenter();
  const [w,s,e,n]=[bounds.getWest(),bounds.getSouth(),bounds.getEast(),bounds.getNorth()].map(x=>x.toFixed(5));
  controller=new AbortController();
  const current=controller,signal=current.signal;
  const timer=setTimeout(()=>current.abort(),15000);
  const get=async url=>{
   const r=await fetch(url,{signal,credentials:'omit'});
   if(!r.ok)throw Error();
   return r.json();
  };
  const jobs=[];
  function request(label,fn){jobs.push(Promise.resolve().then(fn).then(rows=>({label,rows}),()=>({label,failed:true,rows:[]})));}
  update.disabled=true;status.textContent='Checking selected layers…';
  const api=window.dfLayerWater;
  for(const key of selected.filter(k=>ids[k])){
   request(layers[key][0],async()=>{
    const sets=await Promise.allSettled(ids[key].map(async code=>{
     const params=new URLSearchParams({f:'json',bbox:[w,s,e,n].join(','),parameter_code:code,limit:500});
     const data=await get('https://api.waterdata.usgs.gov/ogcapi/v1/collections/latest-continuous/items?'+params);
     if(!Array.isArray(data.features))throw Error();
     return data.features;
    }));
    const ok=sets.filter(x=>x.status==='fulfilled');
    if(!ok.length)throw Error();
    return waterRows({features:ok.flatMap(x=>x.value)},[key],api,Date.now());
   });
  }
  if(selected.includes('tide'))request('NOAA',async()=>{
   if(!tides){
    const data=await get('https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=tidepredictions');
    tides=data.stations.filter(p=>valid(p.lat,p.lng)&&/^\d{7}$/.test(p.id)).map(p=>({
     key:'tide',title:p.name,lat:p.lat,lon:p.lng,tide:String(p.id),lines:['NOAA '+p.id+' · Tap for predicted tide'],
     url:'https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id='+p.id}));
   }
   return tides;
  });
  if(selected.includes('wind'))request('Wind',async()=>{
   const params=new URLSearchParams({latitude:center.lat.toFixed(4),longitude:center.lng.toFixed(4),current:'wind_speed_10m,wind_direction_10m',wind_speed_unit:'mph',timeformat:'unixtime'});
   return [windRow(await get('https://api.open-meteo.com/v1/forecast?'+params),center.lat,center.lng)];
  });
  if(selected.some(k=>k==='access'||k==='launch'))request('OpenStreetMap',async()=>{
   const area='('+[s,w,n,e].join(',')+');';
   const filters=[];
   if(selected.includes('access'))filters.push('[leisure=fishing]','[fishing=yes]');
   if(selected.includes('launch'))filters.push('[leisure=slipway]','[canoe=put_in]','[whitewater=put_in]');
   const query='[out:json][timeout:10];('+filters.map(f=>'nwr'+f+area).join('')+');out center 200;';
   return accessRows(await get('https://overpass-api.de/api/interpreter?data='+encodeURIComponent(query)),selected);
  });
  try{
   const groups=await Promise.all(jobs);
   if(rev!==revision)return;
   group=L.layerGroup().addTo(map);
   const messages=[];
   for(const {label,rows,failed} of groups){
    const visible=rows.filter(p=>bounds.contains([p.lat,p.lon])).sort((a,b)=>center.distanceTo([a.lat,a.lon])-center.distanceTo([b.lat,b.lon]));
    messages.push(label+' '+(failed?'unavailable':visible.length>20?'nearest 20':visible.length));
    for(const row of visible.slice(0,20))pin(row,rev);
   }
   status.textContent=messages.join(' · ')+'. Updated '+new Date().toLocaleTimeString()+'. Tap a row for overlapping pins.';
  }catch{
   if(rev===revision){clear();status.textContent='Could not display layers. Try again.';}
  }finally{clearTimeout(timer);if(rev===revision)update.disabled=false;}
 };
 return {
  reveal,
  attach(owner){map=owner;map.on('moveend',moved);status.textContent='Select layers and update this area.';},
  detach(){clear();map?.off('moveend',moved);map=null;status.textContent='';}
 };
}
window.dfMapLayers=install;
})();
