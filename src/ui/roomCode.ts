// Room codes. Dependency-free on purpose: the Firestore rules tests import this file directly.

/** Six digits, 100000-999999, as firestore.rules requires. */
export const ROOM_CODE_PATTERN = /^\d{6}$/;

const RANGE = 900000;
const SPACE = 2 ** 32;
const LIMIT = SPACE - (SPACE % RANGE);   // largest multiple of RANGE below 2^32: rejecting above it keeps codes uniform

/** A uniformly random six-digit code. `randomBytes(n)` must be a CSPRNG (expo-crypto's getRandomBytes in the app). */
export function roomCodeFrom(randomBytes: (n: number) => Uint8Array): string {
  for (;;) {
    const b = randomBytes(4);
    const x = b[0] * 2 ** 24 + b[1] * 2 ** 16 + b[2] * 2 ** 8 + b[3];
    if (x < LIMIT) return String(100000 + (x % RANGE));
  }
}

/**
 * Tries fresh codes until `claim(code)` creates a room with one, and returns that code (or null after `attempts`).
 * A code counts as taken when `claim` returns false (a room the caller can read already uses it) or when reading it
 * is refused: that is someone else's seated or expired room. The Spark plan never deletes expired rooms, so codes
 * must be retried, never reused. Other errors (offline...) are thrown.
 */
export async function claimFreshCode(nextCode: () => string, claim: (code: string) => Promise<boolean>, attempts = 8): Promise<string | null> {
  for (let i = 0; i < attempts; i++) {
    const code = nextCode();
    try {
      if (await claim(code)) return code;
    } catch (e) {
      if ((e as { code?: string }).code !== 'permission-denied') throw e;
    }
  }
  return null;
}
