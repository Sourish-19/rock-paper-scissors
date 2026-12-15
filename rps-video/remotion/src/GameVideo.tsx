import React from 'react';
import {
  AbsoluteFill, Audio, Img, OffthreadVideo, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig,
} from 'remotion';

/**
 * A 1080x1920 promo for the Rock Paper Scissors game: intro, real gameplay recorded from the web build (a solo
 * match won 2-1, the victory and defeat screens, an online duel result), and an outro with where to play.
 * Sound effects are the game's own, placed on the moments they fire in the game (times from the recording).
 */
export const FPS = 30;

type Segment = { id: string; dur: number; clip?: string; from?: number; caption?: string[] };
export const SEGMENTS: Segment[] = [
  { id: 'intro', dur: 2.6 },
  { id: 'home', clip: 'home', from: 0.6, dur: 3.0, caption: ['THE CLASSIC GAME', 'IN PIXEL ART'] },
  { id: 'round1', clip: 'match', from: 1.0, dur: 5.4, caption: ['BEAT THE BOT'] },
  { id: 'round3', clip: 'match', from: 11.0, dur: 5.4, caption: ['FIRST TO', 'TWO WINS'] },
  { id: 'victory', clip: 'match', from: 16.4, dur: 4.8, caption: ['BUILD YOUR', 'WIN STREAK'] },
  { id: 'online', clip: 'online', from: 0.3, dur: 4.0, caption: ['DUEL YOUR', 'FRIENDS ONLINE'] },
  { id: 'defeat', clip: 'defeat', from: 0.3, dur: 2.6, caption: ['OR TRY', 'AGAIN...'] },
  { id: 'outro', dur: 4.2 },
];
const starts: Record<string, number> = {};
let acc = 0;
for (const s of SEGMENTS) { starts[s.id] = acc; acc += s.dur; }
export const TOTAL_SECONDS = acc;
const seg = (id: string) => SEGMENTS.find(s => s.id === id)!;
/** Absolute video time of a moment `t` (seconds) inside segment `id`'s source clip. */
const at = (id: string, t: number) => starts[id] + (t - (seg(id).from ?? 0));

// The game's own sounds, where they fire (match taps at 1.51 s and 11.45 s; count 1-2-3 every 0.6 s, SHOOT at
// +1.8 s, the round result at +3.35 s; the victory screen at 16.42 s with its stars popping 0.7 s later).
const roundSounds = (id: string, tap: number) => [
  { src: 'select-loud.wav', t: at(id, tap), v: 0.7 },
  { src: 'countdown-beep-loud.wav', t: at(id, tap), v: 0.55 },
  { src: 'countdown-beep-loud.wav', t: at(id, tap + 0.6), v: 0.55 },
  { src: 'countdown-beep-loud.wav', t: at(id, tap + 1.2), v: 0.55 },
  { src: 'hands-reveal-loud.wav', t: at(id, tap + 1.8), v: 0.8 },
  { src: 'round-win-loud.wav', t: at(id, tap + 3.35), v: 0.8 },
];
const SFX = [
  { src: 'logo-sting.mp3', t: 0.15, v: 0.9 },
  ...roundSounds('round1', 1.51),
  ...roundSounds('round3', 11.45),
  { src: 'victory-jingle.wav', t: at('victory', 16.42), v: 0.9 },
  { src: 'victory-crowd.wav', t: at('victory', 16.42), v: 0.6 },
  ...[0, 1, 2].map(i => ({ src: 'star-pop.wav', t: at('victory', 16.42 + 0.7 + i * 0.16), v: 0.6 })),
  { src: 'opponent-found-loud.wav', t: starts.online + 0.15, v: 0.7 },
  { src: 'defeat-jingle.wav', t: starts.defeat + 0.1, v: 0.85 },
  { src: 'success.mp3', t: starts.outro + 0.5, v: 0.9 },
];

