import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
const pkg='com.districtflatwater.fishing';
const adb=(...args)=>execFileSync('adb',args,{encoding:'utf8',timeout:30000}).trim();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(label,fn,ms=45000){
 const end=Date.now()+ms;let last;
 while(Date.now()<end){try{const v=await fn();if(v)return v;}catch(e){last=e;}await sleep(750);}
 throw Error(label+' timed out'+(last?': '+last.message:''));
}
let ws,seq=0;const pending=new Map();
const perm=p=>'android.permission.'+p;
function disconnect(){
 ws?.close();ws=undefined;
 for(const p of pending.values())p.reject(Error('WebView disconnected'));
 pending.clear();
 try{adb('forward','--remove','tcp:9224');}catch{}
}
function wake(){adb('shell','input','keyevent','KEYCODE_WAKEUP');adb('shell','wm','dismiss-keyguard');}
async function connect(){
 wake();
 adb('shell','am','start','-n',pkg+'/.MainActivity');
 const pid=await until('App process',()=>adb('shell','pidof',pkg).split(/\s+/)[0]);
 await until('Debug WebView socket',()=>adb('shell','cat','/proc/net/unix').includes('webview_devtools_remote_'+pid));
 adb('forward','tcp:9224','localabstract:webview_devtools_remote_'+pid);
 const target=await until('WebView target',async()=>{const r=await fetch('http://127.0.0.1:9224/json/list');return (await r.json()).find(t=>t.type==='page'&&t.url.startsWith('https://localhost'));});
 ws=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(!m.id)return;const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
 await until('App boot',()=>evaluate('window.__DF_CATCH_APP_BOOT?.initialized===true'));
 assert.equal(await evaluate('window.__DF_CATCH_APP_BOOT.version'),'4.9.0');
 assert.equal(await evaluate("window.Capacitor.getPlatform()"),'android');
 assert.equal(await evaluate("window.Capacitor.isPluginAvailable('FishingRoute')"),true);
 assert.equal(await evaluate("window.Capacitor.isPluginAvailable('DistrictPhotoImport')"),true);
 assert.equal(await evaluate("window.Capacitor.isPluginAvailable('Appearance')"),true);
 await until("Native appearance matches system",()=>evaluate("!!document.documentElement.dataset.deviceTheme&&document.documentElement.dataset.theme===document.documentElement.dataset.deviceTheme"));
}
async function evaluate(expression){
 const id=++seq;
 const r=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{pending.delete(id);reject(Error('WebView evaluation timed out'));},25000);
  pending.set(id,{resolve:v=>{clearTimeout(timer);resolve(v);},reject:e=>{clearTimeout(timer);reject(e);}});
  ws.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}));
 });
 if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;
}
const state=(trip='')=>evaluate("(async()=>window.DistrictFlatwaterNative.routes.readFixes({trip:"+JSON.stringify(trip)+"}))()");
const notice=()=>adb('shell','cmd','notification','list').split(/\r?\n/).some(line=>line.includes('|'+pkg+'|1731|'));
const stopped=async()=>!(await state()).active&&!notice();
async function startRoute(trip){
 await evaluate("document.querySelector('#route-toggle').click()");
 await until('Route foreground notification ID 1731',()=>notice());
 await until('Recording current trip',async()=>(await state()).active===trip);
}
async function readRoute(trip){
 return evaluate("(async()=>{await window.flushFishingRoute();return new Promise((ok,bad)=>{const r=indexedDB.open('district-flatwater-catches-v1');r.onsuccess=()=>{const d=r.result,q=d.transaction('trips').objectStore('trips').get("+JSON.stringify(trip)+");q.onsuccess=()=>{d.close();ok(q.result?.route||[])};q.onerror=bad};r.onerror=bad})})()");
}
const hasFix=(points,latitude,longitude)=>points.find(p=>Math.abs(p.latitude-latitude)<.000025&&Math.abs(p.longitude-longitude)<.000025);
const inject=(lat,lon)=>adb('emu','geo','fix',String(lon),String(lat));
const deviceTime=()=>Number(adb('shell','date','+%s'))*1000;
async function sleepDisplay(){
 adb('shell','input','keyevent','KEYCODE_SLEEP');
 await until('Display really asleep',()=>/mWakefulness=Asleep|Display Power: state=OFF/.test(adb('shell','dumpsys','power')));
}
function shade(){adb('shell','cmd','statusbar','expand-notifications');}
function collapse(){adb('shell','cmd','statusbar','collapse');}
function ui(){
 adb('shell','uiautomator','dump','/sdcard/df-route-regression.xml');
 return adb('shell','cat','/sdcard/df-route-regression.xml');
}
function nodeBounds(xml,label){
 for(const node of xml.match(/<node\b[^>]*>/g)||[]){
  const text=node.match(/\btext="([^"]*)"/)?.[1]||'';
  const description=node.match(/\bcontent-desc="([^"]*)"/)?.[1]||'';
  if(text.toLowerCase()!==label.toLowerCase()&&description.toLowerCase()!==label.toLowerCase())continue;
  const match=node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  if(match)return match.slice(1).map(Number);
 }
}
function tap(bounds){const [x1,y1,x2,y2]=bounds;adb('shell','input','tap',String(Math.round((x1+x2)/2)),String(Math.round((y1+y2)/2)));}
async function notificationTitle(){
 // Android animates shade collapse asynchronously after a blocked swipe.
 // Reopen on each unsuccessful UI poll, preserving the visible-title assertion.
 return until("Visible route notification",async()=>{
  shade();await sleep(650);
  return nodeBounds(ui(),"Fishing route recording");
 },35000);
}
async function stopFromShade(){
 const title=await notificationTitle();
 let stop=nodeBounds(ui(),'Stop recording');
 if(!stop){
  const [x1,y1,x2,y2]=title,x=Math.round((x1+x2)/2),y=Math.round((y1+y2)/2);
  adb('shell','input','swipe',String(x),String(y),String(x),String(y+160),'350');await sleep(800);
  stop=await until('Visible Stop recording notification action',()=>nodeBounds(ui(),'Stop recording'),25000);
 }
 tap(stop);collapse();
 await until('Notification Stop action ended route',stopped);
}
async function denyAndCheck(trip,expected){
 const message=await evaluate("(async()=>{try{await window.DistrictFlatwaterNative.routes.begin({trip:"+JSON.stringify(trip)+"});return 'UNEXPECTED START'}catch(e){return e.message}})()");
 assert.match(message,expected);
 assert.equal((await state()).active,'');
 assert.equal(notice(),false);
}
try{
 // A fresh CI emulator only: never clear storage on a user's phone.
 adb('install','-r','android/app/build/outputs/apk/debug/app-debug.apk');
 for(const p of ['ACCESS_COARSE_LOCATION','ACCESS_FINE_LOCATION','POST_NOTIFICATIONS']){
  adb('shell','pm','revoke',pkg,perm(p));
  adb('shell','pm','set-permission-flags',pkg,perm(p),'user-set','user-fixed');
 }
 adb('shell','cmd','location','set-location-enabled','true');
 await connect();
 await evaluate("document.querySelector('#home-trip').click();document.querySelector('#trip-name').value='Emulator regression';document.querySelector('#start-trip').click()");
 await until('Trip started',()=>evaluate("!document.querySelector('#trip-live').hidden"));
 const trip=await evaluate("(async()=>new Promise((ok,bad)=>{const r=indexedDB.open('district-flatwater-catches-v1');r.onsuccess=()=>{const d=r.result,q=d.transaction('trips').objectStore('trips').getAll();q.onsuccess=()=>{d.close();ok(q.result.find(t=>!t.endedAt)?.id)};q.onerror=bad};r.onerror=bad}))()");
 assert(trip);
 await denyAndCheck(trip,/notification/i);
 adb('shell','pm','clear-permission-flags',pkg,perm('POST_NOTIFICATIONS'),'user-set','user-fixed');
 adb('shell','pm','grant',pkg,perm('POST_NOTIFICATIONS'));
 await denyAndCheck(trip,/precise location/i);
 for(const p of ['ACCESS_COARSE_LOCATION','ACCESS_FINE_LOCATION']){
  adb('shell','pm','clear-permission-flags',pkg,perm(p),'user-set','user-fixed');
  adb('shell','pm','grant',pkg,perm(p));
 }
 console.log('PASS: denied notification and precise location permissions prevent route recording');
 // Seed a nearby synthetic position before starting, avoiding an impossible jump from the AVD default.
 inject(38.9999,-76.9999);await sleep(1200);
 await startRoute(trip);
 await sleep(2500);inject(39.0000,-77.0000);
 await until('First fix saved while awake',async()=>hasFix(await readRoute(trip),39,-77));
 await sleep(6500);inject(39.0001,-77.0001);
 await until('Second fix saved while awake',async()=>hasFix(await readRoute(trip),39.0001,-77.0001));
 await sleepDisplay();const lockedAt=deviceTime();
 await sleep(6500);inject(39.0002,-77.0002);await sleep(7000);
 assert(notice(),'notification still posted while display is asleep');
 const wakeAt=deviceTime();wake();
 const asleepFix=await until('Unique GPS fix saved during actual screen sleep',async()=>hasFix(await readRoute(trip),39.0002,-77.0002));
 assert(asleepFix.at>=lockedAt&&asleepFix.at<wakeAt,'fix timestamp must precede wake');
 console.log('PASS: distinct GPS fix recorded during screen sleep and persisted after wake');
 await stopFromShade();
 await evaluate("window.flushFishingRoute()");
 assert.match(await evaluate("document.querySelector('#route-toggle').textContent"),/Record route/i);
 console.log('PASS: actual Android notification Stop action stops recording and clears notification');
 await startRoute(trip);
 adb('shell','cmd','location','set-location-enabled','false');
 await until('GPS off stops recording',stopped);
 assert.match((await state()).problem,/GPS|location/i);
 await denyAndCheck(trip,/GPS/i);
 adb('shell','cmd','location','set-location-enabled','true');
 assert.equal((await state()).active,'','GPS restoration must not restart automatically');
 await evaluate("window.flushFishingRoute()");
 await startRoute(trip);
 console.log('PASS: GPS interruption stops route; restoration requires explicit restart');
 // Some Android configurations disallow swiping ongoing foreground notifications.
 // Exercise true dismissal when the System UI permits it; otherwise report explicit coverage gap.
 const [x1,y1,x2,y2]=await notificationTitle(),y=Math.round((y1+y2)/2);
 const screen=adb('shell','wm','size').match(/(\d+)x(\d+)/g).at(-1).split('x').map(Number);
 adb('shell','input','swipe',String(Math.round((x1+x2)/2)),String(y),String(screen[0]-5),String(y),'500');
 await sleep(6500);
 if(!notice()){
  collapse();await until('Notification dismissal stopped route',stopped);
  assert.match((await state()).problem,/notification/i);
  console.log('PASS: swipe dismissal stops route and reports reason');
 }else{
  console.log('SKIP: emulator System UI kept ongoing notification; dismissal requires a device that permits it');
  collapse();await stopFromShade();
 }
 await evaluate("window.flushFishingRoute()");
 const persisted=await readRoute(trip);assert(persisted.length>=3);
 await startRoute(trip);
 // Confirm a fix remained in the private buffer if the app process dies during screen sleep.
 await sleep(2500);await sleepDisplay();await sleep(6500);
 inject(39.0003,-77.0003);await sleep(7500);
 assert(notice());
 disconnect();adb('shell','am','force-stop',pkg);
 await until('Force stop clears foreground notification',()=>!notice());
 await connect();
 await evaluate("document.querySelector('#home-trip').click()");
 await until('Active trip restored',()=>evaluate("!document.querySelector('#trip-live').hidden"));
 assert.equal((await state()).active,'','force-stop must not silently restart GPS');
 const recovered=await until('Buffered point recovered after process termination',async()=>{const points=await readRoute(trip);return hasFix(points,39.0003,-77.0003)&&points;});
 for(const p of persisted)assert(recovered.some(q=>q.seq===p.seq&&q.segment===p.segment),'previous fixes preserved');
 assert.equal(new Set(recovered.map(p=>p.segment+':'+p.seq)).size,recovered.length,'no replay duplicates');
 await evaluate("document.querySelector('#end-trip').click()");
 await until('Trip ended',()=>evaluate("document.querySelector('#trip-live').hidden"));
 console.log('PASS: force-stop does not restart recording; old route and buffered locked-screen fix recovered without duplicates');
}finally{
 disconnect();
 try{collapse();}catch{}
 try{adb('shell','cmd','location','set-location-enabled','true');}catch{}
 try{wake();}catch{}
 try{adb('shell','am','force-stop',pkg);}catch{}
}
