import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { onSnapshot, updateDoc } from 'firebase/firestore';
import { useGameStore, type Choice } from '@/store/gameStore';
import { useMusic } from '@/components/MusicProvider';
import { Art, Backdrop, ArtButton, Bob, box, CanvasEdges, Dimmer, FloatingDecor, GameCanvas, HeaderDecor, Label, Enter } from './primitives';
import { type Artwork } from './artwork';
import { PopIn, useDots } from './motion';
import { useAndroidBack } from './useAndroidBack';
import { ConnectionScreen } from './ConnectionScreen';
import { useRoomConnection } from './useRoomConnection';
import { claimCommitTimeout, claimForfeit, matchStarted, revealOnlineMove, roomRef, settleOnlineRound, submitOnlineMove, type Move, type Room, winner } from './online';
import { loadMoveSecret } from './moveSecret';
import { ROOM_CODE_PATTERN } from './roomCode';
import { useSignedInUid } from './useSignedInUid';
import { playResultSounds, playSfx } from '@/lib/sfx';

type Phase = 'selecting'|'waiting'|'counting'|'reveal'|'feedback';
type Overlay = null|'pause'|'quit'|'restart';
type RoundMark = 'win'|'lose'|'draw';
const hand = (move:Choice,opponent:boolean):Artwork => {
  const color=opponent?'RED':'BLUE';
  if(move==='rock')return `game_screen/ROCK ${color} HAND BLOCKS.png`;
  if(move==='paper')return `game_screen/PAPER ${color} HAND BLOCKS.png`;
  if(move==='scissors')return `game_screen/SCISSOR ${color} HAND BLOCKS.png`;
  return opponent?'game_screen/HOLD STATE REDHANDS BLOCK.png':'game_screen/HOLD STATE BLUE HANDS BLOCK.png';
};

