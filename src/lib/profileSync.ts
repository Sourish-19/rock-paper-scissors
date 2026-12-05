import AsyncStorage from '@react-native-async-storage/async-storage';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { STREAK_MAX, useGameStore } from '@/store/gameStore';

/**
 * Keeps the player's name, avatar and win streak in `profiles/{uid}` (firestore.rules: owner only), so they follow
 * the player to a reinstall or a new phone. On sign-in the saved profile wins, except for a streak this phone has not
 * got saved yet (see below); with none saved yet, the phone's profile is uploaded. After that every change is saved,
 * at most once a second.
 *
 * The rules only let the streak stay the same, reset to 0, or go up by one at least 8 s after the profile's previous
 * write (a legitimate best-of-3 win takes ~9.9 s), capped at 999, and a new profile starts at 0 or 1. So the saved
 * streak follows the phone's one step at a time, a lower phone streak is saved as a reset first, and a refused write
 * is retried.
 *
 * A streak the cloud has not confirmed yet (a loss played offline, or wins still being stepped up) is kept on the
 * phone per account (`rps-streak-pending:<uid>`, just a number; kept across log-outs). At the next sign-in it wins
 * over the cloud's copy, so killing the app or logging out can't undo a loss.
 */
type Snapshot = { username: string; gender: 'male' | 'female'; winStreak: number };
const STEP_GAP_MS = 8500;   // just over the rules' 8 s between streak increments
const RETRY_MS = 9000;
const profileRef = (uid: string) => doc(db, 'profiles', uid);
const pendingKey = (uid: string) => `rps-streak-pending:${uid}`;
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
  return 0;   // the phone is lower: there was a loss since; save the reset first, then step up again
}

/** The last streak known to be saved for the signed-in account (0 if none): room crowns may be at most this + 1. */
let synced: Snapshot | null = null;
export const syncedStreak = () => synced?.winStreak ?? 0;

/** Account deletion: drop this phone's unsaved-streak note for the account. */
export async function forgetPendingStreak(uid: string) {
  try { await AsyncStorage.removeItem(pendingKey(uid)); } catch { /* nothing to clean */ }
}

let started = false;
export function startProfileSync() {
  if (started) return;
  started = true;
  let uid: string | null = null;
  let ready = false;            // saves start only after the sign-in load, so a stale phone copy never overwrites
  let known = false;            // whether `synced` reflects the server (after a refused write it is re-read)
  let writing = false;
  let pendingNoted: number | null = null;   // what `rps-streak-pending:<uid>` holds (null: nothing pending)
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => { void save(); }, ms); };

  // Note (or clear) the phone's streak while it differs from the saved one.
  const notePending = (forUid: string) => {
    const local = current().winStreak;
    const value = known && synced?.winStreak === local ? null : local;
    if (value === pendingNoted) return;
    pendingNoted = value;
    void (value === null ? AsyncStorage.removeItem(pendingKey(forUid)) : AsyncStorage.setItem(pendingKey(forUid), String(value))).catch(() => {});
  };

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
    if (uid !== forUid) return;
    notePending(forUid);
    // Changes made while the write was in flight, or more streak steps to go, are picked up here.
    const now = current();
    if (now.winStreak > (synced?.winStreak ?? 0)) schedule(STEP_GAP_MS);
    else if (!same(synced, now)) schedule(1000);
  };

  const load = async (forUid: string) => {
    ready = false; known = false; synced = null;
    let pending: number | null = null;
    try {
      const raw = await AsyncStorage.getItem(pendingKey(forUid));
      pending = raw === null || !/^\d+$/.test(raw) ? null : Math.min(STREAK_MAX, Number(raw));
    } catch { /* no note */ }
    pendingNoted = pending;
    try {
      if (await fetchSaved(forUid) && synced) {
        const remote: Snapshot = synced;
        const store = useGameStore.getState();
        // Keep the account's display name (it is the reserved username); take the avatar from the cloud, and the
        // streak too unless this phone has one the cloud hasn't confirmed yet.
        store.setUserProfile({ ...store.userProfile, gender: remote.gender ?? store.userProfile.gender });
        store.setWinStreak(pending ?? remote.winStreak ?? store.winStreak);
      } else if (pending !== null) useGameStore.getState().setWinStreak(pending);
    } catch {
      if (pending !== null) useGameStore.getState().setWinStreak(pending);   // offline: the phone's note still counts
    }
    if (uid !== forUid) return;
    // This account abandoned a match (closed the app mid-match): that counts as a loss, like quitting it. Applied
    // after the streak is loaded, so the reset is what gets saved.
    const store = useGameStore.getState();
    if (store.matchInProgress === forUid) { store.resetStreak(); store.setMatchInProgress(null); }
    ready = true;
    void save();
  };

  const onChange = () => {
    const nextUid: string | null = useGameStore.getState().userSession?.uid ?? null;
    if (nextUid !== uid) {
      uid = nextUid;
      clearTimeout(timer);
      synced = null; known = false; pendingNoted = null;
      if (uid) void load(uid);
      return;
    }
    // Note an unsaved streak right away (the save itself waits a second), so a kill in between can't lose it.
    if (uid && ready) notePending(uid);
    schedule(1000);
  };
  useGameStore.subscribe(onChange);
  onChange();
}

/** Account deletion: remove the saved profile while the player can still prove it is theirs. */
export async function deleteSavedProfile(uid: string) {
  await deleteDoc(profileRef(uid));
}
