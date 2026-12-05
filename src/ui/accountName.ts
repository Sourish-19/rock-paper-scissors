import type { User } from 'firebase/auth';
import { useGameStore } from '@/store/gameStore';
import { ensureReservedUsername } from './usernames';

/**
 * Gives the signed-in account its reserved username (see ensureReservedUsername) and shows it in the app. Used at
 * sign-in, when a saved session is restored, and before entering an online room. Returns the name.
 */
export async function adoptReservedUsername(user: User): Promise<string> {
  const { userProfile, winStreak } = useGameStore.getState();
  const name = await ensureReservedUsername(user, { gender: userProfile.gender ?? 'male', winStreak });
  const store = useGameStore.getState();
  if (store.userSession?.uid === user.uid && store.userProfile.username !== name) store.setUserProfile({ ...store.userProfile, username: name });
  return name;
}
