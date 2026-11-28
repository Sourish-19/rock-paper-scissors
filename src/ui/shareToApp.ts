import { Platform, TurboModuleRegistry } from 'react-native';
import type { ImageAttachment } from './capture';

export type ImageTarget = 'whatsapp' | 'instagram' | 'twitter' | 'telegram' | 'mail' | 'sms';
const packages = {
  whatsapp:'com.whatsapp',instagram:'com.instagram.android',twitter:'com.twitter.android',
  telegram:'org.telegram.messenger',mail:'com.google.android.gm',sms:null,
} as const;

export function supportsDirectImageSharing() {
  return Platform.OS !== 'web' && !!TurboModuleRegistry.get('RNShare');
}

/** Send a PNG attachment to a selected app, never launch its home screen. */
export async function shareToApp(target: ImageTarget, image: ImageAttachment, message: string) {
  if (!supportsDirectImageSharing()) throw new Error('DIRECT_IMAGE_SHARING_REQUIRES_NATIVE_BUILD');
  // This library's iOS Telegram path sends URL text, not a local image attachment.
  if (Platform.OS === 'ios' && target === 'telegram') throw new Error('DIRECT_IMAGE_SHARING_UNSUPPORTED');
  const {default:Share,Social} = await import('react-native-share');
  let social=({whatsapp:Social.Whatsapp,instagram:Social.Instagram,twitter:Social.Twitter,telegram:Social.Telegram,mail:Social.Email,sms:Social.Sms} as const)[target] as Exclude<typeof Social[keyof typeof Social], typeof Social.FacebookStories | typeof Social.InstagramStories>;
  const pkg=packages[target];
  if (Platform.OS === 'android' && pkg && !(await Share.isPackageInstalled(pkg)).isInstalled) {
    if (target==='whatsapp' && (await Share.isPackageInstalled('com.whatsapp.w4b')).isInstalled) social=Social.Whatsappbusiness;
    else throw new Error('TARGET_APP_NOT_INSTALLED');
  }
  try {
    await Share.shareSingle({social,url:image.uri,type:'image/png',filename:image.filename,
      // Instagram chooses compatible image destinations; Android controls the list it exposes.
      message:target==='instagram'?undefined:message,title:'Share result',
      subject:'Rock Paper Scissors result',forceDialog:target==='instagram'});
    return '';
  } catch(error) {
    if (error instanceof Error && /cancel|dismiss|did not share/i.test(error.message)) return '';
    throw error;
  }
}
