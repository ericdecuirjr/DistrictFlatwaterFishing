(function(root){
'use strict';
const finite=Number.isFinite, clamp=(v)=>Math.max(0,Math.min(100,v));
function score(row,species,water={}){
 const factors=[];
 const add=(name,value,weight)=>{if(finite(value))factors.push({name,value:clamp(value),weight});};
 add('Wind',finite(row.wind)?100-Math.max(0,row.wind-5)*4:NaN,20);
 add('Rain',finite(row.rain)?100-row.rain*.65:NaN,10);
 add('Pressure stability',finite(row.pressure)&&finite(row.previousPressure)?90-Math.abs(row.pressure-row.previousPressure)*12:NaN,15);
 const ideal=species==='trout'?55:species==='saltwater'?70:68;
 add('Water temperature',finite(water.temp)?100-Math.abs(water.temp-ideal)*3:NaN,25);
 add('Air temperature (indirect)',finite(row.temp)?85-Math.abs(row.temp-ideal)*1.5:NaN,10);
 add('Preferred flow',water.flowRating==='Preferred'?90:water.flowRating==='Marginal'?55:water.flowRating==='Unfavorable'?20:NaN,15);
 if(species==='saltwater')add('Predicted tide movement',water.tide==='Rising'||water.tide==='Falling'?85:water.tide==='High'||water.tide==='Low'?45:NaN,20);
 const weight=factors.reduce((s,f)=>s+f.weight,0), expected=95+(species==='saltwater'?20:0);
 return {value:weight?Math.round(factors.reduce((s,f)=>s+f.value*f.weight,0)/weight):null,coverage:Math.round(weight/expected*100),factors};
}
root.DistrictForecast={score};
})(globalThis);