export function Arena({ mine, opponent, phase, countdown, history, maxRounds, name, opponentName, onMove, onPause, result, waitingText = 'WAITING FOR FRIEND...', pickBy }: {
  mine:Choice;opponent:Choice;phase:Phase;countdown:number;history:RoundMark[];maxRounds:number;name:string;opponentName:string;
  onMove:(move:Move)=>void;onPause:()=>void;result?:RoundMark;waitingText?:string;
  /** Online: when (ms, server time) this round is lost for not picking (30 s after the opponent's commit). */
  pickBy?:number;
}) {
  // The last 10 s before the commit timeout show a countdown above the move buttons.
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    if(pickBy===undefined)return;
    const tick=setInterval(()=>setNow(Date.now()),250);
    return()=>clearInterval(tick);
  },[pickBy]);
  const pickSeconds=pickBy===undefined?null:Math.max(0,Math.ceil((pickBy-now)/1000));
  const reveal=phase==='reveal'||phase==='feedback';
  const waitingDots=useDots(waitingText);
  // Sounds follow the round's phases (shared by solo and online): a beep on each of 1, 2, 3, the whoosh on the
  // last symbol (SHOOT), then the round's result.
  useEffect(()=>{if(phase==='counting')playSfx(countdown<4?'countdown':'reveal');},[phase,countdown]);
  useEffect(()=>{
    if(phase==='feedback')playSfx(result==='win'?'roundWin':result==='lose'?'roundLoss':'roundDraw');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only on entering a phase, not when the result arrives
  },[phase]);
  const mineMove=reveal?mine:null,opponentMove=reveal?opponent:null;
  const size=(move:Choice)=>move==='paper'?{w:177,h:385}:move==='scissors'?{w:187,h:385}:{w:188,h:319};
  const top=size(opponentMove),bottom=size(mineMove);
  // Measured from the references: paper sits 8px left of centre and every shadow is a pure horizontal offset.
  const topX=(393-top.w)/2-(opponentMove==='paper'?8:0),bottomX=(393-bottom.w)/2;
  const shadowDx=(move:Choice)=>move==='paper'?30:22;
  // On phones the opponent's sleeve starts at the physical top edge (under the status bar), and the countdown
  // stays centred in the gap between the two hands, which grows by that amount.
  const { top: screenTop, bottom: screenBottom } = useContext(CanvasEdges);
  const topY=-screenTop, bottomY=852+screenBottom-bottom.h, countY=396-screenTop/2;
  // The player's pips stack upwards from the first round, mirroring the opponent's column.
  const bottomPipY=(i:number)=>663-i*36;
  // Drawn rounds are replayed and take no pip: the pips count decided rounds only.
  const decided=history.filter(mark=>mark!=='draw');
  // The draw box's own text ("one more round, first to score wins") is only true when both players are one point
  // from winning; any other draw just replays the round.
  const toWin=Math.ceil(maxRounds/2);
  const decider=decided.filter(m=>m==='win').length===toWin-1&&decided.filter(m=>m==='lose').length===toWin-1;
  // Retract into the screen edges on each beat, then return to the resting pose.
  // Sleeves stay beyond the physical viewport instead of lifting away and exposing a gap.
  const [pump]=useState(()=>new Animated.Value(0));
  useEffect(()=>{
    if(phase!=='counting'&&phase!=='reveal'){pump.setValue(0);return;}
    const nativeDriver=Platform.OS!=='web';
    const beat=Animated.sequence([
      Animated.timing(pump,{toValue:1,duration:phase==='reveal'?110:150,easing:Easing.out(Easing.quad),useNativeDriver:nativeDriver}),
      Animated.spring(pump,{toValue:0,speed:18,bounciness:phase==='reveal'?12:6,useNativeDriver:nativeDriver}),
    ]);
    beat.start();
    return()=>beat.stop();
  },[pump,phase,countdown]);
  // Clamp the spring's overshoot so it cannot carry either sleeve back inside the viewport.
  const retract=(sign:number)=>({transform:[{translateY:pump.interpolate({inputRange:[0,1],outputRange:[0,sign*18],extrapolate:'clamp'})}]});
  const layer=box(0,0,393,852);
  return <>
    <View style={{position:'absolute',opacity:0,width:1,height:1,overflow:'hidden',pointerEvents:'none'}}>
      {(['rock','paper','scissors'] as const).flatMap(m=>[hand(m,true),hand(m,false)]).map(a=><Art key={a} asset={a} x={0} y={0} w={1} h={1}/>)}
    </View>
    <Animated.View style={[layer,{pointerEvents:'none'},retract(-1)]}>
      <Art asset={hand(opponentMove,true)} x={topX+shadowDx(opponentMove)} y={topY} w={top.w} h={top.h} rotate={180} tint="#000" opacity={0.65}/>
      <Art asset={hand(opponentMove,true)} x={topX} y={topY} w={top.w} h={top.h} rotate={180}/>
    </Animated.View>
    <Animated.View style={[layer,{pointerEvents:'none'},retract(1)]}>
      <Art asset={hand(mineMove,false)} x={bottomX+shadowDx(mineMove)} y={bottomY} w={bottom.w} h={bottom.h} tint="#000" opacity={0.65}/>
      <Art asset={hand(mineMove,false)} x={bottomX} y={bottomY} w={bottom.w} h={bottom.h}/>
    </Animated.View>
    {/* Names stay on one line (including longer ones from before the 6-character limit): wide boxes, shrinking only when needed. */}
    <Label x={27} y={27} w={280} h={26} size={Math.min(16, 280 / Math.max(opponentName.length, 1))} align="left">{opponentName.toUpperCase()}</Label>
    <Label x={186} y={718} w={180} h={26} size={Math.min(15, 180 / Math.max(name.length, 1))} align="right">{name.toUpperCase()}</Label>
    {Array.from({length:maxRounds},(_,i)=><View key={i}>
      <Art asset="game_screen/empty_score.png" x={27} y={75+i*36} w={36}/>
      {decided[i]&&<PopIn asset={decided[i]==='win'?'game_screen/lost_point.png':'game_screen/won_point.png'} x={27} y={75+i*36} w={36}/>}
      <Art asset="game_screen/empty_score.png" x={330} y={bottomPipY(i)} w={36}/>
      {decided[i]&&<PopIn asset={decided[i]==='win'?'game_screen/won_point.png':'game_screen/lost_point.png'} x={330} y={bottomPipY(i)} w={36}/>}
    </View>)}
    <ArtButton asset="game_screen/Settings Button.png" x={320} y={26} w={46} accessibilityLabel="Pause game" onPress={onPause}/>
    {(['rock','paper','scissors'] as const).map((move,i)=><ArtButton key={move} asset="game_screen/control_buttons.png" x={39+i*121.5} y={754} w={72} accessibilityLabel={`Choose ${move}`} sound="select" disabled={phase!=='selecting'} dimDisabled={false} onPress={()=>onMove(move)}>
      {move==='rock'?<Art asset="game_screen/Stone.png" x={15} y={19} w={42}/>:move==='paper'?<Art asset="game_screen/Paper.png" x={20.5} y={21} w={33}/>:<Art asset="game_screen/Scissors.png" x={16} y={14} w={43}/>}
    </ArtButton>)}
    {/* While waiting for a pick, SHOOT hops like an arcade "press start" prompt. */}
    {phase==='selecting'&&<Enter from="fade" duration={200}><Bob amplitude={4} period={1000} rise><Label x={29.5} y={countY} w={353} h={60} size={40} outline={3}>SHOOT</Label></Bob></Enter>}
    {/* The designs place the countdown digits 12px left of where SHOOT sits. */}
    {phase==='counting'&&<Enter key={countdown} from="scale"><Label x={countdown<4?17.5:29.5} y={countY} w={353} h={60} size={40} color="#ffda00" outline={3}>{countdown<4?String(countdown):'SHOOT'}</Label></Enter>}
    {phase==='selecting'&&pickSeconds!==null&&pickSeconds<=10&&<Label x={20} y={690} w={353} size={12} color="#ffda00" outline={2}>{`PICK IN ${pickSeconds}`}</Label>}
    {phase==='waiting'&&<Enter from="fade"><Label x={25} y={414} w={343} size={12} color="#ffda00">{waitingDots}</Label></Enter>}
    {phase==='feedback'&&<>
      <Dimmer/>
      <Enter from="scale">
        <Art asset={result==='draw'?'game_screen/draw_state.png':'game_screen/round_result.png'} x={15.5} y={349} w={362}/>
        {result==='draw'&&!decider&&<View style={[box(41,410,311,66),{backgroundColor:'#ffda00'}]}>
          <Label x={0} y={6} w={311} h={26} size={14}>NO POINT THIS ROUND,</Label>
          {/* The pixel font is monospaced (one glyph = font size wide), so "AGAIN!" is placed after "PLAY IT " to
              take the orange accent, as "WINS!" does in the decider box. */}
          {/* Left-aligned with spare width: Android draws the font slightly wider and would wrap the "!". */}
          <Label x={57.5} y={36} w={130} h={26} size={14} align="left">PLAY IT</Label>
          <Label x={169.5} y={36} w={130} h={26} size={14} align="left" color="#efa900">AGAIN!</Label>
        </View>}
        {result==='lose'&&<View style={[box(36,422,321,43),{backgroundColor:'#ffda00'}]}><Label x={0} y={4} w={321} h={40} size={15}>ONE POINT TO {opponentName==='BOT'?'BOT':'FRIEND'}</Label></View>}
      </Enter>
    </>}
  </>;
}

