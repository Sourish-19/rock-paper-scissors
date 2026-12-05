import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The codes of the last few rooms this account created or joined, kept on this phone only. Account deletion uses
 * them to remove or leave those rooms (rooms cannot be listed, and the Spark plan never deletes old ones for us).
 */
const MAX = 5;
const key = (uid: string) => `rps-rooms:${uid}`;

export async function roomsOf(uid: string): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(key(uid));
    const codes = raw ? JSON.parse(raw) : [];
    return Array.isArray(codes) ? codes.filter((c): c is string => typeof c === 'string') : [];
  } catch { return []; }
}

export async function rememberRoom(uid: string, code: string) {
  if (!uid || !code) return;
  const codes = [code, ...(await roomsOf(uid)).filter(c => c !== code)].slice(0, MAX);
  try { await AsyncStorage.setItem(key(uid), JSON.stringify(codes)); } catch { /* best effort */ }
}

export async function forgetRooms(uid: string) {
  try { await AsyncStorage.removeItem(key(uid)); } catch { /* nothing to clean */ }
}
