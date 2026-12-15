import React from 'react';
import {
  AbsoluteFill, Audio, Easing, Img, OffthreadVideo, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig,
} from 'remotion';

/**
 * The LinkedIn cut (1080x1350, 4:5 feed format, ~32 s), on the same beat grid as the advert (150 BPM: a beat every
 * 0.4 s). The shorter frame uses a split layout for the gameplay: the phone on the right, big stacked captions on the
 * left (feed videos autoplay muted, so the captions tell the story), and the credit says what it was built with.
 */
const H = 1350;
export const LI_FPS = 30;
const BEAT = 0.4;

type Seg = { id: string; start: number; dur: number; clip?: string; from?: number; caption?: string[] };
const SEGS: Seg[] = [
  { id: 'hook', start: 0, dur: 3.2 },
  { id: 'logo', start: 3.2, dur: 1.6 },
  { id: 'home', start: 4.8, dur: 2.4, clip: 'home', from: 0.8, caption: ['THE', 'CLASSIC.', 'LEVELED', 'UP.'] },
  { id: 'round1', start: 7.2, dur: 4.0, clip: 'match', from: 1.3, caption: ['BEAT', 'THE', 'BOT'] },
  { id: 'round3', start: 11.2, dur: 5.2, clip: 'match', from: 11.2, caption: ['FIRST', 'TO', 'TWO', 'WINS'] },
  { id: 'victory', start: 16.4, dur: 3.2, clip: 'match', from: 16.4, caption: ['STACK', 'YOUR', 'STREAK'] },
  { id: 'online', start: 19.6, dur: 3.2, clip: 'online', from: 0.4, caption: ['1V1', 'YOUR', 'FRIENDS'] },
  { id: 'defeat', start: 22.8, dur: 2.0, clip: 'defeat', from: 0.4, caption: ['LOST?', 'RUN IT', 'BACK'] },
  { id: 'credit', start: 24.8, dur: 3.2 },
  { id: 'cta', start: 28.0, dur: 4.0 },
];
export const LI_SECONDS = SEGS[SEGS.length - 1].start + SEGS[SEGS.length - 1].dur;
const S = Object.fromEntries(SEGS.map(s => [s.id, s])) as Record<string, Seg>;
/** Video time of moment `t` of segment `id`'s source clip. */
const at = (id: string, t: number) => S[id].start + (t - (S[id].from ?? 0));
const f = (sec: number) => Math.round(sec * LI_FPS);

// Gameplay moments (from the recording): taps at 1.51 s and 11.45 s in the match clip; a reveal 2.7 s after a tap.
const REVEALS = [at('round1', 1.51 + 2.7), at('round3', 11.45 + 2.7)];
const CUTS = ['round1', 'round3', 'online', 'defeat'].map(id => S[id].start);   // pixel wipes inside the phone
const PUNCHES = [...REVEALS, S.home.start, ...CUTS, at('victory', 16.42)];

// ---------------------------------------------------------------------------------------------------- helpers
const FONT = 'PressStart, monospace';
const pixel: React.CSSProperties = { imageRendering: 'pixelated' };
/**
 * Text in the game's UI style, the same on every label whatever its size: a 2 px black outline, and the same text
 * again underneath in black (outline included), 2 px right and 2 px down. "2 px" is in the game's 393-wide canvas,
 * so x1080/393 in this 1080-wide video. (A text stroke is centred on the glyph edge; drawn under the fill, only its
 * outer half shows, hence twice the width.)
 */
const UI = 1080 / 393;
const OUTLINE = 2 * UI, SHADOW = 2 * UI;
const Pixel: React.FC<{ size: number; color?: string; children: React.ReactNode; style?: React.CSSProperties }> = ({ size, color = '#ffda00', children, style }) => {
  const text: React.CSSProperties = {
    fontFamily: FONT, fontSize: size, lineHeight: 1.4, textAlign: 'center', whiteSpace: 'pre',
    WebkitTextStroke: `${OUTLINE * 2}px #000`, paintOrder: 'stroke fill',
  };
  return (
    <div style={{ position: 'relative', ...style }}>
      <div aria-hidden style={{ ...text, color: '#000', position: 'absolute', inset: 0, transform: `translate(${SHADOW}px, ${SHADOW}px)` }}>{children}</div>
      <div style={{ ...text, color, position: 'relative' }}>{children}</div>
    </div>
  );
};
/** 1 right at `t0`, decaying to 0 (for punches, flashes and shakes). */
const impulse = (t: number, t0: number, rate = 7) => (t < t0 ? 0 : Math.exp(-(t - t0) * rate));
const sumImpulse = (t: number, times: number[], rate?: number) => times.reduce((a, t0) => a + impulse(t, t0, rate), 0);
const shake = (frame: number, amount: number) => ({ x: Math.sin(frame * 2.7) * amount, y: Math.cos(frame * 3.3) * amount });