// The supplied exit box only has a red title tab; the restart design recolours that same tab yellow.
// Rebuilt on the artwork's 4.75px pixel grid, measured from "Restart Screen.png".
function RestartTab() {
  const P=4.75,L=70.75,R=323.25,T=257,B=316.25;
  const rect=(x:number,y:number,w:number,h:number,color:string)=><View key={`${x}:${y}:${color}`} style={[box(x,y,w,h),{backgroundColor:color}]}/>;
  return <View style={[box(0,0,393,852),{pointerEvents:'none'}]}>
    {rect(L+P,T+P,R-L-2*P,B-T-2*P,'#efa900')}
    {rect(L+2*P,T+P,R-L-4*P,301.75-T-P,'#ffd600')}
    {rect(L+2*P,T+2*P,P,P,'#ffe5aa')}
    {rect(L+2*P,T,R-L-4*P,P,'#000')}{rect(L+2*P,B-P,R-L-4*P,P,'#000')}
    {rect(L,T+2*P,P,B-T-4*P,'#000')}{rect(R-P,T+2*P,P,B-T-4*P,'#000')}
    {rect(L+P,T+P,P,P,'#000')}{rect(R-2*P,T+P,P,P,'#000')}{rect(L+P,B-2*P,P,P,'#000')}{rect(R-2*P,B-2*P,P,P,'#000')}
  </View>;
}

