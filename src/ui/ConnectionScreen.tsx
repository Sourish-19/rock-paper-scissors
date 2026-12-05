import { useEffect } from 'react';
import { View } from 'react-native';
import { playSfx } from '@/lib/sfx';
import { Art, ArtButton, box, FloatingDecor, GameCanvas, Label } from './primitives';

export type ConnectionState = 'reconnecting' | 'disconnected' | 'ended';

/** Coordinates measured from the supplied 1572 × 3408 designs. */
export function ConnectionScreen({state,seconds=30,onLeave,reason='disconnect'}: {
  /** Why the match ended; 'forfeit' = the friend quit a started match (our win); 'dropped' = we lost connection. */
  state:ConnectionState;seconds?:number;onLeave:()=>void;reason?:'disconnect'|'dropped'|'left'|'closed'|'forfeit';
}) {
  const waiting=state==='disconnected';
  const ended=state==='ended';
  // A warning blip when the connection drops or the match ends (not for the quiet 'reconnecting' state, nor for a win
  // by forfeit, which plays the victory sounds instead).
  useEffect(()=>{if(state!=='reconnecting'&&reason!=='forfeit')playSfx('errorPopup');},[state,reason]);
  const panelY=waiting?371:359;
  return <GameCanvas background="online_duel_screen/Sky.png">
    {waiting ? <Art asset="online_duel_screen/no_wifi_icon.png" x={123} y={215} w={148}/> :
      ended ? <Art asset="online_duel_screen/warning.png" x={123} y={215} w={132}/> :
        <Art asset="online_duel_screen/reconnecting_wifi.png" x={145.5} y={247} w={102}/>}
    {waiting ? <>
      <Art asset="online_duel_screen/disconnected_dialoge_box.png" x={15.5} y={panelY} w={362}/>
      <Label x={85} y={507} w={223} h={29} size={20} outline={2} shadow={false}>{`00:${String(Math.max(0,Math.min(30,Math.ceil(seconds)))).padStart(2,'0')}`}</Label>
    </> : <>
      <Art asset="game_screen/exit_game_box.png" x={15.5} y={panelY} w={362}/>
      <View style={[box(88,panelY+16,220,29),{backgroundColor:'#d4040b'}]}/>
      <Label x={78} y={panelY+18} w={237} h={30} size={19} outline={2} shadow={false}>{ended?'MATCH ENDED':'RECONNECTING'}</Label>
      <View style={[box(80,panelY+70,240,63),{backgroundColor:'#ffd600'}]}/>
      <Label x={40} y={panelY+(ended?76:89)} w={313} h={60} size={14} outline={2} shadow={false} style={{lineHeight:24}}>{ended ? reason==='forfeit'?'YOUR FRIEND LEFT,\nYOU WIN!':reason==='left'?'YOUR FRIEND LEFT\nTHE MATCH.':reason==='dropped'?'YOU LOST CONNECTION\nTO THE MATCH.':reason==='closed'?'THIS MATCH IS\nNO LONGER AVAILABLE.':'YOUR FRIEND DID NOT\nRECONNECT.' : 'TRYING TO RECONNECT...'}</Label>
    </>}
    <FloatingDecor asset="online_duel_screen/Stone.png" x={14} y={waiting?317:305} w={74}/>
    <FloatingDecor asset="online_duel_screen/Paper.png" x={335} y={waiting?431:419} w={49}/>
    <FloatingDecor asset="online_duel_screen/Scissors.png" x={53} y={waiting?523:511} w={45}/>
    <ArtButton asset={ended?'game_mode_screen/button.png':'game_screen/yes_exit_button.png'} x={112.5} y={waiting?565:533} w={168.25} title={ended?'HOME':'LEAVE'} size={20} accessibilityLabel={ended?'Go home':'Leave match'} onPress={onLeave}/>
  </GameCanvas>;
}
