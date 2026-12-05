import { doc, runTransaction, serverTimestamp, Timestamp, type DocumentReference } from 'firebase/firestore';
import { connectionDecision, type Disconnect, type Presence, type ServerTime } from './connectionPolicy';
import { commitOf, forgetMoveSecret, loadMoveSecret, newMoveSecret, storeMoveSecret } from './moveSecret';
import { db } from '@/lib/firebase';
import type { Choice, UserProfile } from '@/store/gameStore';

export type Move = NonNullable<Choice>;
export type Player = UserProfile & { uid: string; score: number };
export type Seat = 'creator' | 'joiner';
export type Room = {
  roomId: string; status: 'waiting' | 'ready' | 'playing' | 'finished'; maxRounds: number;
  currentRound: number; creator: Player; joiner: Player | null; createdAt: number; matchId?: number;
  /**
   * Per round: each player's commitment sha256("<move>:<salt>") with its server time, then (after both commit) the
   * move and salt.
   */
  roundChoices: Record<string, Partial<Record<`${Seat}Commit` | `${Seat}Salt`, string> & Record<`${Seat}Choice`, Move> & Record<`${Seat}RevealedAt` | `${Seat}CommittedAt`, ServerTime>>>;
  roundWinners: Record<string, 'creator' | 'joiner' | 'draw'>;
  exits: { creatorExited: boolean; joinerExited: boolean };
  rematch?: { requestedBy: string; deniedBy?: string } | null;
  startedAt?:ServerTime;
  presence?:Record<string,Presence>;
  disconnect?:Disconnect|null;
  endedReason?:'disconnect'|'left'|null;
  /** When the room dies (firestore.rules refuses joining and playing after it); set at creation, renewed by a rematch. */
  expireAt?:ServerTime;
};
/**
 * A room lives a day from creation or from its latest rematch. The Spark plan has no TTL, so expired rooms are not
 * deleted for us: the rules treat them as dead, and players delete them on the way out.
 */
export const ROOM_LIFETIME_MS = 24 * 60 * 60 * 1000;
export const roomExpiry = () => Timestamp.fromMillis(Date.now() + ROOM_LIFETIME_MS);
/**
 * Whether a match has really started: a round has been settled, or someone has committed a move this round. Quitting
 * after that counts as a loss for the quitter and a win for the one who stays; before it, leaving costs nothing.
 */
export const matchStarted = (room: Pick<Room, 'roundWinners' | 'roundChoices' | 'currentRound'>) =>
  Object.keys(room.roundWinners ?? {}).length > 0 || Object.keys(room.roundChoices?.[room.currentRound] ?? {}).length > 0;
export const winner = (a: Move, b: Move) => a === b ? 'draw' : (a === 'rock' && b === 'scissors') || (a === 'paper' && b === 'rock') || (a === 'scissors' && b === 'paper') ? 'creator' : 'joiner';
export const roomRef = (code: string): DocumentReference => doc(db,'rooms',code);
/** When this account last created a room (firestore.rules: a new room stamps it, at most one every 10 s). */
export const limitsRef = (uid: string): DocumentReference => doc(db,'limits',uid);
export const ROOM_COOLDOWN_MS = 10_000;

export async function settleOnlineRound(code: string, round: number) {
  await runTransaction(db, async transaction => {
    const ref = roomRef(code);
    const snapshot = await transaction.get(ref);
    if(!snapshot.exists())return;
    const data = snapshot.data() as Room;
    const moves = data.roundChoices[round];
    if(data.status!=='playing' || data.disconnect || data.exits.creatorExited || data.exits.joinerExited || data.currentRound!==round || data.roundWinners[round] || !data.joiner || !moves?.creatorChoice || !moves.joinerChoice)return;
    const result = winner(moves.creatorChoice,moves.joinerChoice);
    const creatorScore = data.creator.score + (result==='creator'?1:0);
    const joinerScore = data.joiner.score + (result==='joiner'?1:0);
    // Drawn rounds are replayed (the next round number), so only a majority winner finishes the match.
    const finished = creatorScore>=Math.ceil(data.maxRounds/2) || joinerScore>=Math.ceil(data.maxRounds/2);
    transaction.update(ref, { [`roundWinners.${round}`]: result, 'creator.score':creatorScore, 'joiner.score':joinerScore, status:finished?'finished':'playing', currentRound:finished?round:round+1 });
  });
}

export async function acceptRematch(code: string, uid: string) {
  await runTransaction(db, async transaction => {
    const ref = roomRef(code);
    const snapshot = await transaction.get(ref);
    if(!snapshot.exists())throw new Error('Room no longer exists');
    const room = snapshot.data() as Room;
    if(room.status!=='finished'||!room.joiner||!room.rematch||room.rematch.requestedBy===uid||![room.creator.uid,room.joiner.uid].includes(uid))return;
    // A player who already went home cannot be pulled into a new match.
    if(room.exits.creatorExited||room.exits.joinerExited)throw new Error('Friend left');
    transaction.update(ref,{status:'playing',currentRound:1,'creator.score':0,'joiner.score':0,roundChoices:{},roundWinners:{},exits:{creatorExited:false,joinerExited:false},rematch:null,matchId:(room.matchId??0)+1,startedAt:serverTimestamp(),presence:{},disconnect:null,endedReason:null,expireAt:roomExpiry()});
  });
}

