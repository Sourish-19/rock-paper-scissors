import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, Image, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { onSnapshot, runTransaction, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useGameStore } from '@/store/gameStore';
import { AnchorBottom, Art, ArtButton, BackButton, Dimmer, GameCanvas, HeaderDecor, Label, Stretch, box, Enter } from './primitives';
import { BackCloud, BurstSprite, FloatingBalloon, FrontCloud, useBurst, useDots } from './motion';
import { ShareSheet } from './ShareSheet';
import { captureScreen, releaseImage, type CaptureDetails } from './capture';
import { useResultCapture } from './useResultCapture';
import { artwork, type Artwork } from './artwork';
import { localSource } from './preload';
import { acceptRematch, leaveFinishedRoom, roomRef, type Room } from './online';
import { useAndroidBack } from './useAndroidBack';
import { playResultSounds, playSfx } from '@/lib/sfx';

type Outcome = 'win' | 'lose' | 'draw';
const folders = { win: 'victory_screen_solo_match', lose: 'defeat_screen_solo_match', draw: 'draw_screen_solo_match' } as const;
const onlineFolder = 'victory_defeat_draw_screen_online_duel_match';
const names = { win: 'victory', lose: 'defeat', draw: 'draw' } as const;
const asset = (folder: string, name: string) => `${folder}/${name}.png` as Artwork;

/**
 * The result's sound on opening: the jingle and crowd were usually started already when the match was decided
 * (playResultSounds ignores this repeat then); on victory, a pop as each star bursts out (useBurst's defaults).
 */
function useResultSounds(outcome: Outcome, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    playResultSounds(outcome);
    if (outcome !== 'win') return;
    const pops = [0, 1, 2].map(i => setTimeout(() => playSfx('starPop', 0.9), 250 + i * 160 + 450));
    return () => pops.forEach(clearTimeout);
  }, [outcome, enabled]);
}

// Canvas point at the centre of the solo victory character, where the stars start.
const SOLO_STAR_ORIGIN = { x: 200, y: 570 };

function SoloArtwork({ outcome, sharing = false }: { outcome: Outcome; sharing?: boolean }) {
  const female = useGameStore(s => s.userProfile.gender === 'female');
  const username = useGameStore(s => s.userProfile.username);
  const folder = folders[outcome];
  const character = outcome === 'win' ? `SMILE ${female ? 'GIRL' : 'GUY'}` : outcome === 'lose' ? `cry_${female ? 'girl' : 'guy'}` : `SAD ${female ? 'GIRL' : 'GUY'}`;
  // Victory stars burst out from behind the character to their places (static in the share preview).
  const bursts = useBurst(3, { animate: !sharing });
  const stars = (layer: 'back' | 'front') => outcome === 'win' && <>
    <BurstSprite progress={bursts[0]} layer={layer} asset={asset(folder,'STAR BLOCKS')} x={292} y={368} w={100.5} from={SOLO_STAR_ORIGIN} />
    <BurstSprite progress={bursts[1]} layer={layer} asset={asset(folder,'STAR BLOCKS-1')} x={28} y={555} w={107.75} from={SOLO_STAR_ORIGIN} spin={270} />
    <BurstSprite progress={bursts[2]} layer={layer} asset={asset(folder,'STAR BLOCKS-2')} x={285} y={654} w={107.75} from={SOLO_STAR_ORIGIN} />
  </>;
  return <>
    {!sharing && <BackCloud y={380} />}
    {/* Defeat balloons float up from behind the podium and the character, then bob (still in the share preview).
        Settled, they end above the podium, so drawing them under it hides nothing of the design. */}
    {outcome === 'lose' && <>
      <FloatingBalloon asset={asset(folder,'Green Balloon')} x={52} y={336} w={108.25} index={0} animate={!sharing} />
      <FloatingBalloon asset={asset(folder,'Blue Balloon')} x={264} y={542} w={108.25} index={1} animate={!sharing} />
      <FloatingBalloon asset={asset(folder,'Red Balloon')} x={22} y={558} w={108.25} index={2} animate={!sharing} />
    </>}
    <Art asset={asset(folder,outcome === 'win' ? 'Victory Stadium' : 'Defeated Stadium')} x={71} y={699} w={243} />
    {stars('back')}
    {/* Idle, in whole-pixel steps and anchored at the feet (they stay on the podium's painted shadow): the winner
        springs up and settles, the loser breathes slowly; headgear moves along. Still in the share preview. */}
    <Stretch feetY={742} height={354} amount={sharing ? 0 : outcome === 'win' ? 8 : 3} period={outcome === 'win' ? 1100 : 3000} rise={outcome === 'win'}>
      <Art asset={asset(folder,character)} x={female || outcome !== 'win' ? 86 : 81} y={427} h={315} />
      {outcome === 'win' && <Art asset={asset(folder,'CROWN_BLOCKS')} x={150} y={389} w={83} />}
      {outcome === 'lose' && <Art asset={asset(folder,'Group 33')} x={116} y={388} w={161.75} />}
    </Stretch>
    {stars('front')}
    {!sharing && <FrontCloud x={-198} y={654} flip={false} />}
    {/* The player's name on the podium's front face, as in online duels, so a shared screenshot shows who won.
        Drawn after the front cloud so it is always readable. */}
    <Label x={71 + 243 / 2 - 90} y={803} w={180} size={15} color={outcome === 'win' ? '#ffdf00' : '#b69c8d'} outline={2}>{username.toUpperCase()}</Label>
  </>;
}

