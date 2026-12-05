// Firestore security rules tests (firestore.rules) against the local emulator. No live project is touched.
// Usage: npm run test:rules (scripts/test-rules.mjs starts the emulator with a JDK 21).
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, getDocs, collection, runTransaction, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';
// The app's own room-code helpers (a dependency-free .ts file; test-rules.mjs runs node with --experimental-strip-types).
import { claimFreshCode, ROOM_CODE_PATTERN, roomCodeFrom } from '../src/ui/roomCode.ts';

const env = await initializeTestEnvironment({
  projectId: 'rps-rules-test',
  firestore: { rules: fs.readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
});
const HOST = 'host-uid', GUEST = 'guest-uid', OUTSIDER = 'outsider-uid';
// One Firestore instance per user, so batches can mix documents (a batch must use a single instance).
const instances = new Map();
const db = uid => { if (!instances.has(uid)) instances.set(uid, env.authenticatedContext(uid).firestore()); return instances.get(uid); };
const ago = s => Timestamp.fromMillis(Date.now() - s * 1000);
const later = h => Timestamp.fromMillis(Date.now() + h * 3600 * 1000);
const player = (uid, name) => ({ uid, username: name, crowns: 2, gender: 'male', score: 0 });
const secret = () => randomBytes(16).toString('hex');
const commitOf = (move, salt) => createHash('sha256').update(`${move}:${salt}`).digest('hex');

let failures = 0, n = 0;
async function test(name, fn) {
  n++;
  try { await fn(); console.log(`PASS  ${name}`); }
  catch (e) { failures++; console.log(`FAIL  ${name}\n      ${e?.message ?? e}`); }
}
const allow = (name, p) => test(`allows: ${name}`, () => assertSucceeds(p()));
const deny = (name, p) => test(`blocks: ${name}`, () => assertFails(p()));

const newRoom = (code, over = {}) => ({
  roomId: code, status: 'waiting', maxRounds: 3, currentRound: 1, creator: player(HOST, 'HOSTY'), joiner: null,
  roundChoices: {}, roundWinners: {}, exits: { creatorExited: false, joinerExited: false }, createdAt: Date.now(),
  matchId: 0, expireAt: later(24), ...over,
});
const playingRoom = (code, over = {}) => newRoom(code, { status: 'playing', joiner: player(GUEST, 'GUESTY'), startedAt: ago(5), ...over });
async function seed(code, data) {
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'rooms', code), data));
}
const room = (uid, code) => doc(db(uid), 'rooms', code);
// Room creation, as the lobby does it: the room plus this account's limits/{uid}.lastRoomAt (the 10 s cooldown), in
// one write. Starts from an expired cooldown unless { fresh: false }, so other tests only check their own condition.
const limitsOf = uid => doc(db(uid), 'limits', uid);
const freshCooldown = uid => env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'limits', uid), { lastRoomAt: ago(60) }));
const make = async (uid, code, data, { fresh = true, stamp = true } = {}) => {
  if (fresh) await freshCooldown(uid);
  const b = writeBatch(db(uid));
  b.set(room(uid, code), data);
  if (stamp) b.set(limitsOf(uid), { lastRoomAt: serverTimestamp() });
  return b.commit();
};
const read = async code => {
  let data;
  await env.withSecurityRulesDisabled(async ctx => { data = (await getDoc(doc(ctx.firestore(), 'rooms', code))).data(); });
  return data;
};

await env.clearFirestore();
// The standard players' reserved usernames (room names must be the player's own reserved name).
const reserveName = (uid, name) => env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'usernames', name.toLowerCase()), { uid, name }));
await reserveName(HOST, 'HOSTY'); await reserveName(GUEST, 'GUESTY'); await reserveName(OUTSIDER, 'OUTSY');
// ...and their saved profiles (room crowns may be at most the saved streak + 1).
const seedProfile = (uid, data) => env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'profiles', uid), { gender: 'male', updatedAt: ago(60), ...data }));
await seedProfile(HOST, { username: 'HOSTY', winStreak: 5 }); await seedProfile(GUEST, { username: 'GUESTY', winStreak: 5 }); await seedProfile(OUTSIDER, { username: 'OUTSY', winStreak: 5 });

