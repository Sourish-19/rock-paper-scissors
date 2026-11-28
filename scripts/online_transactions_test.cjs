const path=require('path'),fs=require('fs'),Module=require('module');
// Offline check of the room transactions in src/ui/online.ts against an in-memory Firestore mock (no network).
// Usage: node scripts/online_transactions_test.cjs
const root=process.argv[2]??process.cwd();
const ts=require(path.join(root,'node_modules/typescript'));
const load=(file)=>{const src=fs.readFileSync(path.join(root,file),'utf8');const out=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;const m=new Module(file);m.paths=[];m.require=(id)=>mocks[id]??(id==='./connectionPolicy'?load('src/ui/connectionPolicy.ts'):(()=>{throw new Error('unmocked '+id)})());m._compile(out,file);return m.exports;};
const docs={};
const set=(obj,keyPath,val)=>{const k=keyPath.split('.');let o=obj;for(const p of k.slice(0,-1))o=o[p]??(o[p]={});o[k.at(-1)]=val;};
const mocks={
 'firebase/firestore':{doc:(_db,_c,id)=>id,serverTimestamp:()=>({toMillis:()=>Date.now()}),
  runTransaction:async(_db,fn)=>fn({get:async id=>({exists:()=>!!docs[id],data:()=>docs[id]}),update:(id,patch)=>{for(const[k,v]of Object.entries(patch))set(docs[id],k,v);},set:(id,d)=>{docs[id]=d;},delete:id=>{delete docs[id];}})},
 '@/lib/firebase':{db:{}},
};
const online=load('src/ui/online.ts');
const base=()=>({roomId:'123456',status:'finished',maxRounds:3,currentRound:3,creator:{uid:'A',score:2},joiner:{uid:'B',score:0},roundChoices:{},roundWinners:{},exits:{creatorExited:false,joinerExited:false},rematch:null,matchId:0});
const ok=(c,m)=>{console.log((c?'PASS':'FAIL')+'  '+m);if(!c)process.exitCode=1;};
(async()=>{
 // 1. Requester (A) asks for rematch, then goes home; B accepts.
 docs['123456']={...base(),rematch:{requestedBy:'A'}};
 await online.leaveFinishedRoom('123456','A');
 ok(docs['123456'].exits.creatorExited===true,'host leaving result marks creatorExited (not joinerExited)');
 let threw=false;try{await online.acceptRematch('123456','B');}catch{threw=true;}
 ok(threw&&docs['123456'].status==='finished'&&docs['123456'].matchId===0,'accepting after friend left is refused; no ghost match starts');
 // 2. Normal rematch still works.
 docs['123456']={...base(),rematch:{requestedBy:'A'}};
 await online.acceptRematch('123456','B');
 ok(docs['123456'].status==='playing'&&docs['123456'].matchId===1&&docs['123456'].creator.score===0,'normal rematch accept still starts match 1');
 // 3. Leaving while a rematch just started ends it as "left".
 await online.leaveFinishedRoom('123456','B');
 ok(docs['123456'].exits.joinerExited&&docs['123456'].status==='finished'&&docs['123456'].endedReason==='left','leaving during a just-accepted rematch ends it as left');
 // 4. Start match guards.
 docs['654321']={...base(),roomId:'654321',status:'ready',joiner:{uid:'B',score:0}};
 ok(await online.startRoomMatch('654321','B')===false&&docs['654321'].status==='ready','guest cannot start the match');
 ok(await online.startRoomMatch('654321','A')===true&&docs['654321'].status==='playing','host starts a ready room');
 docs['654321']={...base(),roomId:'654321',status:'waiting',joiner:null};
 ok(await online.startRoomMatch('654321','A')===false&&docs['654321'].status==='waiting','host cannot start after guest left (race)');
 ok(await online.startRoomMatch('nope','A')===false,'missing room returns false');
 // 5. Draw rule: drawn rounds are replayed; only a majority winner ends the match.
 const playing=()=>({...base(),roomId:'777777',status:'playing',currentRound:1,creator:{uid:'A',score:0},joiner:{uid:'B',score:0}});
 const play=async(round,a,b)=>{docs['777777'].roundChoices[round]={creatorChoice:a,joinerChoice:b};await online.settleOnlineRound('777777',round);};
 docs['777777']=playing();
 await play(1,'rock','rock');await play(2,'paper','paper');await play(3,'scissors','scissors');
 ok(docs['777777'].status==='playing'&&docs['777777'].currentRound===4,'Bo3: three draws do not end the match (round 4 next)');
 await play(4,'rock','scissors');
 ok(docs['777777'].status==='playing'&&docs['777777'].creator.score===1,'Bo3: 1-0 after the draws keeps playing');
 await play(5,'paper','scissors');await play(6,'rock','rock');
 ok(docs['777777'].status==='playing'&&docs['777777'].joiner.score===1,'Bo3: 1-1 plus a draw keeps playing');
 await play(7,'paper','rock');
 ok(docs['777777'].status==='finished'&&docs['777777'].creator.score===2&&docs['777777'].joiner.score===1&&docs['777777'].currentRound===7,'Bo3: ends 2-1 when the host reaches two wins');
 docs['777777']={...playing(),maxRounds:5};
 for(let r=1;r<=4;r++)await play(r,r%2?'rock':'paper',r%2?'scissors':'scissors');
 ok(docs['777777'].status==='playing'&&docs['777777'].creator.score===2,'Bo5: 2-0 keeps playing (needs three)');
 await play(5,'rock','scissors');
 ok(docs['777777'].status==='finished'&&docs['777777'].creator.score===3,'Bo5: ends at three wins');
})();