function OnlineArtwork() {
  const result = useGameStore(s => s.onlineResult);
  const bursts = useBurst(3);
  if (!result) return null;
  return <AnchorBottom><BackCloud y={380} />{[result.me,result.opponent].map((player,i) => {
    const other = i === 0 ? result.opponent : result.me;
    const won = player.score > other.score;
    const draw = player.score === other.score;
    // Me on the left, opponent on the right; offsets measured from "Online Duel - Victory Page.png".
    const x = i === 0 ? 16 : 208;
    const y = won ? 443 : 474;
    const character = draw ? `draw_screen_solo_match/SAD ${player.gender === 'female' ? 'GIRL' : 'GUY'}.png` as Artwork : asset(onlineFolder,won ? `SMILE ${player.gender === 'female' ? 'GIRL' : 'GUY'}` : `cry_${player.gender === 'female' ? 'girl' : 'guy'}`);
    // The winner's stars burst out from behind the character's centre.
    const from = { x: x + 95, y: y + 110 };
    const stars = (layer: 'back' | 'front') => won && <>
      <BurstSprite progress={bursts[0]} layer={layer} asset={asset(onlineFolder,'STAR BLOCKS')} x={x+145} y={416} w={30} from={from} />
      <BurstSprite progress={bursts[1]} layer={layer} asset={asset(onlineFolder,'STAR BLOCKS-1')} x={x-10} y={560} w={32} from={from} spin={270} />
      <BurstSprite progress={bursts[2]} layer={layer} asset={asset(onlineFolder,'STAR BLOCKS-2')} x={x+154} y={610} w={30} from={from} />
    </>;
    return <React.Fragment key={player.uid}>
      {!won && !draw && <>
        <FloatingBalloon asset={asset(onlineFolder,'Green Balloon')} x={x+1} y={420} w={65} index={0} rise={110} />
        <FloatingBalloon asset={asset(onlineFolder,'Red Balloon')} x={x-18} y={577} w={65} index={1} rise={110} />
        <FloatingBalloon asset={asset(onlineFolder,'Blue Balloon')} x={x+142} y={573} w={65} index={2} rise={110} />
      </>}
      <Art asset={asset(onlineFolder,won ? "victor's_stadium" : "defeated's_stadium")} x={x} y={won ? 635 : 666} w={170.25} />
      {stars('back')}
      {/* Idle like the solo results, feet planted: the winner springs, the other breathes (out of step). */}
      <Stretch feetY={y + 220} height={y + 220 - (won ? 411 : y)} amount={won ? 6 : 2} period={won ? 1100 : 3000} rise={won} phase={i * 0.5}>
        <Art asset={character} x={x+(won?11:12)} y={y} h={220} />
        {won && <Art asset={asset(onlineFolder,'CROWN_BLOCKS')} x={x+51} y={411} w={74} />}
        {!won && !draw && <Art asset={asset(onlineFolder,'clown')} x={x+39} y={453} w={100} />}
      </Stretch>
      {stars('front')}
      <Label x={x-5} y={803} w={180} size={15} color={won?'#ffdf00':'#b69c8d'} outline={2}>{player.username.toUpperCase()}</Label>
    </React.Fragment>;
  })}<FrontCloud x={-198} y={654} flip={false} /></AnchorBottom>;
}

