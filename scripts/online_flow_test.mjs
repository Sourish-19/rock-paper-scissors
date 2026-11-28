// Live two-player online-duel test against the running Expo web app (port 8081) via Chrome DevTools (port 9222).
// Usage: node scripts/online_flow_test.mjs <accounts.json>   ({host:{email,password},guest:{email,password}})
// Covers: Bo3 with a drawn round (replayed), result scores, rematch, a rematch request after the requester went
// home (must not start a match), Bo5 with a draw, and quitting mid-match. Prints the room codes it used.
import fs from 'node:fs';

const BASE = 'http://localhost:8081';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const accounts = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
let failures = 0;
const check = (ok, message) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`); if (!ok) failures++; };

async function openTab() {
  const version = await (await fetch('http://localhost:9222/json/version')).json();
  const browser = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise(resolve => browser.addEventListener('open', resolve, { once: true }));
  let id = 0;
  const call = (method, params = {}) => new Promise(resolve => {
    const mine = ++id;
    const onMessage = event => { const data = JSON.parse(event.data); if (data.id === mine) { browser.removeEventListener('message', onMessage); resolve(data.result); } };
    browser.addEventListener('message', onMessage);
    browser.send(JSON.stringify({ id: mine, method, params }));
  });
  // Separate browser contexts so the two players don't share a login.
  const { browserContextId } = await call('Target.createBrowserContext', { disposeOnDetach: false });
  const { targetId } = await call('Target.createTarget', { url: 'about:blank', browserContextId });
  browser.close();
  for (let i = 0; i < 20; i++) {
    const target = (await (await fetch('http://localhost:9222/json')).json()).find(t => t.id === targetId);
    if (target?.webSocketDebuggerUrl) return connect(target);
    await wait(250);
  }
  throw new Error('New tab not found');
}

async function connect(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
  let next = 0;
  const pending = new Map(), errors = [];
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data);
    if (data.id) { const item = pending.get(data.id); pending.delete(data.id); if (data.error) item.reject(data.error); else item.resolve(data.result); }
    if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description ?? data.params.exceptionDetails.text);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const tab = {
    errors, evaluate,
    async goto(path) {
      await send('Page.navigate', { url: BASE + path });
      for (let i = 0; i < 120; i++) { await wait(400); if (await evaluate('!!document.querySelector(\'[data-testid="game-canvas"]\') && document.fonts.status === "loaded"')) break; }
    },
    buttons: () => evaluate('Array.from(document.querySelectorAll(\'[role="button"]\')).map(e => e.getAttribute("aria-label"))'),
    enabled: label => evaluate(`Array.from(document.querySelectorAll('[role="button"]')).some(e => e.getAttribute('aria-label') === ${JSON.stringify(label)} && e.getAttribute('aria-disabled') !== 'true')`),
    async click(label, timeout = 20000) {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        const clicked = await evaluate(`(() => { const e = Array.from(document.querySelectorAll('[role="button"]')).filter(e => e.getAttribute('aria-label') === ${JSON.stringify(label)} && e.getAttribute('aria-disabled') !== 'true').at(-1); if (!e) return false; e.click(); return true; })()`);
        if (clicked) { await wait(350); return; }
        await wait(200);
      }
      throw new Error(`Button not found: ${label}; visible: ${JSON.stringify(await tab.buttons())}`);
    },
    async type(label, text) {
      await evaluate(`(() => { const e = document.querySelector('[aria-label=${JSON.stringify(label)}]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(e, ${JSON.stringify(text)}); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await wait(200);
    },
    text: async () => (await evaluate('document.body.innerText')).replace(/\s+/g, ' '),
    async waitFor(predicate, what, timeout = 25000) {
      const start = Date.now();
      while (Date.now() - start < timeout) { if (await predicate()) return true; await wait(250); }
      throw new Error(`Timed out waiting for ${what}`);
    },
    waitText(fragment, timeout) { return tab.waitFor(async () => (await tab.text()).includes(fragment), `"${fragment}"`, timeout); },
    url: () => evaluate('location.pathname'),
    close: () => socket.close(),
  };
  return tab;
}

