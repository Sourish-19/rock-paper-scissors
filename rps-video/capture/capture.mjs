// Records gameplay clips of the Rock Paper Scissors web build (dev server) with Chrome's screencast, for the video.
// Each clip is written as JPEG frames + an ffmpeg concat list with real frame durations, plus an events.json with
// the times (seconds from the clip's first frame) of taps and screen changes, used to place sound effects.
// Usage: node capture.mjs <outDir>   (needs Chrome with --remote-debugging-port=9223 and the dev server on :8081)
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT = process.argv[2];
const ONLY = process.argv[3] ? process.argv[3].split(',') : null;
const want = name => !ONLY || ONLY.includes(name);
const BASE = 'http://localhost:8081';
const t = await (await fetch('http://localhost:9223/json')).json();
const ws = new WebSocket(t.find(x => x.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));
let n = 0; const P = new Map(); let frameSink = null;
ws.addEventListener('message', e => {
  const d = JSON.parse(e.data);
  if (d.id) { const p = P.get(d.id); if (!p) return; P.delete(d.id); d.error ? p.reject(new Error(JSON.stringify(d.error))) : p.resolve(d.result); return; }   // frame acks have no waiter
  if (d.method === 'Page.screencastFrame') {
    ws.send(JSON.stringify({ id: ++n, method: 'Page.screencastFrameAck', params: { sessionId: d.params.sessionId } }));
    frameSink?.(d.params);
  }
});
const send = (m, p = {}) => new Promise((res, rej) => { const id = ++n; P.set(id, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id, method: m, params: p })); });
const wait = ms => new Promise(r => setTimeout(r, ms));
const ev = async x => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300)); return r.result.value; };
const store = `Array.from(__r.getModules().values()).find(m=>m.verboseName==='src/store/gameStore.ts').publicModule.exports.useGameStore`;
const visible = label => `[...document.querySelectorAll('[aria-label=${JSON.stringify(label)}]')].find(e=>e.getBoundingClientRect().width>0&&e.getAttribute('aria-disabled')!=='true')`;
const tap = async label => { for (let i = 0; i < 120; i++) { if (await ev(`(()=>{const e=${visible(label)};if(!e)return false;e.click();return true;})()`).catch(() => false)) return; await wait(50); } throw new Error('no ' + label); };
const go = async (route, readyLabel) => {
  await send('Page.navigate', { url: BASE + route });
  if (readyLabel) for (let i = 0; i < 120 && !(await ev(`!!document.querySelector('[aria-label=${JSON.stringify(readyLabel)}]')`).catch(() => false)); i++) await wait(500);
  else await wait(6000);
  await wait(2500);
};
// The player shown in the video.
const PLAYER = `{userSession:{uid:'video'},userProfile:{username:'SOURIS',crowns:0,gender:'male'}}`;

async function record(name, act) {
  const frames = [], events = [];
  let t0 = null;
  frameSink = f => { const ts = f.metadata.timestamp; if (t0 === null) t0 = ts; frames.push({ data: f.data, ts }); };
  await send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
  await wait(300);
  const mark = label => events.push({ label, t: t0 === null ? 0 : (Date.now() / 1000 - t0) });
  await act(mark);
  await send('Page.stopScreencast');
  frameSink = null;
  const dir = path.join(OUT, name);
  await fs.rm(dir, { recursive: true, force: true }); await fs.mkdir(dir, { recursive: true });
  const lines = [];
  for (let i = 0; i < frames.length; i++) {
    const file = `f${String(i).padStart(5, '0')}.jpg`;
    await fs.writeFile(path.join(dir, file), Buffer.from(frames[i].data, 'base64'));
    const dur = i + 1 < frames.length ? frames[i + 1].ts - frames[i].ts : 0.5;
    lines.push(`file '${file}'`, `duration ${Math.max(0.001, dur).toFixed(4)}`);
  }
  lines.push(`file 'f${String(frames.length - 1).padStart(5, '0')}.jpg'`);
  await fs.writeFile(path.join(dir, 'frames.txt'), lines.join('\n'));
  const total = frames.length ? frames[frames.length - 1].ts - frames[0].ts + 0.5 : 0;
  await fs.writeFile(path.join(dir, 'events.json'), JSON.stringify({ duration: total, events }, null, 1));
  console.log(`${name}: ${frames.length} frames, ${total.toFixed(1)}s, events ${events.map(e => `${e.label}@${e.t.toFixed(2)}`).join(' ')}`);
}