// ---------------------------------------------------------------- create, read
await allow('host creates a valid room', () => make(HOST, '100001', newRoom('100001')));
await deny('creating a room in someone else\'s name', () => make(OUTSIDER, '100002', newRoom('100002')));
await deny('creating a room with a guest already seated', () => make(HOST, '100003', newRoom('100003', { joiner: player(GUEST, 'G') })));
await deny('creating a best-of-7 room', () => make(HOST, '100004', newRoom('100004', { maxRounds: 7 })));
await deny('an expiry far in the future (dodging clean-up)', () => make(HOST, '100005', newRoom('100005', { expireAt: later(24 * 5) })));
await deny('starting with a head-start score', () => make(HOST, '100006', newRoom('100006', { creator: { ...player(HOST, 'H'), score: 2 } })));
await deny('a creation time that is not a number', () => make(HOST, '100007', newRoom('100007', { createdAt: 'x'.repeat(5000) })));
await deny('extra fields on a new room', () => make(HOST, '100008', newRoom('100008', { note: 'hello' })));
await deny('a room under a forged name nobody reserved (display name set by hand)', () => make(HOST, '100009', newRoom('100009', { creator: player(HOST, 'IM_THE_ADMIN') })));
await deny('a room under someone else\'s reserved name (impersonation)', () => make(HOST, '100009', newRoom('100009', { creator: player(HOST, 'GUESTY') })));
await allow('the reserved name in any letter case', () => make(HOST, '100009', newRoom('100009', { creator: player(HOST, 'HoStY') })));
// Crowns: at most the saved streak (5 for the standard players) + 1, and never above 999.
await deny('room crowns beyond the saved streak + 1 (a faked streak)', () => make(HOST, '100013', newRoom('100013', { creator: { ...player(HOST, 'HOSTY'), crowns: 7 } })));
await deny('room crowns above the 999 cap', () => make(HOST, '100013', newRoom('100013', { creator: { ...player(HOST, 'HOSTY'), crowns: 100000 } })));
await allow('room crowns one ahead of the saved streak (the profile catching up)', () => make(HOST, '100013', newRoom('100013', { creator: { ...player(HOST, 'HOSTY'), crowns: 6 } })));
await reserveName('noprofile-uid', 'NOPRO');
await deny('a room from an account with no saved profile', () => make('noprofile-uid', '100014', newRoom('100014', { creator: player('noprofile-uid', 'NOPRO') })));
await reserveName(GUEST, 'GUESTLONG7');   // reserved back when names could be up to 12 characters
await allow('an older reserved name of up to 12 characters still counts', () => make(GUEST, '100012', newRoom('100012', { creator: player(GUEST, 'GUESTLONG7') })));
await allow('anyone signed in reads a waiting room by its code (to join it)', () => getDoc(room(OUTSIDER, '100001')));
await allow('anyone signed in learning that a code is free', () => getDoc(room(OUTSIDER, '199999')));
await deny('listing every room', () => getDocs(collection(db(OUTSIDER), 'rooms')));
await deny('signed-out reads', () => getDoc(doc(env.unauthenticatedContext().firestore(), 'rooms', '100001')));

// ---------------------------------------------------------------- lobby
await deny('host joining their own room', () => updateDoc(room(HOST, '100001'), { joiner: player(HOST, 'H'), status: 'ready' }));
await deny('joining with points already on the board', () => updateDoc(room(GUEST, '100001'), { joiner: { ...player(GUEST, 'G'), score: 1 }, status: 'ready' }));
await deny('joining under a forged name', () => updateDoc(room(GUEST, '100001'), { joiner: player(GUEST, 'Real Full Name'), status: 'ready' }));
await deny('joining under the host\'s reserved name', () => updateDoc(room(GUEST, '100001'), { joiner: player(GUEST, 'HOSTY'), status: 'ready' }));
await allow('guest joins a waiting room', () => updateDoc(room(GUEST, '100001'), { joiner: player(GUEST, 'GUESTY'), status: 'ready' }));
await deny('an outsider reading a room once a guest is seated', () => getDoc(room(OUTSIDER, '100001')));
await allow('the seated guest reading the room', () => getDoc(room(GUEST, '100001')));
await allow('the host reading the room', () => getDoc(room(HOST, '100001')));
await deny('a third player taking the seat', () => updateDoc(room(OUTSIDER, '100001'), { joiner: player(OUTSIDER, 'O'), status: 'ready' }));
await deny('guest starting the match', () => updateDoc(room(GUEST, '100001'), { status: 'playing' }));
await allow('host starts the match', () => updateDoc(room(HOST, '100001'), { status: 'playing' }));