/** Host only, and only while the second seat is still taken: a guest leaving at the same moment cannot start a solo match. */
export async function startRoomMatch(code:string,uid:string) {
  return runTransaction(db,async transaction=>{
    const ref=roomRef(code),snapshot=await transaction.get(ref);
    if(!snapshot.exists())return false;
    const room=snapshot.data() as Room;
    if(room.creator.uid!==uid||room.status!=='ready'||!room.joiner)return false;
    transaction.update(ref,{status:'playing'});
    return true;
  });
}

/** Marks the caller as gone from the result screen, reading the room to pick the right seat. */
export async function leaveFinishedRoom(code:string,uid:string) {
  await runTransaction(db,async transaction=>{
    const ref=roomRef(code),snapshot=await transaction.get(ref);
    if(!snapshot.exists())return;
    const room=snapshot.data() as Room;
    const seat=room.creator.uid===uid?'creatorExited':room.joiner?.uid===uid?'joinerExited':null;
    if(!seat)return;
    // A rematch accepted at the same moment ends as "left", like quitting from the match itself.
    if(room.status==='playing')transaction.update(ref,{[`exits.${seat}`]:true,status:'finished',endedReason:'left'});
    // The last player out removes the finished room, so rooms do not pile up (abandoned ones die at expireAt).
    else if(seat==='creatorExited'?room.exits.joinerExited:room.exits.creatorExited)transaction.delete(ref);
    else transaction.update(ref,{[`exits.${seat}`]:true});
  });
}

/**
 * Leaving the lobby: the host closes (deletes) the room; a guest gives up the seat. A match that already started is
 * quit. Also used when the lobby screen goes away without the Back button (a swipe, the system), so no room is left
 * waiting for nobody.
 */
export async function leaveLobbyRoom(code:string,uid:string) {
  await runTransaction(db,async transaction=>{
    const ref=roomRef(code),snapshot=await transaction.get(ref);
    if(!snapshot.exists())return;
    const current=snapshot.data() as Room;
    const host=current.creator.uid===uid;
    if(!host&&current.joiner?.uid!==uid)return;
    if(current.status==='playing')transaction.update(ref,{[`exits.${host?'creatorExited':'joinerExited'}`]:true,status:'finished',endedReason:'left'});
    else if(host)transaction.delete(ref);
    else transaction.update(ref,{joiner:null,status:'waiting'});
  });
}

/**
 * Account deletion: take this account out of a room for good. A room it hosts is deleted. In a room it joined it
 * gives up the seat (lobby), quits (live match) or leaves (finished); and deletes the room where the rules let a
 * guest (finished with the host gone, or expired). A room that is already gone, or not this account's, is skipped.
 */
export async function leaveRoomForGood(code:string,uid:string) {
  await runTransaction(db,async transaction=>{
    const ref=roomRef(code),snapshot=await transaction.get(ref);
    if(!snapshot.exists())return;
    const room=snapshot.data() as Room;
    const seat=seatOf(room,uid);
    if(!seat)return;
    const expired=!room.expireAt||room.expireAt.toMillis()<=Date.now();
    const exitKey=seat==='creator'?'exits.creatorExited':'exits.joinerExited';
    // A live match can't be deleted, not even by its host (firestore.rules): it is quit instead.
    if(room.status==='playing'&&!expired){transaction.update(ref,{[exitKey]:true,status:'finished',endedReason:'left'});return;}
    if((seat==='creator')||expired||(room.status==='finished'&&room.exits.creatorExited)){transaction.delete(ref);return;}
    if(room.status==='waiting'||room.status==='ready')transaction.update(ref,{joiner:null,status:'waiting'});
    else transaction.update(ref,{'exits.joinerExited':true});
  });
}

export async function heartbeatRoom(code:string,uid:string,matchId:number,active:boolean) {
  return runTransaction(db,async transaction=>{
    const ref=roomRef(code),snapshot=await transaction.get(ref);
    if(!snapshot.exists())return;
    const room=snapshot.data() as Room;
    if(room.status!=='playing'||(room.matchId??0)!==matchId||!room.joiner||![room.creator.uid,room.joiner.uid].includes(uid))return;
    const patch:Record<string,unknown>={[`presence.${uid}`]:{seenAt:serverTimestamp(),active}};
    if(!room.startedAt)patch.startedAt=serverTimestamp();
    // An acknowledged heartbeat on the next tick gives a server-derived time for deadline decisions.
    const decision=connectionDecision(room,uid);
    // The rules accept an end only from the player who stayed, and a clear only while the app is in front.
    if(decision==='end'&&room.disconnect?.uid!==uid){patch.status='finished';patch.endedReason='disconnect';}
    else if(decision==='clear'&&active)patch.disconnect=null;
    else if(decision==='start'&&active)patch.disconnect={uid:room.creator.uid===uid?room.joiner.uid:room.creator.uid,since:serverTimestamp()};
    transaction.update(ref,patch);
  },{maxAttempts:2});
}

