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
 await send('Page.addScriptToEvaluateOnNewDocument',{source: '('+function(){
  const original=window.fetch;
  window.testConditionsOffline=false;
  window.testSlowA=false;
  window.fetch=async(url,...args)=>{
   const u=new URL(String(url),location.href);
   if(!['api.open-meteo.com','api.waterdata.usgs.gov','api.tidesandcurrents.noaa.gov'].includes(u.hostname))return original(url,...args);
   if(window.testConditionsOffline)throw Error('Simulated connection loss');
   if(u.hostname==='api.tidesandcurrents.noaa.gov'){
    if(u.searchParams.get('station')!=='8765251')return new Response('{}',{status:503});
    await new Promise(r=>setTimeout(r,300));
    const predictions=[-2,3,10].map((h,i)=>({t:new Date(Date.now()+h*3600000).toISOString().slice(0,16).replace('T',' '),type:i===1?'H':'L',v:i===1?'1.2':'-0.3'}));
    return new Response(JSON.stringify({predictions}));
   }
   if(u.hostname==='api.open-meteo.com'){
    const lat=u.searchParams.get('latitude'),a=lat==='39.00';
    if(a&&window.testSlowA)await new Promise(r=>setTimeout(r,1500));
    const time='2026-12-12T12:00';
    const hours=Array.from({length:12},(_,i)=>'2026-12-12T'+(12+i)+':00');
    const hourly={time:hours,temperature_2m:Array(12).fill(a?45:55),wind_speed_10m:Array(12).fill(5),precipitation_probability:Array(12).fill(10),weather_code:Array(12).fill(1)};
    const daily={time:['2026-12-12'],sunrise:['2026-12-12T07:00'],sunset:['2026-12-12T17:00']};
    return new Response(JSON.stringify({hourly,daily,current:{time,temperature_2m:a?45:55,weather_code:0,wind_speed_10m:a?4:13,pressure_msl:a?1000:1030}}));
   }
   const id=u.searchParams.get('monitoring_location_id'),time=Date.now()-(id==='USGS-01649000'?3*3600000:60000);
   if(id==='USGS-07387040'){
    const features=[['00480','ppt','8.3'],['00065','ft','2.7']].map(([parameter_code,unit_of_measure,value])=>({
     properties:{monitoring_location_id:id,parameter_code,unit_of_measure,time:new Date(time).toISOString(),value}
    }));
    return new Response(JSON.stringify({features}));
   }
   const features=[24,3,0].map(h=>({properties:{monitoring_location_id:id,parameter_code:'00060',unit_of_measure:'ft3/s',
    time:new Date(time-h*3600000).toISOString(),value:String((id==='USGS-01646500'?120:220)-h)}}));
   if(id==='USGS-01647000'&&window.testSlowA)await new Promise(r=>setTimeout(r,1500));
   return new Response(JSON.stringify({features}));
  };
 }.toString()+')()'});
 await send('Page.navigate',{url:'http://127.0.0.1:8765'});
 await wait('window.__DF_CATCH_APP_BOOT?.initialized');
 await wait("!document.querySelector('#df-launch-splash')");
 await evaluate("new Promise((resolve,reject)=>{const r=indexedDB.open('district-flatwater-catches-v1');r.onsuccess=()=>{const d=r.result,t=d.transaction('spots','readwrite');for(const s of [{id:'a',name:'A creek',latitude:39,longitude:-77,gauge:{id:'01646500',role:'proxy',min:100,max:150}},{id:'b',name:'B creek',latitude:40,longitude:-77,gauge:{id:'01648000',role:'proxy',min:200,max:250}},{id:'c',name:'C trail',latitude:null,longitude:null,plan:{latitude:40,longitude:-77}},{id:'d',name:'D no location',latitude:null,longitude:null},{id:'e',name:'E delayed',latitude:39,longitude:-77,gauge:{id:'01647000',role:'proxy',min:100,max:150}},{id:'f',name:'F stale',latitude:40,longitude:-77,gauge:{id:'01649000',role:'proxy',min:100,max:150}},{id:'g',name:'G bay',gauge:{id:'07387040',role:'direct',min:null,max:null}},{id:'h',name:'H bay',tideId:'8761234',gauge:{id:'07387040',role:'direct',min:null,max:null}}])t.objectStore('spots').put({...s,status:'want',targetSpecies:'both'});t.oncomplete=()=>{d.close();resolve()};t.onerror=reject;}})");
 await click('#tab-more');await click('#tab-home');
 const select=async id=>evaluate("(()=>{const e=document.querySelector('#home-water');e.value="+JSON.stringify(id)+";e.dispatchEvent(new Event('change'));})()");
 const metrics=(wind,flow)=>"document.querySelector('#wind-val').textContent==="+JSON.stringify(wind)+"&&document.querySelector('#flow-val').textContent==="+JSON.stringify(flow);
 await wait(metrics('4 mph','120 cfs'));
 await wait("document.querySelectorAll('.hour-cell').length===12&&document.querySelector('.home-dial')&&document.querySelector('#window-pick').textContent.includes('12 PM')");
 await writeFile('presentation-home-forecast.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 await click('#tab-plan');
 await wait("!document.querySelector('#screen-plan').hidden&&document.querySelector('#tab-plan').getAttribute('aria-current')==='page'");
 await wait("document.querySelector('#plan-count').textContent.includes('saved ·')");
 await writeFile('presentation-plan-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 for(const dest of ['explorer','forecast','spots','planner']){
  await click('#screen-plan [data-tab='+dest+']');
  await wait("!document.querySelector('#screen-"+dest+"').hidden&&document.querySelector('#tab-plan').getAttribute('aria-current')==='page'");
  await click('#tab-plan');
 }
 await click('#tab-home');await wait(metrics('4 mph','120 cfs'));
 await wait("document.querySelector('#pressure-val').textContent==='29.53 inHg'");
 await evaluate('window.testSlowA=true');
 await select('e');await select('b');
 await wait(metrics('13 mph','220 cfs'));await sleep(1800);
 if(!await evaluate(metrics('13 mph','220 cfs')))throw Error('Late response overwrote selected spot');
 await select('c');await wait(metrics('13 mph','—'));
 await wait("document.querySelector('#pressure-val').textContent==='30.42 inHg'");
 await select('f');await wait(metrics('13 mph','—'));await wait("document.querySelector('#water-detail').textContent.includes('Stale')");
 await select('g');await wait(metrics('—','8.3 ppt'));
 await select('b');await sleep(500);
 await wait("document.querySelector('#tide-strip').hidden && document.querySelector('#flow-label').textContent==='Flow'");
 await wait(metrics('13 mph','220 cfs'));
 await select('g');await wait("document.querySelector('#tide-strip').innerText.includes('rising')");
 await wait("document.querySelector('#water-detail select').value==='00480' && document.querySelector('#water-detail svg')");
 await wait("document.querySelector('.tide-forecast').innerText.includes('-0.3 ft') && document.querySelector('#water-detail').innerText.includes('2.7 ft')");
 if(await evaluate("document.querySelector('#water-detail').innerText.includes('preferred flow') || document.documentElement.scrollWidth>innerWidth"))throw Error('Coastal panel layout or flow fallback');
 await select('h');await wait(metrics('—','8.3 ppt'));
 await wait("document.querySelector('.tide-forecast').innerText.includes('Retry tides')");
 console.log('Coastal dashboard, late tide response, river switch and NOAA outage passed');
 await select('d');await wait(metrics('—','—'));
 await evaluate("window.testConditionsOffline=true;Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});");
 await select('a');
 await wait("document.querySelector('#home-weather').textContent.includes('Offline')&&document.querySelector('#water-detail').textContent.includes('Offline')");
 await evaluate("window.testConditionsOffline=false;window.testSlowA=false;Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});window.dispatchEvent(new Event('online'));");
 await wait(metrics('4 mph','120 cfs'));
 await wait("document.querySelectorAll('.hour-cell').length===12&&document.querySelector('.home-dial')&&document.querySelector('#window-pick').textContent.includes('12 PM')");
 const scheme=async value=>send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value}]});
 const expectTheme=value=>wait("document.documentElement.dataset.theme==="+JSON.stringify(value));
 const capture=async name=>{
  await sleep(200);
  if(await evaluate("document.documentElement.scrollWidth>innerWidth"))throw Error('Overflow on '+name);
  await writeFile('presentation-night-'+name+'.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 };
 const settings=async()=>{await click('#tab-more');await click('#screen-more [data-tab=settings]');};
 await scheme('dark');await expectTheme('dark');await capture('home');
 await settings();await click('#appearance [value=light]');await expectTheme('light');
 await scheme('light');await scheme('dark');await sleep(100);await expectTheme('light');
 await click('#appearance [value=dark]');await scheme('light');await expectTheme('dark');
 await evaluate('window.scrollTo(0,0)');await capture('settings');
 await send('Page.reload');await wait("window.__DF_CATCH_APP_BOOT?.initialized&&!document.querySelector('#df-launch-splash')");
 await expectTheme('dark');
 await click('#tab-plan');await capture('plan');
 await click('#plan-search');await capture('planner');
 await click('#tab-log');await capture('log');
 await click('#tab-more');await capture('more');
 await click('#more-gallery');await capture('gallery');
 await settings();await click('#appearance [value=system]');await expectTheme('light');
 await scheme('dark');await expectTheme('dark');
 await scheme('light');await expectTheme('light');
 console.log('Theme persistence, OS changes, manual override and mobile layouts passed');
 if(errors.length)throw Error(errors.join('; '));
 console.log('Automatic forecast and flow, pressure, location switch, trailhead, missing location, offline recovery passed');
}finally{clearTimeout(timer);ws?.close();chrome?.kill();server.close();}
