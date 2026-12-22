import {createServer} from 'node:http';
import {readFile,writeFile,mkdtemp} from 'node:fs/promises';
import {spawn,spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const server=createServer(async(req,res)=>{try{const path=new URL(req.url,'http://localhost').pathname;const ext=path==='/'?'html':path.split('.').pop();res.setHeader('Content-Type',({js:'text/javascript',mjs:'text/javascript',html:'text/html',css:'text/css',svg:'image/svg+xml',png:'image/png'})[ext]||'application/octet-stream');res.end(await readFile('www'+(path==='/'?'/index.html':path)));}catch{res.writeHead(404);res.end();}});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const timer=setTimeout(()=>{console.error('Mobile browser check exceeded 90 seconds');process.exit(1);},90000);timer.unref();
let chrome,ws;
try {
 await new Promise(resolve=>server.listen(8765,'127.0.0.1',resolve));
 const executable=['google-chrome','chromium','chromium-browser'].find(x=>spawnSync('which',[x]).status===0);
 if(!executable)throw Error('Chrome is required for the mobile browser check');
 chrome=spawn(executable,['--headless','--no-process-singleton','--disable-gpu','--disable-background-networking','--disable-extensions','--no-proxy-server','--no-sandbox','--disable-dev-shm-usage','--remote-debugging-port=9222','--user-data-dir='+await mkdtemp(join(tmpdir(),'df-test-')),'about:blank'],{stdio:['ignore','ignore','pipe']});
 let chromeErrors='';chrome.stderr.on('data',chunk=>{chromeErrors+=chunk.toString();});
 let targets;for(let i=0;i<350;i++){try{targets=await (await fetch('http://127.0.0.1:9222/json/list')).json();targets=targets.filter(t=>t.type==='page'&&!t.url.startsWith('chrome-extension:'));if(targets.length)break;}catch{}await sleep(100);}
 if(!targets?.length)throw Error('Chrome did not start: '+chromeErrors.slice(-6000));
 ws=new WebSocket(targets[0].webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 let seq=0;const pending=new Map(),errors=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text+': '+(m.params.exceptionDetails.exception?.description||''));};
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const wait=async(expression)=>{for(let i=0;i<150;i++){if(await evaluate(expression))return;await sleep(100);}throw Error('Timed out: '+expression+'; state='+JSON.stringify(await evaluate('({boot:window.__DF_CATCH_APP_BOOT,url:location.href,ready:document.readyState,title:document.title,text:document.body?.innerText?.slice(-1000)})'))+'; errors='+errors.join('; ')+'; chrome='+chromeErrors.slice(-3000));};
 const click=async selector=>{const p=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing control');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});};
 const fill=async(selector,value)=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await send('Runtime.enable');await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 console.log('Navigation:',await send('Page.navigate',{url:'http://127.0.0.1:8765'}));await wait('window.__DF_CATCH_APP_BOOT?.initialized');await wait("!document.querySelector('#df-launch-splash')");console.log('Packaged app initialized');


 const assert=(v,m)=>{if(!v)throw Error(m);};
 await evaluate(`(async()=>{
  const q=s=>document.querySelector(s);
  q('#tab-more').click();
  q('[data-tab=planner]').click();
  q('#sp-origin').value='39.15,-77.252';
  q('#sp-when').selectedIndex=1;
  q('#sp-source').selectedIndex=2;
  const old=window.fetch;
  const t=Date.parse(new Intl.DateTimeFormat('sv-SE').format(new Date())+'T00:00:00Z')/1000+86400;
  window.fetch=async url=>{
   if(url.includes('osrm')){
    const points=new URL(url).pathname.split('/').pop().split(';');
    const nodes=points.map(()=>({distance:0}));
    const durations=points.map((_,i)=>points.map((_,j)=>i===j?0:i===0?2400+(j-1)*600:3000));
    return Response.json({sources:nodes,destinations:nodes,durations,distances:durations.map(row=>row.map(seconds=>seconds*5))});
   }
   if(url.includes('open-meteo')){
    const forecast={timezone:'UTC',utc_offset_seconds:0,daily:{time:[t],sunrise:[t+25200],sunset:[t+61200]},hourly:{time:Array.from({length:24},(_,i)=>t+i*3600),wind_speed_10m:Array(24).fill(5),pressure_msl:Array(24).fill(1000),temperature_2m:Array(24).fill(67),precipitation_probability:Array(24).fill(1)}};
    const locations=new URL(url).searchParams.get('latitude').split(',');
    return Response.json(locations.length===1?forecast:locations.map(()=>forecast));
   }
   throw Error('Offline fixture');
  };
  try{
   await q('#sp-form').onsubmit({preventDefault(){}});
   const working=window.fetch;
   for(const failed of ['osrm','open-meteo']){
    window.fetch=async url=>{if(url.includes(failed))throw Error('Outage');return working(url);};
    await q('#sp-form').onsubmit({preventDefault(){}});
    const list=q('#sp-results');
    if(!list.textContent.includes('Unverified locations')||!list.textContent.includes('Clopper Lake')||list.querySelector('button'))throw Error('Missing fallback for '+failed);
   }
   window.fetch=working;
   await q('#sp-form').onsubmit({preventDefault(){}});
   if(!q('#sp-results').textContent.includes('90 min fishing'))throw Error(q('#sp-status').textContent);
   q('#sp-results summary').click();
   q('#sp-results button:last-child').click();
   if(!q('#sp-plan').textContent.includes('Clopper Lake'))throw Error('Planner save failed');
   q('#tab-plan').click();
   if(!q('#plan-itinerary').textContent.includes('Clopper Lake'))throw Error('Missing outing on Plan');
   q('#plan-saved').open=true;q('#plan-open').click();
   q('#sp-plan button').click();
   if(q('#plan-itinerary').textContent.includes('Clopper Lake'))throw Error('Stale itinerary');
   q('#sp-budget').value='480';q('#tab-plan').click();q('#plan-quick').click();
   if(q('#screen-planner').hidden||q('#sp-when').selectedIndex!==0||q('#sp-budget').value!=='180'||q('#sp-results').childElementCount)throw Error('Quick outing preset');
  }finally{window.fetch=old}
 })()`);

 await evaluate(`new Promise(resolve=>{const r=indexedDB.open('district-flatwater-catches-v1');r.onsuccess=()=>{const d=r.result,t=d.transaction('spots','readwrite');for(const [id,status,latitude,targetSpecies] of [['green','fished',39,'trout'],['yellow','want',40,'bass'],['mixed','want',39.4,'both'],['legacy','fished',39.6]])t.objectStore('spots').put({id,status,latitude,targetSpecies,longitude:-77,name:id,waterbody:'Lake',access:'',launch:''});t.oncomplete=()=>{d.close();resolve()}}})`);
 await send('Browser.setPermission',{permission:{name:'geolocation'},setting:'denied',origin:'http://127.0.0.1:8765'});
 await evaluate("document.querySelector('#tab-more').click();document.querySelector('[data-tab=explorer]').click();document.querySelector('#ex-gps').click()");
 await wait("document.querySelector('#ex-state').textContent.includes('GPS unavailable')");
 // Cold start from Explorer before the main map has loaded Leaflet.
 await evaluate(`(async()=>{
  document.querySelector('#tab-more').click();
  document.querySelector('[data-tab="explorer"]').click();
  const old=window.fetch;
  window.fetch=async()=>{throw Error('Offline fixture')};
  try{
   document.querySelector('#ex-origin').value='39.15,-77.252';
   await document.querySelector('#ex-form').onsubmit({preventDefault(){}});
  }finally{window.fetch=old}
  window.savedBridge=window.DistrictFlatwaterNative;
  if(!window.DistrictFlatwaterNative)window.DistrictFlatwaterNative={};
 })()`);
 for(let i=0;i<3;i++){
  await evaluate("document.querySelector('#ex-view').click()");
  await wait("document.querySelectorAll('#ex-map .leaflet-map-pane').length===1 && document.querySelector('#ex-map path') && document.querySelector('#ex-map').clientWidth>0");
  await evaluate("document.querySelector('#ex-show').click()");
  assert(await evaluate("!document.querySelector('#ex-map .leaflet-map-pane')"),'List releases the map');
 }
 await evaluate("window.DistrictFlatwaterNative=window.savedBridge");
 await click('#tab-map');await click('#df-mode-spots');
 await wait("document.querySelectorAll('.df-map-pin').length===4");
 assert(await evaluate("Array.from(document.querySelectorAll('.df-map-pin'),pin=>pin.textContent).sort().join(',')==='B,T,T+B,★'"),'Target symbols and legacy fallback');
 await evaluate(`window.checkMapIcons=selector=>{
   const icons=[...document.querySelectorAll(selector)];
   if(!icons.length)throw Error('Missing icons '+selector);
   for(const icon of icons){
    const face=icon.querySelector('.df-pin-face'),glyph=face.querySelector('.df-glyph');
    const r=face.getBoundingClientRect(),g=glyph.getBoundingClientRect();
    const dx=g.left+g.width/2-r.left-r.width/2,dy=g.top+g.height/2-r.top-r.height/2;
    if(Math.abs(dx)>1||Math.abs(dy)>1||r.width!==r.height||r.width<40||
       parseFloat(icon.style.marginLeft)!==-r.width/2||parseFloat(icon.style.marginTop)!==-r.height/2||
       g.width>r.width-4||g.height>r.height-4)throw Error('Marker geometry '+face.textContent+' '+dx+','+dy);
   }
  }`);
 await sleep(350);
 await evaluate("window.checkMapIcons('#df-map .df-location-icon')");
 await sleep(400);
 assert(await evaluate("document.querySelector('#df-map').clientHeight>innerHeight*.70"),'Map fills available viewport');
 await evaluate(`(async()=>{
  const prev=window.dfMapPosition;
  try{
   window.dfMapPosition=async()=>{throw Error('Denied')};
   await document.querySelector('#df-center').onclick();
   if(!document.querySelector('.map-note').textContent.includes('GPS unavailable'))throw Error('Missing GPS feedback');
   window.dfMapPosition=async()=>({coords:{latitude:39.4,longitude:-77}});
   await document.querySelector('#df-center').onclick();
   if(!document.querySelector('.map-note').textContent.includes('Phone position'))throw Error('GPS centering failed');
  }finally{window.dfMapPosition=prev;}
 })()`);
 await click('#df-show-key');await wait("!document.querySelector('#df-map-sheet').hidden");
 await click('#df-dismiss');
 await click('#df-browse');
 await click('#df-map-list button');
 await wait("!!document.querySelector('.map-location a[href*=destination]')");
 await click('#df-dismiss');
 await click('#df-show-layers');
 await wait("document.querySelector('#df-layers').open");
 await click('#df-dismiss');
 await writeFile('presentation-map-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 await evaluate(`(async()=>{
   const q=s=>document.querySelector(s);
   for(let i=0;i<11;i++)q('#df-map .leaflet-control-zoom-out').click();
   if(!q('.df-cluster'))throw Error('Zoomed-out pins did not group');
   window.checkMapIcons('#df-map .df-cluster');
   q('.df-cluster').click();
   for(let i=0;i<7;i++)q('#df-map .leaflet-control-zoom-in').click();
   if(document.querySelectorAll('.df-map-pin').length!==4)throw Error('Pins not restored on zoom');
 })()`);
 await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});
 await wait("document.documentElement.dataset.theme==='dark'");
 await writeFile('presentation-night-map.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 // Exercise the actual Leaflet layer controls without contacting third parties.
 await evaluate(`(async()=>{
  const q=s=>document.querySelector(s),old=window.fetch;
  q('#df-layers').open=true;
  for(let i=0;i<4;i++){
   q('#df-map .leaflet-control-zoom-in').click();
   await new Promise(r=>setTimeout(r,280));
  }
  const count=()=>document.querySelectorAll('#df-map .df-overlay').length;
  try{
   window.fetch=async url=>{
    if(!String(url).includes('open-meteo'))throw Error('Offline provider');
    return Response.json({current:{wind_speed_10m:5,wind_direction_10m:90,time:Date.now()/1000}});
   };
   q('#layer-access').click();q('#layer-wind').click();
   await q('#df-layer-update').onclick();
   if(count()!==1||!q('#df-layers').textContent.includes('OpenStreetMap unavailable'))throw Error(q('#df-layers').textContent);
   const canvas=q('#df-map');
   window.checkMapIcons('#df-map .df-overlay');
   const icon=q('#df-map .df-overlay');
   q('#df-layer-list button').click();
   if(!icon.isConnected||!canvas.contains(icon))throw Error('Popup removed its own layer');
   if(!q('#df-map .leaflet-popup-content').textContent.includes('5 mph'))throw Error('Wind popup missing');
   q('#layer-wind').click();q('#layer-access').click();
   if(count())throw Error('Layer markers leaked');
  }finally{window.fetch=old;q('#df-layers').open=false}
 })()`);
 assert(await evaluate("getComputedStyle(document.querySelector('.df-pin-fished')).backgroundColor==='rgb(21, 128, 61)'"),'Fished is green');
 assert(await evaluate("getComputedStyle(document.querySelector('.df-pin-want')).backgroundColor==='rgb(250, 204, 21)'"),'Want is yellow');
 assert(await evaluate("document.querySelector('#df-map-filters').hidden"),'Catch filters hidden');
 assert(await evaluate("document.documentElement.scrollWidth<=390"),'No mobile horizontal overflow');
 await click('#df-mode-catches');await wait("document.querySelectorAll('.df-map-pin').length===0");
 await click('#df-mode-spots');await wait("document.querySelectorAll('.df-map-pin').length===4");
 for(let i=0;i<3;i++){
  await click('#tab-more');
  await wait("!document.querySelector('#df-map .leaflet-map-pane')");
  await click('#tab-map');
  await wait("document.querySelectorAll('#df-map .leaflet-map-pane').length===1 && document.querySelectorAll('.df-map-pin').length===4");
 }
 assert(!errors.length,errors.join('; '));console.log('Mobile map toggle, real Leaflet pins, green/yellow computed colors, empty catch map and layout passed');
}finally{clearTimeout(timer);ws?.close();chrome?.kill();server.close();}
