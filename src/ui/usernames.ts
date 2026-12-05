import { deleteDoc, doc, getDoc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { updateProfile, type User } from 'firebase/auth';
import { db } from '@/lib/firebase';

/**
 * Unique usernames. Each name is reserved as `usernames/{lowercased name}` holding only the owner's uid, so names
 * can be checked before sign-up (the collection is publicly readable) without exposing anyone's email.
 * Names are 3-6 characters (firestore.rules enforces the same); accounts made earlier may keep longer ones.
 *
 * Every account owns exactly one name, and its profile (`profiles/{uid}.username`) always names it: reserving or
 * renaming writes both in one transaction, and firestore.rules refuses a name the profile does not point to. The name
 * shown to an opponent in a room must be the player's own reserved name, so a display name set by other means
 * (Firebase's updateProfile, or a Google account's real name) never reaches another player.
 */
export const USERNAME_MAX = 6;
export const USERNAME_PATTERN = new RegExp(`^[A-Za-z0-9_]{3,${USERNAME_MAX}}$`);
export const USERNAME_HINT = `USE 3-${USERNAME_MAX} LETTERS,\nNUMBERS OR _ ONLY.`;
/** Names reserved before the 6-character limit (up to 12) stay valid for the accounts that own them. */
const LEGACY_PATTERN = /^[A-Za-z0-9_]{3,12}$/;
export class UsernameTakenError extends Error { constructor() { super('Username taken'); } }

const key = (name: string) => name.trim().toLowerCase();
const ref = (name: string) => doc(db, 'usernames', key(name));
const profileRef = (uid: string) => doc(db, 'profiles', uid);

/** What a brand-new profile starts with when a name is reserved before the profile exists. */
export type ProfileSeed = { gender: 'male' | 'female'; winStreak: number };

/** True when nobody else owns this name. */
export async function isUsernameAvailable(name: string, uid?: string) {
  const snapshot = await getDoc(ref(name));
  return !snapshot.exists() || snapshot.data().uid === uid;
}

/**
 * Reserves `name` for `uid`, optionally releasing `previous`, and points the profile at it, all in one transaction.
 * A profile that does not exist yet is created from `seed` (a new profile's streak starts at 0 or 1, as the rules
 * require). Throws UsernameTakenError.
 */
export async function reserveUsername(name: string, uid: string, previous?: string, seed?: ProfileSeed) {
  const shown = name.trim();
  await runTransaction(db, async transaction => {
    const wanted = await transaction.get(ref(shown));
    if (wanted.exists() && wanted.data().uid !== uid) throw new UsernameTakenError();
    const old = previous && key(previous) !== key(shown) ? await transaction.get(ref(previous)) : null;
    const profile = await transaction.get(profileRef(uid));
    if (!wanted.exists()) transaction.set(ref(shown), { uid, name: shown });
    if (old?.exists() && old.data().uid === uid) transaction.delete(ref(previous!));
    if (profile.exists()) transaction.update(profileRef(uid), { username: shown, updatedAt: serverTimestamp() });
    else transaction.set(profileRef(uid), {
      username: shown, gender: seed?.gender ?? 'male',
      winStreak: Math.min(1, Math.max(0, Math.floor(seed?.winStreak ?? 0))), updatedAt: serverTimestamp(),
    });
  });
}

/** Candidate names made from a display name (e.g. a Google account's name): letters and digits, upper case. */
function candidates(from: string): string[] {
  const base = from.toUpperCase().replace(/[^A-Z0-9_]/g, '');
  const digits = () => String(Math.floor(Math.random() * 100)).padStart(2, '0');
  const list: string[] = [];
  if (base.length >= 3) list.push(base.slice(0, USERNAME_MAX));
  const stem = base.length >= 2 ? base.slice(0, USERNAME_MAX - 2) : 'PLR';
  for (let i = 0; i < 8; i++) list.push(stem + digits());
  for (let i = 0; i < 4; i++) list.push('P' + String(Math.floor(Math.random() * 100000)).padStart(5, '0'));
  return list;
}

/**
 * Makes sure the signed-in account owns a reserved username and that its display name and profile use it; returns
 * that name. An account keeps a name it already owns (including an older name of up to 12 characters). Otherwise, as
 * for Google sign-ins, which arrive with the account's real name, a free name is reserved, made from the display
 * name (e.g. "SOURIS", or "SOUR42" when taken); the player can change it in Settings.
 */
export async function ensureReservedUsername(user: User, seed?: ProfileSeed): Promise<string> {
  const current = user.displayName?.trim() ?? '';
  // The profile names the account's reserved username. If the display name differs (a rename whose display-name
  // update failed), the profile's name wins and the display name is repaired.
  const saved = await getDoc(profileRef(user.uid));
  const linked = saved.exists() ? String(saved.data().username ?? '').trim() : '';
  if (linked && linked !== current && LEGACY_PATTERN.test(linked)) {
    const owned = await getDoc(ref(linked));
    if (owned.exists() && owned.data().uid === user.uid) {
      await updateProfile(user, { displayName: linked }).catch(() => {});
      return linked;
    }
  }
  if (LEGACY_PATTERN.test(current)) {
    const owned = await getDoc(ref(current));
    if (owned.exists() && owned.data().uid === user.uid) {
      const profile = await getDoc(profileRef(user.uid));
      if (!profile.exists() || profile.data().username !== current) await reserveUsername(current, user.uid, undefined, seed);
      return current;
    }
  }
  const tries = USERNAME_PATTERN.test(current) ? [current, ...candidates(current)] : candidates(current);
  for (const name of tries) {
    try {
      await reserveUsername(name, user.uid, undefined, seed);
      if (user.displayName !== name) await updateProfile(user, { displayName: name });
      return name;
    } catch (e) {
      if (!(e instanceof UsernameTakenError)) throw e;
    }
  }
  throw new Error('No free username');
}

/** Frees a name owned by `uid` (account deletion, or rolling back a just-created account). */
export async function releaseUsername(name: string, uid: string) {
  const snapshot = await getDoc(ref(name));
  if (snapshot.exists() && snapshot.data().uid === uid) await deleteDoc(ref(name));
}
