import assert from 'node:assert/strict';
import './explorer.js';
const {rank,candidates}=globalThis.exTests;
const a={latitude:39,longitude:-77,water:'Freshwater',access:'Bank'};
assert.equal(candidates([a,a,{...a,latitude:null}],a,20,'Freshwater','Bank').length,1);
assert.equal(candidates([a],a,20,'Saltwater','').length,0);
assert.equal(candidates([a],a,20,'','Kayak').length,0);
assert.deepEqual(rank([{seconds:1201,score:100},{seconds:null,score:95},{seconds:1200,score:70},{seconds:60,score:80}],20).map(s=>s.score),[80,70,95]);
assert.equal(candidates([a,{...a,latitude:41}],a,20,'','').length,1);
assert.equal(rank([{seconds:2700},{seconds:2701}],45).length,1);

const {discover,sites}=globalThis.exTests;
const original=globalThis.fetch;
try{
 const origin=sites[0];
 const seen=[];
 globalThis.fetch=async url=>{
  seen.push(url);
  if(url.includes('apps.fs'))throw Error('offline');
  const point={lat:origin.latitude,lon:origin.longitude};
  let data={features:[]};
  if(url.includes('overpass'))data={elements:[
   {...point,tags:{leisure:'fishing',access:'private',name:'Private'}},
   {...point,type:'node',id:1,tags:{fishing:'yes',name:'Public map pin'}}
  ]};
  if(url.includes('dnr.geodata'))data={features:[{geometry:{x:point.lon,y:point.lat+.01},attributes:{LOCATION:'Trout stream'}}]};
  if(url.includes('usgs.gov'))data={features:[{id:'USGS-01234567',geometry:{coordinates:[point.lon,point.lat]}}]};
  if(url.includes('noaa.gov'))data={stations:[{lat:point.lat,lng:point.lon,id:'8765251'}]};
  return {ok:true,json:async()=>data};
 };
 const found=await discover(origin,60);
 assert.match(found.warning,/Forest Service/);
 assert.equal(found.length,2);
 assert.ok(!seen.some(u=>u.includes('sonris')));
 const rows=candidates([origin,...found],origin,60,'','',found.stations);
 assert.equal(rows.length,2);
 assert.equal(rows[0].nearby.length,2);
 assert.deepEqual(rows[0].sources,['Maryland DNR','OpenStreetMap']);
 assert.match(rows[1].originLabel,/unverified/);
 assert.equal(candidates([{...origin,id:'saved'},origin],origin,60,'','')[0].id,'saved');
 await discover(sites.find(s=>s.name.includes('Cypremort')),30);
 assert.ok(seen.some(u=>u.includes('sonris')));
 globalThis.fetch=async()=>{throw Error('offline');};
 const offline=await discover(origin,30);
 assert.equal(offline.length,0);
 assert.match(offline.warning,/OpenStreetMap/);
 assert.equal(candidates([...sites,...offline],origin,30,'','',offline.stations)[0].name,origin.name);
}finally{globalThis.fetch=original;}

try{
 const tx={latitude:30.3,longitude:-97.7};
 globalThis.fetch=async url=>{
  const feature=(field,value,x)=>({geometry:{x,y:30.3},attributes:{[field]:value}});
  let data={features:[]};
  if(url.includes('BoatRamps_Public'))data.features.push(feature('TPWAID','TX1',-97.71));
  if(url.includes('River_Access'))data.features.push(feature('RACA_site_name','River access',-97.72));
  if(url.includes('overpass'))data={elements:[{type:'way',id:2,center:{lat:30.3,lon:-97.73},tags:{water:'lake',name:'Test Lake'}}]};
  if(url.includes('noaa.gov'))throw Error('offline');
  return {ok:true,json:async()=>data};
 };
 const found=await discover(tx,120);
 assert.match(found.summary,/TPWD ramps 1/);
 assert.match(found.summary,/TPWD rivers 1/);
 assert.match(found.summary,/NOAA stations offline/);
 assert.equal(candidates(found,tx,120,'','Boat')[0].publicBoat,true);
 assert.equal(candidates(found,tx,120,'','').at(-1).area,true);
 const many=Array.from({length:60},(_,i)=>({...tx,name:String(i),latitude:30.3+i*.003}));
 assert.equal(candidates(many,tx,90,'','').length,48);
}finally{globalThis.fetch=original;}