// The leading (or tied) score is yellow and the trailing score red, as in the references.
const scoreColor = (score: number, other: number) => score < other ? '#d44d4e' : '#ffd600';

// Decoration positions measured per outcome from the result references (online victory matches solo victory).
const soloDecor = {
  win: { rockX: 2, rockY: -1, paperX: 338, paperY: 44, scissorsX: 77, scissorsY: 94 },
  lose: { rockX: 15, rockY: 10, paperX: 318, paperY: 38, scissorsX: 77, scissorsY: 94 },
  draw: { rockX: 45, rockY: 10, paperX: 268, paperY: 48, scissorsX: 139, scissorsY: 87 },
} as const;

export function ResultComposition({ outcome, online = false, post = false, sharing = false, onNext, onRematch, onHome, onShare, shareControlRef }: { outcome: Outcome; online?: boolean; post?: boolean; sharing?: boolean; onNext?: () => void; onRematch?: () => void; onHome?: () => void; onShare?: () => void; shareControlRef?: React.RefObject<View | null> }) {
  const { matchState,winStreak } = useGameStore();
  const folder = online ? onlineFolder : folders[outcome];
  const width = outcome === 'win' ? 288 : outcome === 'lose' ? 248 : 168;
  useResultSounds(outcome, !sharing);
  return <>
    <HeaderDecor title={asset(folder,names[outcome])} x={(393-width)/2-2.5} y={46} w={width} {...soloDecor[outcome]} />
    {post ? <Enter key="post" from="scale"><ArtButton asset={asset(folder,'rematch_home_button')} x={126} y={174} w={168.25} title="REMATCH" onPress={onRematch!} /><ArtButton asset={asset(folder,'rematch_home_button')} x={126} y={266} w={168.25} title="HOME" onPress={onHome!} /></Enter> : <Enter key="score" from="fade">
      {[162,242].map(y => <Art key={y} asset={asset(folder,'score_streak_box')} x={45} y={y} w={306.25} />)}
      {/* Words left, colon in a fixed column, values right-aligned to x=318 — as in the references. */}
      <Label x={79} y={186} w={140} size={20} align="left" outline={2.5}>SCORE</Label>
      <Label x={218.5} y={186} w={20} size={20} outline={2.5}>:</Label>
      <Label x={159} y={186} w={120} size={20} align="right" color={scoreColor(matchState.userScore,matchState.computerScore)} outline={2.5}>{matchState.userScore}</Label>
      <Label x={279} y={186} w={20} size={20} outline={2.5}>:</Label>
      <Label x={299} y={186} w={80} size={20} align="left" color={scoreColor(matchState.computerScore,matchState.userScore)} outline={2.5}>{matchState.computerScore}</Label>
      <Label x={79} y={265} w={140} size={20} align="left" outline={2.5}>STREAK</Label>
      <Label x={218.5} y={265} w={20} size={20} outline={2.5}>:</Label>
      <Label x={199} y={266} w={120} size={20} align="right" color="#ffd600" outline={2.5}>{winStreak}</Label>
      {onShare && <View ref={shareControlRef} collapsable={false} testID="result-share-control" pointerEvents="box-none" style={box(0,0,393,852)}><ArtButton asset={asset(folder,'share_button')} x={148} y={322} w={100} accessibilityLabel="Share result" sound="cameraSnap" onPress={onShare!}>
        <Label x={0} y={11.5} w={100} size={13} outline={2}>SHARE</Label>
      </ArtButton></View>}
    </Enter>}
    {online ? <OnlineArtwork /> : <SoloArtwork outcome={outcome} sharing={sharing} />}
    {!post && !sharing && !online && onNext && <ArtButton asset={asset(folder,'next_button')} x={320} y={779} w={46} accessibilityLabel="Next" onPress={onNext!} />}
  </>;
}

function ResultControls({outcome,post,onShare,onNext,capturing}: {outcome:Outcome;post:boolean;onShare:()=>void;onNext:()=>void;capturing:boolean}) {
  return <>
    {!post && <ArtButton asset={asset(folders[outcome],'share_button')} x={148} y={322} w={100} accessibilityLabel="Share result" sound="cameraSnap" disabled={capturing} dimDisabled={false} onPress={onShare}>
      <Label x={0} y={11.5} w={100} size={13} outline={2}>SHARE</Label>
    </ArtButton>}
    {!post && <ArtButton asset={asset(folders[outcome],'next_button')} x={320} y={779} w={46} accessibilityLabel="Next" disabled={capturing} onPress={onNext} />}
  </>;
}