await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 2, mobile: false });

if (want('onboarding')) {
// 1. Onboarding: the three slides.
await go('/onboarding', 'Next slide');
await record('onboarding', async mark => { await wait(3200); mark('next'); await tap('Next slide'); await wait(3000); mark('next'); await tap('Next slide'); await wait(3200); });

}
if (want('home')) {
// 2. Home: floating island, clouds, the player's name and streak.
await go('/home', 'Settings');
await ev(`${store}.setState({...${PLAYER},winStreak:7})`);
await wait(800);
await record('home', async () => { await wait(5000); });

}
if (want('match')) {
// 3. A solo best of 3, scripted to a 2-1 win: rock beats scissors, scissors loses to rock, paper beats rock.
await go('/game', 'Choose rock');
await ev(`(()=>{const s=${store};s.setState({...${PLAYER},winStreak:7,matchInProgress:null});
  const orig=s.getState().makeChoice;const picks=[0.9,0.1,0.1];let i=0;
  s.setState({makeChoice:c=>{const r=Math.random;const v=picks[Math.min(i++,picks.length-1)];Math.random=()=>v;try{orig(c)}finally{Math.random=r}}});return true;})()`);
await wait(500);
await record('match', async mark => {
  await wait(1200);
  for (const move of ['rock', 'scissors', 'paper']) {
    mark('tap:' + move); await tap('Choose ' + move);
    // count 1-2-3 (600 ms each), SHOOT (900 ms) = reveal at +2.7 s; feedback at +3.35 s; next pick at +4.85 s
    await wait(4950);
  }
  for (let i = 0; i < 40 && (await ev('location.pathname')) === '/game'; i++) await wait(100);
  mark('victory');
  await wait(6500);
});

}
if (want('defeat')) {
// 4. Defeat screen.
await go('/game/defeat', 'Share result');
await ev(`(()=>{const s=${store};const st=s.getState();s.setState({...${PLAYER},winStreak:0,matchState:{...st.matchState,userScore:1,computerScore:2}});return true;})()`);
await send('Page.reload'); // replay the balloons' entrance with the name already set
for (let i = 0; i < 120 && !(await ev(`!!document.querySelector('[aria-label="Share result"]')`).catch(() => false)); i++) await wait(250);
await ev(`(()=>{const s=${store};const st=s.getState();s.setState({...${PLAYER},winStreak:0,matchState:{...st.matchState,userScore:1,computerScore:2}});return true;})()`);
await wait(2000); await ev(`${store}.setState({winStreak:0})`); await wait(300);
await record('defeat', async mark => { mark('defeat'); await wait(4500); });

}
if (want('online')) {
// 5. An online duel result: SOURIS beat NOVA 3-1 (the screen's room listener is offline here, so its error text is hidden).
await go('/game/online-result', null);
await ev(`(()=>{const s=${store};const st=s.getState();
  s.setState({...${PLAYER},winStreak:8,matchState:{...st.matchState,maxRounds:5,userScore:3,computerScore:1},
    onlineResult:{roomId:'482915',myUid:'video',matchId:0,outcome:'win',
      me:{uid:'video',username:'SOURIS',gender:'male',crowns:8,score:3},opponent:{uid:'nova',username:'NOVA',gender:'female',crowns:5,score:1}}});
  const hide=()=>document.querySelectorAll('div').forEach(d=>{if(d.children.length===0&&/CONNECTION LOST|ROOM CLOSED|TRY AGAIN/.test(d.textContent||''))d.style.visibility='hidden'});
  hide();new MutationObserver(hide).observe(document.body,{subtree:true,childList:true,characterData:true});return true;})()`);
await wait(300);
await record('online', async mark => { mark('online'); await wait(5000); });

}
ws.close();
