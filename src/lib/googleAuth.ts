import Constants, { ExecutionEnvironment } from 'expo-constants';
import { GoogleAuthProvider, reauthenticateWithCredential, reauthenticateWithPopup, signInWithCredential, signInWithPopup, type User } from 'firebase/auth';
import { Platform } from 'react-native';
import { auth } from './firebase';

/**
 * Google sign-in on every platform. Web uses Firebase's popup. Android/iOS use the native Google account picker
 * (@react-native-google-signin/google-signin) and hand its ID token to Firebase. The native module is missing in
 * Expo Go, so it is loaded lazily and Expo Go reports `unavailable` instead of crashing.
 *
 * GOOGLE_WEB_CLIENT_ID is the "Web client (auto created by Google Service)" OAuth client of the Firebase project
 * (client_type 3 in google-services.json). It is a public identifier, not a secret.
 */
const GOOGLE_WEB_CLIENT_ID = '997687220059-sht2usjplsc2j6pf285me1k485nd2jqh.apps.googleusercontent.com';

export class GoogleSignInUnavailable extends Error {}
/** The player closed the account picker. Not an error worth a dialog. */
export class GoogleSignInCancelled extends Error {}

type NativeGoogle = typeof import('@react-native-google-signin/google-signin');
let native: NativeGoogle | null = null;
function nativeGoogle(): NativeGoogle {
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) throw new GoogleSignInUnavailable('Expo Go has no native Google sign-in');
  if (!native) {
    // A lazy require keeps Expo Go from touching the missing native module at startup.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    native = require('@react-native-google-signin/google-signin') as NativeGoogle;
    native.GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID });
  }
  return native;
}

async function nativeCredential() {
  const { GoogleSignin, isSuccessResponse, isErrorWithCode, statusCodes } = nativeGoogle();
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    // Always offer the account picker, even if an account was used before.
    await GoogleSignin.signOut().catch(() => {});
    const response = await GoogleSignin.signIn();
    if (!isSuccessResponse(response)) throw new GoogleSignInCancelled();
    if (!response.data.idToken) throw new Error('Google returned no ID token');
    return GoogleAuthProvider.credential(response.data.idToken);
  } catch (e) {
    if (e instanceof GoogleSignInCancelled) throw e;
    if (isErrorWithCode(e) && e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) throw new GoogleSignInUnavailable('Google Play services unavailable');
    throw e;
  }
}

export async function signInWithGoogle(): Promise<User> {
  if (Platform.OS === 'web') return (await signInWithPopup(auth, new GoogleAuthProvider())).user;
  return (await signInWithCredential(auth, await nativeCredential())).user;
}

/** Fresh sign-in proof before deleting an account. */
export async function reauthenticateWithGoogle(user: User) {
  if (Platform.OS === 'web') await reauthenticateWithPopup(user, new GoogleAuthProvider());
  else await reauthenticateWithCredential(user, await nativeCredential());
}

/** Forget the native Google session too, so the next sign-in shows the account picker. */
export async function signOutOfGoogle() {
  if (Platform.OS === 'web') return;
  try { await nativeGoogle().GoogleSignin.signOut(); } catch { /* Expo Go, or never signed in with Google */ }
}