// ---------------------------------------------------------------- commit / reveal / settle
const hostSalt = secret(), guestSalt = secret();
await allow('host commits a hidden move', () => updateDoc(room(HOST, '100001'), { 'roundChoices.1.creatorCommit': commitOf('rock', hostSalt) }));
await test('the opponent cannot see the move after a commit', async () => {
  const r = (await getDoc(room(GUEST, '100001'))).data().roundChoices['1'];
  if ('creatorChoice' in r || 'creatorSalt' in r) throw new Error('move visible: ' + JSON.stringify(r));
});
await deny('host changing their commitment', () => updateDoc(room(HOST, '100001'), { 'roundChoices.1.creatorCommit': commitOf('paper', hostSalt) }));
await deny('host committing for the guest', () => updateDoc(room(HOST, '100001'), { 'roundChoices.1.joinerCommit': commitOf('paper', guestSalt) }));
await deny('a commitment that is not a sha-256 hash', () => updateDoc(room(GUEST, '100001'), { 'roundChoices.1.joinerCommit': 'scissors' }));
await deny('host revealing before the guest has committed', () => updateDoc(room(HOST, '100001'), { 'roundChoices.1.creatorChoice': 'rock', 'roundChoices.1.creatorSalt': hostSalt, 'roundChoices.1.creatorRevealedAt': serverTimestamp() }));
await deny('an outsider committing', () => updateDoc(room(OUTSIDER, '100001'), { 'roundChoices.1.joinerCommit': commitOf('paper', guestSalt) }));
await allow('guest commits a hidden move', () => updateDoc(room(GUEST, '100001'), { 'roundChoices.1.joinerCommit': commitOf('scissors', guestSalt) }));
await deny('settling before both moves are revealed', () => updateDoc(room(HOST, '100001'), { 'roundWinners.1': 'creator', 'creator.score': 1, 'joiner.score': 0, status: 'playing', currentRound: 2 }));
await deny('guest revealing a different move than committed (changing their mind)', () => updateDoc(room(GUEST, '100001'), { 'roundChoices.1.joinerChoice': 'paper', 'roundChoices.1.joinerSalt': guestSalt, 'roundChoices.1.joinerRevealedAt': serverTimestamp() }));
await deny('a reveal with the wrong secret', () => updateDoc(room(GUEST, '100001'), { 'roundChoices.1.joinerChoice': 'scissors', 'roundChoices.1.joinerSalt': secret(), 'roundChoices.1.joinerRevealedAt': serverTimestamp() }));
await deny('a reveal with a back-dated time', () => updateDoc(room(GUEST, '100001'), { 'roundChoices.1.joinerChoice': 'scissors', 'roundChoices.1.joinerSalt': guestSalt, 'roundChoices.1.joinerRevealedAt': ago(60) }));
await deny('host revealing on the guest\'s behalf', () => updateDoc(room(HOST, '100001'), { 'roundChoices.1.joinerChoice': 'scissors', 'roundChoices.1.joinerSalt': guestSalt, 'roundChoices.1.joinerRevealedAt': serverTimestamp() }));
await allow('host reveals the committed move', () => updateDoc(room(HOST, '100001'), { 'roundChoices.1.creatorChoice': 'rock', 'roundChoices.1.creatorSalt': hostSalt, 'roundChoices.1.creatorRevealedAt': serverTimestamp() }));
await allow('guest reveals the committed move', () => updateDoc(room(GUEST, '100001'), { 'roundChoices.1.joinerChoice': 'scissors', 'roundChoices.1.joinerSalt': guestSalt, 'roundChoices.1.joinerRevealedAt': serverTimestamp() }));
await deny('guest claiming a win the moves do not give (scissors vs rock)', () => updateDoc(room(GUEST, '100001'), { 'roundWinners.1': 'joiner', 'creator.score': 0, 'joiner.score': 1, status: 'playing', currentRound: 2 }));
await deny('host awarding themselves two points', () => updateDoc(room(HOST, '100001'), { 'roundWinners.1': 'creator', 'creator.score': 2, 'joiner.score': 0, status: 'finished', currentRound: 1 }));
await deny('settling but skipping a round number', () => updateDoc(room(HOST, '100001'), { 'roundWinners.1': 'creator', 'creator.score': 1, 'joiner.score': 0, status: 'playing', currentRound: 3 }));
await deny('host renaming the guest while settling', () => updateDoc(room(HOST, '100001'), { 'roundWinners.1': 'creator', 'creator.score': 1, 'joiner.score': 0, 'joiner.username': 'LOSER', status: 'playing', currentRound: 2 }));
await allow('either player settles the round correctly (rock beats scissors)', () => updateDoc(room(GUEST, '100001'), { 'roundWinners.1': 'creator', 'creator.score': 1, 'joiner.score': 0, status: 'playing', currentRound: 2 }));
await deny('settling the same round twice', () => updateDoc(room(HOST, '100001'), { 'roundWinners.1': 'creator', 'creator.score': 2, 'joiner.score': 0, status: 'finished', currentRound: 2 }));

await deny('an outsider reading a live match (names, presence, moves)', () => getDoc(room(OUTSIDER, '100001')));

// ---------------------------------------------------------------- direct tampering
await deny('host editing the guest\'s score', () => updateDoc(room(HOST, '100001'), { 'joiner.score': 0, 'creator.score': 2 }));
await deny('a player simply declaring the match finished', () => updateDoc(room(GUEST, '100001'), { status: 'finished' }));
await deny('changing the match length mid-game', () => updateDoc(room(HOST, '100001'), { maxRounds: 5 }));

// ---------------------------------------------------------------- draws are replayed; the final round finishes the match
const drawSalt1 = secret(), drawSalt2 = secret();
await seed('100010', playingRoom('100010', { currentRound: 2, creator: { ...player(HOST, 'H'), score: 1 },
  roundWinners: { '1': 'creator' },
  roundChoices: { '2': { creatorCommit: commitOf('paper', drawSalt1), joinerCommit: commitOf('paper', drawSalt2), creatorChoice: 'paper', creatorSalt: drawSalt1, creatorRevealedAt: ago(2), joinerChoice: 'paper', joinerSalt: drawSalt2, joinerRevealedAt: ago(1) } } }));
await deny('ending the match on a drawn round', () => updateDoc(room(HOST, '100010'), { 'roundWinners.2': 'draw', 'creator.score': 1, 'joiner.score': 0, status: 'finished', currentRound: 2 }));
await allow('a drawn round is recorded and replayed', () => updateDoc(room(HOST, '100010'), { 'roundWinners.2': 'draw', 'creator.score': 1, 'joiner.score': 0, status: 'playing', currentRound: 3 }));
const s1 = secret(), s2 = secret();
await seed('100011', playingRoom('100011', { currentRound: 3, creator: { ...player(HOST, 'H'), score: 1 }, roundWinners: { '1': 'creator', '2': 'draw' },
  roundChoices: { '3': { creatorCommit: commitOf('paper', s1), joinerCommit: commitOf('rock', s2), creatorChoice: 'paper', creatorSalt: s1, creatorRevealedAt: ago(2), joinerChoice: 'rock', joinerSalt: s2, joinerRevealedAt: ago(1) } } }));
await deny('not finishing the match when the host reaches 2 wins', () => updateDoc(room(GUEST, '100011'), { 'roundWinners.3': 'creator', 'creator.score': 2, 'joiner.score': 0, status: 'playing', currentRound: 4 }));
await allow('the winning round finishes a best-of-3', () => updateDoc(room(GUEST, '100011'), { 'roundWinners.3': 'creator', 'creator.score': 2, 'joiner.score': 0, status: 'finished', currentRound: 3 }));

