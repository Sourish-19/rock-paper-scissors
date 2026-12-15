import React from 'react';
import { AbsoluteFill, Composition, continueRender, delayRender, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { FPS, GameVideo, TOTAL_SECONDS } from './GameVideo';
import { AD_FPS, AD_SECONDS, AdVideo } from './AdVideo';
import { LI_FPS, LI_SECONDS, LinkedInVideo } from './LinkedInVideo';
import { ReadmeBanner, ReadmeScreens, ReadmeTab, ReadmeTeam, tabSize } from './ReadmeArt';

// The game's pixel font (Press Start 2P), loaded before any frame renders.
const fontHandle = delayRender('Loading Press Start 2P');
new FontFace('PressStart', `url(${staticFile('PressStart2P.ttf')})`).load()
  .then(font => { document.fonts.add(font); continueRender(fontHandle); })
  .catch(() => continueRender(fontHandle));

// A 2-second smoke test: a title that fades in over a blue background, at the final video size.
const Test: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ backgroundColor: '#0087ed', justifyContent: 'center', alignItems: 'center' }}>
      <div style={{ color: 'white', fontSize: 120, fontFamily: 'sans-serif', opacity: interpolate(frame, [0, 30], [0, 1], { extrapolateRight: 'clamp' }) }}>
        Remotion OK
      </div>
    </AbsoluteFill>
  );
};

export const RemotionRoot: React.FC = () => (
  <>
    <Composition id="AdVideo" component={AdVideo} durationInFrames={Math.round(AD_SECONDS * AD_FPS)} fps={AD_FPS} width={1080} height={1920} />
    <Composition id="LinkedInVideo" component={LinkedInVideo} durationInFrames={Math.round(LI_SECONDS * LI_FPS)} fps={LI_FPS} width={1080} height={1350} />
    <Composition id="GameVideo" component={GameVideo} durationInFrames={Math.round(TOTAL_SECONDS * FPS)} fps={FPS} width={1080} height={1920} />
    <Composition id="ReadmeBanner" component={ReadmeBanner} durationInFrames={1} fps={30} width={1280} height={640} />
    <Composition id="ReadmeScreens" component={ReadmeScreens} durationInFrames={1} fps={30} width={1280} height={620} />
    <Composition id="ReadmeTeam" component={ReadmeTeam} durationInFrames={1} fps={30} width={1280} height={620} />
    <Composition id="ReadmeTab" component={ReadmeTab} durationInFrames={1} fps={30} width={600} height={120}
      defaultProps={{ text: 'PLAY', color: '#34a5fb' }} calculateMetadata={({ props }) => tabSize(props.text)} />
    <Composition id="Test" component={Test} durationInFrames={60} fps={30} width={1080} height={1920} />
  </>
);
