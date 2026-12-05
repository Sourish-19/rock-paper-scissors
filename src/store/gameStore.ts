import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CaptureDetails } from '@/ui/capture';

/** The highest win streak (and crown count) the game records; firestore.rules caps it at the same value. */
export const STREAK_MAX = 999;

export type Choice = 'rock' | 'paper' | 'scissors' | null;
export type GameResult = 'win' | 'lose' | 'draw' | null;

export interface MatchState {
  userChoice: Choice;
  computerChoice: Choice;
  result: GameResult;
  userScore: number;
  computerScore: number;
  round: number;
  maxRounds: number;
  gameMode: 'single' | 'multi';
}

export interface UserProfile {
  username: string;
  crowns: number;
  gender?: 'male' | 'female';
}

export interface OnlineMatchResult {
  roomId: string;
  myUid: string;
  matchId: number;
  outcome: 'win' | 'lose' | 'draw';
  me: UserProfile & { uid: string; score: number };
  opponent: UserProfile & { uid: string; score: number };
}

export interface GameStore {
  profiles: Record<string, { userProfile: UserProfile; winStreak: number }>;
  onboardingComplete: boolean;
  completeOnboarding: () => void;
  userSession: any | null;
  userProfile: UserProfile;
  matchState: MatchState;
  winStreak: number;
  onlineResult: OnlineMatchResult | null;
  /** Rounds the host just picked for a new online room; the lobby consumes it to create the room. */
  pendingRoomRounds: number | null;
  /**
   * The account (uid) with a match under way: solo from the first move, online once the match has started; cleared
   * when it ends. Saved, so a match abandoned by closing the app still counts as that account's loss at its next
   * sign-in or launch, like quitting it (and never another account's on the same phone).
   */
  matchInProgress: string | null;
  setMatchInProgress: (uid: string | null) => void;
  /** Screenshot of the result screen taken when Share was tapped (file URI on phones, data URI on web). */
  shareImage: string | null;
  shareDetails: CaptureDetails | null;
  setShareImage: (uri: string | null, details?: CaptureDetails) => void;
  setPendingRoomRounds: (rounds: number | null) => void;
  setOnlineResult: (result: OnlineMatchResult) => void;
  setUserSession: (session: any) => void;
  /** After the account is deleted: sign out and drop that account's saved profile and streak from the phone. */
  forgetAccount: (uid: string) => void;
  setUserProfile: (profile: UserProfile) => void;
  makeChoice: (choice: 'rock' | 'paper' | 'scissors') => void;
  resetMatch: () => void;
  resetScore: () => void;
  setGameMode: (mode: 'single' | 'multi') => void;
  setMaxRounds: (maxRounds: number) => void;
  incrementStreak: () => void;
  setWinStreak: (winStreak: number) => void;
  resetStreak: () => void;
}

const initialMatchState: MatchState = {
  userChoice: null,
  computerChoice: null,
  result: null,
  userScore: 0,
  computerScore: 0,
  round: 1,
  maxRounds: 3,
  gameMode: 'single',
};