// ---------------------------------------------------------------- stalling: forfeit after 20 s
const f1 = secret();
await seed('100020', playingRoom('100020', { roundChoices: { '1': { creatorCommit: commitOf('rock', f1), joinerCommit: commitOf('paper', secret()), creatorChoice: 'rock', creatorSalt: f1, creatorRevealedAt: ago(5) } } }));
await deny('claiming a forfeit after only 5 seconds', () => updateDoc(room(HOST, '100020'), { 'roundWinners.1': 'creator', 'creator.score': 1, 'joiner.score': 0, status: 'playing', currentRound: 2 }));
await seed('100021', playingRoom('100021', { roundChoices: { '1': { creatorCommit: commitOf('rock', f1), joinerCommit: commitOf('paper', secret()), creatorChoice: 'rock', creatorSalt: f1, creatorRevealedAt: ago(25) } } }));
await deny('the staller claiming the forfeit', () => updateDoc(room(GUEST, '100021'), { 'roundWinners.1': 'joiner', 'creator.score': 0, 'joiner.score': 1, status: 'playing', currentRound: 2 }));
await allow('the revealed player wins the round when the other stalls 20 s', () => updateDoc(room(HOST, '100021'), { 'roundWinners.1': 'creator', 'creator.score': 1, 'joiner.score': 0, status: 'playing', currentRound: 2 }));

// ---------------------------------------------------------------- stalling: never committing (commit timeout after 30 s)
const c1 = secret();
await seed('100022', playingRoom('100022'));
await allow('a commit stamped with the server time', () => updateDoc(room(HOST, '100022'), { 'roundChoices.1.creatorCommit': commitOf('rock', c1), 'roundChoices.1.creatorCommittedAt': serverTimestamp() }));
await deny('a commit with a phone-made (back-dated) time', () => updateDoc(room(GUEST, '100022'), { 'roundChoices.1.joinerCommit': commitOf('rock', secret()), 'roundChoices.1.joinerCommittedAt': ago(60) }));
await deny('stamping a time without committing', () => updateDoc(room(GUEST, '100022'), { 'roundChoices.1.joinerCommittedAt': serverTimestamp() }));
await deny('claiming the timeout straight after committing', () => updateDoc(room(HOST, '100022'), { 'roundWinners.1': 'creator', 'creator.score': 1, 'joiner.score': 0, status: 'playing', currentRound: 2 }));
await seed('100023', playingRoom('100023', { roundChoices: { '1': { creatorCommit: commitOf('rock', c1), creatorCommittedAt: ago(31) } } }));
await deny('the staller claiming the commit timeout', () => updateDoc(room(GUEST, '100023'), { 'roundWinners.1': 'joiner', 'creator.score': 0, 'joiner.score': 1, status: 'playing', currentRound: 2 }));
await deny('claiming the timeout for more than one point', () => updateDoc(room(HOST, '100023'), { 'roundWinners.1': 'creator', 'creator.score': 2, 'joiner.score': 0, status: 'finished', currentRound: 1 }));
await allow('the committed player wins the round when the other never commits for 30 s', () => updateDoc(room(HOST, '100023'), { 'roundWinners.1': 'creator', 'creator.score': 1, 'joiner.score': 0, status: 'playing', currentRound: 2 }));
await seed('100024', playingRoom('100024', { roundChoices: { '1': { creatorCommit: commitOf('rock', c1), creatorCommittedAt: ago(31), joinerCommit: commitOf('paper', secret()) } } }));
await deny('a commit timeout once the other player has committed too', () => updateDoc(room(HOST, '100024'), { 'roundWinners.1': 'creator', 'creator.score': 1, 'joiner.score': 0, status: 'playing', currentRound: 2 }));
await seed('100025', playingRoom('100025', { roundChoices: { '1': { creatorCommit: commitOf('rock', c1) } } }));
await deny('a commit timeout without a server-stamped commit (older builds)', () => updateDoc(room(HOST, '100025'), { 'roundWinners.1': 'creator', 'creator.score': 1, 'joiner.score': 0, status: 'playing', currentRound: 2 }));
await allow('a hash-only commit still works (installed builds)', () => updateDoc(room(GUEST, '100025'), { 'roundChoices.1.joinerCommit': commitOf('paper', secret()) }));

// ---------------------------------------------------------------- heartbeat and disconnects
await seed('100030', playingRoom('100030', { presence: { [GUEST]: { seenAt: ago(2), active: true } } }));
await allow('a heartbeat updating your own presence', () => updateDoc(room(HOST, '100030'), { [`presence.${HOST}`]: { seenAt: serverTimestamp(), active: true } }));
await deny('a heartbeat with a phone-made time', () => updateDoc(room(HOST, '100030'), { [`presence.${HOST}`]: { seenAt: later(1), active: true } }));
await deny('writing the opponent\'s presence', () => updateDoc(room(HOST, '100030'), { [`presence.${GUEST}`]: { seenAt: serverTimestamp(), active: false } }));
await deny('reporting an opponent who is still online as disconnected', () => updateDoc(room(HOST, '100030'), { [`presence.${HOST}`]: { seenAt: serverTimestamp(), active: true }, disconnect: { uid: GUEST, since: serverTimestamp() } }));
await seed('100031', playingRoom('100031', { presence: { [GUEST]: { seenAt: ago(20), active: true } } }));
await allow('reporting an opponent silent for 15+ s', () => updateDoc(room(HOST, '100031'), { [`presence.${HOST}`]: { seenAt: serverTimestamp(), active: true }, disconnect: { uid: GUEST, since: serverTimestamp() } }));
await deny('ending the match before the 30 s reconnect window', () => updateDoc(room(HOST, '100031'), { [`presence.${HOST}`]: { seenAt: serverTimestamp(), active: true }, status: 'finished', endedReason: 'disconnect' }));
await deny('moving on while the opponent is marked disconnected', () => updateDoc(room(HOST, '100031'), { 'roundChoices.1.creatorCommit': commitOf('rock', secret()) }));
await allow('the returning player clears their own disconnect', () => updateDoc(room(GUEST, '100031'), { [`presence.${GUEST}`]: { seenAt: serverTimestamp(), active: true }, disconnect: null }));
await seed('100032', playingRoom('100032', { presence: { [GUEST]: { seenAt: ago(60), active: true } }, disconnect: { uid: GUEST, since: ago(31) } }));
await deny('the disconnected player ending the match themselves', () => updateDoc(room(GUEST, '100032'), { [`presence.${GUEST}`]: { seenAt: serverTimestamp(), active: false }, status: 'finished', endedReason: 'disconnect' }));
await allow('ending the match after 30 s without a return', () => updateDoc(room(HOST, '100032'), { [`presence.${HOST}`]: { seenAt: serverTimestamp(), active: true }, status: 'finished', endedReason: 'disconnect' }));