// ---------------------------------------------------------------------------------------------------- background
const Sky: React.FC<{ dim?: number }> = ({ dim = 0 }) => {
  const frame = useCurrentFrame();
  const drift = (speed: number, start: number, width: number) => ((start + frame * speed) % (1080 + width)) - width;
  return (
    <AbsoluteFill>
      <Img src={staticFile('art/general_Sky.png')} style={{ ...pixel, position: 'absolute', width: 1080, height: 2341, top: -500 - frame * 0.15 }} />
      <Img src={staticFile('art/general_cloud_2.png')} style={{ ...pixel, position: 'absolute', width: 540, top: 1030, left: drift(2.2, 200, 540) }} />
      <Img src={staticFile('art/general_cloud_1.png')} style={{ ...pixel, position: 'absolute', width: 700, top: 40, left: 1080 - drift(1.6, 500, 700) - 700 }} />
      <AbsoluteFill style={{ background: `radial-gradient(ellipse at center, rgba(0,0,0,0) 45%, rgba(0,20,60,${0.45 + dim}) 100%)` }} />
    </AbsoluteFill>
  );
};

/** Square pixel confetti falling (victory). */
const Confetti: React.FC<{ count?: number }> = ({ count = 70 }) => {
  const frame = useCurrentFrame();
  const colors = ['#ffda00', '#ffffff', '#ff4d4d', '#7bcc00', '#3fa9ff', '#efa900'];
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      {Array.from({ length: count }, (_, i) => {
        const seed = Math.sin(i * 12.9898) * 43758.5453, r = seed - Math.floor(seed);
        const x = (i * 97) % 1080, size = 14 + Math.round(r * 14), speed = 9 + r * 10;
        const y = -60 - (i % 9) * 90 + frame * speed;
        return <div key={i} style={{ position: 'absolute', left: x + Math.sin(frame / 8 + i) * 30, top: y, width: size, height: size, background: colors[i % colors.length], border: '3px solid #000', transform: `rotate(${(frame * 6 + i * 40) % 360}deg)` }} />;
      })}
    </AbsoluteFill>
  );
};

