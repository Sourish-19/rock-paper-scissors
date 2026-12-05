import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import type { Move } from './online';

/**
 * Commit-reveal for online moves (enforced by firestore.rules): the room first holds only
 * sha256("<move>:<secret>"), and the move and secret are written after both players have committed.
 * The secret is kept on the phone (and survives an app restart) until the round is revealed.
 */
export type MoveSecret = { move: Move; salt: string };
const key = (code: string, matchId: number, round: number) => `rps-move:${code}:${matchId}:${round}`;
const toHex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

/** sha256("<move>:<salt>"), the commitment the room holds until the reveal. */
export async function commitOf(secret: MoveSecret) {
  return (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${secret.move}:${secret.salt}`)).toLowerCase();
}

/** A fresh secret for `move` (not stored yet: see storeMoveSecret). */
export function newMoveSecret(move: Move): MoveSecret {
  return { move, salt: toHex(Crypto.getRandomBytes(16)) };
}

/**
 * Keeps the secret for this round on the phone (and across an app restart) until it is revealed. Stored only once
 * the room is known to hold no commit of ours yet, so a commit retried after an ambiguous network error, which may
 * already be on the server, never loses the secret that matches it.
 */
export async function storeMoveSecret(code: string, matchId: number, round: number, secret: MoveSecret) {
  memory.set(key(code, matchId, round), secret);
  try { await AsyncStorage.setItem(key(code, matchId, round), JSON.stringify(secret)); } catch { /* memory copy still works */ }
}

const memory = new Map<string, MoveSecret>();
export async function loadMoveSecret(code: string, matchId: number, round: number): Promise<MoveSecret | null> {
  const k = key(code, matchId, round);
  if (memory.has(k)) return memory.get(k)!;
  try {
    const raw = await AsyncStorage.getItem(k);
    return raw ? JSON.parse(raw) as MoveSecret : null;
  } catch { return null; }
}

/** Sign-out: drop every stored move secret, so nothing of the last player's matches stays on the phone. */
export async function forgetAllMoveSecrets() {
  memory.clear();
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter(k => k.startsWith('rps-move:'));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  } catch { /* nothing to clean */ }
}

export async function forgetMoveSecret(code: string, matchId: number, round: number) {
  const k = key(code, matchId, round);
  memory.delete(k);
  try { await AsyncStorage.removeItem(k); } catch { /* nothing to clean */ }
}