const FONT = 'PressStart, monospace';
const pixel: React.CSSProperties = { imageRendering: 'pixelated' };
/** Yellow pixel text with a black outline and drop shadow, like the game's labels. */
const Pixel: React.FC<{ size: number; color?: string; children: React.ReactNode; style?: React.CSSProperties }> = ({ size, color = '#ffda00', children, style }) => (
  <div style={{
    fontFamily: FONT, fontSize: size, color, lineHeight: 1.45, textAlign: 'center', whiteSpace: 'pre',
    WebkitTextStroke: `${Math.round(size / 6)}px #000`, paintOrder: 'stroke fill',
    textShadow: `${Math.round(size / 9)}px ${Math.round(size / 9)}px 0 #000`, ...style,
  }}>{children}</div>
);

/** The game's sky with two clouds drifting across it, behind everything. */
const Sky: React.FC = () => {
  const frame = useCurrentFrame();
  const drift = (speed: number, start: number, width: number) => ((start + frame * speed) % (1080 + width)) - width;
  return (
    <AbsoluteFill>
      <Img src={staticFile('art/general_Sky.png')} style={{ ...pixel, position: 'absolute', width: 1080, height: 2341, top: -210 - frame * 0.08 }} />
      <Img src={staticFile('art/general_cloud_2.png')} style={{ ...pixel, position: 'absolute', width: 560, top: 1500, left: drift(1.1, 200, 560), opacity: 0.95 }} />
      <Img src={staticFile('art/general_cloud_1.png')} style={{ ...pixel, position: 'absolute', width: 760, top: 120, left: 1080 - drift(0.8, 500, 760) - 760, opacity: 0.95 }} />
    </AbsoluteFill>
  );
};

/** The phone-shaped frame the gameplay plays in: a gold pixel border, like the game's panels. */
const PHONE = { w: 700, h: Math.round(700 * 1704 / 786), x: 190, y: 262 };
const PhoneFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 14, stiffness: 120 } });
  return (
    <div style={{
      position: 'absolute', left: PHONE.x - 22, top: PHONE.y - 22, width: PHONE.w + 44, height: PHONE.h + 44,
      transform: `translateY(${interpolate(enter, [0, 1], [1400, 0])}px)`,
    }}>
      <div style={{ position: 'absolute', inset: 0, background: '#000', borderRadius: 36 }} />
      <div style={{ position: 'absolute', inset: 8, background: '#ffd600', borderRadius: 30, boxShadow: 'inset 0 -8px 0 #efa900' }} />
      <div style={{ position: 'absolute', inset: 22, background: '#000', borderRadius: 20, overflow: 'hidden' }}>{children}</div>
    </div>
  );
};

/** A caption that pops in at the top for its segment. */
const Caption: React.FC<{ lines: string[] }> = ({ lines }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 10, stiffness: 180 } });
  return (
    <div style={{ position: 'absolute', top: 40, left: 0, width: 1080, height: 200, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ transform: `scale(${interpolate(pop, [0, 1], [0.4, 1])})`, opacity: Math.min(1, pop * 2) }}>
        <Pixel size={lines.length > 1 ? 50 : 62}>{lines.join('\n')}</Pixel>
      </div>
    </div>
  );
};

const Intro: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  // The logo artwork already includes its rock, paper and scissors, so nothing else is added around it.
  const logo = spring({ frame: frame - 4, fps, config: { damping: 9, stiffness: 140 } });
  return (
    <AbsoluteFill>
      <Img src={staticFile('art/home_screen_logo.png')} style={{
        ...pixel, position: 'absolute', width: 900, left: 90, top: 560,
        transform: `scale(${interpolate(logo, [0, 1], [0.2, 1])}) rotate(${interpolate(logo, [0, 1], [-12, 0])}deg)`, opacity: Math.min(1, logo * 2),
      }} />
      <Sequence from={Math.round(1.1 * fps)}>
        <div style={{ position: 'absolute', top: 1380, width: 1080 }}><Pixel size={40} color="#fff">{'ROCK. PAPER.\nSCISSORS. SHOOT!'}</Pixel></div>
      </Sequence>
    </AbsoluteFill>
  );
};

