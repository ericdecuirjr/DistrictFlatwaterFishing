import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import './map-layers.js';
const {waterRows,accessRows,windRow}=globalThis.layerTests;
const source=readFileSync('app.js','utf8');
const api=vm.runInNewContext(source.slice(source.indexOf('const metrics='),source.indexOf(';',source.indexOf('const metrics='))+1)+
 source.slice(source.indexOf('function observation('),source.indexOf("if(typeof window!=='undefined')window.dfLayerWater="))+';({observation,metrics,stationUrl:id=>id})');
const now=Date.now();
function reading(code,unit,value,age=0){
 return {geometry:{coordinates:[-77,39]},properties:{monitoring_location_id:'USGS-01234567',parameter_code:code,unit_of_measure:unit,value,time:new Date(now-age).toISOString()}};
}
const features=[reading('00010','degC',10),reading('00010','degC',5,60000),reading('00060','cfs',18),reading('00065','ft',2),reading('00480','ppt',4)];
const [g]=waterRows({features},['flow'],api,now);
assert.equal(g.lines.length,2);
assert.equal(g.url,'01234567');
assert.match(waterRows({features},['temp'],api,now)[0].lines[0],/50 °F/);
assert.match(waterRows({features},['salt'],api,now)[0].lines[0],/4 ppt/);
assert.deepEqual(waterRows({features:[reading('00480','ppt',1,90000000),reading('00480','ppt',-1),reading('00480','ft',1)]},['salt'],api,now),[]);
const elements=[{access:'private'},{access:'yes'},{leisure:'slipway'},{leisure:'slipway',kayak:'no'}].map((tags,id)=>({type:'node',id,lat:39,lon:-77,tags}));
assert.deepEqual(accessRows({elements},['access','launch']).map(r=>r.key),['access','launch']);
assert.equal(windRow({current:{wind_speed_10m:8,wind_direction_10m:270,time:now/1000}},39,-77).angle,90);
assert.throws(()=>windRow({current:{}},39,-77));
console.log('Map layer conversions, filtering, units, stale observations and wind direction passed');
