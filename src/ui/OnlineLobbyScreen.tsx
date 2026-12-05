import { useEffect, useRef, useState } from 'react';
import { Clipboard, Pressable, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { onAuthStateChanged } from 'firebase/auth';
import { onSnapshot, runTransaction, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { STREAK_MAX, useGameStore } from '@/store/gameStore';
import { syncedStreak } from '@/lib/profileSync';
import { Art, ArtButton, BackButton, Bob, box, Dimmer, GameCanvas, HeaderDecor, Label, PixelEditable, focusAtEnd, Enter } from './primitives';
import { BackCloud, FrontCloud, useDots } from './motion';
import { ShareSheet } from './ShareSheet';
import * as Crypto from 'expo-crypto';
import { leaveLobbyRoom, limitsRef, ROOM_COOLDOWN_MS, roomExpiry, roomRef, startRoomMatch, type Player, type Room } from './online';
import { claimFreshCode, ROOM_CODE_PATTERN, roomCodeFrom } from './roomCode';
import { rememberRoom } from './recentRooms';
import { adoptReservedUsername } from './accountName';
import { useAndroidBack } from './useAndroidBack';
import { captureScreen } from './capture';
import { playSfx } from '@/lib/sfx';

/** When this phone last created a room (the rules' 10 s cooldown is waited out instead of refused). */
let lastRoomCreatedAt = 0;

export default function OnlineLobbyScreen() {
  const router = useRouter();
  // Rooms are protected by Firestore rules, so players act as their signed-in Firebase account.
  const [uid,setUid] = useState(()=>auth.currentUser?.uid ?? '');
  // Leaving the lobby any other way than the Back button (a swipe, the system) still leaves the room, so a guest is
  // never left waiting for a host who is gone. Not when the match is starting (the lobby gives way to the match).
  const leaving=useRef(false),entering=useRef(false),joined=useRef({code:'',uid:''});
  const [mode,setMode] = useState<'entry'|'create'|'join'>('entry');
  const [code,setCode] = useState('');
  useEffect(()=>{joined.current={code,uid};},[code,uid]);
  useEffect(()=>()=>{
    const {code:room,uid:me}=joined.current;
    if(room&&me&&!entering.current&&!leaving.current)void leaveLobbyRoom(room,me).catch(()=>{});
  },[]);
  const [input,setInput] = useState('');
  const [room,setRoom] = useState<Room|null>(null);
  const [busy,setBusy] = useState<'joining'|'creating'|'entering'|null>(null);
  const [message,setMessage] = useState('');
  const [copied,setCopied] = useState(false);
  const codeInput = useRef<TextInput>(null);
  const [sheet,setSheet] = useState(false);
  // The invite sheet's Download/Instagram tiles take a PNG of this screen, without its buttons.
  const canvasRef = useRef<View>(null), backLayer = useRef<View>(null), buttonLayer = useRef<View>(null);
  const captureInvite = async () => ({ uri: await captureScreen(canvasRef,[backLayer,buttonLayer]), filename: `rps-room-${code}.png` });
  const isHost = room?.creator.uid === uid;
  // The player as written into a room: always their own reserved username (firestore.rules checks it), never a display
  // name set some other way. The crown number on player cards is the player's current win streak, as on Home.
  const roomPlayer = async (): Promise<Player> => {
    const user = auth.currentUser;
    if (!user) throw new Error('Signed out');
    const username = await adoptReservedUsername(user);
    const { userProfile: profile, winStreak: streak } = useGameStore.getState();
    // The rules accept at most the saved streak + 1 (the phone may be a step ahead while the profile catches up).
    return { ...profile, crowns: Math.min(streak, syncedStreak() + 1, STREAK_MAX), username, uid: user.uid, score: 0 };
  };
  useEffect(()=>onAuthStateChanged(auth,user=>{ if(user)setUid(user.uid); else router.replace('/login'); }),[router]);
  useEffect(()=>{
    if(!code)return;
    return onSnapshot(roomRef(code), snapshot=>{
      if(!snapshot.exists()){setRoom(null);setCode('');setMode('entry');if(!leaving.current)setMessage('HOST CLOSED THE ROOM');return;}
      const data = snapshot.data() as Room;
      setRoom(data);
      if(data.status==='playing'){entering.current=true;setBusy('entering');}
    },()=>{setMessage('ROOM CONNECTION FAILED. TRY AGAIN.');setBusy(null);});
  },[code]);
  useEffect(()=>{
    if(busy!=='entering'||!code)return;
    const timer=setTimeout(()=>router.replace({pathname:'/game/multiplayer',params:{roomId:code}}),900);
    return()=>clearTimeout(timer);
  },[busy,code,uid,router]);
  const create = async(rounds:number)=>{
    setBusy('creating');setMessage('');
    try{
      const player=await roomPlayer();
      // The rules allow one new room per account every 10 s: wait out whatever is left rather than be refused.
      const wait=lastRoomCreatedAt+ROOM_COOLDOWN_MS+500-Date.now();
      if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
      // Each new room stamps limits/{uid}.lastRoomAt in the same transaction (the cooldown). Rules published before the
      // cooldown refuse that stamp, so on a refusal the room is tried once more without it.
      // `readable` tells a taken code (its read is refused) apart from a refusal of our own write (read fine).
      let readable=false;
      const attempt=(candidate:string,stamp:boolean)=>runTransaction(db,async t=>{
        readable=false;
        const ref=roomRef(candidate);if((await t.get(ref)).exists())return false;
        readable=true;
        const data:Room={roomId:candidate,status:'waiting',maxRounds:rounds,currentRound:1,creator:player,joiner:null,roundChoices:{},roundWinners:{},exits:{creatorExited:false,joinerExited:false},createdAt:Date.now(),matchId:0,expireAt:roomExpiry()};
        t.set(ref,data);
        if(stamp)t.set(limitsRef(player.uid),{lastRoomAt:serverTimestamp()});
        return true;
      });
      // Codes come from a CSPRNG; a code already in use (or refused: someone else's seated or expired room) is retried.
      const created=await claimFreshCode(()=>roomCodeFrom(Crypto.getRandomBytes),async candidate=>{
        try{return await attempt(candidate,true);}
        catch(e){if((e as {code?:string}).code!=='permission-denied')throw e;}
        try{return await attempt(candidate,false);}
        catch(e){
          // The code was free, yet our room was refused even without the stamp: the rules refuse our data (e.g. the
          // profile or crowns), not the code, so trying more codes won't help.
          if((e as {code?:string}).code==='permission-denied'&&readable)throw new Error('Room refused');
          throw e;
        }
      });
      if(!created)throw new Error('Room codes busy');
      lastRoomCreatedAt=Date.now();
      setCode(created);setMode('create');playSfx('success');void rememberRoom(uid,created);
    }catch{router.push({pathname:'/oops',params:{returnTo:'/online-lobby'}});}finally{setBusy(null);}
  };
  // The host picks the room length on the mode screen, which hands it back here; joiners never see that screen.
  const createRef=useRef(create);
  useEffect(()=>{createRef.current=create;});
  useEffect(()=>{
    if(!uid)return;
    const take=()=>{
      const rounds=useGameStore.getState().pendingRoomRounds;
      if(rounds===null)return;
      useGameStore.getState().setPendingRoomRounds(null);
      void createRef.current(rounds);
    };
    const pending=setTimeout(take,0);   // a choice made before this screen subscribed
    const unsubscribe=useGameStore.subscribe(take);
    return()=>{clearTimeout(pending);unsubscribe();};
  },[uid]);
  const join = async()=>{
    const entered=input.trim().toUpperCase();
    if(!ROOM_CODE_PATTERN.test(entered)){setMessage('ENTER THE SIX-DIGIT ROOM CODE');return;}
    setBusy('joining');setMessage('');
    let readable=false;
    try{
      const player=await roomPlayer().catch(()=>null);
      if(!player){setMessage('COULD NOT JOIN ROOM');return;}
      await runTransaction(db,async t=>{
        readable=false;
        const ref=roomRef(entered);const snap=await t.get(ref);
        readable=true;
        if(!snap.exists())throw new Error('ROOM NOT FOUND');
        const data=snap.data() as Room;
        if(data.creator.uid===uid)throw new Error('YOU ALREADY HOST THIS ROOM');
        if(data.status!=='waiting'||data.joiner)throw new Error('ROOM IS FULL OR PLAYING');
        t.update(ref,{joiner:player,status:'ready'});
      });
      setCode(entered);void rememberRoom(uid,entered);
    }catch(e){
      // Our own checks throw plain Errors with a player-facing message. Firebase errors carry a code instead: outsiders
      // may not read a room once it has a guest or has expired (firestore.rules), so a refused read means that; a
      // refusal after the room was read is about our own data, not the room.
      const code=(e as {code?:string}).code;
      setMessage(code==='permission-denied'?(readable?'COULD NOT JOIN ROOM':'ROOM IS FULL OR CLOSED'):code?'COULD NOT JOIN ROOM':e instanceof Error?e.message:'COULD NOT JOIN ROOM');
    }finally{setBusy(null);}
  };
  const leave = async()=>{
    // While leaving, the room disappearing is our own doing, not "HOST CLOSED THE ROOM".
    leaving.current=true;
    try{if(code)await leaveLobbyRoom(code,uid);}
    catch{leaving.current=false;setMessage('COULD NOT LEAVE ROOM. TRY AGAIN.');return;}
    setCode('');setRoom(null);setMode('entry');
    leaving.current=false;
  };
  const ready = !!room?.joiner;
  // Every lobby message is a problem (room not found / full, bad code, host left, connection).
  useEffect(() => { if (message) playSfx('errorPopup'); }, [message]);
  // Both phones: the host when someone joins, the joiner once they're in.
  useEffect(() => { if (ready) playSfx('opponentFound'); }, [ready]);
  const goBack = () => { if (busy) return; if (sheet) { setSheet(false); return; }if(code)void leave();else if(mode!=='entry')setMode('entry');else if(router.canGoBack())router.back();else router.replace('/home'); };
  useAndroidBack(goBack);
  const roomCodeX = 196.5 - (12 + code.length) * 11.5 / 2;
  const titleY = mode==='entry' ? 242 : mode==='create' ? 239 : 238;
  const waitingForPlayer = useDots('Waiting for player...'), waitingForHost = useDots('Waiting for host to start...');
  const cards = (p:Player,x:number,label:string)=><View key={label}>
    <Label x={x} y={348} w={132} color="#ffda00" size={15.5}>{label}</Label>
    <Art asset={p.gender==='female'?'online_duel_screen/female_player.png':'online_duel_screen/male_player.png'} x={x} y={375} w={132.25} />
    <Label x={x+6} y={493} w={120} size={Math.min(14.5, 112 / Math.max(p.username.length, 1))}>{p.username.toUpperCase()}</Label>
    <Art asset="online_duel_screen/CROWN_BLOCKS.png" x={x+38} y={520} w={17} />
    <Label x={x+60} y={518} w={50} size={14} align="left">{p.crowns}</Label>
  </View>;
  return <GameCanvas background="online_duel_screen/Sky.png" keyboard captureRef={canvasRef} overlay={sheet && <ShareSheet message={`Join my Rock Paper Scissors duel! Room code: ${code}`} capture={captureInvite} onClose={()=>setSheet(false)} />}>
    <BackCloud y={150} />
    <FrontCloud y={690} />
    <View ref={backLayer} collapsable={false} testID="capture-hidden" pointerEvents="box-none" style={box(0,0,393,852)}><BackButton onPress={goBack} /></View>
    {ready&&room?.joiner?<Enter key="ready" from="scale">
      <Bob amplitude={3} period={1600} rise><Art asset="online_duel_screen/all_the_stars.png" x={102} y={118} w={188.25} /></Bob>
      <Art asset="online_duel_screen/room_ready.png" x={2} y={169} w={388.75} />
      <Label x={roomCodeX} y={304} w={140} size={11.5} align="left">ROOM CODE :</Label>
      <Label x={roomCodeX+12*11.5} y={304} w={200} size={11.5} align="left" color="#ffda00">{code}</Label>
      {cards(isHost?room.creator:room.joiner,16,'YOU')}{cards(isHost?room.joiner:room.creator,245,'FRIEND')}
      <Label x={163} y={447} w={67} size={28} color="#ffda00" outline={2}>VS</Label>
      <Label x={17} y={605} w={359} size={12}>{isHost?'You are the host':waitingForHost}</Label>
      <ArtButton asset={isHost?'online_duel_screen/start_match_button.png':'online_duel_screen/leave_room_button.png'} x={44} y={661} w={300.25} title={isHost?'START MATCH':'LEAVE ROOM'} onPress={async()=>{if(!isHost){await leave();return;}try{if(!(await startRoomMatch(code,uid)))setMessage('YOUR FRIEND LEFT THE ROOM');}catch{setMessage('COULD NOT START MATCH');}}} />
    </Enter>:<Enter key={mode}>
      <HeaderDecor title="online_duel_screen/online_duel_vector.png" x={44} y={titleY} w={312} rockX={9} rockY={titleY-46} paperX={335} paperY={titleY+50} scissorsX={54} scissorsY={titleY+90} />
      {mode==='entry'?<>
        <Label x={60} y={387.5} w={273} size={12} color="#ffda00">1v1 FRIEND MATCH</Label>
        <ArtButton asset="online_duel_screen/create_room_button.png" x={49} y={449} w={300.25} title={busy==='creating'?'CREATING...':'CREATE ROOM'} disabled={!!busy||!uid} onPress={()=>router.push({pathname:'/game-mode',params:{mode:'multi'}})} />
        <Label x={160} y={539} w={73} size={14}>OR</Label>
        <Label x={55} y={537} w={114} size={16}>-------</Label><Label x={230} y={537} w={114} size={16}>-------</Label>
        <ArtButton asset="online_duel_screen/roin_room_button.png" x={49} y={581} w={300.25} title="JOIN ROOM" onPress={()=>{setMode('join');setMessage('');}} />
      </>:mode==='create'?<>
        <Label x={60} y={384.5} w={273} size={12} color="#ffda00">ROOM CODE</Label>
        <Art asset="online_duel_screen/room_input_box.png" x={46} y={446} w={306.25} />
        <Label x={65} y={471} w={269} size={20} color="#ffda00" outline={2}>{code}</Label>
        <View ref={buttonLayer} collapsable={false} testID="capture-hidden" pointerEvents="box-none" style={box(0,0,393,852)}>
        <ArtButton asset="online_duel_screen/copy_button.png" x={46} y={538} w={144.25} accessibilityLabel={copied?'COPIED':'COPY'} sound={null} onPress={()=>{Clipboard.setString(code);setCopied(true);playSfx('success');}}><Art asset="online_duel_screen/copy_icon.png" x={17} y={16} w={33} /><Enter key={String(copied)} from="fade" duration={180}><Label x={40} y={27} w={104} size={copied?13:15}>{copied?'COPIED':'COPY'}</Label></Enter></ArtButton>
        <ArtButton asset="online_duel_screen/share_button.png" x={208} y={538} w={144.25} accessibilityLabel="SHARE" onPress={()=>setSheet(true)}><Art asset="online_duel_screen/share_icon.png" x={8} y={22} w={38} /><Label x={40} y={27} w={104} size={15}>SHARE</Label></ArtButton>
        </View>
        <Label x={27} y={634} w={339} size={12}>{waitingForPlayer}</Label>
      </>:<>
        <Label x={60} y={384} w={273} size={12} color="#34a5fb">JOIN ROOM</Label>
        <Label x={60} y={417} w={273} size={12}>Enter Room Code</Label>
        <Art asset="online_duel_screen/room_input_box.png" x={43} y={446} w={306.25} />
        <Pressable accessible={false} onPress={()=>focusAtEnd(codeInput.current,input.length)} style={box(43,446,306.25,72.25)} />
        <PixelEditable focusRef={codeInput} label="Room code" value={input} onChangeText={setInput} numeric maxLength={6} upper
          x={62} y={471} width={269} size={20} align="center" fit={false} color="#ffda00" outline={2} shadow />
        <ArtButton asset="online_duel_screen/join_button.png" x={124} y={538} w={144.25} title="JOIN" disabled={!!busy||!uid} onPress={join} />
      </>}
    </Enter>}
    {!!message&&<Label x={18} y={747} w={357} h={70} size={10} color="#ffda00">{message}</Label>}
    {(busy==='joining'||busy==='entering')&&<><Dimmer/><Enter key={busy} from="scale"><Art asset={busy==='joining'?'online_duel_screen/1v1_box.png':'online_duel_screen/entering_match_box.png'} x={15.5} y={349} w={362}/></Enter></>}
  </GameCanvas>;
}