export function SoloResultScreen({ outcome }: { outcome: Outcome }) {
  const router = useRouter();
  const [post,setPost] = useState(false);
  const resetScore = useGameStore(s => s.resetScore);
  const capture = useResultCapture(outcome);
  useAndroidBack(()=>{if(capture.opened)capture.close();else router.dismissTo('/home');});
  return <GameCanvas captureRef={capture.ref} overlay={<><ResultControls outcome={outcome} post={post} onShare={capture.capture} onNext={() => setPost(true)} capturing={capture.capturing} />{capture.opened && capture.details && <ResultShareContent shareImage={capture.image} shareDetails={capture.details} onClose={capture.close} />}</>}><ResultComposition outcome={outcome} post={post} onRematch={() => { resetScore(); router.replace('/game'); }} onHome={() => router.dismissTo('/home')} /></GameCanvas>;
}

export function OnlineResultScreen() {
  const router = useRouter();
  const result = useGameStore(s => s.onlineResult);
  const capture = useResultCapture(result?.outcome ?? 'draw');
  const [post,setPost] = useState(false);
  const [room,setRoom] = useState<Room | null>(null);
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  const leaveResult = () => {
    if(result)void leaveFinishedRoom(result.roomId,result.myUid).catch(()=>{});
    router.dismissTo('/home');
  };
  useAndroidBack(()=>{if(capture.opened)capture.close();else leaveResult();});
  useEffect(() => {
    if (!result) return;
    return onSnapshot(roomRef(result.roomId),snapshot => {
      if (!snapshot.exists()) { setRoom(null); setMessage('ROOM CLOSED'); return; }
      const next = snapshot.data() as Room;
      setRoom(next);
      if (next.status === 'playing' && (next.matchId ?? 0) > result.matchId) router.replace({pathname:'/game/multiplayer',params:{roomId:result.roomId}});
    },() => setMessage('CONNECTION LOST. TRY AGAIN.'));
  },[result,router]);
  const waitingForFriend = useDots('WAITING FOR YOUR FRIEND...');
  // A chime when the friend's rematch request pops up.
  const requested = !!room?.rematch && !room.rematch.deniedBy && !room.exits.creatorExited && !room.exits.joinerExited && room.rematch.requestedBy !== result?.myUid;
  useEffect(() => { if (requested) playSfx('rematchRequest'); }, [requested]);
  // A blip for bad news under the buttons: rematch declined, friend left, room closed, connection problems.
  const notice = message || (room && (room.exits.creatorExited || room.exits.joinerExited) ? 'left' : room?.rematch?.deniedBy ? 'declined' : '');
  useEffect(() => { if (notice) playSfx('errorPopup'); }, [notice]);
  if (!result) return <GameCanvas><Label x={20} y={330} w={353} h={70}>PLAY AN ONLINE DUEL FIRST</Label><ArtButton x={112.5} y={450} title="HOME" onPress={() => router.dismissTo('/home')} /></GameCanvas>;
  const action = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); } catch (e) { setMessage(e instanceof Error && e.message === 'Friend left' ? 'YOUR FRIEND HAS LEFT' : 'COULD NOT CONNECT. TRY AGAIN.'); } finally { setBusy(false); } };
  const request = () => action(() => runTransaction(db,async transaction => {
    const ref = roomRef(result.roomId); const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error('Room closed');
    const data = snapshot.data() as Room;
    if (data.exits.creatorExited || data.exits.joinerExited) { setMessage('YOUR FRIEND HAS LEFT'); return; }
    if (data.rematch && !data.rematch.deniedBy) return;
    transaction.update(ref,{rematch:{requestedBy:result.myUid}});
  }));
  // Once either player has gone home, a pending request can no longer be accepted.
  const friendLeft = !!room && (room.exits.creatorExited || room.exits.joinerExited);
  const incoming = !friendLeft && room?.rematch && !room.rematch.deniedBy && room.rematch.requestedBy !== result.myUid;
  return <GameCanvas captureRef={capture.ref} overlay={<><ResultControls outcome={result.outcome} post={post || !!incoming} onShare={capture.capture} onNext={() => setPost(true)} capturing={capture.capturing} />{capture.opened && capture.details && <ResultShareContent shareImage={capture.image} shareDetails={capture.details} onClose={capture.close} />}</>}>
    <ResultComposition outcome={result.outcome} online post={post} onRematch={request} onHome={leaveResult} />
    {!friendLeft && room?.rematch?.requestedBy===result.myUid && !room.rematch.deniedBy && <Label x={20} y={350} w={353} size={10}>{waitingForFriend}</Label>}
    {(message || friendLeft || room?.rematch?.deniedBy) && <Label x={15} y={370} w={363} size={10}>{message || (friendLeft ? 'YOUR FRIEND HAS LEFT' : 'REMATCH DECLINED')}</Label>}
    {incoming && <><Dimmer /><Enter from="scale"><Art asset={asset(onlineFolder,'rematch_request')} x={15.5} y={257} w={362} />
      <View style={[box(36,318,321,64),{backgroundColor:'#ffd600'}]} />
      <Label x={26} y={325.5} w={341} h={52} size={Math.min(15.5, 330 / (result.opponent.username.length + 14))} outline={2} style={{lineHeight:24}}>{`${result.opponent.username.toUpperCase()} HAS REQUESTED\nFOR A REMATCH!`}</Label>
      <ArtButton asset={asset(onlineFolder,'accept_button')} x={112.5} y={431} w={168.25} title="ACCEPT" size={13.5} accessibilityLabel="Accept rematch" disabled={busy} onPress={() => { void action(() => acceptRematch(result.roomId,result.myUid)); }} />
      <ArtButton asset={asset(onlineFolder,'deny_button')} x={112.5} y={523} w={168.25} title="DENY" size={13.5} accessibilityLabel="Deny rematch" disabled={busy} onPress={() => { void action(() => updateDoc(roomRef(result.roomId),{'rematch.deniedBy':result.myUid})); }} /></Enter></>}
  </GameCanvas>;
}

