import { useCallback } from 'react';
import { BackHandler } from 'react-native';
import { useFocusEffect } from 'expo-router';

/** Register only while this route is focused; covered screens must not consume Back. */
export function useAndroidBack(action: () => void) {
  useFocusEffect(useCallback(()=>{
    const subscription = BackHandler.addEventListener('hardwareBackPress',()=>{action();return true;});
    return ()=>subscription.remove();
  },[action]));
}
