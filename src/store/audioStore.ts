import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

const volume = (value: number) => Math.max(0, Math.min(5, value));
export const useAudioStore = create<{
  isMuted:boolean; soundVolume:number; musicVolume:number;
  /** Music is silenced while a result jingle plays (not saved). */
  ducked:boolean;
  toggleMute:()=>Promise<void>; setSoundVolume:(value:number)=>void; setMusicVolume:(value:number)=>Promise<void>;
}>()(persist(set=>({
  isMuted:false,soundVolume:4,musicVolume:4,ducked:false,
  toggleMute:async()=>{set(state=>({isMuted:!state.isMuted}));},
  setSoundVolume:value=>set({soundVolume:volume(value)}),
  setMusicVolume:async value=>{set({musicVolume:volume(value)});},
}),{name:'rps-audio-v1',skipHydration:true,storage:createJSONStorage(()=>AsyncStorage),partialize:state=>({isMuted:state.isMuted,soundVolume:state.soundVolume,musicVolume:state.musicVolume})}));