/**
 * Instagram story frame from Game UI/instagram_dimensions_with_clouds_share_screen.png (4320 x 7680, 9:16):
 * the phone-in-hand page at full height in the middle, gold pillars on both edges and two clouds in front.
 * Units are canvas points (852 = full height); pillar widths are 640 and 672 px of 7680.
 */
const STORY = { width: 852*9/16, height: 852, leftPillar: 852*640/7680, rightPillar: 852*672/7680 };
const STORY_SCALE = 393/STORY.width;
// The hand artwork is cut off at its left (fingers) and right (wrist) edges, and the pillar shafts are exactly 393pt
// apart, so at 100% the fingers sit flush with the left shaft and the palm flush with the bottom edge, and phone
// rounding opened 1px slivers of sky there. 2% larger, centred and anchored 3pt below the frame, the fingers and
// wrist tuck ~3pt under the shafts and the palm runs off the bottom.
// HAND_TOP_GAP moves it down to leave sky above the phone; the palm simply runs further off the bottom.
const HAND_K = 1.02, HAND_TOP_GAP = 25;
const HAND_X = STORY.width/2 - 196.5*HAND_K, HAND_Y = 855 + HAND_TOP_GAP - (14+395*3351/1580)*HAND_K;
const STORY_PNG = { width: 1080, height: 1920 };

/** Sky, the captured result inside the phone, and the hand, laid out on the 393 x 852 canvas (scaled by s). */
function PhoneInHand({shareImage,x=0,y=0,s=1,sky=true,label=false,onImage,onHand,onError}: {shareImage:string;x?:number;y?:number;s?:number;sky?:boolean;label?:boolean;onImage?:()=>void;onHand?:()=>void;onError:()=>void}) {
  const at=(bx:number,by:number,w:number,h:number) => box(x+bx*s,y+by*s,w*s,h*s);
  return <>
    {sky && <Art asset="general/Sky.png" x={x} y={y} w={393*s} h={852*s} />}
    <View pointerEvents="none" style={[at(28,60,343,754),{overflow:'hidden'}]}>
      <Image source={{uri:shareImage}} resizeMode="contain" fadeDuration={0} accessible={label} accessibilityLabel={label ? 'Captured match result' : undefined} onLoad={onImage} onError={onError} style={{width:343*s,height:754*s}} />
    </View>
    {/* Stretched, not "contain"-fitted: Android rounds the box to device pixels and "contain" then shrinks the art. */}
    <Image source={localSource(artwork['share_screen/mobile_hand.png'].source as number)} fadeDuration={0} resizeMode="stretch" onLoad={onHand} onError={onError} style={at(-1,14,395,395*3351/1580)} />
  </>;
}

