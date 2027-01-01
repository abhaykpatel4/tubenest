// Drives the page on the TV while an inspectable build runs (see dev.sh). Needs Node 22 or newer.
//   node cdp.js eval file.js            run a script in the page and print its result
//   node cdp.js shot out.jpg            picture of the page (not of native views or video)
//   node cdp.js keys R,D,500,E out.jpg  press keys: U D L R, E = OK, B = Back; a number waits that many ms
//   node cdp.js boot file.js [seconds]  reload YouTube with a script in front of its own code
const http=require('http');const fs=require('fs');
const get=()=>new Promise((r,j)=>http.get('http://127.0.0.1:9229/json',x=>{let d='';x.on('data',c=>d+=c);x.on('end',()=>r(JSON.parse(d)))}).on('error',j));
const WS=globalThis.WebSocket||require('ws');
setTimeout(()=>{console.log('TIMEOUT');process.exit(1)},40000);
(async()=>{const p=(await get()).find(t=>t.type==='page');const w=new WS(p.webSocketDebuggerUrl);let id=0;const cb={};
w.onmessage=m=>{const d=JSON.parse(m.data);if(cb[d.id]){cb[d.id](d);delete cb[d.id]}};
await new Promise((r,j)=>{w.onopen=r;w.onerror=e=>j(new Error('ws '+e.message))});
const send=(method,params={})=>new Promise(r=>{cb[++id]=r;w.send(JSON.stringify({id,method,params}))});
const [,,c,a,b]=process.argv;
if(c==='eval'){const r=await send('Runtime.evaluate',{expression:fs.readFileSync(a,'utf8'),awaitPromise:true,returnByValue:true});const v=r.result.result;console.log(r.result.exceptionDetails?JSON.stringify(r.result.exceptionDetails.exception):typeof v.value==='string'?v.value:JSON.stringify(v.value,null,1))}
if(c==='shot'){const r=await send('Page.captureScreenshot',{format:'jpeg',quality:88});if(r.result)fs.writeFileSync(a,Buffer.from(r.result.data,'base64'));else console.log(JSON.stringify(r))}
if(c==='boot'){await send('Page.enable');await send('Page.addScriptToEvaluateOnNewDocument',{source:fs.readFileSync(a,'utf8')});await send('Runtime.evaluate',{expression:'location.hash="#/"'});await new Promise(r=>setTimeout(r,800));await send('Page.reload');await new Promise(r=>setTimeout(r,(+b||12)*1000));const r=await send('Runtime.evaluate',{expression:'location.href'});console.log(r.result.result.value)}
if(c==='keys'){const K={U:['ArrowUp',38],D:['ArrowDown',40],L:['ArrowLeft',37],R:['ArrowRight',39],E:['Enter',13],B:['Escape',27]};
for(const k of a.split(',')){if(/^\d+$/.test(k)){await new Promise(r=>setTimeout(r,+k));continue}const [key,kc]=K[k];await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key,code:key,windowsVirtualKeyCode:kc});await send('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:kc});await new Promise(r=>setTimeout(r,350))}
if(b){const r=await send('Page.captureScreenshot',{format:'jpeg',quality:88});fs.writeFileSync(b,Buffer.from(r.result.data,'base64'))}}
process.exit(0)})().catch(e=>{console.log(String(e));process.exit(1)});