// A player back a few seconds after the 30 s window, before anyone ended the match, may still clear it (the client
// now agrees), and once they are back the match can no longer be ended as a disconnect.
await seed('100033', playingRoom('100033', { presence: { [GUEST]: { seenAt: ago(50), active: true } }, disconnect: { uid: GUEST, since: ago(40) } }));
await allow('a late return (after the 30 s window) clears the disconnect', () => updateDoc(room(GUEST, '100033'), { [`presence.${GUEST}`]: { seenAt: serverTimestamp(), active: true }, disconnect: null }));
await seed('100034', playingRoom('100034', { presence: { [GUEST]: { seenAt: ago(1), active: true } }, disconnect: { uid: GUEST, since: ago(40) } }));
await deny('ending the match as a disconnect once the player is back', () => updateDoc(room(HOST, '100034'), { [`presence.${HOST}`]: { seenAt: serverTimestamp(), active: true }, status: 'finished', endedReason: 'disconnect' }));

// ---------------------------------------------------------------- quitting
await seed('100040', playingRoom('100040'));
await deny('quitting on the opponent\'s behalf', () => updateDoc(room(HOST, '100040'), { 'exits.joinerExited': true, status: 'finished', endedReason: 'left' }));
await allow('quitting a match', () => updateDoc(room(GUEST, '100040'), { 'exits.joinerExited': true, status: 'finished', endedReason: 'left' }));

// ---------------------------------------------------------------- rematch
const finished = code => playingRoom(code, { status: 'finished', creator: { ...player(HOST, 'H'), score: 2 }, roundWinners: { '1': 'creator', '2': 'creator' }, currentRound: 2, rematch: null });
await seed('100050', finished('100050'));
await deny('an outsider requesting a rematch', () => updateDoc(room(OUTSIDER, '100050'), { rematch: { requestedBy: OUTSIDER } }));
await allow('guest requests a rematch', () => updateDoc(room(GUEST, '100050'), { rematch: { requestedBy: GUEST } }));
await deny('host overwriting a pending request', () => updateDoc(room(HOST, '100050'), { rematch: { requestedBy: HOST } }));
await deny('the requester accepting their own request', () => updateDoc(room(GUEST, '100050'), { status: 'playing', currentRound: 1, 'creator.score': 0, 'joiner.score': 0, roundChoices: {}, roundWinners: {}, exits: { creatorExited: false, joinerExited: false }, rematch: null, matchId: 1, startedAt: serverTimestamp(), presence: {}, disconnect: null, endedReason: null }));
await deny('accepting a rematch but keeping the old score', () => updateDoc(room(HOST, '100050'), { status: 'playing', currentRound: 1, 'creator.score': 2, 'joiner.score': 0, roundChoices: {}, roundWinners: {}, exits: { creatorExited: false, joinerExited: false }, rematch: null, matchId: 1, startedAt: serverTimestamp(), presence: {}, disconnect: null, endedReason: null }));
await allow('host accepts: a fresh match starts', () => updateDoc(room(HOST, '100050'), { status: 'playing', currentRound: 1, 'creator.score': 0, 'joiner.score': 0, roundChoices: {}, roundWinners: {}, exits: { creatorExited: false, joinerExited: false }, rematch: null, matchId: 1, startedAt: serverTimestamp(), presence: {}, disconnect: null, endedReason: null }));
await seed('100051', finished('100051'));
await allow('guest requests again', () => updateDoc(room(GUEST, '100051'), { rematch: { requestedBy: GUEST } }));
await deny('the requester "denying" on the host\'s behalf', () => updateDoc(room(GUEST, '100051'), { 'rematch.deniedBy': HOST }));
await allow('host denies', () => updateDoc(room(HOST, '100051'), { 'rematch.deniedBy': HOST }));
await allow('a new request after a denial', () => updateDoc(room(HOST, '100051'), { rematch: { requestedBy: HOST } }));
await seed('100052', { ...finished('100052'), rematch: { requestedBy: GUEST }, exits: { creatorExited: false, joinerExited: true } });
await deny('accepting after the requester went home (no ghost match)', () => updateDoc(room(HOST, '100052'), { status: 'playing', currentRound: 1, 'creator.score': 0, 'joiner.score': 0, roundChoices: {}, roundWinners: {}, exits: { creatorExited: false, joinerExited: false }, rematch: null, matchId: 1, startedAt: serverTimestamp(), presence: {}, disconnect: null, endedReason: null }));

