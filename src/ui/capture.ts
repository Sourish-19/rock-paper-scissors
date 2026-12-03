import type { RefObject } from 'react';
import { Platform, type View } from 'react-native';
import { captureRef, releaseCapture } from 'react-native-view-shot';
// SDK 57's top-level saveToLibraryAsync throws. Use its supported legacy add-only API.
import * as MediaLibrary from 'expo-media-library/legacy';
import * as Sharing from 'expo-sharing';
import { captureWebCanvas } from './captureWeb';

export type CaptureDetails = { id: string; filename: string; message: string };
export type ImageAttachment = { uri: string; filename: string };

/** Snapshot the mounted canvas immediately, without replaying animations. */
export async function captureScreen(ref: RefObject<View | null>, excluded?: RefObject<View | null> | RefObject<View | null>[], size?: { width: number; height: number }) {
  if (!ref.current) throw new Error('Nothing to capture');
  let uri: string;
  // On web, layers marked testID="capture-hidden" are left out of the snapshot instead.
  if (Platform.OS === 'web') uri = await captureWebCanvas(ref.current as unknown as HTMLElement, size?.width);
  else {
    // Hide only the button layers. Keep the mounted clouds/characters and their animations intact.
    const hidden = excluded ? Array.isArray(excluded) ? excluded : [excluded] : [];
    hidden.forEach(layer => layer.current?.setNativeProps({style:{opacity:0}}));
    try { uri = await captureRef(ref, { format:'png',quality:1,result:'tmpfile',...(size ?? {width:786,height:1704}) }); }
    finally { hidden.forEach(layer => layer.current?.setNativeProps({style:{opacity:1}})); }
  }
  if (!uri || (Platform.OS === 'web' && !uri.startsWith('data:image/png;base64,'))) throw new Error('Canvas is not visible');
  return uri;
}
export function releaseImage(uri: string | null) { if (uri) releaseCapture(uri); }
export function captureDetails(outcome: 'win' | 'lose' | 'draw', message: string): CaptureDetails {
  const now = new Date();
  const date = [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
  return { id: String(now.getTime()), filename: 'rps-'+{win:'victory',lose:'defeat',draw:'draw'}[outcome]+'-'+date+'.png', message };
}
function download({uri,filename}: ImageAttachment) {
  const url = URL.createObjectURL(webImageFile({uri,filename}));
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  // Keep it alive long enough for the browser's download manager to consume it.
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
/** Decode before a share gesture so File creation cannot lose browser activation. */
export function webImageFile({uri,filename}: ImageAttachment): File {
  if (!uri.startsWith('data:image/png;base64,')) throw new Error('Invalid PNG capture');
  const bytes = Uint8Array.from(atob(uri.split(',')[1]), c => c.charCodeAt(0));
  return new File([bytes], filename, { type: 'image/png' });
}
export async function saveImage(image: ImageAttachment) {
  if (Platform.OS === 'web') { download(image); return 'DOWNLOAD STARTED'; }
  // Android 10+ can add app-owned photos without reading the user's library.
  if (Platform.OS === 'ios' || Number(Platform.Version) < 29) {
    const { granted } = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
    if (!granted) throw new Error('ALLOW PHOTO SAVING IN SETTINGS');
  }
  await MediaLibrary.saveToLibraryAsync(image.uri);
  return 'SAVED TO PHOTOS';
}
/** Image destinations receive a PNG, never a text-only URL intent. */
export async function shareImage(image: ImageAttachment, text: string, file?: File) {
  if (Platform.OS === 'web') {
    const data = { files: [file ?? webImageFile(image)], text };
    if (navigator.canShare?.({files:data.files}) && navigator.share) {
      try { await navigator.share(data); return 'SHARE SHEET CLOSED'; }
      catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return '';
        throw error;
      }
    }
    download(image);
    return 'PNG DOWNLOADED — ATTACH IT IN YOUR APP';
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error('IMAGE SHARING IS UNAVAILABLE');
  await Sharing.shareAsync(image.uri, { mimeType: 'image/png', dialogTitle: text, UTI: 'public.png' });
  return 'SHARE SHEET CLOSED';
}
export async function copyImage(image: ImageAttachment, file?: File) {
  if (Platform.OS === 'web' && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    await navigator.clipboard.write([new ClipboardItem({'image/png':file ?? webImageFile(image)})]);
    return 'IMAGE COPIED!';
  }
  return 'USE SAVE OR MORE TO SEND THE PNG';
}
