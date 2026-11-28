import { doc, runTransaction, serverTimestamp, type DocumentReference } from 'firebase/firestore';
import { connectionDecision, type Disconnect, type Presence, type ServerTime } from './connectionPolicy';
import { db } from '@/lib/firebase';
import type { Choice, UserProfile } from '@/store/gameStore';

export type Move = NonNullable<Choice>;
export type Player = UserProfile & { uid: string; score: number };
export type Room = {
  roomId: string; status: 'waiting' | 'ready' | 'playing' | 'finished'; maxRounds: number;
  currentRound: number; creator: Player; joiner: Player | null; createdAt: number; matchId?: number;
  roundChoices: Record<string, { creatorChoice?: Move; joinerChoice?: Move }>;
  roundWinners: Record<string, 'creator' | 'joiner' | 'draw'>;
  exits: { creatorExited: boolean; joinerExited: boolean };
  rematch?: { requestedBy: string; deniedBy?: string } | null;
  startedAt?:ServerTime;
  presence?:Record<string,Presence>;
  disconnect?:Disconnect|null;
  endedReason?:'disconnect'|'left'|null;
};
export const winner = (a: Move, b: Move) => a === b ? 'draw' : (a === 'rock' && b === 'scissors') || (a === 'paper' && b === 'rock') || (a === 'scissors' && b === 'paper') ? 'creator' : 'joiner';
export const roomRef = (code: string): DocumentReference => doc(db,'rooms',code);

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
    transaction.update(ref,{status:'playing',currentRound:1,'creator.score':0,'joiner.score':0,roundChoices:{},roundWinners:{},exits:{creatorExited:false,joinerExited:false},rematch:null,matchId:(room.matchId??0)+1,startedAt:serverTimestamp(),presence:{},disconnect:null,endedReason:null});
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
    else transaction.update(ref,{[`exits.${seat}`]:true});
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
    if(decision==='end'){patch.status='finished';patch.endedReason='disconnect';}
    else if(decision==='clear')patch.disconnect=null;
    else if(decision==='start'&&active)patch.disconnect={uid:room.creator.uid===uid?room.joiner.uid:room.creator.uid,since:serverTimestamp()};
    transaction.update(ref,patch);
  },{maxAttempts:2});
}

export async function submitOnlineMove(code:string,uid:string,matchId:number,round:number,move:Move) {
  return runTransaction(db,async transaction=>{
    const ref=roomRef(code),snapshot=await transaction.get(ref);
    if(!snapshot.exists())return false;
    const room=snapshot.data() as Room;
    const role=room.creator.uid===uid?'creator':room.joiner?.uid===uid?'joiner':null;
    if(!role||room.status!=='playing'||room.disconnect||(room.matchId??0)!==matchId||room.currentRound!==round||room.roundChoices[round]?.[`${role}Choice`])return false;
    transaction.update(ref,{[`roundChoices.${round}.${role}Choice`]:move});
    return true;
  },{maxAttempts:2});
}
