import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { playSfx } from '@/lib/sfx';
import { Animated, Clipboard, Easing, Linking, Platform, Pressable, Share, View } from 'react-native';
import { Art, ArtButton, box, Dimmer, Label } from './primitives';
import { shareToApp, supportsDirectImageSharing } from './shareToApp';
import { saveImage, shareImage, webImageFile, type ImageAttachment } from './capture';

const enc = encodeURIComponent;
// Try the app first, then the web version (e.g. WhatsApp isn't installed, or we're in a browser).
async function openFirst(...urls: string[]) {
  for (const url of urls) {
    try { await Linking.openURL(url); return; } catch { /* try the next one */ }
  }
  throw new Error('No app could open the share link');
}

const APPS = [
  ['whatsapp','WhatsApp'], ['instagram','Instagram'], ['twitter','Twitter'],
  ['telegram','Telegram'], ['mail','Mail'], ['sms','SMS'], ['more','More'],
] as const;
// Results lead with Download; room invites lead with Copy (the room screen's copy icon).
const RESULT_TARGETS = [['download','Download'], ...APPS] as const;
const INVITE_TARGETS = [['copy','Copy'], ...APPS] as const;
type TargetKey = typeof RESULT_TARGETS[number][0] | 'copy';

/** Text destinations for invitations; Download and Instagram take a PNG instead. */
const TEXT_LINKS: Partial<Record<TargetKey,(text:string)=>Promise<unknown>>> = {
  whatsapp: t => openFirst(...(Platform.OS === 'web' ? [] : [`whatsapp://send?text=${enc(t)}`]), `https://wa.me/?text=${enc(t)}`),
  twitter: t => openFirst(`https://twitter.com/intent/tweet?text=${enc(t)}`),
  telegram: t => openFirst(...(Platform.OS === 'web' ? [] : [`tg://msg?text=${enc(t)}`]), `https://t.me/share/url?url=${enc(t)}`),
  mail: t => openFirst(`mailto:?subject=${enc('Rock Paper Scissors')}&body=${enc(t)}`),
  sms: t => openFirst(Platform.OS === 'ios' ? `sms:&body=${enc(t)}` : `sms:?body=${enc(t)}`),
  more: t => Share.share({ message: t }),
};

/**
 * The game's share sheet: the screen dims and the supplied panel rises with eight destinations.
 * With `image` it shares that result PNG; otherwise it shares `message` as an invitation, and `capture`
 * provides a PNG of the screen for Download and Instagram.
 */
export function ShareSheet(props: { message: string; image?: ImageAttachment; capture?: () => Promise<ImageAttachment>; preparing?: boolean; preparationError?: boolean; onRetry?: () => void; onClose: () => void }) {
  return props.image ? <ResultShareSheet {...props} image={props.image} /> : <InviteShareSheet {...props} />;
}

/** Coordinates and artwork from Game UI/SHARE PAGE - SHARE APPS.png (393 x 852). */
function SharePanel({ targets, onPick, isDisabled, note, onClose, closeLabel, labels, canClose = () => true, enter = false }: { targets:readonly (readonly [TargetKey,string])[]; onPick:(key:TargetKey)=>void; isDisabled:(key:TargetKey)=>boolean; note:string; onClose:()=>void; closeLabel:string; labels:{download:string;share:string}; canClose?:()=>boolean; enter?:boolean }) {
  const [slide] = useState(() => new Animated.Value(enter ? 0 : 1));
  useEffect(() => {
    if (!enter) return;
    const run = Animated.spring(slide, { toValue: 1, speed: 14, bounciness: 5, useNativeDriver: Platform.OS !== 'web' });
    run.start();
    return () => run.stop();
  }, [slide, enter]);
  const close = () => canClose() && Animated.timing(slide,{toValue:0,duration:160,easing:Easing.in(Easing.quad),useNativeDriver:Platform.OS!=='web'}).start(onClose);
  return <View accessibilityViewIsModal pointerEvents="box-none" style={box(0,0,393,852)}>
    <Dimmer />
    <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={()=>{playSfx('tap');close();}} style={box(0,0,393,589)} />
    <Animated.View pointerEvents="box-none" testID="result-share-dialog" style={[box(0,589,393,247),{transform:[{translateY:slide.interpolate({inputRange:[0,1],outputRange:[300,0]})}]}]}>
      <Art asset="share_screen/share_your_results_container.png" x={15.5} y={0} w={362} />
      {targets.map(([key,label],i)=>{
        const x=55+(i%4)*79, y=i<4?76:149;
        return <Fragment key={key}>
          <ArtButton asset={`share_screen/${key}.png`} x={x} y={y} w={46} disabled={isDisabled(key)} dimDisabled={false} accessibilityLabel={key==='download'?labels.download:key==='copy'?'Copy invite':`${labels.share} ${label}`} onPress={()=>onPick(key)} />
          <Label x={x-15} y={y+54} w={76} h={17} size={7.8} outline={1} strokeBoost={0.8} shadowX={1} shadowY={1}>{label}</Label>
        </Fragment>;
      })}
      {!!note && <Label x={29} y={225} w={335} h={18} size={7} outline={0.5}>{note}</Label>}
    </Animated.View>
  </View>;
}

