import { useEffect } from 'react';
import { useRouter } from 'expo-router';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { useGameStore } from '@/store/gameStore';

export default function Index() {
  const router = useRouter();
  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth,async user => {
    if (!useGameStore.persist.hasHydrated()) await useGameStore.persist.rehydrate();
    if (!active) return;
    const store = useGameStore.getState();
    store.setUserSession(user);
    const current = useGameStore.getState();
    if (user) store.setUserProfile({...current.userProfile,username:user.displayName || current.userProfile.username});
    router.replace(user ? '/home' : current.onboardingComplete ? '/login' : '/loading');
    });
    return ()=>{active=false;unsubscribe();};
  },[router]);
  return null;
}
