import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {prepareRoutes} from './prepare-route-android.mjs';

const source=readFileSync('app.js','utf8'),ctx=vm.createContext({});
function load(from,to){
 const begin=source.indexOf(from),end=source.indexOf(to,begin);
 assert(begin>=0&&end>begin);
 vm.runInContext(source.slice(begin,end),ctx);
}
load('function validSpotCoordinates','function spotLinkUrl');
load('function milesBetween','async function findNearbyGauges');
load('let routeQueue','function routeError');
const t={id:'water'},fix=(seq,lon,segment='A')=>({seq,at:100000+seq*10000,segment,latitude:0,longitude:lon,accuracy:5});
const first=[fix(1,0),fix(2,.00001),fix(3,.001),fix(4,10),{...fix(5,.002),accuracy:90}];
ctx.appendFixes(t,first);
assert.equal(t.route.length,2,'drop jitter, impossible jumps and weak GPS');
ctx.appendFixes(t,first);
assert.equal(t.route.length,2,'replaying the same batch is safe');
ctx.appendFixes(t,[fix(6,1,'B'),fix(7,1.001,'B'),fix(28,2,'B')]);
const {legs,miles}=ctx.routeStats(t.route);
assert.equal(legs.length,3);
assert(Math.abs(miles-.1382)<.001,'exclude restarts and long GPS gaps');
ctx.validateFishingTrip(JSON.parse(JSON.stringify(t)));
assert.throws(()=>ctx.validateFishingTrip({route:[fix(1,181)]}));
assert.throws(()=>ctx.validateFishingTrip({route:[null]}));
const api={
 async finish(){this.stopped=true;},
 async readFixes(){return {points:[fix(29,2.001,'B')],active:''};},
 async acknowledge({upto}){this.ack=upto;}
};
ctx.nativeBridge=()=>({routes:api});
ctx.activeTrip=null;
ctx.changeTrip=async()=>{throw Error('quota');};
await assert.rejects(ctx.flushRoute(t,true),/quota/);
assert(api.stopped);assert.equal(api.ack,undefined,'do not discard undelivered points');
ctx.changeTrip=async(id,apply)=>{assert.equal(id,t.id);apply(t);return t;};
await ctx.flushRoute(t);
assert.equal(api.ack,'29');assert.equal(t.route.length,6);
const root=mkdtempSync(join(tmpdir(),'df-route-'));
try{
 const pkg=join(root,'java/com/districtflatwater/fishing');
 mkdirSync(pkg,{recursive:true});
 writeFileSync(join(pkg,'MainActivity.java'),'registerPlugin(DistrictPhotoImportPlugin.class);');
 writeFileSync(join(root,'AndroidManifest.xml'),'<manifest><application></application></manifest>');
 prepareRoutes(root);prepareRoutes(root);
 const xml=readFileSync(join(root,'AndroidManifest.xml'),'utf8');
 assert.equal(xml.match(/RouteService/g).length,1);
 assert(xml.includes('android:exported="false"')&&xml.includes('android:foregroundServiceType="location"'));
 assert(!xml.includes('ACCESS_BACKGROUND_LOCATION'));
 for(const name of ['FOREGROUND_SERVICE','FOREGROUND_SERVICE_LOCATION','POST_NOTIFICATIONS'])
  assert(xml.includes('android.permission.'+name+'"'));
 assert.equal(readFileSync(join(pkg,'MainActivity.java'),'utf8').match(/registerPlugin\(RoutePlugin.class\)/g).length,1);
 for(const name of ['RoutePlugin','RouteService'])assert.equal(readFileSync(join(pkg,name+'.java'),'utf8'),readFileSync('native/'+name+'.java','utf8'));
}finally{rmSync(root,{recursive:true,force:true});}
const service=readFileSync('native/RouteService.java','utf8');
assert(service.includes('.setDeleteIntent(dismiss)'),'route notification needs a dismissal action');
assert(service.includes('segment.equals(intent.getStringExtra("session"))'),'old notification actions cannot end a different session');
assert(service.includes('controls.removeCallbacks(checkNotice)'),'notification watcher is removed on shutdown');
assert(service.includes('getActiveNotifications()'),'check actual notification visibility, not only channel existence');
const plugin=readFileSync('native/RoutePlugin.java','utf8');
assert(plugin.indexOf('RouteService.notificationsAllowed')<plugin.indexOf('startForegroundService'));
assert(plugin.indexOf('RouteService.gpsAllowed')<plugin.indexOf('startForegroundService'));
const workflow=readFileSync('.github/workflows/android-fishing-apk.yml','utf8');
assert(workflow.indexOf('prepareRoutes()')>0&&workflow.indexOf('prepareRoutes()')<workflow.indexOf('assembleDebug'),'register native route service before debug build');
console.log('Route filtering, distance, segments, restore validation, interrupted sync and Android preparation passed');