/** `forfeits`: leaving now counts as a loss (the quit / restart confirmations say so). */
function PauseOverlay({ state,setState,onResume,onRestart,onQuit,online=false,forfeits=false }: {state:Overlay;setState:(state:Overlay)=>void;onResume:()=>void;onRestart:()=>void;onQuit:()=>void;online?:boolean;forfeits?:boolean}) {
  const { soundVolume,setSoundVolume,musicVolume,setMusicVolume }=useMusic();
  if(!state)return null;
  // Five buttons 95px apart (the menu used to have four, 113px apart).
  const toggle=(title:string,on:boolean,y:number,flip:()=>void)=><ArtButton asset="game_screen/button.png" x={100.5} y={y} w={192.25} accessibilityLabel={`Turn ${title.toLowerCase()} ${on?'off':'on'}`} sound={null} onPress={()=>{flip();playSfx('tap');}}>
    <Label x={8} y={23} w={122} size={15}>{`${title} :`}</Label><Label x={133} y={23} w={48} size={15} color={on?'#7bcc00':'#d74747'}>{on?'ON':'OFF'}</Label>
  </ArtButton>;
  return <View accessibilityViewIsModal style={box(0,0,393,852)}>
    <Backdrop asset="general/Sky.png"/>
    {/* Pause menu rises in; the quit/restart confirmations pop in. */}
    <Enter key={state} from={state==='pause'?'up':'scale'}>
    {state==='pause'?<>
      <HeaderDecor title="game_screen/Group 83.png" x={70} y={46} w={248} paperX={318} paperY={38}/>
      <ArtButton asset="game_screen/button.png" x={100.5} y={222} w={192.25} title={online?'BACK TO MATCH':'RESUME'} size={online?12:16} onPress={onResume}/>
      {online && <Label x={20} y={185} w={353} size={9}>MATCH CONTINUES WHILE SETTINGS ARE OPEN</Label>}
      <ArtButton asset="game_screen/button.png" x={100.5} y={317} w={192.25} title={online?'NEW DUEL':'RESTART'} onPress={()=>setState('restart')}/>
      {toggle('SOUND',soundVolume>0,412,()=>setSoundVolume(soundVolume>0?0:4))}
      {toggle('MUSIC',musicVolume>0,507,()=>{void setMusicVolume(musicVolume>0?0:4);})}
      <ArtButton asset="game_screen/quit_button.png" x={100.5} y={602} w={192.25} title="QUIT MATCH" size={15} onPress={()=>setState('quit')}/>
    </>:<>
      <Art asset="game_screen/exit_game_box.png" x={15.5} y={257} w={362}/>
      {forfeits&&<Label x={20} y={232} w={353} size={10} color="#ffda00" outline={2}>THIS COUNTS AS A LOSS</Label>}
      {state==='restart'&&<>
        <RestartTab/>
        <Label x={70} y={275} w={253} h={24} size={15.5}>RESTART GAME ?</Label>
        <View style={[box(39,327,315,60),{backgroundColor:'#ffd600'}]}/>
        <Label x={39} y={326} w={315} h={50} size={12} style={{lineHeight:24}}>{online?'START A NEW DUEL\nWITH YOUR FRIEND?':'ARE YOU SURE YOU\nWANT TO RESTART ?'}</Label>
      </>}
      <FloatingDecor asset="general/Stone.png" x={7} y={196} w={84.75}/><FloatingDecor asset="general/Paper.png" x={336} y={319} w={48}/><FloatingDecor asset="general/Scissors.png" x={51} y={409} w={48.5}/>
      <ArtButton asset={state==='quit'?'game_screen/yes_exit_button.png':'game_mode_screen/button.png'} x={112.5} y={431} w={168.25} title={state==='quit'?'YES,EXIT':'YES'} onPress={state==='quit'?onQuit:onRestart}/>
      <ArtButton asset="game_mode_screen/button.png" x={112.5} y={523} w={168.25} title="CANCEL" onPress={()=>setState('pause')}/>
    </>}
    </Enter>
  </View>;
}

