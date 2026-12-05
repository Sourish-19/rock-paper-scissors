import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { heartbeatRoom, type Room } from './online';
import { HEARTBEAT_MS, RECONNECT_MS, STALE_MS } from './connectionPolicy';

/** One in-flight heartbeat, no offline write queue, and a monotonic local watchdog. */
export function useRoomConnection(code:string|undefined,uid:string|undefined,room:Room|null,enabled:boolean) {
  const latest=useRef(room);
  const [connection,setConnection]=useState({reconnecting:false,seconds:30});
  useEffect(()=>{latest.current=room;},[room]);
  const matchId=room?.matchId??0;
  useEffect(()=>{
    if(!enabled||!code||!uid)return;
    let disposed=false,inFlight=false;
    let active=AppState.currentState!=='background'||Platform.OS==='web';
    let lastAck=performance.now(),lastRequest=-Infinity;
    let serverTime=0,serverObserved=performance.now();
    let forcedOffline=false;
    const beat=async()=>{
      if(disposed||inFlight)return;
      const current=latest.current;
      if(!current||current.status!=='playing')return;
      inFlight=true;lastRequest=performance.now();
      const sentActive=active;
      try {
        await heartbeatRoom(code,uid,matchId,sentActive);
        if(!disposed){lastAck=performance.now();forcedOffline=false;}
      } catch { if(!disposed)forcedOffline=true; }
      finally {
        inFlight=false;
        if(!disposed&&sentActive!==active)void beat();
      }
    };
    const timer=setInterval(()=>{
      const now=performance.now(),current=latest.current;
      if(active&&now-lastRequest>=HEARTBEAT_MS)void beat();
      const seen=Math.max(0,...Object.values(current?.presence??{}).map(p=>p.seenAt?.toMillis()??0));
      if(seen>serverTime){serverTime=seen;serverObserved=now;}
      const deadline=current?.disconnect?.since?.toMillis();
      const seconds=deadline===undefined?30:Math.max(0,Math.min(30,Math.ceil((deadline+RECONNECT_MS-serverTime-(now-serverObserved))/1000)));
      setConnection({reconnecting:forcedOffline||!active||now-lastAck>=STALE_MS,seconds});
    },500);
    const subscription=AppState.addEventListener('change',state=>{
      // Only the background counts as away. iOS's brief 'inactive' (Control Center, the notification shade, a call
      // banner, Face ID) must not start a disconnect for the opponent.
      const wasAway=!active;
      active=state!=='background';
      // Back from the background: re-enter through the reconnecting screen until a server acknowledgement arrives.
      if(active&&wasAway)forcedOffline=true;
      void beat();
    });
    const offline=()=>{forcedOffline=true;};
    const online=()=>{void beat();};
    if(Platform.OS==='web'){
      window.addEventListener('offline',offline);
      window.addEventListener('online',online);
    }
    void beat();
    return()=>{
      disposed=true;clearInterval(timer);subscription.remove();
      if(Platform.OS==='web'){window.removeEventListener('offline',offline);window.removeEventListener('online',online);}
    };
  },[code,uid,matchId,enabled]);
  return connection;
}