const host = await openTab(), guest = await openTab();
const codes = [];
try {
  for (const [tab, account] of [[host, accounts.host], [guest, accounts.guest]]) {
    await tab.goto('/login');
    await tab.type('Email address', account.email);
    await tab.type('Password', account.password);
    await tab.click('SIGN IN');
    await tab.waitFor(() => tab.enabled('ONLINE DUEL'), 'home');
  }
  console.log('both players signed in');

  const createAndJoin = async rounds => {
    await host.click('ONLINE DUEL'); await host.click('CREATE ROOM'); await host.click(`BEST OF ${rounds}`);
    await host.waitText('Waiting for player');
    const code = (await host.text()).match(/\b\d{6}\b/)[0];
    codes.push(code);
    await guest.click('ONLINE DUEL');
    check(!(await guest.buttons()).some(b => /BEST OF/.test(b ?? '')), `guest is not asked for the match length (room ${code}, Bo${rounds})`);
    await guest.click('JOIN ROOM'); await guest.type('Room code', code); await guest.click('JOIN');
    await guest.waitText('Waiting for host');
    await host.click('START MATCH');
    await host.waitFor(() => host.enabled('Choose rock'), 'host arena');
    await guest.waitFor(() => guest.enabled('Choose rock'), 'guest arena');
    return code;
  };
  // One round: both pick, then wait until the next round opens or the match ends.
  const round = async (hostMove, guestMove) => {
    await host.click(`Choose ${hostMove}`); await guest.click(`Choose ${guestMove}`);
    await wait(1500);
    await host.waitFor(async () => (await host.url()) === '/game/online-result' || await host.enabled('Choose rock'), 'round to settle', 20000);
    await guest.waitFor(async () => (await guest.url()) === '/game/online-result' || await guest.enabled('Choose rock'), 'guest round to settle', 20000);
  };

  // 1. Best of 3 with a draw: the draw is replayed, and the host needs two wins.
  await createAndJoin(3);
  await round('rock', 'rock');
  check((await host.url()) === '/game/multiplayer', 'Bo3: a drawn first round does not end the match');
  await round('rock', 'scissors');
  check((await host.url()) === '/game/multiplayer', 'Bo3: 1-0 after a draw keeps playing (old rule would have ended after 3 rounds)');
  await round('rock', 'scissors');
  await host.waitFor(async () => (await host.url()) === '/game/online-result', 'host result');
  await guest.waitFor(async () => (await guest.url()) === '/game/online-result', 'guest result');
  check(/VICTORY|SCORE : 2 : 0/.test(await host.text()) && (await host.text()).includes('SCORE : 2 : 0'), 'host result shows SCORE 2 : 0 after 3 rounds (one draw)');
  check((await guest.text()).includes('SCORE : 0 : 2'), 'guest result shows SCORE 0 : 2');

  // 2. Rematch: guest requests, host accepts, both are back in the arena.
  await guest.click('Next'); await guest.click('REMATCH');
  await guest.waitText('WAITING FOR YOUR FRIEND');
  await host.click('Accept rematch');
  await host.waitFor(() => host.enabled('Choose rock'), 'rematch arena (host)');
  await guest.waitFor(() => guest.enabled('Choose rock'), 'rematch arena (guest)');
  check(true, 'rematch request + accept restarts the match on both players');

  // 3. Ghost-match fix: after the rematch ends, the guest requests another and goes home before the host answers.
  await round('rock', 'scissors'); await round('paper', 'rock');
  await host.waitFor(async () => (await host.url()) === '/game/online-result', 'rematch result');
  await guest.waitFor(async () => (await guest.url()) === '/game/online-result', 'rematch result (guest)');
  await guest.click('Next'); await guest.click('REMATCH');
  await host.waitFor(async () => (await host.buttons()).includes('Accept rematch'), 'incoming rematch request');
  await guest.click('HOME');
  await guest.waitFor(async () => (await guest.url()) === '/home', 'guest home');
  await host.waitText('YOUR FRIEND HAS LEFT', 15000);
  check(!(await host.buttons()).includes('Accept rematch'), 'request disappears once the requester went home; host sees "YOUR FRIEND HAS LEFT"');
  await host.click('Next'); await host.click('REMATCH'); await wait(1500);
  check((await host.url()) === '/game/online-result', 'host cannot start a new match with a player who left');
  await host.click('HOME');
  await host.waitFor(async () => (await host.url()) === '/home', 'host home');

  // 4. Best of 5 with a draw, then the host quits mid-match: the guest is told the friend left.
  await createAndJoin(5);
  await round('paper', 'paper');
  await round('rock', 'scissors');
  check((await host.url()) === '/game/multiplayer', 'Bo5: draw then 1-0 keeps playing');
  await host.click('Pause game'); await host.click('QUIT MATCH'); await host.click('YES,EXIT');
  await guest.waitText('LEFT', 15000);
  check((await guest.text()).includes('YOUR FRIEND LEFT'), 'guest sees "YOUR FRIEND LEFT THE MATCH" after host quits');
  check((await host.url()) === '/home', 'quitting host returns home');
} catch (error) {
  failures++;
  console.log('FAIL  ' + error.message);
} finally {
  console.log('ROOMS ' + codes.join(' '));
  console.log('runtime errors', JSON.stringify({ host: host.errors, guest: guest.errors }));
  host.close(); guest.close();
  process.exitCode = failures ? 1 : 0;
}
