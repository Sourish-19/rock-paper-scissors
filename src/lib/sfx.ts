import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { useAudioStore } from '@/store/audioStore';

const SOURCES = {
  tap: require('../../assets/sounds/tap.wav'),
  select: require('../../assets/sounds/select-loud.wav'),
  countdown: require('../../assets/sounds/countdown-beep-loud.wav'),
  reveal: require('../../assets/sounds/hands-reveal-loud.wav'),
  roundWin: require('../../assets/sounds/round-win-loud.wav'),
  roundLoss: require('../../assets/sounds/round-loss-loud.wav'),
  roundDraw: require('../../assets/sounds/round-draw-loud.wav'),
  victoryJingle: require('../../assets/sounds/victory-jingle.wav'),
  victoryCrowd: require('../../assets/sounds/victory-crowd.wav'),
  starPop: require('../../assets/sounds/star-pop.wav'),
  defeatJingle: require('../../assets/sounds/defeat-jingle.wav'),
  defeatCrowd: require('../../assets/sounds/delete-account-logout-defeat-crowd.wav'),
  opponentFound: require('../../assets/sounds/opponent-found-loud.wav'),
  cameraSnap: require('../../assets/sounds/camera-snap.wav'),
  errorPopup: require('../../assets/sounds/error-popup.wav'),
  // CC0 from freesound.org: "8-Bit Text Blip - Medium Pitch" by SomeGuy22 (431326), "8-Bit Game Start" by Qvantor (878320).
  typing: require('../../assets/sounds/text-blip.mp3'),
  rematchRequest: require('../../assets/sounds/rematch-request.mp3'),
  // CC0 from freesound.org: "Objective Complete" by Jerimee (527530), "Game Start" by plasterbrain (243020).
  success: require('../../assets/sounds/success.mp3'),
  logoSting: require('../../assets/sounds/logo-sting.mp3'),
} as const;

export type Sfx = keyof typeof SOURCES;

// Quiet or odd-format recordings (whoosh, beep, select, opponent-found, round results) use louder copies (*-loud.wav)
// next to them: 44.1 kHz 16-bit, peak at 90%. The originals are kept as supplied.

/*
 * Each effect gets a few players ("voices"). A voice is rewound as soon as it finishes, so the next play()
 * starts at once instead of first seeking back from the end (which made sounds start late, especially on
 * Android); and a sound fired again while one voice is still sounding uses another voice, so nothing is cut off.
 * These players live for the whole app session, so they are deliberately never released.
 */
type Voice = { player: AudioPlayer; ready: boolean; startedAt: number };
const VOICES: Partial<Record<Sfx, number>> = { tap: 3, typing: 3, starPop: 3, select: 2, countdown: 2, reveal: 2, roundWin: 2, roundLoss: 2, roundDraw: 2, errorPopup: 2 };
const pools = new Map<Sfx, Voice[]>();

function makeVoice(name: Sfx): Voice {
  const voice: Voice = { player: createAudioPlayer(SOURCES[name]), ready: true, startedAt: 0 };
  voice.player.addListener('playbackStatusUpdate', status => {
    if (!status.didJustFinish) return;
    voice.player.pause();
    void voice.player.seekTo(0).then(() => { voice.ready = true; }, () => { voice.ready = true; });
  });
  return voice;
}

function pool(name: Sfx) {
  let voices = pools.get(name);
  if (!voices) { voices = Array.from({ length: VOICES[name] ?? 1 }, () => makeVoice(name)); pools.set(name, voices); }
  return voices;
}

/** Loads every effect up front, so the first tap or countdown beep isn't late. */
export function warmSfx() {
  // Our music and effects all mix: otherwise Android requests and drops audio focus between our own sounds.
  void setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' }).catch(() => {});
  try { (Object.keys(SOURCES) as Sfx[]).forEach(pool); } catch { /* audio unavailable: effects just stay silent */ }
}

/** Plays a sound effect from the start at the SOUND volume (0-5 in settings); silent when muted or at 0. */
export function playSfx(name: Sfx, gain = 1) {
  const { isMuted, soundVolume } = useAudioStore.getState();
  if (isMuted || soundVolume <= 0) return;
  try {
    const voices = pool(name);
    // A rewound voice plays instantly; if every voice is busy, restart the one that started longest ago.
    const voice = voices.find(v => v.ready) ?? voices.reduce((a, b) => (a.startedAt <= b.startedAt ? a : b));
    voice.player.volume = Math.min(1, soundVolume / 5 * gain);
    if (!voice.ready) void voice.player.seekTo(0).catch(() => {});
    voice.ready = false;
    voice.startedAt = Date.now();
    voice.player.play();
  } catch { /* never let a sound break the game */ }
}

let duckTimer: ReturnType<typeof setTimeout> | undefined;
/** Turns the background music down for `ms`, so a jingle can be heard over it. */
export function duckMusic(ms: number) {
  if (duckTimer) clearTimeout(duckTimer);
  useAudioStore.setState({ ducked: true });
  duckTimer = setTimeout(() => { duckTimer = undefined; useAudioStore.setState({ ducked: false }); }, ms);
}

let lastResult = 0;
/**
 * The match result's jingle over its crowd (victory cheer / defeat groan), with the music silenced meanwhile;
 * a drawn match reuses the drawn-round sound.
 * Played the moment the match is decided, so it starts with the screen change instead of after the result
 * screen has rendered. Calls within 3 s are ignored: the result screen calls it too, as a fallback.
 */
export function playResultSounds(outcome: 'win' | 'lose' | 'draw') {
  if (Date.now() - lastResult < 3000) return;
  lastResult = Date.now();
  if (outcome === 'draw') { playSfx('roundDraw'); return; }
  if (outcome === 'win') { duckMusic(5000); playSfx('victoryJingle'); playSfx('victoryCrowd', 0.8); }
  else { duckMusic(2500); playSfx('defeatJingle'); playSfx('defeatCrowd', 0.8); }
}
