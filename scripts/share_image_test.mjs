// Integration checks against a locally running Expo development app and Chrome CDP.
// Result fixtures stay in this browser tab; no Firebase writes or production test hooks.
import fs from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import process from 'node:process';
const BASE = process.env.SHARE_TEST_URL || 'http://localhost:8082';
const OUT = '.ui-reconstruction/sharing-tests';
await fs.mkdir(OUT,{recursive:true});
const pages = await (await fetch(process.env.SHARE_TEST_CDP || 'http://localhost:9224/json')).json();
const page = pages.find(p => p.type==='page' && p.url.startsWith(BASE));
if (!page) throw new Error('Open the test app in a Chrome debugging tab first');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(resolve => ws.addEventListener('open',resolve,{once:true}));
let seq=0;
const calls=new Map();
ws.addEventListener('message',e=>{const d=JSON.parse(e.data); if(!d.id)return;const c=calls.get(d.id);if(!c)return;calls.delete(d.id);clearTimeout(c.timer);if(d.error)c.reject(d.error);else c.resolve(d.result);});
ws.addEventListener('message',e=>{const d=JSON.parse(e.data);if(d.method?.includes('download'))console.log(d.method,JSON.stringify(d.params).slice(0,400));});
const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{calls.delete(id);reject(new Error('CDP timeout: '+method));},60000);calls.set(id,{resolve,reject:error=>reject(new Error(method+': '+JSON.stringify(error))),timer});ws.send(JSON.stringify({id,method,params}));});
const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
await call('Runtime.enable');await call('Page.enable');
if(!['eval','inspect'].includes(process.argv[2]))await call('Emulation.setDeviceMetricsOverride',{width:393,height:852,deviceScaleFactor:1,mobile:false});
const mode=process.argv[2] || 'inspect';
if(mode==='desktop') {
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:2,mobile:false});
  await call('Page.navigate',{url:BASE+'/game/victory'});await wait(4500);
  const uri=await evaluate(`Array.from(__r.getModules().values()).find(m=>m.verboseName==='src/ui/capture.ts').publicModule.exports.captureScreen({current:document.querySelector('[data-testid="game-canvas-frame"]')})`);
  await fs.writeFile(OUT+'/desktop-fresh.png',Buffer.from(uri.split(',')[1],'base64'));
}
else if(mode==='suite') {
  const assert=(condition,message)=>{if(!condition)throw new Error(message);};
  const results=[];
  await call('Page.navigate',{url:BASE+'/game/victory'});
  for(let i=0;i<200;i++){try{if(await evaluate(`typeof __r==='function' && !!document.querySelector('[aria-label="Share result"]')`))break;}catch{}await wait(100);}
  const get=(name)=>`Array.from(__r.getModules().values()).find(m=>m.verboseName===${JSON.stringify(name)}).publicModule.exports`;
  await evaluate(`window.testStore=${get('src/store/gameStore.ts')}.useGameStore;window.testRouter=${get('node_modules/expo-router/build/exports.js')}.router;`);
  const until=async expression=>{for(let i=0;i<150;i++){if(await evaluate(expression))return;await wait(100);}throw new Error('Timed out: '+expression);};
  const click=label=>evaluate(`Array.from(document.querySelectorAll('[aria-label=${JSON.stringify(label)}]')).filter(e=>e.getBoundingClientRect().width>0 && getComputedStyle(e).visibility!=='hidden').at(-1).click()`);
  const screenshot=async name=>{const shot=await call('Page.captureScreenshot',{format:'png'});await fs.writeFile(OUT+'/'+name+'.png',Buffer.from(shot.data,'base64'));};
  const downloadPath=process.cwd()+'\\.ui-reconstruction\\sharing-tests\\downloads';
  await fs.mkdir(downloadPath,{recursive:true});
  await call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath});
  await call('Page.setDownloadBehavior',{behavior:'allow',downloadPath});
  for(const online of [false,true])for(const [outcome,route,me,them] of [['win','victory',3,2],['lose','defeat',1,3],['draw','draw',1,1]]) {
    const name=(online?'online-':'solo-')+route;
    await evaluate(`testStore.setState({userProfile:{username:'SHARETEST',crowns:10,gender:'male'},winStreak:2,matchState:{...testStore.getState().matchState,userScore:${me},computerScore:${them}},onlineResult:{roomId:'image-capture-test-no-room',myUid:'visual-a',matchId:0,outcome:'${outcome}',me:{uid:'visual-a',username:'SHARETEST',gender:'male',crowns:10,score:${me}},opponent:{uid:'visual-b',username:'FRIEND',gender:'female',crowns:8,score:${them}}}});testRouter.replace('/game/${online?'online-result':route}')`);
    await until(`location.pathname==='/game/${online?'online-result':route}' && !!document.querySelector('[aria-label="Share result"]')`);
    await wait(online ? 5000 : 900);
    await screenshot(name+'-before');
    await click('Share result');
    await until(`!!document.querySelector('[data-testid="result-share-dialog"]')`);
    assert(!(await evaluate(`document.body.innerText.includes('PREPARING')`)),'Preparation text visible');
    await until(`!!document.querySelector('[data-testid="result-image-preview"] img')`);
    await wait(350);
    const capture=await evaluate(`({uri:testStore.getState().shareImage,details:testStore.getState().shareDetails,buttons:document.querySelector('[data-testid="result-image-preview"]').querySelectorAll('[role="button"]').length})`);
    assert(capture.uri.startsWith('data:image/png;base64,'),'Missing PNG: '+name);
    const png=Buffer.from(capture.uri.split(',')[1],'base64');
    assert(png.subarray(0,8).toString('hex')==='89504e470d0a1a0a','Invalid PNG signature');
    assert(png.readUInt32BE(16)===393 && png.readUInt32BE(20)===852,'Wrong canvas bounds');
    assert(capture.buttons===0,'Interactive preview');
    await fs.writeFile(OUT+'/'+name+'.png',png);
    await screenshot(name+'-preview');
    await wait(500);
    assert(await evaluate(`testStore.getState().shareImage===document.querySelector('[data-testid="result-image-preview"] img').src`),'Preview image changed');
    assert(await evaluate(`!!document.querySelector('[data-testid="result-share-dialog"]') && !document.querySelector('[aria-label="Save result image"]')`),'Reference dialog did not open automatically');
    await until(`document.querySelector('[aria-label="Download result image"]').getAttribute('aria-disabled')!=='true'`);
    await fs.rm(OUT+'/downloads/'+capture.details.filename,{force:true});
    await click('Download result image');
    let downloaded;
    for(let i=0;i<50;i++){try{downloaded=await fs.readFile(OUT+'/downloads/'+capture.details.filename);if(downloaded.subarray(0,8).toString('hex')==='89504e470d0a1a0a')break;}catch{}await wait(100);}
    assert(downloaded,'Browser did not write the download');
    assert(!downloaded.equals(png),'Download is missing the phone/hand composition');
    assert(downloaded.readUInt32BE(16)===393 && downloaded.readUInt32BE(20)===852,'Framed PNG bounds');
    await fs.writeFile(OUT+'/'+name+'-framed.png',downloaded);
    // Contract test: inspect the real File passed to Web Share, without sending to a person/app.
    await evaluate(`Object.defineProperty(navigator,'canShare',{configurable:true,value:d=>!!d.files?.length});Object.defineProperty(navigator,'share',{configurable:true,value:async d=>{window.sharedFile={name:d.files[0].name,type:d.files[0].type,size:d.files[0].size,header:Array.from(new Uint8Array(await d.files[0].slice(0,8).arrayBuffer()))};}})`);
    await until(`document.querySelector('[aria-label="Share image to More"]').getAttribute('aria-disabled')!=='true'`);
    await evaluate('window.sharedFile=null');
    await click('Share image to More');
    await until('!!window.sharedFile');
    const shared=await evaluate('window.sharedFile');
    assert(shared.type==='image/png' && shared.size===downloaded.length && shared.name===capture.details.filename,'Share did not receive PNG File');
    if(online && outcome==='win')await wait(4200);
    await click('Back to result');await wait(400);
    assert(await evaluate('testStore.getState().shareImage===null'),'Temporary image was not cleared');
    if(online && outcome==='win')assert(await evaluate(`Array.from(document.querySelectorAll('[aria-label="Share result"]')).some(e=>e.getBoundingClientRect().width>0 && getComputedStyle(e).visibility!=='hidden')`),'Online timer advanced while sharing');
    results.push({name,bytes:png.length,filename:capture.details.filename,shared,previewStatic:true,framedDownload:true});
    console.log('PASS',name);
  }
  // Fresh captures and graceful capture failure on the same mounted solo result.
  await evaluate(`testRouter.replace('/game/victory')`);await wait(600);
  await evaluate(`window.captureModule=${get('src/ui/capture.ts')};window.originalCapture=captureModule.captureScreen;captureModule.captureScreen=async()=>{throw new Error('test capture failure')}`);
  await click('Share result');await wait(150);
  assert(await evaluate(`location.pathname==='/game/victory' && !document.querySelector('[data-testid="result-share-dialog"]')`),'Capture failure left a stale dialog');
  await evaluate('captureModule.captureScreen=originalCapture');
  await click('Share result');await until(`!!document.querySelector('[data-testid="result-image-preview"] img')`);
  const first=await evaluate('testStore.getState().shareImage');
  await click('Back to result');await wait(800);await click('Share result');await until(`!!document.querySelector('[data-testid="result-image-preview"] img')`);
  assert(first!==await evaluate('testStore.getState().shareImage'),'Repeat capture reused old pixels');
  await click('Back to result');await wait(300);await evaluate(`testRouter.push('/share')`);await wait(300);
  assert(await evaluate(`document.body.innerText.includes('OPEN A RESULT AND TAP SHARE') && !document.querySelector('[data-testid="result-image-preview"]')`),'Direct visit shows stale result');
  await fs.writeFile(OUT+'/results.json',JSON.stringify({results,captureFailure:true,repeatedFreshCapture:true,directVisitSafe:true,nativeDeviceTested:false},null,2));
  console.log('PASS failure, retry, repeated capture, direct visit');
}
else if(mode==='extras') {
  const assert=(ok,message)=>{if(!ok)throw new Error(message);};
  const until=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await wait(100);}throw new Error('Timeout '+expression);};
  const click=label=>evaluate(`Array.from(document.querySelectorAll('[aria-label=${JSON.stringify(label)}]')).filter(e=>e.getBoundingClientRect().width>0 && getComputedStyle(e).visibility!=='hidden').at(-1).click()`);
  await evaluate(`window.testStore=Array.from(__r.getModules().values()).find(m=>m.verboseName==='src/store/gameStore.ts').publicModule.exports.useGameStore;window.testRouter=Array.from(__r.getModules().values()).find(m=>m.verboseName==='node_modules/expo-router/build/exports.js').publicModule.exports.router;testRouter.replace('/game/victory')`);
  await wait(800);await click('Share result');await until(`!!document.querySelector('[data-testid="result-image-preview"] img')`);
  await until(`document.querySelector('[aria-label="Share image to More"]').getAttribute('aria-disabled')!=='true'`);
  await evaluate(`Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});Object.defineProperty(navigator,'share',{configurable:true,value:async()=>{throw new DOMException('Canceled','AbortError')}})`);
  await click('Share image to More');
  assert(!(await evaluate(`document.body.innerText.includes('COULD NOT SEND')`)),'Cancellation treated as failure');
  await evaluate(`Object.defineProperty(navigator,'share',{configurable:true,value:async()=>{throw new Error('Unavailable')}})`);
  await click('Share image to More');
  await wait(150);assert(!(await evaluate(`document.body.innerText.includes('Unavailable')`)),'Operational error leaked into dialog');
  await click('Share image to WhatsApp');
  await wait(150);assert(!(await evaluate(`document.body.innerText.includes('ATTACH IT')`)),'App status leaked into dialog');
  await evaluate(`Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>false});window.originalLinkClick=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){window.fallbackDownload={name:this.download,url:this.href};}`);
  await click('Share image to More');
  const fallback=await evaluate(`({download:window.fallbackDownload,note:!document.body.innerText.includes('ATTACH IT IN YOUR APP')})`);
  assert(fallback.download.name.endsWith('.png') && fallback.download.url.startsWith('blob:') && fallback.note,'No explicit PNG download fallback');
  await evaluate('HTMLAnchorElement.prototype.click=originalLinkClick');
  await click('Back to result');await wait(300);
  // Exercise the unchanged text-mode sheet with a room invitation, outside Firebase.
  await evaluate(`window.ReactTest=Array.from(__r.getModules().values()).find(m=>m.verboseName==='node_modules/react/index.js').publicModule.exports;window.ReactDOMTest=Array.from(__r.getModules().values()).find(m=>m.verboseName==='node_modules/react-dom/client.js').publicModule.exports;window.ShareSheetTest=Array.from(__r.getModules().values()).find(m=>m.verboseName==='src/ui/ShareSheet.tsx').publicModule.exports.ShareSheet;window.sheetHost=document.createElement('div');sheetHost.style.cssText='position:fixed;inset:0;z-index:99999';document.body.appendChild(sheetHost);window.sheetRoot=ReactDOMTest.createRoot(sheetHost);sheetRoot.render(ReactTest.createElement(ShareSheetTest,{message:'Join my Rock Paper Scissors duel! Room code: 123456',onClose:()=>{}}));Object.defineProperty(navigator,'share',{configurable:true,value:async d=>{window.invitePayload=d}});`);
  await wait(400);await click('Share to MORE');
  const invite=await evaluate('window.invitePayload');
  assert(invite.text.includes('123456') && !invite.files,'Room invite was forced into image sharing');
  await evaluate('sheetRoot.unmount();sheetHost.remove()');
  // Desktop capture excludes the blue letterbox; use native device pixel resolution.
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:2,mobile:false});await wait(400);
  await click('Share result');await until(`!!document.querySelector('[data-testid="result-image-preview"] img')`);
  const uri=await evaluate('testStore.getState().shareImage');
  const png=Buffer.from(uri.split(',')[1],'base64');
  assert(png.readUInt32BE(16)<1280*2 && Math.abs(png.readUInt32BE(16)/png.readUInt32BE(20)-393/852)<0.002,'Desktop letterbox captured');
  await fs.writeFile(OUT+'/desktop-dpr2.png',png);
  await until(`document.querySelector('[aria-label="Share image to More"]').getAttribute('aria-disabled')!=='true'`);
  await evaluate(`Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});Object.defineProperty(navigator,'share',{configurable:true,value:async d=>{window.desktopFramedFile=d.files[0]}})`);
  await click('Share image to More');await until('!!window.desktopFramedFile');
  const framedUri=await evaluate(`new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(desktopFramedFile)})`);
  const framedPNG=Buffer.from(framedUri.split(',')[1],'base64');
  assert(Math.abs(framedPNG.readUInt32BE(16)/framedPNG.readUInt32BE(20)-393/852)<0.002,'Desktop framed capture distorted');
  await fs.writeFile(OUT+'/desktop-framed.png',framedPNG);

  await fs.writeFile(OUT+'/extra-results.json',JSON.stringify({shareCancellation:true,shareFailureFeedback:true,pngFallback:true,roomTextInvite:invite,desktopPNG:[png.readUInt32BE(16),png.readUInt32BE(20)]},null,2));
  console.log('PASS cancel, unavailable, explicit PNG fallback, text-only room invite, desktop crop at DPR 2');
}
else if(mode==='latency') {
  const assert=(ok,message)=>{if(!ok)throw new Error(message);};
  const until=async expression=>{for(let i=0;i<150;i++){if(await evaluate(expression))return;await wait(100);}throw new Error('Timeout '+expression);};
  await call('Page.navigate',{url:BASE+'/game/victory'});
  await until(`typeof __r==='function' && !!document.querySelector('[aria-label="Share result"]')`);
  await evaluate(`window.testStore=Array.from(__r.getModules().values()).find(m=>m.verboseName==='src/store/gameStore.ts').publicModule.exports.useGameStore;window.testRouter=Array.from(__r.getModules().values()).find(m=>m.verboseName==='node_modules/expo-router/build/exports.js').publicModule.exports.router`);
  await wait(500);
  await evaluate(`window.captureModule=Array.from(__r.getModules().values()).find(m=>m.verboseName==='src/ui/capture.ts').publicModule.exports;window.originalCapture=captureModule.captureScreen;captureModule.captureScreen=(...args)=>new Promise((resolve,reject)=>{window.releaseDelayedCapture=()=>originalCapture(...args).then(resolve,reject)});`);
  const elapsed=await evaluate(`new Promise((resolve,reject)=>{const start=performance.now();const observer=new MutationObserver(()=>{const dialog=document.querySelector('[data-testid="result-share-dialog"]');if(dialog){window.firstShareDialog=dialog;observer.disconnect();resolve(performance.now()-start);}});observer.observe(document.body,{childList:true,subtree:true});document.querySelector('[aria-label="Share result"]').click();setTimeout(()=>{observer.disconnect();reject(new Error('Dialog blocked on capture'));},500);})`);
  assert(elapsed<500,'Dialog waited for PNG');
  await until('!!window.releaseDelayedCapture');
  assert(!(await evaluate(`document.body.innerText.includes('PREPARING')`)),'Preparation status leaked');
  await evaluate('captureModule.captureScreen=originalCapture;releaseDelayedCapture()');
  await until(`document.querySelector('[aria-label="Download result image"]').getAttribute('aria-disabled')!=='true'`);
  assert(await evaluate(`firstShareDialog===document.querySelector('[data-testid="result-share-dialog"]')`),'Dialog remounted after capture');
  await evaluate(`document.querySelector('[aria-label="Back to result"]').click()`);await wait(250);
  await evaluate(`window.releaseDelayedCapture=null;captureModule.captureScreen=(...args)=>new Promise((resolve,reject)=>{window.releaseDelayedCapture=()=>originalCapture(...args).then(resolve,reject)});document.querySelector('[aria-label="Share result"]').click()`);
  await until('!!window.releaseDelayedCapture');
  await evaluate(`document.querySelector('[aria-label="Back to result"]').click()`);await wait(250);
  await evaluate('captureModule.captureScreen=originalCapture;releaseDelayedCapture()');await wait(800);
  assert(await evaluate(`testStore.getState().shareImage===null && !document.querySelector('[data-testid="result-share-dialog"]')`),'Canceled capture reopened dialog');
  await fs.writeFile(OUT+'/latency-results.json',JSON.stringify({dialogMilliseconds:elapsed,dialogBeforePNG:true,noPreparationText:true,sameDialogAfterCapture:true,canceledCaptureDiscarded:true},null,2));
  console.log('PASS immediate dialog '+elapsed.toFixed(1)+'ms, hidden processing, stable dialog and canceled capture cleanup');
}
else if(mode==='inspect')console.log(await evaluate('({url:location.href,text:document.body.innerText.slice(0,300),modules:typeof __r})'));
else if(mode==='eval')console.log(await evaluate(process.argv[3]));
else if(mode==='capture'){
  await evaluate(`document.querySelector('[aria-label="Share result"]').click()`);
  for(let i=0;i<100;i++){if(await evaluate('!!document.querySelector(\'[data-testid="result-image-preview"] img\')'))break;await wait(200);}
  const uri=await evaluate('document.querySelector(\'[data-testid="result-image-preview"] img\')?.src');
  if(!uri?.startsWith('data:image/png;base64,'))throw new Error('No captured PNG');
  await fs.writeFile(OUT+'/actual-result.png',Buffer.from(uri.split(',')[1],'base64'));
  console.log(await evaluate('({url:location.href,images:[...document.images].filter(i=>i.src.startsWith("data:image/png")).map(i=>[i.naturalWidth,i.naturalHeight]),buttons:[...document.querySelectorAll("[role=button]")].map(e=>e.getAttribute("aria-label"))})'));
}
const shot=await call('Page.captureScreenshot',{format:'png'});
await fs.writeFile(OUT+'/'+mode+'.png',Buffer.from(shot.data,'base64'));
ws.close();
