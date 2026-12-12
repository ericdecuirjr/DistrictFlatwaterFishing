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
try{
 adb('install','-r','android/app/build/outputs/apk/debug/app-debug.apk');
 for(const p of ['ACCESS_COARSE_LOCATION','ACCESS_FINE_LOCATION','POST_NOTIFICATIONS'])adb('shell','pm','grant',pkg,'android.permission.'+p);
 adb('shell','input','keyevent','KEYCODE_WAKEUP');
 adb('shell','wm','dismiss-keyguard');
 adb('shell','am','start','-n',pkg+'/.MainActivity');
 const pid=await until('App process',()=>adb('shell','pidof',pkg).split(/\s+/)[0]);
 await until('Debug WebView socket',()=>adb('shell','cat','/proc/net/unix').includes('webview_devtools_remote_'+pid));
 adb('forward','tcp:9224','localabstract:webview_devtools_remote_'+pid);
 const target=await until('WebView target',async()=>{const r=await fetch('http://127.0.0.1:9224/json/list');return (await r.json()).find(t=>t.type==='page'&&t.url.startsWith('https://localhost'));});
 ws=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(!m.id)return;const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
 const evaluate=async expression=>{
  const id=++seq;const r=await new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}));});
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;
 };
 await until('App boot',()=>evaluate('window.__DF_CATCH_APP_BOOT?.initialized===true'));
 assert.equal(await evaluate('window.__DF_CATCH_APP_BOOT.version'),'4.1.1');
 assert.equal(await evaluate("window.Capacitor.getPlatform()"),'android');
 assert.equal(await evaluate("window.Capacitor.isPluginAvailable('FishingRoute')"),true);
 assert.equal(await evaluate("window.Capacitor.isPluginAvailable('DistrictPhotoImport')"),true);
 // Exercise the production trip UI, not a test-only native service entry point.
 await evaluate("document.querySelector('#home-trip').click();document.querySelector('#trip-name').value='Emulator regression';document.querySelector('#start-trip').click()");
 await until('Trip started',()=>evaluate("!document.querySelector('#trip-live').hidden"));
 await evaluate("document.querySelector('#route-toggle').click()");
 await until('Route foreground service',()=>evaluate("(async()=>Boolean((await window.DistrictFlatwaterNative.routes.readFixes({trip:''})).active))()"));
 const trip=await evaluate("(async()=> (await window.DistrictFlatwaterNative.routes.readFixes({trip:''})).active)()");
 await until('Foreground notification',()=>adb('shell','dumpsys','notification').includes('fishing_route'));
 // Give the GPS provider time to register; use synthetic emulator fixes only.
 await sleep(2500);
 adb('emu','geo','fix','-77.0000','39.0000');
 await sleep(6500);
 adb('emu','geo','fix','-77.0001','39.0001');
 // Lock/sleep the display with the location foreground service running.
 adb('shell','input','keyevent','KEYCODE_SLEEP');
 await sleep(6500);
 adb('emu','geo','fix','-77.0002','39.0002');
 await sleep(6500);
 adb('shell','input','keyevent','KEYCODE_WAKEUP');
 adb('shell','wm','dismiss-keyguard');
 const routeCount=await until('GPS points persisted',()=>evaluate("(async()=>{await window.flushFishingRoute();return new Promise((ok,bad)=>{const r=indexedDB.open('district-flatwater-catches-v1');r.onsuccess=()=>{const d=r.result,q=d.transaction('trips').objectStore('trips').get("+JSON.stringify(trip)+");q.onsuccess=()=>{d.close();ok(q.result?.route?.length>=2?q.result.route.length:0)};q.onerror=bad};r.onerror=bad})})()"));
 assert(routeCount>=2);
 await evaluate("document.querySelector('#route-toggle').click()");
 await until('Route stopped',()=>evaluate("(async()=>!(await window.DistrictFlatwaterNative.routes.readFixes({trip:''})).active)()"));
 await evaluate("document.querySelector('#end-trip').click()");
 await until('Trip ended',()=>evaluate("document.querySelector('#trip-live').hidden"));
 console.log('Native Android boot, registered plugins, location foreground service, synthetic GPS, screen sleep/wake, route storage and stop passed');
}finally{
 ws?.close();
 try{adb('forward','--remove','tcp:9224');}catch{}
 try{adb('shell','am','force-stop',pkg);}catch{}
}