export function SoloGameScreen() {
  const router=useRouter();
  const {matchState,userProfile,makeChoice,resetScore,resetMatch,incrementStreak,resetStreak,setMatchInProgress}=useGameStore();
  const [phase,setPhase]=useState<Phase>('selecting');
  const [countdown,setCountdown]=useState(1);
  const [chosen,setChosen]=useState<Move>('rock');
  const [history,setHistory]=useState<RoundMark[]>([]);
  const [overlay,setOverlay]=useState<Overlay>(null);
  // Leaving a match once the first move is made counts as a loss, however it is left: quit, restart, browser Back or
  // any other way off this screen, or closing the app (see profileSync). Before the first move it costs nothing.
  const inProgress=useGameStore(s=>!!s.matchInProgress&&s.matchInProgress===s.userSession?.uid);
  const abandon=useCallback(()=>{
    const s=useGameStore.getState();
    if(s.matchInProgress&&s.matchInProgress===s.userSession?.uid){s.resetStreak();s.setMatchInProgress(null);}
  },[]);
  // A match abandoned earlier without this screen noticing is settled before a new one starts; leaving the screen
  // mid-match settles this one.
  useEffect(()=>{abandon();return abandon;},[abandon]);
  useAndroidBack(useCallback(()=>setOverlay(current=>current ? null : 'quit'),[]));
  useEffect(()=>{resetScore();},[resetScore]);
  useEffect(()=>{
    if(overlay)return;
    let timer:ReturnType<typeof setTimeout>|undefined;
    if(phase==='counting')timer=setTimeout(()=>{
      if(countdown<4)setCountdown(countdown+1);
      else {
        makeChoice(chosen);
        // The match is decided the moment a score reaches the target: settle the streak now, so pausing and quitting
        // on the final result can't turn the outcome around.
        const state=useGameStore.getState().matchState,target=Math.ceil(state.maxRounds/2);
        if(state.userScore>=target||state.computerScore>=target){
          setMatchInProgress(null);
          if(state.userScore>state.computerScore)incrementStreak();
          else if(state.userScore<state.computerScore)resetStreak();
        }
        setPhase('reveal');
      }
    },countdown<4?600:900);
    if(phase==='reveal')timer=setTimeout(()=>setPhase('feedback'),650);
    if(phase==='feedback')timer=setTimeout(()=>{
      const state=useGameStore.getState().matchState;
      setHistory(p=>[...p,state.result as RoundMark]);
      const target=Math.ceil(state.maxRounds/2);
      // Drawn rounds are replayed, so the match only ends when someone wins the majority.
      if(state.userScore>=target||state.computerScore>=target){
        if(state.userScore>state.computerScore){playResultSounds('win');router.replace('/game/victory');}
        else if(state.userScore<state.computerScore){playResultSounds('lose');router.replace('/game/defeat');}
        else router.replace('/game/draw');
      }else{resetMatch();setPhase('selecting');}
    },1500);
    return()=>{if(timer)clearTimeout(timer);};
  },[phase,countdown,overlay,chosen,makeChoice,resetMatch,incrementStreak,resetStreak,setMatchInProgress,router]);
  const restart=()=>{abandon();resetScore();resetMatch();setHistory([]);setPhase('selecting');setCountdown(1);setOverlay(null);};
  const startMove=(move:Move)=>{
    const s=useGameStore.getState();
    if(!s.matchInProgress&&s.userSession?.uid)setMatchInProgress(s.userSession.uid);
    setChosen(move);setCountdown(1);setPhase('counting');
  };
  return <GameCanvas background="game_screen/grass_Background.png">
    <Arena mine={matchState.userChoice} opponent={matchState.computerChoice} phase={phase} countdown={countdown} history={history} maxRounds={matchState.maxRounds} name={userProfile.username} opponentName="BOT" result={matchState.result??undefined} onMove={startMove} onPause={()=>setOverlay('pause')}/>
    <PauseOverlay state={overlay} setState={setOverlay} forfeits={inProgress} onResume={()=>setOverlay(null)} onRestart={restart} onQuit={()=>{abandon();router.dismissTo('/home');}}/>
  </GameCanvas>;
}