const acceptWith = over => ({ status: 'playing', currentRound: 1, 'creator.score': 0, 'joiner.score': 0, roundChoices: {}, roundWinners: {}, exits: { creatorExited: false, joinerExited: false }, rematch: null, matchId: 1, startedAt: serverTimestamp(), presence: {}, disconnect: null, endedReason: null, ...over });
await seed('100053', { ...finished('100053'), rematch: { requestedBy: GUEST } });
await deny('a rematch pushing the expiry far into the future', () => updateDoc(room(HOST, '100053'), acceptWith({ expireAt: later(24 * 5) })));
await allow('a rematch renewing the expiry by a day', () => updateDoc(room(HOST, '100053'), acceptWith({ expireAt: later(24) })));

// ---------------------------------------------------------------- expiry: rooms past expireAt are dead (no TTL on Spark)
await seed('100070', newRoom('100070', { expireAt: ago(60) }));
await deny('an outsider reading an expired waiting room', () => getDoc(room(OUTSIDER, '100070')));
await deny('joining an expired room', () => updateDoc(room(GUEST, '100070'), { joiner: player(GUEST, 'GUESTY'), status: 'ready' }));
await allow('the host still reading their expired room', () => getDoc(room(HOST, '100070')));
await deny('an outsider deleting an expired room', () => deleteDoc(room(OUTSIDER, '100070')));
await deny('re-creating a room over an expired one (codes must be retried instead)', () => make(OUTSIDER, '100070', { ...newRoom('100070'), creator: player(OUTSIDER, 'O') }));
await seed('100071', playingRoom('100071', { expireAt: ago(60) }));
await deny('playing on in an expired match', () => updateDoc(room(HOST, '100071'), { 'roundChoices.1.creatorCommit': commitOf('rock', secret()) }));
await deny('a heartbeat in an expired match', () => updateDoc(room(HOST, '100071'), { [`presence.${HOST}`]: { seenAt: serverTimestamp(), active: true } }));
await allow('quitting an expired match', () => updateDoc(room(GUEST, '100071'), { 'exits.joinerExited': true, status: 'finished', endedReason: 'left' }));
await allow('the guest deleting an expired room', () => deleteDoc(room(GUEST, '100071')));
await seed('100072', newRoom('100072', { status: 'ready', joiner: player(GUEST, 'GUESTY'), expireAt: ago(60) }));
await deny('starting a match in an expired room', () => updateDoc(room(HOST, '100072'), { status: 'playing' }));
await allow('the guest leaving an expired lobby', () => updateDoc(room(GUEST, '100072'), { joiner: null, status: 'waiting' }));
const { expireAt: _dropped, ...noExpiry } = playingRoom('100073');
await seed('100073', noExpiry);
await deny('playing in a room with no expiry at all (treated as expired)', () => updateDoc(room(HOST, '100073'), { 'roundChoices.1.creatorCommit': commitOf('rock', secret()) }));

// ---------------------------------------------------------------- room codes: CSPRNG generator, retry when a code is taken
await test('room codes are always six digits (100000-999999)', async () => {
  for (let i = 0; i < 5000; i++) {
    const code = roomCodeFrom(randomBytes);
    if (!ROOM_CODE_PATTERN.test(code) || Number(code) < 100000) throw new Error('bad code ' + code);
  }
});
await test('room creation retries past a live room, a seated room and an expired room', async () => {
  await seed('300001', newRoom('300001'));                                                  // live, waiting: readable, exists
  await seed('300002', playingRoom('300002'));                                              // seated: read refused
  await seed('300003', newRoom('300003', { expireAt: ago(3600) }));                         // expired, never deleted: read refused
  await freshCooldown(OUTSIDER);
  const codes = ['300001', '300002', '300003', '300004'];
  const tried = [];
  const me = db(OUTSIDER);
  const created = await claimFreshCode(() => codes[tried.length], async candidate => {
    tried.push(candidate);
    // The same transaction the lobby runs (src/ui/OnlineLobbyScreen.tsx).
    return runTransaction(me, async t => {
      const ref = doc(me, 'rooms', candidate);
      if ((await t.get(ref)).exists()) return false;
      t.set(ref, { ...newRoom(candidate), creator: player(OUTSIDER, 'OUTSY') });
      t.set(doc(me, 'limits', OUTSIDER), { lastRoomAt: serverTimestamp() });
      return true;
    });
  });
  if (created !== '300004') throw new Error(`created ${created} after trying ${tried.join(',')}`);
  if (!(await read('300004'))) throw new Error('room 300004 was not written');
});
await test('room creation gives up (null) when every code it tries is taken', async () => {
  const me = db(OUTSIDER);
  const created = await claimFreshCode(() => '300002', candidate => runTransaction(me, async t => (await t.get(doc(me, 'rooms', candidate))).exists() ? false : true), 3);
  if (created !== null) throw new Error('expected null, got ' + created);
});

