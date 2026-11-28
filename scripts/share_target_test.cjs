// Contract tests: no installed apps are launched by this test.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const source=ts.transpileModule(fs.readFileSync('src/ui/shareToApp.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
async function run(){
  const calls=[];let native=true,installed=true,business=false,os='android';
  const social={Whatsapp:'whatsapp',Whatsappbusiness:'whatsappbusiness',Instagram:'instagram',Twitter:'twitter',Telegram:'telegram',Email:'email',Sms:'sms'};
  const share={isPackageInstalled:async pkg=>{calls.push(['installed',pkg]);return {isInstalled:pkg==='com.whatsapp.w4b'?business:installed};},shareSingle:async options=>calls.push(['target',options])};
  const exports={};
  const dependencies={
    'react-native':{Platform:{get OS(){return os;}},TurboModuleRegistry:{get:()=>native?{}:null},Linking:{openURL:async url=>calls.push(['open',url])}},
    'react-native-share':{__esModule:true,default:share,Social:social},
  };
  vm.runInNewContext(source,{exports,require:name=>{assert(name in dependencies);return dependencies[name];},Error});
  const image={uri:'file:///cache/framed-result.png',filename:'rps-victory.png'};
  for(const key of ['whatsapp','instagram','twitter','telegram','mail','sms']){
    calls.length=0;await exports.shareToApp(key,image,'Result');
    const options=calls.find(c=>c[0]==='target')[1];
    assert.equal(options.social,key==='mail'?'email':key);
    assert.equal(options.url,image.uri);assert.equal(options.type,'image/png');assert.equal(options.forceDialog,key==='instagram');
    assert(!calls.some(c=>c[0]==='save'||c[0]==='open'));
  }
  installed=false;calls.length=0;await assert.rejects(()=>exports.shareToApp('whatsapp',image,'Result'),/TARGET_APP_NOT_INSTALLED/);assert(!calls.some(c=>c[0]==='target'));
  business=true;calls.length=0;await exports.shareToApp('whatsapp',image,'Result');assert.equal(calls.find(c=>c[0]==='target')[1].social,'whatsappbusiness');
  native=false;calls.length=0;
  for(const target of ['whatsapp','instagram','twitter','telegram','mail','sms'])await assert.rejects(()=>exports.shareToApp(target,image,'Result'),/REQUIRES_NATIVE_BUILD/);
  assert.equal(calls.length,0);assert.equal(exports.supportsDirectImageSharing(),false);
  native=true;os='ios';calls.length=0;await assert.rejects(()=>exports.shareToApp('telegram',image,'Result'),/UNSUPPORTED/);assert.equal(calls.length,0);
  os='web';calls.length=0;await assert.rejects(()=>exports.shareToApp('twitter',image,'Result'),/REQUIRES_NATIVE_BUILD/);assert.equal(calls.length,0);
  console.log('PASS PNG attachment to six native targets, Instagram destinations, WhatsApp Business, absent app, no app-launch/text fallback in Expo Go or web');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
