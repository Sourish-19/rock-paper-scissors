import React from 'react';
import { AbsoluteFill, Img, staticFile } from 'remotion';

/**
 * Still images for the game repo's README, in the game's look: its sky and clouds, the pixel font with a black outline
 * and a black copy 2 px down-right (the game's text rule), gold phone frames and the duel player cards.
 */
const FONT = 'PressStart, monospace';
const pixel: React.CSSProperties = { imageRendering: 'pixelated' };

const Pixel: React.FC<{ size: number; color?: string; children: React.ReactNode; px?: number; style?: React.CSSProperties }> = ({ size, color = '#fff', children, px = 4, style }) => {
  const text: React.CSSProperties = {
    fontFamily: FONT, fontSize: size, lineHeight: 1.4, textAlign: 'center', whiteSpace: 'pre',
    WebkitTextStroke: `${px * 2}px #000`, paintOrder: 'stroke fill',
  };
  return (
    <div style={{ position: 'relative', ...style }}>
      <div aria-hidden style={{ ...text, color: '#000', position: 'absolute', inset: 0, transform: `translate(${px}px, ${px}px)` }}>{children}</div>
      <div style={{ ...text, color, position: 'relative' }}>{children}</div>
    </div>
  );
};

const Sky: React.FC<{ w: number; h: number }> = ({ w, h }) => (
  <AbsoluteFill style={{ overflow: 'hidden', background: '#0087ed' }}>
    <Img src={staticFile('art/general_Sky.png')} style={{ ...pixel, position: 'absolute', width: w, top: -h * 0.55 }} />
    <Img src={staticFile('art/general_cloud_1.png')} style={{ ...pixel, position: 'absolute', width: w * 0.42, top: h * 0.04, left: -w * 0.08 }} />
    <Img src={staticFile('art/general_cloud_2.png')} style={{ ...pixel, position: 'absolute', width: w * 0.36, bottom: -h * 0.06, right: -w * 0.05 }} />
  </AbsoluteFill>
);

/** 1280x640: the logo over the sky, with the tagline. */
export const ReadmeBanner: React.FC = () => (
  <AbsoluteFill>
    <Sky w={1280} h={640} />
    <Img src={staticFile('art/home_screen_logo.png')} style={{ ...pixel, position: 'absolute', width: 560, left: 360, top: 28 }} />
    <div style={{ position: 'absolute', top: 520, width: 1280 }}><Pixel size={30} color="#ffda00">{'PLAY SOLO.  DUEL FRIENDS ONLINE.'}</Pixel></div>
  </AbsoluteFill>
);

/** A section title, drawn like the game's dialog title tabs. Sized to its text by calculateMetadata in Root. */
export const tabSize = (text: string) => ({ width: text.length * 30 + 2 * 30 + 6 + 12, height: 30 * 1.4 + 2 * 22 + 12 + 12 });
export const ReadmeTab: React.FC<{ text: string; color: string }> = ({ text, color }) => (
  <AbsoluteFill>
    <div style={{ position: 'absolute', left: 0, top: 0, padding: '22px 30px 18px', background: color, border: '6px solid #000', boxShadow: '12px 12px 0 #000' }}>
      <Pixel size={30} px={3}>{text}</Pixel>
    </div>
  </AbsoluteFill>
);

/** 1280x620: five screens in gold phone frames over the sky, with labels. */
const SCREENS = [['home', 'HOME'], ['solo', 'SOLO'], ['victory', 'VICTORY'], ['online', 'ONLINE 1V1'], ['defeat', 'DEFEAT']];
export const ReadmeScreens: React.FC = () => {
  const w = 190, h = Math.round(w * 1704 / 786), gap = 38, left0 = (1280 - (5 * (w + 24) + 4 * gap)) / 2;
  return (
    <AbsoluteFill>
      <Sky w={1280} h={620} />
      {SCREENS.map(([file, label], i) => (
        <div key={file} style={{ position: 'absolute', left: left0 + i * (w + 24 + gap), top: 60 + (i % 2) * 24, width: w + 24 }}>
          <div style={{ position: 'relative', width: w + 24, height: h + 24, background: '#000', borderRadius: 26, boxShadow: '10px 14px 0 rgba(0,0,0,.3)' }}>
            <div style={{ position: 'absolute', inset: 5, background: 'linear-gradient(160deg,#fff27a,#ffd600 35%,#efa900)', borderRadius: 22 }} />
            <div style={{ position: 'absolute', inset: 12, background: '#000', borderRadius: 14, overflow: 'hidden' }}>
              <Img src={staticFile(`readme/${file}.png`)} style={{ width: w, height: h, display: 'block' }} />
            </div>
          </div>
          <Pixel size={18} px={3} style={{ marginTop: 22 }}>{label}</Pixel>
        </div>
      ))}
    </AbsoluteFill>
  );
};

/** 1280x620: the two makers' player cards with their names inside, and their roles. */
export const ReadmeTeam: React.FC = () => {
  const cw = 330;
  const card = (name: string, role: string, x: number, tilt: number) => (
    <div style={{ position: 'absolute', left: x, top: 40, width: 520 }}>
      <div style={{ position: 'relative', width: cw, margin: '0 auto', transform: `rotate(${tilt}deg)` }}>
        <Img src={staticFile('art/online_duel_screen_male_player.png')} style={{ ...pixel, width: cw, display: 'block' }} />
        {/* the name sits in the card's lower panel (art rows 456-661 of 720) */}
        <div style={{ position: 'absolute', left: 0, width: cw, top: Math.round(cw * 558 / 529) - 21 }}><Pixel size={30} px={3}>{name}</Pixel></div>
      </div>
      <Pixel size={22} px={3} color="#ffda00" style={{ marginTop: 34 }}>{role}</Pixel>
    </div>
  );
  return (
    <AbsoluteFill>
      <Sky w={1280} h={620} />
      {card('SOURISH', 'DESIGN + CODE', 90, -3)}
      {card('SREYANSH', 'SOUND + MUSIC + CODE', 670, 3)}
      <div style={{ position: 'absolute', top: 200, width: 1280 }}><Pixel size={90} color="#ffda00">&amp;</Pixel></div>
    </AbsoluteFill>
  );
};