// ---------------------------------------------------------------- room-create cooldown (10 s, limits/{uid})
const COOL = 'cool-uid';
await reserveName(COOL, 'COOLY'); await seedProfile(COOL, { username: 'COOLY', winStreak: 0 });
const coolRoom = code => ({ ...newRoom(code), creator: { ...player(COOL, 'COOLY'), crowns: 0 } });
await deny('creating a room without stamping the cooldown', () => make(COOL, '400001', coolRoom('400001'), { fresh: false, stamp: false }));
await allow('the first room (no cooldown yet)', () => make(COOL, '400001', coolRoom('400001'), { fresh: false }));
await deny('a second room straight away (within 10 s)', () => make(COOL, '400002', coolRoom('400002'), { fresh: false }));
await deny('a back-dated cooldown stamp', () => setDoc(limitsOf(COOL), { lastRoomAt: ago(60) }));
await deny('deleting the cooldown to skip it', () => deleteDoc(limitsOf(COOL)));
await deny('extra fields on the cooldown document', () => setDoc(limitsOf(COOL), { lastRoomAt: serverTimestamp(), rooms: 0 }));
await deny("reading someone else's cooldown", () => getDoc(doc(db(GUEST), 'limits', COOL)));
await deny("writing someone else's cooldown", () => setDoc(doc(db(GUEST), 'limits', COOL), { lastRoomAt: serverTimestamp() }));
await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'limits', COOL), { lastRoomAt: ago(11) }));
await allow('another room once 10 s have passed', () => make(COOL, '400002', coolRoom('400002'), { fresh: false }));
await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'limits', COOL), { lastRoomAt: ago(11) }));
await allow('deleting your cooldown once it has passed (account deletion)', () => deleteDoc(limitsOf(COOL)));

// ---------------------------------------------------------------- leaving and deleting
await seed('100060', finished('100060'));
await deny('an outsider reading a finished match', () => getDoc(room(OUTSIDER, '100060')));
await allow('a player reading their finished match', () => getDoc(room(GUEST, '100060')));
await allow('leaving a finished match', () => updateDoc(room(GUEST, '100060'), { 'exits.joinerExited': true }));
await deny('guest deleting while the host is still on the result screen', () => deleteDoc(room(GUEST, '100060')));
await allow('host leaves the finished match too', () => updateDoc(room(HOST, '100060'), { 'exits.creatorExited': true }));
await seed('100061', { ...finished('100061'), exits: { creatorExited: true, joinerExited: false } });
await allow('the last player out deletes the finished room', () => deleteDoc(room(GUEST, '100061')));
await seed('100062', playingRoom('100062'));
await deny('guest deleting a live match', () => deleteDoc(room(GUEST, '100062')));
await deny('host wiping a live match (a losing host deleting it, no result)', () => deleteDoc(room(HOST, '100062')));
await allow('host quitting a live match instead', () => updateDoc(room(HOST, '100062'), { 'exits.creatorExited': true, status: 'finished', endedReason: 'left' }));
await allow('host deleting the finished room', () => deleteDoc(room(HOST, '100062')));
await seed('100063', newRoom('100063'));
await allow('host closing their waiting room (lobby)', () => deleteDoc(room(HOST, '100063')));
await seed('100064', newRoom('100064', { status: 'ready', joiner: player(GUEST, 'GUESTY') }));
await allow('host closing their room with a guest seated (lobby)', () => deleteDoc(room(HOST, '100064')));
await seed('100065', playingRoom('100065', { expireAt: ago(60) }));
await allow('host deleting an expired match', () => deleteDoc(room(HOST, '100065')));

// ---------------------------------------------------------------- profiles
const PROF = 'prof-uid';
await reserveName(PROF, 'PROFY');
const profDoc = uid => doc(db(uid), 'profiles', PROF);
const profile = (over = {}) => ({ username: 'PROFY', gender: 'female', winStreak: 1, updatedAt: serverTimestamp(), ...over });
await deny('a new profile starting above a streak of 1', () => setDoc(profDoc(PROF), profile({ winStreak: 2 })));
await allow('creating your own profile (streak 0 or 1)', () => setDoc(profDoc(PROF), profile()));
await allow('reading your own profile', () => getDoc(profDoc(PROF)));
await deny("reading someone else's profile", () => getDoc(profDoc(GUEST)));
await deny("writing someone else's profile", () => setDoc(profDoc(GUEST), profile({ winStreak: 0 })));
await deny('a negative streak', () => setDoc(profDoc(PROF), profile({ winStreak: -1 })));
await deny('an unknown avatar', () => setDoc(profDoc(PROF), profile({ gender: 'robot' })));
await deny('extra fields on a profile', () => setDoc(profDoc(PROF), profile({ admin: true })));
await deny('a phone-made update time', () => setDoc(profDoc(PROF), profile({ updatedAt: Timestamp.now() })));
await deny('a streak +1 straight after the previous write (faster than any real win)', () => setDoc(profDoc(PROF), profile({ winStreak: 2 })));
await allow('changing the avatar keeps the streak', () => setDoc(profDoc(PROF), profile({ gender: 'male' })));
await seedProfile(PROF, { username: 'PROFY', winStreak: 1, updatedAt: ago(9) });
await deny('a streak jumping by more than one', () => setDoc(profDoc(PROF), profile({ winStreak: 3 })));
await allow('a streak +1 at least 8 s after the previous write', () => setDoc(profDoc(PROF), profile({ winStreak: 2 })));
await seedProfile(PROF, { username: 'PROFY', winStreak: 7, updatedAt: ago(1) });
await deny('a streak going down without resetting', () => setDoc(profDoc(PROF), profile({ winStreak: 6 })));
await allow('a streak reset to 0 (a loss), any time', () => setDoc(profDoc(PROF), profile({ winStreak: 0 })));
await seedProfile(PROF, { username: 'PROFY', winStreak: 999, updatedAt: ago(60) });
await deny('a streak above the 999 cap', () => setDoc(profDoc(PROF), profile({ winStreak: 1000 })));
await allow('a profile at the cap can still be saved', () => setDoc(profDoc(PROF), profile({ winStreak: 999 })));
await allow('deleting your own profile', () => deleteDoc(profDoc(PROF)));
await deny('re-creating a deleted profile with its old streak (resets instead)', () => setDoc(profDoc(PROF), profile({ winStreak: 999 })));

