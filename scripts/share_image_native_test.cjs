// Native API contract checks. These do not claim to be emulator/device tests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync('src/ui/capture.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
async function test(os,version) {
  const calls=[];
  let granted=true, available=true, failSave=false, failCapture=false;
  const exports={};
  const dependencies={
    './captureWeb':{captureWebCanvas:()=>{throw new Error('Web renderer called on native');}},
    'react-native':{Platform:{OS:os,Version:version}},
    'react-native-view-shot':{captureRef:async(ref,options)=>{calls.push(['capture',options]);if(failCapture)throw new Error('Capture failed');return 'file:///cache/result.png';},releaseCapture:uri=>calls.push(['release',uri])},
    'expo-media-library/legacy':{requestPermissionsAsync:async(...args)=>{calls.push(['permission',...args]);return {granted};},saveToLibraryAsync:async uri=>{calls.push(['save',uri]);if(failSave)throw new Error('Disk full');}},
    'expo-sharing':{isAvailableAsync:async()=>available,shareAsync:async(...args)=>calls.push(['share',...args])},
  };
  vm.runInNewContext(source,{exports,require:name=>{assert(name in dependencies,'Unexpected dependency '+name);return dependencies[name];},Date,Error});
  const uri=await exports.captureScreen({current:{}});
  assert.equal(uri,'file:///cache/result.png');
  assert.equal(calls[0][1].format,'png');assert.equal(calls[0][1].result,'tmpfile');
  await assert.rejects(()=>exports.captureScreen({current:null}),/Nothing to capture/);
  const excluded={current:{setNativeProps:p=>calls.push(['opacity',p.style.opacity])}};
  await exports.captureScreen({current:{}},excluded);
  assert.deepEqual(calls.slice(-3).map(c=>c[0]),['opacity','capture','opacity']);
  assert.deepEqual(calls.filter(c=>c[0]==='opacity').map(c=>c[1]),[0,1]);
  failCapture=true;await assert.rejects(()=>exports.captureScreen({current:{}},excluded),/Capture failed/);failCapture=false;
  assert.deepEqual(calls.at(-1),['opacity',1]);
  const image={uri,filename:'rps-victory-2026-10-19.png'};
  const needsPermission=os==='ios'||version<29;
  granted=false;
  if(needsPermission){await assert.rejects(()=>exports.saveImage(image),/ALLOW PHOTO SAVING/);assert(!calls.some(c=>c[0]==='save'));}
  granted=true;
  assert.equal(await exports.saveImage(image),'SAVED TO PHOTOS');
  if(needsPermission)assert.deepEqual(JSON.parse(JSON.stringify(calls.find(c=>c[0]==='permission'))),['permission',true,['photo']]);
  else assert(!calls.some(c=>c[0]==='permission'));
  failSave=true;await assert.rejects(()=>exports.saveImage(image),/Disk full/);
  await exports.shareImage(image,'Result');
  const share=calls.find(c=>c[0]==='share');
  assert.equal(share[1],uri);assert.equal(share[2].mimeType,'image/png');assert.equal(share[2].UTI,'public.png');
  available=false;await assert.rejects(()=>exports.shareImage(image,'Result'),/UNAVAILABLE/);
  exports.releaseImage(uri);assert(calls.some(c=>c[0]==='release'));
  console.log('PASS native contract',os,version,'PNG attachment, permissions, denied/unavailable/save failure, cleanup');
}
(async()=>{await test('android',35);await test('android',28);await test('ios','18.0');})().catch(error=>{console.error(error);process.exitCode=1;});
