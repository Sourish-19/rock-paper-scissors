import { useEffect, useRef, useState } from 'react';
import { type View } from 'react-native';
import { useGameStore } from '@/store/gameStore';
import { captureDetails, captureScreen, releaseImage, type CaptureDetails } from './capture';

export function useResultCapture(outcome: 'win' | 'lose' | 'draw') {
  const ref = useRef<View>(null);
  const generation = useRef(0);
  const locked = useRef(false);
  const ownedId = useRef<string | null>(null);
  const [details,setDetails] = useState<CaptureDetails | null>(null);
  const [opened,setOpened] = useState(false);
  const [capturing,setCapturing] = useState(false);
  const image = useGameStore(s => s.shareDetails?.id === details?.id ? s.shareImage : null);
  const clear = () => {
    const state=useGameStore.getState();
    if (ownedId.current && state.shareDetails?.id === ownedId.current) {
      releaseImage(state.shareImage);state.setShareImage(null);
    }
  };
  useEffect(() => () => {
    generation.current++;
    const state=useGameStore.getState();
    if (ownedId.current && state.shareDetails?.id === ownedId.current) {
      releaseImage(state.shareImage);state.setShareImage(null);
    }
  },[]);
  const close = () => {
    generation.current++;locked.current=false;clear();setOpened(false);setCapturing(false);
  };
  const capture = async () => {
    if (locked.current) return;
    locked.current=true;
    const request=++generation.current;
    const state=useGameStore.getState();
    const next=captureDetails(outcome,`${state.userProfile.username}: ${outcome === 'win' ? 'VICTORY' : outcome === 'lose' ? 'DEFEAT' : 'DRAW'}! ${state.matchState.userScore}:${state.matchState.computerScore} in Rock Paper Scissors.`);
    clear();ownedId.current=next.id;setDetails(next);setOpened(true);setCapturing(true);
    try {
      // Paint the dialog first. It is outside the capture tree and never enters the PNG.
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if(request!==generation.current)return;
      const uri=await captureScreen(ref);
      if(request!==generation.current){releaseImage(uri);return;}
      state.setShareImage(uri,next);
    } catch {
      if(request===generation.current)setOpened(false);
    } finally {
      if(request===generation.current){locked.current=false;setCapturing(false);}
    }
  };
  return {ref,capture,capturing,opened,details,image,close};
}
