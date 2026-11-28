// Plays a full solo match in the running Expo web app (port 8081) via Chrome DevTools (port 9222) and checks the scoring rules.
// Usage: node scripts/solo_flow_test.mjs [3|5]
const targets=await (await fetch('http://localhost:9222/json')).json();
const socket=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
await new Promise(r=>socket.addEventListener('open',r,{once:true}));
let n=0;const pending=new Map(),errors=[];
socket.addEventListener('message',e=>{const d=JSON.parse(e.data);if(d.id){const p=pending.get(d.id);pending.delete(d.id);d.error?p.reject(d.error):p.resolve(d.result);}if(d.method==='Runtime.exceptionThrown')errors.push(d.params.exceptionDetails.exception?.description??d.params.exceptionDetails.text);});
const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++n;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const ev=async x=>(await send('Runtime.evaluate',{expression:x,returnByValue:true})).result.value;
await send('Runtime.enable');await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride',{width:393,height:852,deviceScaleFactor:1,mobile:false});
const click=async label=>{for(let i=0;i<40;i++){if(await ev(`(()=>{const e=[...document.querySelectorAll('[role="button"]')].find(e=>e.getAttribute('aria-label')===${JSON.stringify(label)}&&e.getAttribute('aria-disabled')!=='true');if(!e)return false;e.click();return true;})()`))return true;await wait(250);}throw new Error('no button '+label);};
const path=()=>ev('location.pathname');
const waitCanvas=async()=>{for(let i=0;i<120;i++){if(await ev(`!!document.querySelector('[data-testid="game-canvas"]')`))return;await wait(500);}throw new Error('canvas never appeared');};
const rounds=Number(process.argv[2]??3);
await send('Page.navigate',{url:'http://localhost:8081/home'});await waitCanvas();await wait(800);
const before=await ev(`JSON.parse(localStorage.getItem('rps-player-progress-v1')||'null')`);
await click('SOLO CHALLENGE');await wait(600);console.log('mode screen',await path());
await click(`BEST OF ${rounds}`);await wait(800);console.log('game screen',await path());
let played=0;
while((await path())==='/game'&&played<40){await click('Choose rock');played++;for(let i=0;i<30&&(await path())==='/game';i++){if(await ev(`!![...document.querySelectorAll('[role="button"]')].find(e=>e.getAttribute('aria-label')==='Choose rock'&&e.getAttribute('aria-disabled')!=='true')`))break;await wait(250);}}
await wait(1200);
const end=await path();
const text=await ev('document.body.innerText');
const nums=(text.match(/SCORE[\s\S]*?(\d+)\s*:\s*(\d+)/)||[]).slice(1).map(Number);
console.log(JSON.stringify({rounds,played,end,score:nums,text:text.replace(/\s+/g,' ').slice(0,160)}));
const [u,c]=nums;const target=Math.ceil(rounds/2);
const expected=u>c?'/game/victory':u<c?'/game/defeat':'/game/draw';
console.log((end===expected?'PASS':'FAIL')+'  outcome route matches score '+u+':'+c);
console.log((Math.max(u,c)===target&&Math.min(u,c)<target?'PASS':'FAIL')+'  draws replayed: match ends only when someone reaches '+target+' wins (played '+played+' rounds)');
console.log((end!=='/game/draw'?'PASS':'FAIL')+'  a finished match always has a winner');
// Next → post buttons → Rematch → back in a fresh game.
await click('Next');await wait(500);await click('REMATCH');await wait(900);
console.log(((await path())==='/game'?'PASS':'FAIL')+'  rematch reopens a fresh game');
await click('Pause game');await wait(400);await click('QUIT MATCH');await wait(400);await click('YES,EXIT');await wait(900);
console.log(((await path())==='/home'?'PASS':'FAIL')+'  pause → quit returns home');
console.log('runtime errors:',JSON.stringify(errors));
socket.close();