/** A pixel-square wipe centred on time `t0` (seconds, inside the parent sequence), covering then revealing. */
const PixelWipe: React.FC<{ t0: number; cols?: number; rows?: number; w: number; h: number }> = ({ t0, cols = 8, rows = 17, w, h }) => {
  const frame = useCurrentFrame();
  const t = frame / LI_FPS, half = 0.2;
  if (t < t0 - half || t > t0 + half) return null;
  const p = (t - (t0 - half)) / (2 * half);   // 0..1
  const cw = w / cols, ch = h / rows;
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      {Array.from({ length: cols * rows }, (_, i) => {
        const c = i % cols, r = Math.floor(i / cols), delay = (c + r) / (cols + rows) * 0.35;
        const cover = interpolate(p, [delay, delay + 0.3], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
        const reveal = interpolate(p, [0.5 + delay, 0.5 + delay + 0.3], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
        const s = Math.max(0, cover - reveal);
        return <div key={i} style={{ position: 'absolute', left: c * cw, top: r * ch, width: cw + 1, height: ch + 1, background: (c + r) % 2 ? '#ffda00' : '#ffcf00', transform: `scale(${s})` }} />;
      })}
    </AbsoluteFill>
  );
};

/** Kinetic caption, one word per line in the left column: each word springs in from the left, alternating yellow and white. */
const Kinetic: React.FC<{ words: string[]; size?: number; left: number; width: number; centerY: number }> = ({ words, size = 56, left, width, centerY }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const lineH = size * 1.4 + 18;
  return (
    <div style={{ position: 'absolute', top: centerY - (words.length * lineH) / 2, left, width, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18 }}>
      {words.map((w, i) => {
        const p = spring({ frame: frame - i * 3, fps, config: { damping: 11, stiffness: 220 } });
        return (
          <div key={i} style={{ transform: `translateX(${interpolate(p, [0, 1], [-420, 0])}px) scale(${interpolate(p, [0, 1], [0.4, 1])}) rotate(${interpolate(p, [0, 1], [i % 2 ? 14 : -14, i % 2 ? 2 : -2])}deg)`, opacity: Math.min(1, p * 3) }}>
            <Pixel size={size} color={i % 2 ? '#ffffff' : '#ffda00'}>{w}</Pixel>
          </div>
        );
      })}
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------- scenes
/** ROCK. PAPER. SCISSORS. SHOOT! - each word slams in on a beat pair, with its sprite. */
const Hook: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  // Each word sized to fill most of the width (the pixel font is monospaced: a glyph is one font size wide).
  const words = [
    { text: 'ROCK.', at: 0, art: 'art/general_Stone.png', w: 480, size: 175 },
    { text: 'PAPER.', at: 2 * BEAT, art: 'art/general_Paper.png', w: 360, size: 150 },
    { text: 'SCISSORS.', at: 4 * BEAT, art: 'art/general_Scissors.png', w: 360, size: 108 },
    { text: 'SHOOT!', at: 6 * BEAT, art: '', w: 0, size: 160 },
  ];
  const current = [...words].reverse().find(w => t >= w.at) ?? words[0];
  // Capped just past 1: the slam comes from 3x, and a bigger overshoot would shrink the word well below its size.
  const p = Math.min(1.04, spring({ frame: frame - f(current.at), fps, config: { damping: 9, stiffness: 260 } }));
  const sh = shake(frame, 22 * sumImpulse(t, words.map(w => w.at), 9));
  const flash = 0.9 * impulse(t, 6 * BEAT, 6);
  const shoot = current.text === 'SHOOT!';
  return (
    <AbsoluteFill style={{ transform: `translate(${sh.x}px, ${sh.y}px)` }}>
      <Sky dim={0.25} />
      {!shoot && current.art && (
        <Img src={staticFile(current.art)} style={{ ...pixel, position: 'absolute', width: current.w * 0.85, left: 540 - current.w * 0.425, top: 250, transform: `scale(${interpolate(p, [0, 1], [2.4, 1])}) rotate(${interpolate(p, [0, 1], [-25, 0])}deg)`, opacity: Math.min(1, p * 2) }} />
      )}
      <div style={{ position: 'absolute', top: shoot ? 560 : 800, width: 1080, transform: `scale(${interpolate(p, [0, 1], [3, 1])})`, opacity: Math.min(1, p * 2.5) }}>
        <Pixel size={current.size} color={shoot ? '#ffda00' : '#ffffff'}>{current.text}</Pixel>
      </div>
      <AbsoluteFill style={{ background: '#fff', opacity: flash }} />
    </AbsoluteFill>
  );
};

/** The logo drops in with a flash and a burst of pixel squares, as the music kicks in. */
const LogoDrop: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const p = spring({ frame, fps, config: { damping: 8, stiffness: 170 } });
  return (
    <AbsoluteFill>
      <Sky dim={0.1} />
      {Array.from({ length: 22 }, (_, i) => {
        const a = (i / 22) * Math.PI * 2, d = interpolate(t, [0, 1], [0, 620], { easing: Easing.out(Easing.cubic) });
        return <div key={i} style={{ position: 'absolute', left: 540 + Math.cos(a) * d - 14, top: H / 2 + Math.sin(a) * d - 14, width: 28, height: 28, background: i % 2 ? '#ffda00' : '#fff', border: '4px solid #000', opacity: interpolate(t, [0.6, 1.4], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) }} />;
      })}
      <Img src={staticFile('art/home_screen_logo.png')} style={{ ...pixel, position: 'absolute', width: 900, left: 90, top: 300, transform: `scale(${interpolate(p, [0, 1], [0.1, 1])}) rotate(${interpolate(p, [0, 1], [10, 0])}deg)` }} />
      <AbsoluteFill style={{ background: '#fff', opacity: 0.85 * impulse(t, 0, 5) }} />
    </AbsoluteFill>
  );
};

const PHONE = { w: Math.round(1130 * 786 / 1704), h: 1130 };
const PHONE_LEFT = 1080 - 70 - PHONE.w;   // the phone sits on the right; captions use the column to its left
const COL = { left: 20, width: PHONE_LEFT - 40 };
/** Gameplay in a gold phone frame that tilts gently, punches in on every reveal and cut, and shakes on reveals. */
const Gameplay: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const start = S.home.start, end = S.defeat.start + S.defeat.dur;
  const t = start + frame / fps;   // absolute time
  const enter = spring({ frame, fps, config: { damping: 13, stiffness: 120 } });
  const punch = 0.07 * sumImpulse(t, PUNCHES, 7);
  const sh = shake(frame, 16 * sumImpulse(t, REVEALS, 10));
  const tiltY = Math.sin(t * 1.3) * 5, tiltX = Math.cos(t * 0.9) * 3;
  const top = 70;   // nudged up, leaving the bottom strip for the link
  const clips = SEGS.filter(s => s.clip);
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: PHONE_LEFT - 22, top: top - 22, width: PHONE.w + 44, height: PHONE.h + 44, perspective: 1600,
        transform: `translate(${sh.x}px, ${sh.y + interpolate(enter, [0, 1], [1500, 0])}px) scale(${1 + punch})` }}>
        <div style={{ position: 'absolute', inset: 0, transformStyle: 'preserve-3d', transform: `rotateY(${tiltY}deg) rotateX(${tiltX}deg) rotateZ(${interpolate(enter, [0, 1], [-18, 0])}deg)` }}>
          <div style={{ position: 'absolute', inset: -14, background: 'rgba(0,0,0,0.35)', borderRadius: 48, filter: 'blur(18px)', transform: 'translate(18px, 26px)' }} />
          <div style={{ position: 'absolute', inset: 0, background: '#000', borderRadius: 38 }} />
          <div style={{ position: 'absolute', inset: 8, background: 'linear-gradient(160deg,#fff27a,#ffd600 35%,#efa900)', borderRadius: 32 }} />
          <div style={{ position: 'absolute', inset: 22, background: '#000', borderRadius: 22, overflow: 'hidden' }}>
            {clips.map(s => (
              <Sequence key={s.id} from={f(s.start - start)} durationInFrames={f(s.dur)}>
                <OffthreadVideo src={staticFile(`clips/${s.clip}.mp4`)} startFrom={f(s.from ?? 0)} muted style={{ width: PHONE.w, height: PHONE.h }} />
              </Sequence>
            ))}
            {CUTS.map(c => <PixelWipe key={c} t0={c - start} w={PHONE.w} h={PHONE.h} />)}
            <AbsoluteFill style={{ background: '#fff', opacity: 0.55 * sumImpulse(t, REVEALS, 9), pointerEvents: 'none' }} />
            {/* a glossy sheen across the screen */}
            <AbsoluteFill style={{ background: 'linear-gradient(115deg, rgba(255,255,255,0) 40%, rgba(255,255,255,0.10) 50%, rgba(255,255,255,0) 60%)', pointerEvents: 'none' }} />
          </div>
        </div>
      </div>
      {SEGS.filter(s => s.caption).map(s => (
        <Sequence key={s.id} from={f(s.start - start)} durationInFrames={f(s.dur)}><Kinetic words={s.caption!} size={Math.min(56, Math.floor((COL.width - 60) / Math.max(...s.caption!.map(w => w.length))))} left={COL.left} width={COL.width} centerY={H / 2 - 40} /></Sequence>
      ))}
      <Sequence from={f(S.victory.start - start)} durationInFrames={f(S.victory.dur)}><Confetti /></Sequence>
      <div style={{ position: 'absolute', top: H - 82, left: 0, width: 1080, opacity: interpolate(frame, [0, 10], [0, 1], { extrapolateRight: 'clamp' }) }}>
        <Pixel size={26} color="#fff">sourish-19.itch.io</Pixel>
      </div>
      {end > 0 && null}
    </AbsoluteFill>
  );
};

