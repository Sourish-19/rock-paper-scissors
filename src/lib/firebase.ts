import { initializeApp, getApp, getApps } from 'firebase/app';
// @ts-ignore
import { initializeAuth, getReactNativePersistence, getAuth, connectAuthEmulator } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

const firebaseConfig = {
  apiKey: "AIzaSyBbJStjaM4xvoWgFaIXuEvibfmxRebQDjU",
  authDomain: "rock-paper-scissors-8e52b.firebaseapp.com",
  projectId: "rock-paper-scissors-8e52b",
  storageBucket: "rock-paper-scissors-8e52b.firebasestorage.app",
  messagingSenderId: "997687220059",
  appId: "1:997687220059:web:fe73ba7100ed4becb86c7e",
  measurementId: "G-PJWTRHXTT2"
};

let app;
if (getApps().length === 0) {
  app = initializeApp(firebaseConfig);
} else {
  app = getApp();
}

let auth: any;
if (Platform.OS === 'web') {
  auth = getAuth(app);
} else {
  auth = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage)
  });
}

const db = getFirestore(app);

// Local testing only: EXPO_PUBLIC_FIREBASE_EMULATOR=127.0.0.1 points the app at the Auth and Firestore emulators
// (firebase.json), so test accounts and rooms never touch the live project. Unset in every real build.
const emulatorHost = process.env.EXPO_PUBLIC_FIREBASE_EMULATOR;
if (emulatorHost) {
  connectAuthEmulator(auth, `http://${emulatorHost}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, emulatorHost, 8080);
}

export { auth, db };
