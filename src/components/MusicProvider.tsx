import React, { createContext, useContext, useEffect } from 'react';
import { useAudioStore } from '@/store/audioStore';
import { Platform } from 'react-native';
import { useAudioPlayer } from 'expo-audio';
import { usePathname } from 'expo-router';
import { duckMusic, playSfx, warmSfx } from '@/lib/sfx';

interface MusicContextType {
  isMuted: boolean;
  toggleMute: () => Promise<void>;
  soundVolume: number;
  musicVolume: number;
  setSoundVolume: (volume: number) => void;
  setMusicVolume: (volume: number) => Promise<void>;
}
const MusicContext = createContext<MusicContextType | undefined>(undefined);

/** Match screens get their own, faster loop; every other screen plays the menu theme. */
const BATTLE_ROUTES = ['/game', '/game/multiplayer'];

export function MusicProvider({children}: {children: React.ReactNode}) {
  const menu = useAudioPlayer(require('../../assets/sounds/retro_bgm.wav'));
  // CC0 from preesound.org: "Rivalry - 8 bit music loop" by michorvath (412344).
  const battle = useAudioPlayer(require('../../assets/sounds/battle_bgm.mp3'));
  const settings = useAudioStore();
  const { isMuted, musicVolume, ducked } = settings;
  const inBattle = BATTLE_ROUTES.includes(usePathname());
  useEffect(() => {
    warmSfx();
    // The logo sting as the app opens, over silence (browsers block sound before the first tap, so phones only).
    if (Platform.OS !== 'web') { duckMusic(2900); playSfx('logoSting'); }
  }, []);
  // Each match starts its music from the top; the menu theme carries on where it paused.
  useEffect(() => { if (inBattle) void battle.seekTo(0).catch(() => {}); }, [battle, inBattle]);
  useEffect(() => {
    const active = inBattle ? battle : menu, idle = inBattle ? menu : battle;
    // Expo Audio exposes mutable native player properties by design.
    /* eslint-disable react-hooks/immutability */
    menu.loop = true;
    battle.loop = true;
    active.volume = isMuted || ducked ? 0 : musicVolume / 10;
    /* eslint-enable react-hooks/immutability */
    idle.pause();
    if (isMuted || !musicVolume) { active.pause(); return; }
    if (Platform.OS !== 'web') { active.play(); return; }
    // Browsers reject autoplay before the first interaction: start now only if the page has had one (e.g. when a
    // match opens), otherwise on the next tap or key.
    if ((navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive) active.play();
    const resume = () => { active.play(); };
    window.addEventListener('pointerdown',resume);
    window.addEventListener('keydown',resume);
    return () => { window.removeEventListener('pointerdown',resume); window.removeEventListener('keydown',resume); };
  },[menu,battle,inBattle,isMuted,musicVolume,ducked]);
  return <MusicContext.Provider value={settings}>{children}</MusicContext.Provider>;
}

export function useMusic() {
  const context = useContext(MusicContext);
  if (!context) throw new Error('useMusic requires MusicProvider');
  return context;
}