function OnlineRound({room,myUid,onError,onPause,suspended=false}:{room:Room;myUid:string;onError:()=>void;onPause:()=>void;suspended?:boolean}) {
  const isHost=room.creator.uid===myUid;
  const seat=isHost?'creator':'joiner',other=isHost?'joiner':'creator';
  const matchId=room.matchId??0;
  const choices=room.roundChoices[room.currentRound];
  const [phase,setPhase]=useState<Phase>('selecting');
  const [countdown,setCountdown]=useState(1);
  const [chosen,setChosen]=useState<Choice>(null);
  // Moves are committed as hashes and revealed only once both players have chosen (see firestore.rules).
  const both=!!choices?.creatorChoice&&!!choices?.joinerChoice;
  const bothCommitted=!!choices?.creatorCommit&&!!choices?.joinerCommit;
  const myCommitted=!!choices?.[`${seat}Commit`];
  const theirCommitted=!!choices?.[`${other}Commit`];
  // A soft blip when the friend locks in their move (not when the round has already moved on to the countdown).
  useEffect(()=>{if(theirCommitted&&!bothCommitted)playSfx('select',0.6);},[theirCommitted,bothCommitted]);
  const myRevealed=!!choices?.[`${seat}Choice`];
  const theirRevealed=!!choices?.[`${other}Choice`];
  const myMove=choices?.[`${seat}Choice`]??chosen;
  const theirMove=choices?.[`${other}Choice`]??null;
  const actualResult=choices?.creatorChoice&&choices.joinerChoice?winner(choices.creatorChoice,choices.joinerChoice):null;
  const result:RoundMark|undefined=actualResult==='draw'?'draw':actualResult?(actualResult===seat?'win':'lose'):undefined;
  // After an app restart mid-round, show the move this phone committed.
  useEffect(()=>{
    if(!myCommitted||myRevealed)return;
    let live=true;
    void loadMoveSecret(room.roomId,matchId,room.currentRound).then(secret=>{if(live&&secret)setChosen(secret.move);});
    return()=>{live=false;};
  },[myCommitted,myRevealed,room.roomId,matchId,room.currentRound]);
  // Both committed: reveal this phone's move (retrying until the room shows it).
  useEffect(()=>{
    if(!bothCommitted||myRevealed||suspended)return;
    const reveal=()=>{void revealOnlineMove(room.roomId,myUid,matchId,room.currentRound).catch(()=>{});};
    reveal();
    const timer=setInterval(reveal,2000);
    return()=>clearInterval(timer);
  },[bothCommitted,myRevealed,suspended,room.roomId,myUid,matchId,room.currentRound]);
  // Claims (forfeit, commit timeout) are skipped while the match is suspended, but their timers keep running: they
  // depend only on the booleans that start them, so neither room updates (a heartbeat every few seconds) nor a brief
  // disconnect can push the claim back forever.
  const suspendedRef=useRef(suspended);
  useEffect(()=>{suspendedRef.current=suspended;},[suspended]);
  // The opponent saw this reveal but will not reveal theirs: after 20 s (server time) the round is ours.
  useEffect(()=>{
    if(!myRevealed||theirRevealed||!theirCommitted)return;
    const claim=()=>{if(!suspendedRef.current)void claimForfeit(room.roomId,myUid,matchId,room.currentRound).catch(()=>{});};
    let again:ReturnType<typeof setInterval>|undefined;
    const first=setTimeout(()=>{claim();again=setInterval(claim,5000);},21000);
    return()=>{clearTimeout(first);if(again)clearInterval(again);};
  },[myRevealed,theirRevealed,theirCommitted,room.roomId,myUid,matchId,room.currentRound]);
  // The opponent is still here but never picks: 30 s after our commit (server time) the round is ours.
  useEffect(()=>{
    if(!myCommitted||theirCommitted)return;
    const claim=()=>{if(!suspendedRef.current)void claimCommitTimeout(room.roomId,myUid,matchId,room.currentRound).catch(()=>{});};
    let again:ReturnType<typeof setInterval>|undefined;
    const first=setTimeout(()=>{claim();again=setInterval(claim,5000);},31000);
    return()=>{clearTimeout(first);if(again)clearInterval(again);};
  },[myCommitted,theirCommitted,room.roomId,myUid,matchId,room.currentRound]);
  // The opponent has picked and we haven't: the round is lost 30 s after their (server-stamped) commit.
  const theirCommittedAt=choices?.[`${other}CommittedAt`];
  const pickBy=theirCommitted&&!myCommitted&&theirCommittedAt?theirCommittedAt.toMillis()+30000:undefined;
  useEffect(()=>{
    if(!both||room.status!=='playing'||suspended)return;
    // Either connected player can settle; the transaction makes duplicate calls harmless.
    const timers=[setTimeout(()=>setPhase('counting'),0),setTimeout(()=>setCountdown(2),600),setTimeout(()=>setCountdown(3),1200),setTimeout(()=>setCountdown(4),1800),setTimeout(()=>setPhase('reveal'),2700),setTimeout(()=>setPhase('feedback'),3350)];
    // Settle after the feedback, retrying every 3 s until the result lands (a failed settle used to leave the round on
    // the feedback overlay). Settling twice is harmless; the next round remounts this component and stops it.
    const settle=()=>{void settleOnlineRound(room.roomId,room.currentRound).catch(onError);};
    let retry:ReturnType<typeof setInterval>|undefined;
    timers.push(setTimeout(()=>{settle();retry=setInterval(settle,3000);},4850));
    return()=>{timers.forEach(clearTimeout);if(retry)clearInterval(retry);};
  },[both,isHost,room.currentRound,room.roomId,room.status,onError,suspended]);
  const makeMove=async(move:Move)=>{
    if(phase!=='selecting'||suspended||myMove||myCommitted)return;
    setChosen(move);setPhase('waiting');
    try{const accepted=await submitOnlineMove(room.roomId,myUid,matchId,room.currentRound,move);if(!accepted){setChosen(null);setPhase('selecting');}}
    catch{setChosen(null);setPhase('selecting');}
  };
  const history=Object.keys(room.roundWinners).sort((a,b)=>Number(a)-Number(b)).map(k=>room.roundWinners[k]==='draw'?'draw':room.roundWinners[k]===(isHost?'creator':'joiner')?'win':'lose') as RoundMark[];
  const me=isHost?room.creator:room.joiner,opponent=isHost?room.joiner:room.creator;
  return <Arena mine={myMove} opponent={theirMove} phase={phase==='selecting'&&(myMove||myCommitted)?'waiting':phase} countdown={countdown} history={history} maxRounds={room.maxRounds} name={me?.username??'YOU'} opponentName={opponent?.username??'FRIEND'} result={result} pickBy={pickBy} onMove={makeMove} onPause={onPause}/>;
}

