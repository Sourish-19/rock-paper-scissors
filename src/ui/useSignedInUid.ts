import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/lib/firebase';

/**
 * The signed-in player's uid: undefined while Firebase is still restoring the session (render nothing yet), null when
 * signed out. Screens take identity from here, never from route params, which a crafted link can set to anything.
 */
export function useSignedInUid(): string | null | undefined {
  const [uid, setUid] = useState<string | null | undefined>(() => auth.currentUser?.uid);
  useEffect(() => onAuthStateChanged(auth, user => setUid(user?.uid ?? null)), []);
  return uid;
}
