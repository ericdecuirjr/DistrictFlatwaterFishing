import assert from 'node:assert/strict';
import './fishing-forecast.js';
const {score}=globalThis.DistrictForecast;
assert.equal(score({},'bass').value,null);
const r={wind:5,rain:0,temp:68,pressure:1015,previousPressure:1015};
assert(score(r,'bass').value>score({...r,wind:30},'bass').value);
assert(score(r,'bass',{temp:68}).coverage>score(r,'bass').coverage);
assert(score(r,'trout',{temp:55}).value>score(r,'trout',{temp:85}).value);
console.log('Forecast scoring tests passed');