/** Matches already credited as a win because the friend quit, or counted as a loss because we dropped (a snapshot
 *  can arrive more than once). */
const forfeitWins=new Set<string>();
const droppedLosses=new Set<string>();

export function MultiplayerGameScreen() {
  const router=useRouter();
  const params=useLocalSearchParams<{roomId?:string}>();
  // Only a well-formed code is used, and the player is whoever is signed in: a link cannot choose the seat.
  const roomId=params.roomId&&ROOM_CODE_PATTERN.test(params.roomId)?params.roomId:undefined;
  const signedInUid=useSignedInUid();
  const myUid=signedInUid??undefined;
  const [room,setRoom]=useState<Room|null>(null);
  const [overlay,setOverlay]=useState<Overlay>(null);
  const [left,setLeft]=useState(false);
  const [leaving,setLeaving]=useState(false);
  const [unavailable,setUnavailable]=useState(false);
  const [wonByForfeit,setWonByForfeit]=useState(false);
  const {setOnlineResult,setMaxRounds}=useGameStore();
  const connection=useRoomConnection(roomId,myUid,room,!leaving&&!left&&!unavailable&&room?.status!=='finished');
  const fail=useCallback(()=>{ /* Heartbeat watchdog handles transient connection failures. */ },[]);
  useEffect(()=>{
    if(!roomId||!myUid)return;
    return onSnapshot(roomRef(roomId),snapshot=>{
      if(!snapshot.exists()){if(!snapshot.metadata.fromCache)setUnavailable(true);return;}
      const data=snapshot.data() as Room;
      const host=data.creator.uid===myUid;
      if(!host&&data.joiner?.uid!==myUid){setUnavailable(true);return;}
      setRoom(data);setMaxRounds(data.maxRounds);
      const store=useGameStore.getState();
      // A started match is "in progress" for this account until it ends, so closing the app mid-match counts as a
      // loss at the next launch (see profileSync), like quitting it.
      if(data.status==='playing'&&matchStarted(data)&&!store.matchInProgress)store.setMatchInProgress(myUid);
      if(data.status==='finished'&&store.matchInProgress===myUid)store.setMatchInProgress(null);
      // Ended because we dropped and didn't come back: that is our loss (the friend gets no win for a disconnect).
      if(data.status==='finished'&&data.endedReason==='disconnect'&&data.disconnect?.uid===myUid){
        const match=`${roomId}:${data.matchId??0}`;
        if(!droppedLosses.has(match)){droppedLosses.add(match);store.resetStreak();}
      }
      if(data.exits?.creatorExited||data.exits?.joinerExited){
        // The friend quit a match that had started (and we did not): that is our win.
        const theyQuit=data.exits[host?'joinerExited':'creatorExited']&&!data.exits[host?'creatorExited':'joinerExited'];
        if(theyQuit&&data.endedReason==='left'&&matchStarted(data)){
          setWonByForfeit(true);
          const match=`${roomId}:${data.matchId??0}`;
          if(!forfeitWins.has(match)){forfeitWins.add(match);useGameStore.getState().incrementStreak();playResultSounds('win');}
        }
        setLeft(true);return;
      }
      if(data.status==='finished'&&data.joiner&&!leaving&&!data.endedReason){
        const me=host?data.creator:data.joiner,opponent=host?data.joiner:data.creator;
        const outcome=me.score>opponent.score?'win':me.score<opponent.score?'lose':'draw';
        setOnlineResult({roomId,myUid,matchId:data.matchId??0,me,opponent,outcome});
        playResultSounds(outcome);
        router.replace('/game/online-result');
      }
    },()=>setUnavailable(true));
  },[roomId,myUid,router,setOnlineResult,setMaxRounds,fail,leaving]);
  // The friend is the one missing (the disconnected screen): leaving then is neither our loss nor their win.
  const friendMissing=!!room?.disconnect&&room.disconnect.uid!==myUid;
  const forfeits=!!room&&room.status==='playing'&&matchStarted(room)&&!friendMissing;
  const quit=async()=>{
    setLeaving(true);
    const store=useGameStore.getState();
    if(store.matchInProgress===myUid)store.setMatchInProgress(null);
    // Quitting a match that has started counts as a loss (the friend is credited the win on their side). When the
    // friend is the one who dropped, just go: they'll find us gone and the match ends as a disconnect, no winner.
    if(forfeits)store.resetStreak();
    if(friendMissing){router.dismissTo('/home');return;}
    // Firestore can queue writes indefinitely offline; local exit must never wait for acknowledgement.
    if(roomId&&room&&room.status==='playing')void updateDoc(roomRef(roomId),{[`exits.${room.creator.uid===myUid?'creatorExited':'joinerExited'}`]:true,status:'finished',endedReason:'left'}).catch(()=>{});
    router.dismissTo('/home');
  };
  const ended=left||unavailable||!roomId||!myUid||!!room?.endedReason;
  const reconnecting=connection.reconnecting||room?.disconnect?.uid===myUid;
  const suspended=ended||reconnecting||!!room?.disconnect;
  useAndroidBack(()=>{if(suspended)void quit();else setOverlay(current=>current?null:'quit');});
  // Still restoring the session after a cold start: wait, rather than flash "match ended".
  if(signedInUid===undefined)return <GameCanvas background="game_screen/grass_Background.png"><Label x={20} y={400} w={353} size={17}>CONNECTING...</Label></GameCanvas>;
  if(ended)return <ConnectionScreen state="ended" reason={unavailable||!roomId||!myUid?'closed':wonByForfeit?'forfeit':left||room?.endedReason==='left'?'left':room?.disconnect?.uid===myUid?'dropped':'disconnect'} onLeave={()=>{void quit();}}/>;
  if(reconnecting)return <ConnectionScreen state="reconnecting" onLeave={()=>{void quit();}}/>;
  if(room?.disconnect)return <ConnectionScreen state="disconnected" seconds={connection.seconds} onLeave={()=>{void quit();}}/>;
  return <GameCanvas background="game_screen/grass_Background.png">
    {room&&myUid?<OnlineRound key={`${room.matchId??0}:${room.currentRound}`} room={room} myUid={myUid} suspended={suspended} onError={fail} onPause={()=>setOverlay('pause')}/>:<Label x={20} y={400} w={353} size={17}>CONNECTING...</Label>}
    <PauseOverlay state={overlay} setState={setOverlay} online forfeits={forfeits} onResume={()=>setOverlay(null)} onQuit={quit} onRestart={async()=>{await quit();router.replace('/online-lobby');}}/>
  </GameCanvas>;
}