function ResultShareContent({shareImage,shareDetails,onClose}: {shareImage:string | null;shareDetails:CaptureDetails;onClose:()=>void}) {
  const valid=!!shareImage;
  useEffect(() => {
    const subscription=BackHandler.addEventListener('hardwareBackPress',()=>{onClose();return true;});
    return () => subscription.remove();
  },[onClose]);
  const [broken,setBroken] = useState(false);
  const frameRef = useRef<View>(null);
  const [resultLoaded,setResultLoaded] = useState(false);
  const [handLoaded,setHandLoaded] = useState(false);
  const [framed,setFramed] = useState<string | null>(null);
  const [frameError,setFrameError] = useState(false);
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    if (!valid || !resultLoaded || !handLoaded) return;
    let disposed=false;
    let uri:string | null=null;
    let timer:ReturnType<typeof setTimeout>;
    // Raster layers are decoded before capturing; the dialog/back button are siblings.
    // Bundled pillars/clouds may still be decoding on the first try, so retry briefly before giving up.
    const attempt=(left:number) => {
      timer=setTimeout(() => {
        void captureScreen(frameRef,undefined,STORY_PNG).then(value => {
          uri=value;
          if(disposed) releaseImage(value); else setFramed(value);
        }).catch(() => {if(disposed)return; if(left>0)attempt(left-1); else setFrameError(true);});
      },left===3 ? 100 : 400);
    };
    attempt(3);
    return () => {disposed=true;clearTimeout(timer);releaseImage(uri);};
  },[valid,resultLoaded,handLoaded,retry]);
  const S=STORY_SCALE;
  return <View pointerEvents="box-none" style={box(0,0,393,852)}>
    {valid && <>
    {/* The shared PNG: a 9:16 story frame, drawn under the on-screen preview (which covers it completely). */}
    <View ref={frameRef} collapsable={false} testID="framed-result-capture" style={[box(0,0,393,STORY.height*S),{overflow:'hidden',backgroundColor:'#0087ed'}]}>
      {/* One sky for the whole frame (the phone-in-hand's own sky would leave a seam above it). */}
      <Art asset="general/Sky.png" x={0} y={0} w={STORY.width*S} h={STORY.width*852/393*S} />
      <PhoneInHand shareImage={shareImage!} x={HAND_X*S} y={HAND_Y*S} s={HAND_K*S} sky={false} onImage={() => setResultLoaded(true)} onHand={() => setHandLoaded(true)} onError={() => setBroken(true)} />
      <Art asset="share_screen/left_pillar_1920.png" x={0} y={0} w={STORY.leftPillar*S} h={STORY.height*S} stretch />
      <Art asset="share_screen/right_pillar_1920.png" x={(STORY.width-STORY.rightPillar)*S} y={0} w={STORY.rightPillar*S} h={STORY.height*S} stretch />
      <Art asset="general/cloud_2.png" x={-96.62*S} y={97.18*S} w={198.8*S} flip />
      <Art asset="general/cloud_1.png" x={381.6*S} y={583.5*S} w={276.9*S} flip />
    </View>
    {/* What the player sees behind the share sheet: the phone-in-hand page at full screen. */}
    <View pointerEvents="none" testID="result-image-preview" style={[box(0,0,393,852),{overflow:'hidden'}]}>
      <PhoneInHand shareImage={shareImage!} label onError={() => setBroken(true)} />
    </View>
    </>}
    {valid && <BackButton onPress={onClose} />}
    <ShareSheet message={shareDetails.message} image={{uri:framed ?? '',filename:shareDetails.filename}} preparing={!framed} preparationError={frameError || broken} onRetry={() => {setFrameError(false);setRetry(n => n+1);}} onClose={onClose} />
  </View>;
}

// A standalone route remains safe for direct links and previously captured sessions.
export function ShareScreen() {
  const router=useRouter();
  const {captureId}=useLocalSearchParams<{captureId?:string}>();
  const {shareImage,shareDetails}=useGameStore();
  const back=()=>router.canGoBack()?router.back():router.replace('/home');
  return <GameCanvas>{shareImage && shareDetails && shareDetails.id===captureId
    ? <ResultShareContent shareImage={shareImage} shareDetails={shareDetails} onClose={back} />
    : <><Label x={53} y={350} w={287} h={110} size={12}>OPEN A RESULT AND TAP SHARE.</Label><BackButton onPress={back} /></>}
  </GameCanvas>;
}
