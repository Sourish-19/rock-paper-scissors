import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { STREAK_MAX, useGameStore } from '@/store/gameStore';

/**
 * Keeps the player's name, avatar and win streak in `profiles/{uid}` (firestore.rules: owner only), so they follow
 * the player to a reinstall or a new phone. On sign-in the saved profile wins; with none saved yet, the phone's
 * profile is uploaded. After that every change is saved, at most once a second.
 *
 * The rules only let the streak stay the same, reset to 0, or go up by one at least 8 s after the profile's previous
 * write (a legitimate best-of-3 win takes ~9.9 s), capped at 999, and a new profile starts at 0 or 1. So the saved
 * streak follows the phone's one step at a time (e.g. after several offline wins), and a refused write is retried.
 */
type Snapshot = { username: string; gender: 'male' | 'female'; winStreak: number };
const STEP_GAP_MS = 8500;   // just over the rules' 8 s between streak increments
const RETRY_MS = 9000;
const profileRef = (uid: string) => doc(db, 'profiles', uid);
const current = (): Snapshot => {
  const { userProfile, winStreak } = useGameStore.getState();
  return { username: userProfile.username, gender: userProfile.gender ?? 'male', winStreak: Math.min(STREAK_MAX, Math.max(0, Math.floor(winStreak))) };
};
const same = (a: Snapshot | null, b: Snapshot) => !!a && a.username === b.username && a.gender === b.gender && a.winStreak === b.winStreak;

/** The streak the server may move to next, from the saved one (null: no profile yet) towards the phone's. */
function nextStreak(saved: number | null, local: number) {
  if (saved === null) return Math.min(local, 1);
  if (local > saved) return Math.min(saved + 1, STREAK_MAX);
  if (local === saved) return local;
  return local === 0 ? 0 : saved;   // the streak only ever goes down by resetting
}

/** The last streak known to be saved for the signed-in account (0 if none): room crowns may be at most this + 1. */
let synced: Snapshot | null = null;
export const syncedStreak = () => synced?.winStreak ?? 0;

let started = false;
export function startProfileSync() {
  if (started) return;
  started = true;
  let uid: string | null = null;
  let ready = false;            // saves start only after the sign-in load, so a stale phone copy never overwrites
  let known = false;            // whether `synced` reflects the server (after a refused write it is re-read)
  let writing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => { void save(); }, ms); };

  const fetchSaved = async (forUid: string) => {
    const snapshot = await getDoc(profileRef(forUid));
    if (uid !== forUid) return false;
    const data = snapshot.exists() ? snapshot.data() as Snapshot : null;
    synced = data && { username: data.username, gender: data.gender, winStreak: data.winStreak };
    known = true;
    return true;
  };

  const save = async () => {
    if (!uid || !ready || writing) return;
    const forUid = uid;
    try { if (!known && !(await fetchSaved(forUid))) return; }
    catch { schedule(RETRY_MS); return; }
    const local = current();
    const next = { ...local, winStreak: nextStreak(synced?.winStreak ?? null, local.winStreak) };
    if (!same(synced, next)) {
      writing = true;
      try {
        await setDoc(profileRef(forUid), { ...next, updatedAt: serverTimestamp() });
        if (uid === forUid) synced = next;
      } catch {
        // Refused (e.g. a step too soon after another profile write) or offline: re-read and try again shortly.
        writing = false;
        if (uid === forUid) { known = false; schedule(RETRY_MS); }
        return;
      }
      writing = false;
    }
    if (uid === forUid && local.winStreak > next.winStreak) schedule(STEP_GAP_MS);   // more steps to go
  };

  const load = async (forUid: string) => {
    ready = false; known = false; synced = null;
    try {
      if (await fetchSaved(forUid) && synced) {
        const remote: Snapshot = synced;
        const store = useGameStore.getState();
        // Keep the account's display name (it is the reserved username); take avatar and streak from the cloud.
        store.setUserProfile({ ...store.userProfile, gender: remote.gender ?? store.userProfile.gender });
        store.setWinStreak(remote.winStreak ?? store.winStreak);
      }
    } catch { /* offline: keep the phone's copy; the first save re-reads */ }
    if (uid !== forUid) return;
    // The app was closed in the middle of a solo match: that counts as a loss, like quitting it. Applied after the
    // cloud streak is taken, so the reset is what gets saved.
    const store = useGameStore.getState();
    if (store.soloMatchInProgress) { store.resetStreak(); store.setSoloMatchInProgress(false); }
    ready = true;
    void save();
  };

  const onChange = () => {
    const nextUid: string | null = useGameStore.getState().userSession?.uid ?? null;
    if (nextUid !== uid) {
      uid = nextUid;
      clearTimeout(timer);
      synced = null; known = false;
      if (uid) void load(uid);
      return;
    }
    schedule(1000);
  };
  useGameStore.subscribe(onChange);
  onChange();
}

/** Account deletion: remove the saved profile while the player can still prove it is theirs. */
export async function deleteSavedProfile(uid: string) {
  await deleteDoc(profileRef(uid));
}