function useNote() {
  const [note,setNote] = useState('');
  useEffect(() => {
    if (!note) return;
    const timer=setTimeout(()=>setNote(''),2000);
    return()=>clearTimeout(timer);
  },[note]);
  return [note,setNote] as const;
}

function InviteShareSheet({ message, capture, onClose }: { message: string; capture?: () => Promise<ImageAttachment>; onClose: () => void }) {
  const [note,setNote] = useNote();
  const [busy,setBusy] = useState(false);
  const locked = useRef(false);
  const directSharing = supportsDirectImageSharing();
  const pick = async (key: TargetKey) => {
    if (locked.current) return;
    locked.current=true;setBusy(true);setNote('');
    try {
      if (key==='copy') { Clipboard.setString(message); setNote('COPIED!'); playSfx('success'); }
      else if (key==='instagram') await shareToApp('instagram', await capture!(), message);
      else await TEXT_LINKS[key]!(message);
    } catch { setNote(`${INVITE_TARGETS.find(([k])=>k===key)![1].toUpperCase()} IS NOT AVAILABLE`); }
    finally { locked.current=false;setBusy(false); }
  };
  // Instagram only takes images, which need the installed native build (as on the result sheet).
  const isDisabled = (key: TargetKey) => busy || (key==='instagram' && !capture) || (key==='instagram' && !directSharing);
  return <SharePanel enter targets={INVITE_TARGETS} onPick={key=>{void pick(key);}} isDisabled={isDisabled} note={note} onClose={onClose} closeLabel="Close share sheet" labels={{download:'',share:'Share invite to'}} />;
}

function ResultShareSheet({image,message,onClose,preparing=false,preparationError=false,onRetry}: {image:ImageAttachment;message:string;onClose:()=>void;preparing?:boolean;preparationError?:boolean;onRetry?:()=>void}) {
  const [note,setNote] = useNote();
  const [busy,setBusy] = useState(false);
  const locked = useRef(false);
  const directSharing=supportsDirectImageSharing();
  const file = useMemo(() => Platform.OS==='web' && image.uri ? webImageFile(image) : undefined,[image]);
  const pick=async(key:TargetKey)=>{
    if(locked.current)return;
    if(preparationError){onRetry?.();return;}
    if(preparing)return;
    locked.current=true;setBusy(true);
    setNote('');
    try {
      if(key==='download') {await saveImage(image);setNote(Platform.OS==='web'?'IMAGE DOWNLOADED':'IMAGE SAVED');playSfx('success');}
      else if(key==='more') await shareImage(image,message,file);
      else if(key!=='copy') await shareToApp(key,image,message);
    } catch { /* Keep operational failures out of the artwork; another action can be tried. */ }
    finally {locked.current=false;setBusy(false);}
  };
  const isDisabled=(key:TargetKey)=>busy || (preparing && !preparationError) || (key!=='download' && key!=='more' && (!directSharing || (Platform.OS==='ios' && key==='telegram')));
  return <SharePanel targets={RESULT_TARGETS} onPick={key=>{void pick(key);}} isDisabled={isDisabled} note={note} onClose={onClose} canClose={()=>!locked.current} closeLabel="Back to result" labels={{download:'Download result image',share:'Share image to'}} />;
}