/** MADE BY - two player cards slide in from either side with the makers' names. */
const Credit: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = (d: number) => spring({ frame: frame - d, fps, config: { damping: 12, stiffness: 160 } });
  const card = (name: string, side: -1 | 1, d: number) => {
    const p = pop(d);
    return (
      <div style={{ position: 'absolute', top: 220, left: side < 0 ? 60 : 640, width: 380, transform: `translateX(${interpolate(p, [0, 1], [side * 900, 0])}px) rotate(${interpolate(p, [0, 1], [side * 20, side * 3])}deg)` }}>
        <Img src={staticFile('art/online_duel_screen_male_player.png')} style={{ ...pixel, width: 380, display: 'block' }} />
        {/* The name sits in the card's lower panel (art rows 456-661 of 720, so centred ~401 px down at this width). */}
        <div style={{ position: 'absolute', left: 0, width: 380, top: 401 - 24 }}><Pixel size={34} color="#ffffff">{name}</Pixel></div>
      </div>
    );
  };
  return (
    <AbsoluteFill>
      <Sky dim={0.15} />
      <div style={{ position: 'absolute', top: 80, width: 1080, transform: `scale(${interpolate(pop(0), [0, 1], [0.3, 1])})` }}><Pixel size={64} color="#fff">MADE BY</Pixel></div>
      {card('SOURISH', -1, 5)}
      {card('SREYANSH', 1, 9)}
      <div style={{ position: 'absolute', top: 400, width: 1080, transform: `scale(${interpolate(pop(14), [0, 1], [0, 1])}) rotate(${interpolate(pop(14), [0, 1], [-90, 0])}deg)` }}><Pixel size={110}>&amp;</Pixel></div>
      <div style={{ position: 'absolute', top: 820, width: 1080, opacity: Math.min(1, pop(20) * 2), transform: `translateY(${interpolate(pop(20), [0, 1], [60, 0])}px)` }}>
        <Pixel size={44} color="#fff">{'TWO FRIENDS.\nONE GAME.'}</Pixel>
      </div>
      {/* For the LinkedIn crowd: what it is built with. */}
      <div style={{ position: 'absolute', top: 1040, width: 1080, opacity: Math.min(1, pop(30) * 2), transform: `translateY(${interpolate(pop(30), [0, 1], [40, 0])}px)` }}>
        <Pixel size={28} color="#ffda00">BUILT WITH</Pixel>
        <Pixel size={30} color="#fff" style={{ marginTop: 16 }}>{'REACT NATIVE - EXPO - FIREBASE'}</Pixel>
      </div>
    </AbsoluteFill>
  );
};

