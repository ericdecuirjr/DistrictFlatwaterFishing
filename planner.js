(()=>{
'use strict';
const minute=60, hour=3600;
function dates(today,when,custom){
 const d=new Date(today+'T00:00Z');
 const offset=n=>new Date(+d+n*86400000).toISOString().slice(0,10);
 if(when===3)return [custom];
 if(when===2){
  if(!d.getUTCDay())return [today];
  const sat=6-d.getUTCDay();
  return [offset(sat),offset(sat+1)];
 }
 return [offset(when)];
}
function travel(site,limit,budget){
 if(![site.seconds,site.back].every(x=>Number.isFinite(x)&&x>=0))return null;
 const out=Math.ceil(site.seconds/minute),back=Math.ceil(site.back/minute);
 const fish=budget-out-back;
 return Math.max(out,back)<=limit&&fish>=30?{out,back,fish}:null;
}
function best(site,w,days,target,now){
 const h=w.hourly,d=w.daily;
 let best=null;
 for(let day=0;day<d.time.length;day++){
  const rise=d.sunrise[day],set=d.sunset[day];
  if(!rise||!set)continue;
  const date=new Date((rise+w.utc_offset_seconds)*1000).toISOString().slice(0,10);
  if(!days.includes(date))continue;
  const first=Math.max(rise,now+site.out*minute);
  const length=Math.min(site.fish*minute,Math.floor((set-first)/minute)*minute);
  if(length<30*minute)continue;
  // A moving average can peak when either edge crosses an hourly boundary.
  const starts=new Set([first,set-length]);
  for(const t of h.time)if(t>=first&&t<=set){starts.add(t);starts.add(t-length);}
  for(const start of starts){
   const end=start+length;
   if(start<first||end>set)continue;
   let sum=0,covered=0;
   const samples=[];
   h.time.forEach((t,i)=>{
    const weight=Math.min(end,t+hour)-Math.max(start,t);
    if(weight<=0)return;
    const row={wind:h.wind_speed_10m[i],temp:h.temperature_2m[i],rain:h.precipitation_probability[i],pressure:h.pressure_msl[i],previousPressure:h.pressure_msl[i-3]};
    if(![row.wind,row.temp,row.rain].every(Number.isFinite))return;
    const score=DistrictForecast.score(row,target);
    samples.push({...row,score});
    covered+=weight;
    sum+=score.value*weight;
   });
   if(covered!==length)continue;
   const value=Math.round(sum/length),fish=length/minute;
   const rank=value*.8+20*fish/(site.fish+site.out+site.back);
   if(!best||rank>best.rank||(rank===best.rank&&start<best.start))
    best={value,rank,fish,start,end,samples,zone:w.timezone};
  }
 }
 return best;
}
if(typeof document==='undefined'){globalThis.plannerTests={travel,dates,best};return;}
window.initPlanner=({gps,spots,forecast,get,sites,valid,locate,discover,candidates,routes})=>{
 const el=id=>document.getElementById('sp-'+id);
 const status=el('status'),results=el('results'),form=el('form');
 const key='df-planner-itinerary-v1';
 let revision=0,hubRevision=0;
 const hub=id=>document.getElementById('plan-'+id);
 async function counts(){
  const id=++hubRevision;
  hub('count').textContent='Manage spots and launch details';
  try{
   const rows=await spots();
   if(id!==hubRevision)return;
   const wanted=rows.filter(s=>s.status==='want').length;
   hub('count').textContent=rows.length?rows.length+' saved · '+wanted+' to try':'Add your first fishing spot';
  }catch{if(id===hubRevision)hub('count').textContent='Open saved locations to retry';}
 }
 document.addEventListener('df-spots-changed',()=>{
  if(!document.getElementById('screen-plan').hidden)counts();
 });
 hub('quick').onclick=()=>{
  el('when').selectedIndex=0;
  el('when').onchange();
  el('budget').value='180';
  reset();
  hub('search').click();
  status.textContent='Today · 3 hours including return travel. Check your starting point and filters.';
 };
 function reset(){revision++;results.replaceChildren();status.textContent='';}
 form.oninput=reset;
 document.addEventListener('df-tab-change',e=>{
  if(e.detail.name==='plan'){counts();refreshPlan();}
  if(e.detail.name!=='planner'){revision++;if(!results.childElementCount)status.textContent='';}
 });
 const today=()=>new Intl.DateTimeFormat('sv-SE').format(new Date());
 el('when').onchange=()=>{
  const custom=el('when').selectedIndex===3;
  el('custom').hidden=!custom;
  const date=el('date');
  date.required=custom;date.disabled=!custom;
  date.min=today();date.max=dates(today(),7)[0];
 };
 el('when').onchange();
 el('gps').onclick=async()=>{
  reset();const id=revision;
  status.textContent='Finding your location…';
  try{
   const {coords:c}=await gps();
   if(id!==revision)return;
   el('origin').value=c.latitude.toFixed(5)+', '+c.longitude.toFixed(5);
   status.textContent='GPS ready';
  }catch{if(id===revision)status.textContent='Enter a town or coordinates instead.';}
 };
 function add(parent,tag,label){
  const n=document.createElement(tag);n.textContent=label;parent.append(n);return n;
 }
 function plan(){
  const box=el('plan');box.replaceChildren();
  const saved=localStorage.getItem(key);
  hub('name').textContent=saved?saved.split(' · ')[0]:'No outing saved';
  hub('itinerary').textContent=saved||'Choose a result in Best places to fish and tap Plan trip to keep your itinerary here.';
  hub('open').textContent=saved?'Manage outing':'Choose an outing';
  if(!saved)return;
  add(box,'strong','Planned outing');
  add(box,'p',saved);
  add(box,'button','Clear plan').onclick=()=>{localStorage.removeItem(key);plan();};
 }
 function refreshPlan(){
  try{plan();}catch{
   hub('name').textContent='Storage unavailable';
   hub('itinerary').textContent='Your saved outing could not be read.';
  }
 }
 refreshPlan();
 function render(s,i,target,species){
  const fmt=t=>new Date(t*1000).toLocaleString('en-US',{timeZone:s.zone,weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  const clock=t=>new Date(t*1000).toLocaleTimeString('en-US',{timeZone:s.zone,hour:'numeric',minute:'2-digit'});
  const box=add(results,'details',''),summary=add(box,'summary','');
  add(summary,'b',s.value+'/100');
  add(summary,'span',(i+1)+'. '+s.name);
  const windowText=fmt(s.start)+' – '+clock(s.end);
  const line=s.out+' min drive · '+s.fish+' min fishing · '+s.back+' min return';
  add(summary,'small',windowText+' · '+s.zone);
  add(summary,'small',line);
  const itinerary='Leave '+fmt(s.start-s.out*60)+' · Return '+fmt(s.end+s.back*60)+' ('+s.zone+')';
  add(box,'p',itinerary);
  add(box,'p',[s.id?'Saved':'Nearby',s.water,s.access].filter(Boolean).join(' · '));
  const range=k=>{const a=s.samples.map(x=>Math.round(x[k]));return [...new Set([Math.min(...a),Math.max(...a)])].join('–');};
  add(box,'p','Wind '+range('wind')+' mph · Rain '+range('rain')+'% · Air '+range('temp')+'°F');
  const factors=s.samples.flatMap(x=>x.score.factors);
  add(box,'p','Condition ratings · '+[...new Set(factors.map(f=>f.name))].map(name=>{
   const group=factors.filter(f=>f.name===name);
   return name+' '+Math.round(group.reduce((n,f)=>n+f.value,0)/group.length)+'/100';
  }).join(' · '));
  add(box,'p',species+' · '+({Trout:'Try a pheasant tail under an indicator.',Smallmouth:'Work a tube along current seams.',Largemouth:'Pitch a soft plastic near cover.',Redfish:'Slow-roll a paddletail along marsh edges.','Speckled trout':'Try a suspending twitchbait near drop-offs.'}[species]||'Try a paddletail near structure.'));
  add(box,'p',s.originLabel);
  if(s.nearby.length)add(box,'small','Nearby stations may monitor different water.');
  for(const [label,url] of [...(s.url?[['Site info',s.url]]:[]),...s.nearby]){
   const a=add(box,'a',label);
   a.href=url;a.target='_blank';a.rel='noopener noreferrer';
  }
  const link=add(box,'a','Navigate');
  link.href='https://www.google.com/maps/dir/?api=1&destination='+s.latitude+','+s.longitude;
  link.target='_blank';link.rel='noopener noreferrer';
  add(box,'button','View forecast').onclick=()=>forecast(s,target);
  const save=add(box,'button','Plan trip · save as current outing');
  save.onclick=()=>{
   try{
    localStorage.setItem(key,[s.name,s.latitude+', '+s.longitude,species,windowText,line,itinerary].join(' · '));
    plan();el('plan').scrollIntoView({block:'center'});
   }catch{save.textContent='Could not save · retry';}
  };
 }
 form.onsubmit=async event=>{
  event.preventDefault();reset();const id=revision;
  const value=k=>el(k).value;
  const limit=+value('drive'),budget=+value('budget'),source=el('source').selectedIndex;
  const days=dates(today(),el('when').selectedIndex,value('date'));
  const species=value('target'),target=['bass','bass','bass','trout','saltwater','saltwater','saltwater'][el('target').selectedIndex];
  const access=value('access'),water=value('water');
  status.textContent='Checking starting point…';
  try{
   const start=await locate(value('origin').trim());
   if(!valid(start))throw Error();
   if(id!==revision)return;
   status.textContent='Finding fishing locations…';
   const [local,osm]=await Promise.allSettled([source===2?[]:spots(),source===1?[]:discover(start,limit)]);
   if(id!==revision)return;
   const saved=(local.value||[]).filter(s=>!s.targetSpecies||s.targetSpecies===target||s.targetSpecies==='both'&&target!=='saltwater')
    .map(s=>({...s,water:s.waterbody,access:[s.access,s.launch].filter(Boolean).join(' · ')}));
   const pool=[...saved,...(source===1?[]:sites),...(osm.value||[])].filter(s=>s.water!==(target==='saltwater'?'Freshwater':'Saltwater'));
   const rows=candidates(pool,start,limit,water,access,osm.value?.stations);
   const leads=rows.filter(s=>s.area);
   function showLeads(){
    if(id!==revision||!leads.length)return;
    add(results,'h3','Unverified locations');
    for(const s of leads){
     const box=add(results,'details','');
     add(box,'summary',s.name+' · '+s.distance.toFixed(1)+' mi straight line');
     add(box,'p',s.originLabel+' · '+[s.water,s.access].filter(Boolean).join(' · '));
     add(box,'p',s.area?'Map reference only. Find legal access before traveling.':
      'Travel time or fishing window unconfirmed. Check access and conditions.');
     const a=add(box,'a','View on map');
     a.href='https://www.google.com/maps/search/?api=1&query='+s.latitude+','+s.longitude;
     a.target='_blank';a.rel='noopener noreferrer';
    }
   }
   const notes=[start.name||value('origin')];
   if(osm.value?.summary)notes.push('Before filters · '+osm.value.summary);
   if(osm.status==='rejected')notes.push('Community search unavailable');
   if(local.status==='rejected')notes.push('Saved spots unavailable');
   if(!rows.length){status.textContent=notes.join(' · ')+'. No matches. Try broader filters.';return;}
   status.textContent='Checking both driving legs…';
   const routable=rows.filter(s=>!s.area);
   try{if(routable.length)await routes(start,routable,true);}catch{notes.push('Routes unavailable');}
   if(id!==revision)return;
   const viable=routable.flatMap(s=>{
    if(!Number.isFinite(s.seconds)||!Number.isFinite(s.back)){leads.push(s);return [];}
    const trip=travel(s,limit,budget);
    return trip?[{...s,...trip}]:[];
   });
   notes.push((rows.length-viable.length)+' outside budget or missing routes');
   if(!viable.length){status.textContent=notes.join(' · ')+'. No confirmed itinerary.';showLeads();return;}
   status.textContent='Comparing daylight forecasts…';
   const params=new URLSearchParams({latitude:viable.map(s=>s.latitude),longitude:viable.map(s=>s.longitude),
    hourly:'temperature_2m,wind_speed_10m,precipitation_probability,pressure_msl',daily:'sunrise,sunset',
    timezone:'auto',temperature_unit:'fahrenheit',wind_speed_unit:'mph',timeformat:'unixtime',forecast_days:8,past_days:1});
   let data;
   try{data=await get('https://api.open-meteo.com/v1/forecast?'+params);}
   catch{data=[];notes.push('Forecast unavailable');}
   if(id!==revision)return;
   const now=Math.ceil(Date.now()/60000)*60;
   const ranked=viable.flatMap((s,i)=>{
    try{
     const w=Array.isArray(data)?data[i]:data;
     if(!w?.hourly?.time?.length||!w.daily?.time?.length){leads.push(s);return [];}
     const slot=best(s,w,days,target,now);
     return slot?[{...s,...slot}]:[];
    }catch{leads.push(s);return [];}
   }).sort((a,b)=>b.rank-a.rank||a.start-b.start);
   notes.push((viable.length-ranked.length)+' without a forecast or daylight window');
   status.textContent=ranked.length+' matches · '+notes.join(' · ')+'. Compared up to 48 nearest sites. Flexible departure. Ranking uses 80% weather score ('+target+' group), 20% time fishing. No traffic or setup allowance. Verify species, access, regulations and safety.';
   ranked.forEach((s,i)=>render(s,i,target,species));
   showLeads();
  }catch{if(id===revision)status.textContent='Search failed. Check your starting point or try coordinates.';}
 };
};
})();