const seatOf=(room:Room,uid:string):Seat|null=>room.creator.uid===uid?'creator':room.joiner?.uid===uid?'joiner':null;

/** Commits a hidden move: only sha256("<move>:<secret>") goes into the room until both players have chosen. */
export async function submitOnlineMove(code:string,uid:string,matchId:number,round:number,move:Move) {
  const secret=newMoveSecret(move),commit=await commitOf(secret);
  return runTransaction(db,async transaction=>{
    const ref=roomRef(code),snapshot=await transaction.get(ref);
    if(!snapshot.exists())return false;
    const room=snapshot.data() as Room;
    const seat=seatOf(room,uid);
    // Already committed (e.g. an earlier attempt landed despite a network error): keep that secret, change nothing.
    if(!seat||room.status!=='playing'||room.disconnect||(room.matchId??0)!==matchId||room.currentRound!==round||room.roundChoices[round]?.[`${seat}Commit`])return false;
    // No commit of ours yet: keep this secret before the commit can land, so the reveal can always match it.
    await storeMoveSecret(code,matchId,round,secret);
    // The server time of the commit starts the opponent's 30 s commit timeout (see claimCommitTimeout).
    transaction.update(ref,{[`roundChoices.${round}.${seat}Commit`]:commit,[`roundChoices.${round}.${seat}CommittedAt`]:serverTimestamp()});
    return true;
  },{maxAttempts:2});
}

/** Once both players have committed, writes this player's move and secret; the rules check them against the commitment. */
export async function revealOnlineMove(code:string,uid:string,matchId:number,round:number) {
  const secret=await loadMoveSecret(code,matchId,round);
  if(!secret)return false;
  const revealed=await runTransaction(db,async transaction=>{
    const ref=roomRef(code),snapshot=await transaction.get(ref);
    if(!snapshot.exists())return false;
    const room=snapshot.data() as Room;
    const seat=seatOf(room,uid),r=room.roundChoices[round];
    if(!seat||room.status!=='playing'||(room.matchId??0)!==matchId||room.currentRound!==round||room.roundWinners[round]||!r?.creatorCommit||!r.joinerCommit||r[`${seat}Choice`])return false;
    transaction.update(ref,{[`roundChoices.${round}.${seat}Choice`]:secret.move,[`roundChoices.${round}.${seat}Salt`]:secret.salt,[`roundChoices.${round}.${seat}RevealedAt`]:serverTimestamp()});
    return true;
  },{maxAttempts:2});
  if(revealed)void forgetMoveSecret(code,matchId,round);
  return revealed;
}

/** The opponent saw this player's reveal and has not revealed theirs for 20 s: this player takes the round. */
/**
 * The opponent stayed connected but never picked a move: 30 s (server time, enforced by the rules) after this
 * phone's commit, the round is ours. Harmless to call early or twice: the rules and the checks below refuse it.
 */
export async function claimCommitTimeout(code:string,uid:string,matchId:number,round:number) {
  await runTransaction(db,async transaction=>{
    const ref=roomRef(code),snapshot=await transaction.get(ref);
    if(!snapshot.exists())return;
    const room=snapshot.data() as Room;
    const seat=seatOf(room,uid),other:Seat=seat==='creator'?'joiner':'creator',r=room.roundChoices[round];
    if(!seat||!room.joiner||room.status!=='playing'||room.disconnect||(room.matchId??0)!==matchId||room.currentRound!==round||room.roundWinners[round]||!r?.[`${seat}CommittedAt`]||r[`${other}Commit`])return;
    const creatorScore=room.creator.score+(seat==='creator'?1:0),joinerScore=room.joiner.score+(seat==='joiner'?1:0);
    const target=Math.ceil(room.maxRounds/2),finished=creatorScore>=target||joinerScore>=target;
    transaction.update(ref,{[`roundWinners.${round}`]:seat,'creator.score':creatorScore,'joiner.score':joinerScore,status:finished?'finished':'playing',currentRound:finished?round:round+1});
  });
}

export async function claimForfeit(code:string,uid:string,matchId:number,round:number) {
  await runTransaction(db,async transaction=>{
    const ref=roomRef(code),snapshot=await transaction.get(ref);
    if(!snapshot.exists())return;
    const room=snapshot.data() as Room;
    const seat=seatOf(room,uid),other:Seat=seat==='creator'?'joiner':'creator',r=room.roundChoices[round];
    if(!seat||!room.joiner||room.status!=='playing'||(room.matchId??0)!==matchId||room.currentRound!==round||room.roundWinners[round]||!r?.[`${seat}Choice`]||!r[`${other}Commit`]||r[`${other}Choice`])return;
    const creatorScore=room.creator.score+(seat==='creator'?1:0),joinerScore=room.joiner.score+(seat==='joiner'?1:0);
    const target=Math.ceil(room.maxRounds/2),finished=creatorScore>=target||joinerScore>=target;
    transaction.update(ref,{[`roundWinners.${round}`]:seat,'creator.score':creatorScore,'joiner.score':joinerScore,status:finished?'finished':'playing',currentRound:finished?round:round+1});
  });
}
