import { useEffect, useMemo, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';

/**
 * A looping hover offset in whole canvas pixels, so floating artwork steps like a retro sprite instead of gliding.
 * `rise` keeps it at or above its designed position (lifting off and settling back); otherwise it bobs ±amplitude.
 */
export function useHover({ amplitude, period, phase = 0, rise = false }: { amplitude: number; period: number; phase?: number; rise?: boolean }) {
  const [time] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(time, { toValue: 1, duration: period, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' }));
    loop.start();
    return () => loop.stop();
  }, [time, period]);
  return useMemo(() => {
    const samples = 48, inputRange: number[] = [], outputRange: number[] = [];
    for (let i = 0; i < samples; i++) {
      const angle = 2 * Math.PI * (i / samples + phase);
      const offset = Math.round(rise ? -amplitude * (1 - Math.cos(angle)) / 2 : amplitude * Math.sin(angle));
      // Hold each value for its whole slice: a step function, not a linear blend between samples.
      inputRange.push(i / samples, (i + 1) / samples - 1e-4);
      outputRange.push(offset, offset);
    }
    return time.interpolate({ inputRange, outputRange, extrapolate: 'clamp' });
  }, [time, amplitude, phase, rise]);
}