const Outro: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = (delay: number) => spring({ frame: frame - delay, fps, config: { damping: 11, stiffness: 150 } });
  const line = (delay: number, node: React.ReactNode, top: number) => (
    <div style={{ position: 'absolute', top, width: 1080, transform: `scale(${interpolate(pop(delay), [0, 1], [0.3, 1])})`, opacity: Math.min(1, pop(delay) * 2) }}>{node}</div>
  );
  return (
    <AbsoluteFill>
      <Img src={staticFile('art/home_screen_logo.png')} style={{ ...pixel, position: 'absolute', width: 640, left: 220, top: 240, transform: `scale(${interpolate(pop(0), [0, 1], [0.5, 1])})` }} />
      {line(8, <Pixel size={92}>PLAY FREE</Pixel>, 860)}
      {line(16, <Pixel size={34} color="#fff">{'ANDROID  -  BROWSER  -  IPHONE'}</Pixel>, 1060)}
      {line(24, <div style={{ display: 'flex', justifyContent: 'center' }}><div style={{ background: '#ffd600', border: '8px solid #000', borderRadius: 18, padding: '30px 36px' }}><Pixel size={30} color="#fff">{'sourish-19.itch.io/\nrock-paper-scissors'}</Pixel></div></div>, 1220)}
    </AbsoluteFill>
  );
};

const Gameplay: React.FC = () => {
  const { fps } = useVideoConfig();
  const playing = SEGMENTS.filter(s => s.clip);
  const first = starts[playing[0].id], last = starts[playing[playing.length - 1].id] + playing[playing.length - 1].dur;
  return (
    <Sequence from={Math.round(first * fps)} durationInFrames={Math.round((last - first) * fps)}>
      <PhoneFrame>
        {playing.map(s => (
          <Sequence key={s.id} from={Math.round((starts[s.id] - first) * fps)} durationInFrames={Math.round(s.dur * fps)}>
            <OffthreadVideo src={staticFile(`clips/${s.clip}.mp4`)} startFrom={Math.round((s.from ?? 0) * fps)} muted style={{ width: PHONE.w, height: PHONE.h }} />
          </Sequence>
        ))}
      </PhoneFrame>
      <div style={{ position: 'absolute', top: 1815, width: 1080 }}><Pixel size={26} color="#fff">sourish-19.itch.io</Pixel></div>
    </Sequence>
  );
};

/** Music under everything, dipped while the logo sting and the result jingles play, faded out at the end. */
const Music: React.FC = () => {
  const { fps } = useVideoConfig();
  const dips = [[0, 1.6], [at('victory', 16.42), at('victory', 16.42) + 2.6], [starts.defeat, starts.defeat + 1.5], [starts.outro + 0.4, starts.outro + 1.6]];
  return (
    <Audio src={staticFile('sfx/battle_bgm.mp3')} volume={f => {
      const t = f / fps;
      const dipped = dips.some(([a, b]) => t >= a && t <= b);
      const fade = interpolate(t, [0, 0.4, TOTAL_SECONDS - 1.2, TOTAL_SECONDS], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
      return (dipped ? 0.1 : 0.32) * fade;
    }} />
  );
};

export const GameVideo: React.FC = () => {
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill style={{ backgroundColor: '#0087ed' }}>
      <Sky />
      <Sequence durationInFrames={Math.round(seg('intro').dur * fps)}><Intro /></Sequence>
      <Gameplay />
      {SEGMENTS.filter(s => s.caption).map(s => (
        <Sequence key={s.id} from={Math.round(starts[s.id] * fps)} durationInFrames={Math.round(s.dur * fps)}><Caption lines={s.caption!} /></Sequence>
      ))}
      <Sequence from={Math.round(starts.outro * fps)}><Outro /></Sequence>
      <Music />
      {SFX.map((s, i) => (
        <Sequence key={i} from={Math.max(0, Math.round(s.t * fps))}><Audio src={staticFile(`sfx/${s.src}`)} volume={s.v} /></Sequence>
      ))}
    </AbsoluteFill>
  );
};
