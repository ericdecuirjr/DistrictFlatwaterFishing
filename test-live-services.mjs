import {setTimeout as sleep} from 'node:timers/promises';
const end=new Date(),start=new Date(end-48*3600000);
const services=[
 ['Open-Meteo','https://api.open-meteo.com/v1/forecast?latitude=39&longitude=-77&current=temperature_2m,wind_speed_10m,pressure_msl',d=>['temperature_2m','wind_speed_10m','pressure_msl'].every(k=>Number.isFinite(d.current?.[k]))],
 ['USGS','https://api.waterdata.usgs.gov/ogcapi/v1/collections/continuous/items?'+new URLSearchParams({f:'json',limit:'1',monitoring_location_id:'USGS-01646500',parameter_code:'00060',datetime:start.toISOString()+'/'+end.toISOString()}),d=>Array.isArray(d.features)&&d.features.some(f=>f.properties?.monitoring_location_id==='USGS-01646500'&&String(f.properties?.value??'').trim()&&Number.isFinite(Number(f.properties.value)))]
];
let failures=0;
await Promise.all(services.map(async ([name,url,valid])=>{
 let reason='';
 for(let i=0;i<2;i++){
  try{const r=await fetch(url,{signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error('HTTP '+r.status);if(!valid(await r.json()))throw Error('Missing test reading');console.log(name+' live response passed');return;}
  catch(e){reason=e.message;if(i===0)await sleep(3000);}
 }
 failures++;console.log('::warning::'+name+' live check: '+reason);
}));
if(failures)process.exitCode=1;