// ---------------------------------------------------------------- usernames (one per account, linked to the profile)
const nameDoc = (uid, name) => doc(uid ? db(uid) : env.unauthenticatedContext().firestore(), 'usernames', name);
const profOf = uid => doc(db(uid), 'profiles', uid);
const newProfile = name => ({ username: name, gender: 'male', winStreak: 0, updatedAt: serverTimestamp() });
// Sign-up: the name and the profile pointing at it, in one write (what reserveUsername does).
const claim = (uid, id, name, profile = newProfile(name)) => {
  const b = writeBatch(db(uid));
  b.set(nameDoc(uid, id), { uid, name });
  b.set(profOf(uid), profile);
  return b.commit();
};
const NAMER = 'namer-uid', TWICE = 'twice-uid';
await deny('claiming a name without a profile that names it', () => setDoc(nameDoc(NAMER, 'namey'), { uid: NAMER, name: 'Namey' }));
await allow('signing up: a free, valid name and its profile together', () => claim(NAMER, 'namey', 'Namey'));
await allow('anyone (even signed out) checking whether a name is taken', () => getDoc(nameDoc(null, 'namey')));
await allow('checking a name nobody has', () => getDoc(nameDoc(GUEST, 'nobody')));
await deny('listing every username (a name -> uid directory)', () => getDocs(collection(db(OUTSIDER), 'usernames')));
await deny('listing usernames signed out', () => getDocs(collection(env.unauthenticatedContext().firestore(), 'usernames')));
await deny('taking a name someone already owns', () => claim(TWICE, 'namey', 'namey'));
await deny('claiming a name for someone else', () => setDoc(nameDoc(GUEST, 'gname'), { uid: OUTSIDER, name: 'gname' }));
await deny('claiming a name signed out', () => setDoc(nameDoc(null, 'anon'), { uid: 'x', name: 'anon' }));
await deny('a name longer than 6 characters', () => claim(TWICE, 'toolongname', 'toolongname'));
await deny('a name shorter than 3 characters', () => claim(TWICE, 'ab', 'ab'));
await deny('a name with spaces or symbols', () => claim(TWICE, 'a b!', 'a b!'));
await deny('an upper-case document id (names are stored lower-cased)', () => claim(TWICE, 'TWICE', 'TWICE'));
await deny('extra fields on a public username document', () => { const b = writeBatch(db(TWICE)); b.set(nameDoc(TWICE, 'twice'), { uid: TWICE, name: 'Twice', bio: 'x'.repeat(5000) }); b.set(profOf(TWICE), newProfile('Twice')); return b.commit(); });
await deny('a stored name that does not match the document id', () => { const b = writeBatch(db(TWICE)); b.set(nameDoc(TWICE, 'twice'), { uid: TWICE, name: 'Namey' }); b.set(profOf(TWICE), newProfile('Twice')); return b.commit(); });
await deny('a username document without its name', () => { const b = writeBatch(db(TWICE)); b.set(nameDoc(TWICE, 'twice'), { uid: TWICE }); b.set(profOf(TWICE), newProfile('Twice')); return b.commit(); });
await allow('the stored name may keep its capitals', () => claim(TWICE, 'twice', 'TwIcE'));
// One name per account.
await deny('claiming a second name while the profile still names the first', () => setDoc(nameDoc(TWICE, 'twice2'), { uid: TWICE, name: 'twice2' }));
await deny('a second name, moving the profile to it but keeping the first', () => { const b = writeBatch(db(TWICE)); b.set(nameDoc(TWICE, 'twice2'), { uid: TWICE, name: 'Twice2' }); b.update(profOf(TWICE), { username: 'Twice2', updatedAt: serverTimestamp() }); return b.commit(); });
await deny('a profile naming a name you do not own', () => setDoc(profOf(TWICE), newProfile('Namey')));
await deny('a profile naming a name nobody reserved', () => setDoc(profOf(TWICE), newProfile('Ghost')));
await allow('renaming: the new name, the old one released and the profile moved, together', () => { const b = writeBatch(db(TWICE)); b.set(nameDoc(TWICE, 'twice2'), { uid: TWICE, name: 'Twice2' }); b.delete(nameDoc(TWICE, 'twice')); b.update(profOf(TWICE), { username: 'Twice2', updatedAt: serverTimestamp() }); return b.commit(); });
await allow('saving the profile (avatar) under the name you own', () => setDoc(profOf(TWICE), { ...newProfile('Twice2'), gender: 'female' }));
await reserveName(TWICE, 'TWICEOLD12');   // an older (up to 12 character) reserved name the account still owns
await seedProfile(TWICE, { username: 'TWICEOLD12', winStreak: 0 });
await allow('an older reserved name keeps working for the profile', () => setDoc(profOf(TWICE), { ...newProfile('TWICEOLD12'), gender: 'male' }));
await deny("deleting someone else's name", () => deleteDoc(nameDoc(GUEST, 'namey')));
await allow('releasing your own name (account deletion)', () => deleteDoc(nameDoc(NAMER, 'namey')));
await allow('then deleting the profile', () => deleteDoc(profOf(NAMER)));

await env.cleanup();
console.log(`\n${n - failures}/${n} rules checks passed`);
process.exit(failures ? 1 : 0);
