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
 chrome=spawn(executable,['--headless','--disable-gpu','--disable-background-networking','--disable-extensions','--no-proxy-server','--no-sandbox','--disable-dev-shm-usage','--remote-debugging-port=9222','--user-data-dir='+await mkdtemp(join(tmpdir(),'df-test-')),'about:blank'],{stdio:['ignore','ignore','pipe']});
 let chromeErrors='';chrome.stderr.on('data',chunk=>{chromeErrors+=chunk.toString();});
 let targets;for(let i=0;i<350;i++){try{targets=await (await fetch('http://127.0.0.1:9222/json/list')).json();targets=targets.filter(t=>t.type==='page'&&!t.url.startsWith('chrome-extension:'));if(targets.length)break;}catch{}await sleep(100);}
 if(!targets?.length)throw Error('Chrome did not start: '+chromeErrors.slice(-6000));
 ws=new WebSocket(targets[0].webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 let seq=0;const pending=new Map(),errors=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text+': '+(m.params.exceptionDetails.exception?.description||''));};
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const wait=async(expression)=>{for(let i=0;i<150;i++){if(await evaluate(expression))return;await sleep(100);}throw Error('Timed out: '+expression+'; state='+JSON.stringify(await evaluate('({boot:window.__DF_CATCH_APP_BOOT,url:location.href,ready:document.readyState,title:document.title,text:document.body?.innerText?.slice(-1000)})'))+'; errors='+errors.join('; ')+'; chrome='+chromeErrors.slice(-3000));};
 const click=async selector=>{
  const expression=`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return null;e.scrollIntoView({block:'center',behavior:'instant'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;const hit=document.elementFromPoint(x,y);return hit&&(hit===e||e.contains(hit))?{x,y}:null;})()`;
  let p;for(let i=0;i<50;i++){p=await evaluate(expression);if(p){await sleep(100);const next=await evaluate(expression);if(next&&Math.abs(next.x-p.x)<1&&Math.abs(next.y-p.y)<1){p=next;break;}}p=null;await sleep(100);}
  if(!p)throw Error('Control not stably clickable: '+selector);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});
 };
 const fill=async(selector,value)=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await send('Runtime.enable');await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 console.log('Navigation:',await send('Page.navigate',{url:'http://127.0.0.1:8765'}));await wait('window.__DF_CATCH_APP_BOOT?.initialized');await wait("!document.querySelector('#df-launch-splash')");console.log('Packaged app initialized');
 await wait("!document.querySelector('#screen-home').hidden");
 if(await evaluate("document.querySelector('.df-sticky-brand-shell').getBoundingClientRect().height")>100)throw Error('Shared header too tall');
 await sleep(300);await writeFile('presentation-home-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 await click('#tab-log');
 await wait("!document.querySelector('#screen-log').hidden");
 if(await evaluate("document.querySelector('#location-section').open||document.querySelector('#details-section').open"))throw Error('Optional form details should start collapsed');
 await sleep(300);await wait("window.scrollY===0&&document.querySelector('.df-sticky-brand-shell').getBoundingClientRect().top===0");await writeFile('presentation-log-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 await evaluate(`(async()=>{const c=document.createElement('canvas');c.width=1000;c.height=500;c.getContext('2d').fillRect(0,0,1000,500);const blob=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();dt.items.add(new File([blob],'measurement.png',{type:'image/png'}));const e=document.querySelector('#upload-input');e.files=dt.files;e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await wait("!document.querySelector('#measure-photo').disabled");await click('#measure-photo');await wait("!!document.querySelector('[data-role=overlay]')");await fill('[data-role=dimension]','4');
 await evaluate("document.querySelector('[data-role=overlay]').scrollIntoView({block:'center'})");await sleep(200);
 for(const [x,y] of [[.1,.2],[.3,.2],[.1,.6],[.9,.6]]){const p=await evaluate(`(()=>{const r=document.querySelector('[data-role=overlay]').getBoundingClientRect();return {x:r.x+r.width*${x},y:r.y+r.height*${y}};})()`);await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});console.log('Endpoint',x,y,p,await evaluate("({rect:(()=>{const r=document.querySelector('[data-role=overlay]').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})(),circles:[...document.querySelectorAll('[data-role=overlay] circle')].map(c=>[c.getAttribute('cx'),c.getAttribute('cy')]),status:document.querySelector('[data-role=status]').textContent})"));}
 await wait("document.querySelector('[data-role=status]').textContent.includes('16.0 in')");await click('[data-role=points] button:last-child');await wait("document.querySelector('[data-role=loupe-label]').textContent.includes('Fish tail')");const beforeNudge=await evaluate("document.querySelector('[data-role=overlay] circle:last-child').getAttribute('cx')");await click('[data-dx="1"]');if(await evaluate("document.querySelector('[data-role=overlay] circle:last-child').getAttribute('cx')")===beforeNudge)throw Error('Fine endpoint adjustment did not move');await click('[data-dx="-1"]');await click('[data-role=apply]');await wait("document.querySelector('#length').value==='16'");console.log('Photo reference produced 16-inch estimate');
 await fill('#species','Test bass');await fill('#spot-name','North cove');await evaluate("document.querySelector('#favorite-spot').checked=true");await click('#save-btn');await wait("document.querySelector('.catch-card')?.textContent.includes('~16 in')");
 await send('Page.reload');await sleep(200);await wait('window.__DF_CATCH_APP_BOOT?.initialized');await wait("!document.querySelector('#df-launch-splash')");await click('#tab-more');await click('#more-gallery');await wait("!!document.querySelector('.catch-card')");
 await click('.catch-card .heart');
 await wait("document.querySelector('.heart')?.getAttribute('aria-pressed')==='true'");
 await click('#gallery-chips [data-filter=favorites]');
 await wait("document.querySelector('.catch-card .best')?.textContent.includes('Personal best')");
 await click('.catch-card .zoom');await wait("document.querySelector('#photo-viewer').open");
 await click('#viewer-close');await wait("!document.querySelector('#photo-viewer').open");
 await click('#gallery-chips [data-filter=trout]');await wait("document.querySelector('#gallery-grid').children.length===0");
 await click('#gallery-chips [data-filter=bass]');await wait("document.querySelector('#gallery-grid').children.length===1");
 await click('.catch-card .tile');await evaluate("[...document.querySelectorAll('.detail-actions button')].find(e=>e.textContent==='Edit catch').click()");await wait("document.querySelector('#length').value==='16'");await click('#measure-photo');await wait("document.querySelector('[data-role=status]')?.textContent.includes('16.0 in')");
 if(await evaluate("document.querySelector('[data-role=dimension]').value")!=='4')throw Error('Reference dimension not restored');
 await evaluate("(()=>{const u=document.querySelector('[data-role=unit]');u.value='cm';u.dispatchEvent(new Event('change'));})()");
 await wait("document.querySelector('[data-role=dimension]').value==='10.16'");
 await wait("document.querySelector('[data-role=status]').textContent.includes('40.6 cm')");
 await evaluate("(()=>{const u=document.querySelector('[data-role=unit]');u.value='in';u.dispatchEvent(new Event('change'));})()");
 await wait("document.querySelector('[data-role=status]').textContent.includes('16.0 in')");
 await fill('[data-role=zoom]','200');await click('[data-role=pan]');await writeFile('measure-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));await click('[data-role=cancel]');
 await fill('#length','17');await click('#save-btn');await wait("document.querySelector('.catch-card')?.textContent.includes('17 in')");if(await evaluate("document.querySelector('.catch-card').textContent.includes('~17')"))throw Error('Manual edit retained estimated label');
 for(const [width,height] of [[500,1600],[1600,500]]){
  await click('#tab-more');await click('#more-gallery');await click('#new-from-gallery');
  await evaluate(`(async()=>{const c=document.createElement('canvas');c.width=${width};c.height=${height};c.getContext('2d').fillRect(0,0,c.width,c.height);const blob=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();dt.items.add(new File([blob],'fit-test.png',{type:'image/png'}));const e=document.querySelector('#upload-input');e.files=dt.files;e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await wait("!document.querySelector('#measure-photo').disabled");await click('#measure-photo');await wait("!!document.querySelector('[data-role=overlay]')");
  await click('[data-role=zoom-in]');await wait("document.querySelector('[data-role=zoom]').value==='125'");
  await click('[data-role=zoom-out]');await wait("document.querySelector('[data-role=zoom]').value==='100'");
  await click('[data-role=zoom-out]');await wait("document.querySelector('[data-role=zoom]').value==='75'");
  await click('[data-role=fit]');await wait("document.querySelector('[data-role=zoom-value]').textContent==='100%'");
  await wait("(()=>{const v=document.querySelector('[data-role=viewport]'),s=document.querySelector('[data-role=surface]').getBoundingClientRect();return s.width<=v.clientWidth+1&&s.height<=v.clientHeight+1&&s.width>0&&s.height>0&&v.scrollTop===0&&v.scrollLeft===0;})()");
  if(width<height)await writeFile('measure-fit-portrait.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  console.log('Whole photo fit and button zoom passed:',width,height);await click('[data-role=cancel]');
 }
 await click('#tab-home');await wait("document.querySelector('#home-recent').textContent.includes('North cove')");if(await evaluate("document.querySelector('#save-btn').getClientRects().length"))throw Error('Log actions leaked onto Home');
 await sleep(300);await writeFile('presentation-home-saved-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 await click('#tab-more');await click('[data-tab=analytics]');await wait("!document.querySelector('#screen-analytics').hidden");
 if(await evaluate("document.querySelector('#tab-more').getAttribute('aria-current')")!=='page')throw Error('Analytics should keep More active');
 await click('#tab-more');await click('#more-gallery');await click('.filters summary');await fill('#catch-search','not-a-match');await wait("document.querySelector('#gallery-grid').children.length===0");
 await fill('#catch-search','North cove');await wait("document.querySelector('#gallery-grid').children.length===1");
 await sleep(300);await writeFile('presentation-gallery-mobile.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 if(errors.length)throw Error(errors.join('; '));console.log('Mobile upload, endpoints, save, reload, restored measurement, zoom, pan, cancel and manual override passed');
} finally {clearTimeout(timer);ws?.close();chrome?.kill('SIGKILL');server.closeAllConnections();server.close();}
