import assert from 'node:assert/strict';
import './explorer.js';
const {rank,candidates}=globalThis.exTests;
const a={latitude:39,longitude:-77,water:'Freshwater',access:'Bank'};
assert.equal(candidates([a,a,{...a,latitude:null}],a,20,'Freshwater','Bank').length,1);
assert.equal(candidates([a],a,20,'Saltwater','').length,0);
assert.equal(candidates([a],a,20,'','Kayak').length,0);
assert.deepEqual(rank([{seconds:1201,score:100},{seconds:null,score:95},{seconds:1200,score:70},{seconds:60,score:80}],20).map(s=>s.score),[80,70,95]);