/** Call to action: PLAY FREE pulses on every beat. */
const Cta: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const pop = (d: number) => spring({ frame: frame - d, fps, config: { damping: 11, stiffness: 160 } });
  const pulse = 1 + 0.06 * impulse(t, Math.floor(t / BEAT) * BEAT, 9);
  return (
    <AbsoluteFill>
      <Sky dim={0.15} />
      <Img src={staticFile('art/home_screen_logo.png')} style={{ ...pixel, position: 'absolute', width: 560, left: 260, top: 50, transform: `scale(${interpolate(pop(0), [0, 1], [0.4, 1])}) translateY(${Math.sin(t * 3) * 10}px)` }} />
      <div style={{ position: 'absolute', top: 560, width: 1080, display: 'flex', justifyContent: 'center', transform: `scale(${interpolate(pop(6), [0, 1], [0.2, 1]) * pulse})` }}>
        {/* The game's own button artwork (authentiction_screen/button.png, 1225x289); its face is the upper ~3/4. */}
        <div style={{ position: 'relative', width: 860, height: Math.round(860 * 289 / 1225) }}>
          <Img src={staticFile('art/authentiction_screen_button.png')} style={{ ...pixel, width: 860, display: 'block' }} />
          <div style={{ position: 'absolute', left: 0, width: 860, top: Math.round(860 * 289 / 1225 * 0.42) - 56 }}><Pixel size={80} color="#ffffff">PLAY FREE</Pixel></div>
        </div>
      </div>
      <div style={{ position: 'absolute', top: 810, width: 1080, opacity: Math.min(1, pop(12) * 2) }}><Pixel size={32} color="#fff">{'ANDROID  -  WEB  -  IPHONE'}</Pixel></div>
      <div style={{ position: 'absolute', top: 920, width: 1080, opacity: Math.min(1, pop(18) * 2), transform: `translateY(${interpolate(pop(18), [0, 1], [50, 0])}px)` }}>
        <Pixel size={32} color="#ffda00">{'sourish-19.itch.io/\nrock-paper-scissors'}</Pixel>
      </div>
      <div style={{ position: 'absolute', top: 1170, width: 1080, opacity: Math.min(1, pop(26) * 2) }}><Pixel size={26} color="#fff">{'MADE BY SOURISH & SREYANSH'}</Pixel></div>
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------------------------------------------- sound
const roundSounds = (id: string, tap: number) => [
  { src: 'select-loud.wav', t: at(id, tap), v: 0.7 },
  ...[0, 0.6, 1.2].map(o => ({ src: 'countdown-beep-loud.wav', t: at(id, tap + o), v: 0.5 })),
  { src: 'hands-reveal-loud.wav', t: at(id, tap + 1.8), v: 0.9 },
  { src: 'round-win-loud.wav', t: at(id, tap + 3.35), v: 0.8 },
];
const SFX = [
  ...[0, 2, 4].map(b => ({ src: 'countdown-beep-loud.wav', t: b * BEAT, v: 0.9 })),
  { src: 'hands-reveal-loud.wav', t: 6 * BEAT, v: 1 },
  { src: 'logo-sting.mp3', t: S.logo.start, v: 0.9 },
  ...roundSounds('round1', 1.51),
  ...roundSounds('round3', 11.45),
  { src: 'victory-jingle.wav', t: at('victory', 16.42), v: 0.85 },
  { src: 'victory-crowd.wav', t: at('victory', 16.42), v: 0.55 },
  ...[0, 1, 2].map(i => ({ src: 'star-pop.wav', t: at('victory', 16.42 + 0.7 + i * 0.16), v: 0.55 })),
  { src: 'opponent-found-loud.wav', t: S.online.start + 0.05, v: 0.7 },
  { src: 'defeat-jingle.wav', t: S.defeat.start + 0.05, v: 0.8 },
  { src: 'select-loud.wav', t: S.credit.start + 5 / 30, v: 0.6 },
  { src: 'select-loud.wav', t: S.credit.start + 9 / 30, v: 0.6 },
  { src: 'success.mp3', t: S.cta.start + 0.25, v: 0.9 },
];
/** The music drops with the logo, on the beat grid (cuts land on its beats); dips under jingles; fades at the end. */
const Music: React.FC = () => {
  const { fps } = useVideoConfig();
  const dips = [[at('victory', 16.42), at('victory', 16.42) + 2.4], [S.defeat.start, S.defeat.start + 1.4], [S.cta.start + 0.2, S.cta.start + 1.4]];
  return (
    <Sequence from={f(S.logo.start)}>
      <Audio src={staticFile('sfx/battle_bgm.mp3')} volume={fr => {
        const t = S.logo.start + fr / fps;
        const dipped = dips.some(([a, b]) => t >= a && t <= b);
        return (dipped ? 0.12 : 0.36) * interpolate(t, [LI_SECONDS - 1.5, LI_SECONDS], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
      }} />
    </Sequence>
  );
};

export const LinkedInVideo: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: '#0087ed' }}>
    <Sequence durationInFrames={f(S.hook.dur)}><Hook /></Sequence>
    <Sequence from={f(S.logo.start)} durationInFrames={f(S.logo.dur)}><LogoDrop /></Sequence>
    <Sequence from={f(S.home.start)} durationInFrames={f(S.defeat.start + S.defeat.dur - S.home.start)}>
      <AbsoluteFill><Sky /></AbsoluteFill>
      <Gameplay />
    </Sequence>
    <Sequence from={f(S.credit.start)} durationInFrames={f(S.credit.dur)}><Credit /></Sequence>
    <Sequence from={f(S.cta.start)}><Cta /></Sequence>
    <Music />
    {SFX.map((s, i) => <Sequence key={i} from={Math.max(0, f(s.t))}><Audio src={staticFile(`sfx/${s.src}`)} volume={s.v} /></Sequence>)}
  </AbsoluteFill>
);