export const useGameStore = create<GameStore>()(persist((set) => ({
  profiles: {},
  onboardingComplete: false,
  completeOnboarding: () => set({onboardingComplete:true}),
  userSession: null,
  userProfile: { username: "PLAYER", crowns: 0, gender: 'male' },
  matchState: initialMatchState,
  winStreak: 0,
  onlineResult: null,
  pendingRoomRounds: null,
  matchInProgress: null,
  setMatchInProgress: (matchInProgress) => set({ matchInProgress }),
  shareImage: null,
  shareDetails: null,
  setShareImage: (shareImage, details) => set({ shareImage, shareDetails: shareImage ? details ?? null : null }),
  setPendingRoomRounds: (pendingRoomRounds) => set({ pendingRoomRounds }),
  setOnlineResult: (onlineResult) => set((state) => ({
    onlineResult,
    winStreak: state.onlineResult?.roomId === onlineResult.roomId && state.onlineResult?.matchId === onlineResult.matchId
      ? state.winStreak
      : onlineResult.outcome === 'win' ? Math.min(state.winStreak + 1, STREAK_MAX) : onlineResult.outcome === 'lose' ? 0 : state.winStreak,
    matchState: { ...state.matchState, gameMode: 'multi', userScore: onlineResult.me.score, computerScore: onlineResult.opponent.score },
  })),
  setUserSession: (session) => set(state => {
    if (state.userSession?.uid === session?.uid) return {userSession:session};
    const profiles = {...state.profiles};
    if (state.userSession?.uid) profiles[state.userSession.uid] = {userProfile:state.userProfile,winStreak:state.winStreak};
    const saved = session?.uid ? profiles[session.uid] : undefined;
    return {userSession:session,profiles,userProfile:saved?.userProfile ?? {username:'PLAYER',crowns:0,gender:'male'},winStreak:saved?.winStreak ?? 0,onlineResult:null,shareImage:null,shareDetails:null,matchState:initialMatchState};
  }),
  forgetAccount: (uid) => set(state => {
    const profiles = {...state.profiles};
    delete profiles[uid];
    return {userSession:null,profiles,userProfile:{username:'PLAYER',crowns:0,gender:'male'},winStreak:0,onlineResult:null,shareImage:null,shareDetails:null,matchState:initialMatchState};
  }),
  setUserProfile: (profile) => set({ userProfile: profile }),
  makeChoice: (userChoice) => set((state) => {
    const choices: ('rock' | 'paper' | 'scissors')[] = ['rock', 'paper', 'scissors'];
    const computerChoice = choices[Math.floor(Math.random() * choices.length)];
    
    let result: GameResult = 'draw';
    if (userChoice !== computerChoice) {
      if (
        (userChoice === 'rock' && computerChoice === 'scissors') ||
        (userChoice === 'paper' && computerChoice === 'rock') ||
        (userChoice === 'scissors' && computerChoice === 'paper')
      ) {
        result = 'win';
      } else {
        result = 'lose';
      }
    }

    const nextUserScore = result === 'win' ? state.matchState.userScore + 1 : state.matchState.userScore;
    const nextComputerScore = result === 'lose' ? state.matchState.computerScore + 1 : state.matchState.computerScore;

    return {
      matchState: {
        ...state.matchState,
        userChoice,
        computerChoice,
        result,
        userScore: nextUserScore,
        computerScore: nextComputerScore,
        round: state.matchState.round + 1,
      }
    };
  }),
  resetMatch: () => set((state) => ({
    matchState: {
      ...state.matchState,
      userChoice: null,
      computerChoice: null,
      result: null,
    }
  })),
  resetScore: () => set((state) => ({
    matchState: {
      ...initialMatchState,
      gameMode: state.matchState.gameMode,
      maxRounds: state.matchState.maxRounds,
    }
  })),
  setGameMode: (gameMode) => set((state) => ({
    matchState: {
      ...state.matchState,
      gameMode,
    }
  })),
  setMaxRounds: (maxRounds) => set((state) => ({
    matchState: {
      ...state.matchState,
      maxRounds,
    }
  })),
  incrementStreak: () => set((state) => ({ winStreak: Math.min(state.winStreak + 1, STREAK_MAX) })),
  setWinStreak: (winStreak) => set({ winStreak: Math.min(STREAK_MAX, Math.max(0, winStreak)) }),
  resetStreak: () => set({ winStreak: 0 }),
}), {
  name:'rps-player-progress-v1',
  skipHydration:true,
  storage:createJSONStorage(()=>AsyncStorage),
  partialize: state => ({
    onboardingComplete:state.onboardingComplete,
    matchInProgress:state.matchInProgress,
    profiles:state.userSession?.uid ? {...state.profiles,[state.userSession.uid]:{userProfile:state.userProfile,winStreak:state.winStreak}} : state.profiles,
  }),
}));
