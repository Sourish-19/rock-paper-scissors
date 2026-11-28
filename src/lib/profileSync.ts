import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useGameStore } from '@/store/gameStore';

/**
 * Keeps the player's name, avatar and win streak in `profiles/{uid}` (firestore.rules: owner only), so they follow
 * the player to a reinstall or a new phone. On sign-in the saved profile wins; with none saved yet, the phone's
 * profile is uploaded. After that every change is saved, at most once a second. Offline, Firestore queues the write.
 */
type Snapshot = { username: string; gender: 'male' | 'female'; winStreak: number };
const profileRef = (uid: string) => doc(db, 'profiles', uid);
const current = (): Snapshot => {
  const { userProfile, winStreak } = useGameStore.getState();
  return { username: userProfile.username, gender: userProfile.gender ?? 'male', winStreak: Math.max(0, Math.floor(winStreak)) };
};
const same = (a: Snapshot | null, b: Snapshot) => !!a && a.username === b.username && a.gender === b.gender && a.winStreak === b.winStreak;

let started = false;
export function startProfileSync() {
  if (started) return;
  started = true;
  let uid: string | null = null;
  let ready = false;            // saves start only after the sign-in load, so a stale phone copy never overwrites
  let saved: Snapshot | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const save = () => {
    if (!uid || !ready) return;
    const next = current();
    if (same(saved, next)) return;
    saved = next;
    void setDoc(profileRef(uid), { ...next, updatedAt: serverTimestamp() }).catch(() => { saved = null; });
  };
  const load = async (forUid: string) => {
    ready = false; saved = null;
    try {
      const snapshot = await getDoc(profileRef(forUid));
      if (uid !== forUid) return;
      if (snapshot.exists()) {
        const remote = snapshot.data() as Snapshot;
        const store = useGameStore.getState();
        // Keep the account's display name (it is the reserved username); take avatar and streak from the cloud.
        store.setUserProfile({ ...store.userProfile, gender: remote.gender ?? store.userProfile.gender });
        store.setWinStreak(remote.winStreak ?? store.winStreak);
        saved = { ...remote, username: remote.username };
      }
    } catch { /* offline or rules not published: keep the phone's copy */ }
    if (uid !== forUid) return;
    ready = true;
    save();
  };

  const onChange = () => {
    const nextUid: string | null = useGameStore.getState().userSession?.uid ?? null;
    if (nextUid !== uid) {
      uid = nextUid;
      clearTimeout(timer);
      if (uid) void load(uid);
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(save, 1000);
  };
  useGameStore.subscribe(onChange);
  onChange();
}

/** Account deletion: remove the saved profile while the player can still prove it is theirs. */
export async function deleteSavedProfile(uid: string) {
  await deleteDoc(profileRef(uid));
}
