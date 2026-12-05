export const HEARTBEAT_MS=5000;
export const STALE_MS=15000;
export const RECONNECT_MS=30000;
export type ServerTime={toMillis:()=>number};
export type Presence={seenAt:ServerTime;active:boolean};
export type Disconnect={uid:string;since:ServerTime};
export type ConnectionRoom={
  status:string;creator:{uid:string};joiner:{uid:string}|null;
  startedAt?:ServerTime;presence?:Record<string,Presence>;disconnect?:Disconnect|null;
};

/** Compare committed server timestamps, never either phone's wall clock. */
export function connectionDecision(room:ConnectionRoom,uid:string):'none'|'start'|'clear'|'end' {
  if(room.status!=='playing'||!room.joiner)return 'none';
  const peer=room.creator.uid===uid?room.joiner.uid:room.joiner.uid===uid?room.creator.uid:null;
  if(!peer)return 'none';
  const own=room.presence?.[uid],other=room.presence?.[peer];
  const now=Math.max(own?.seenAt?.toMillis()??0,other?.seenAt?.toMillis()??0);
  if(room.disconnect){
    const since=room.disconnect.since?.toMillis();
    if(since===undefined)return 'none';
    const missing=room.presence?.[room.disconnect.uid];
    const returned=missing?.seenAt?.toMillis()??0;
    // Back at any time before the match is ended counts, exactly as firestore.rules decides (returnedSince has no
    // upper bound, and a match can't be ended once the player is back): otherwise a return a few seconds after the
    // 30 s window left a room that neither player could clear or end.
    if(missing?.active&&returned>since)return 'clear';
    return now>=since+RECONNECT_MS?'end':'none';
  }
  const lastSeen=other?.seenAt?.toMillis()??room.startedAt?.toMillis();
  if(!own?.active||lastSeen===undefined)return 'none';
  return other?.active===false||now-lastSeen>=STALE_MS?'start':'none';
}
