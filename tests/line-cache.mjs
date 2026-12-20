// node tests/line-cache.mjs. Exercise the browser's history builder and the
// Worker together. No external API calls or player data.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import worker from '../worker/index.js';

const lead = 'monster';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const history = runInNewContext('(' + html.slice(html.indexOf('  function buildLineApiHistory('),
  html.indexOf('  function buildLineHistoryRecallContext(')) + ')', {
  isLineVoiceScaffoldMessage: () => false, isLineInternalScaffoldMessage: () => false,
  lineApiContent: m => m.content, mergeLineApiContent: (a,b) => a+'\n\n'+b
});
const fixture = Array.from({length:800}, (_, i) => ({
  role: i%2 ? 'assistant' : 'user', content: (i%2 ? '我到了' : '在老地方喔')+i
}));
const base = {
  apiConfig:{provider:'deepseek', model:'deepseek-v4-pro', apiKey:'offline-only'},
  characterId:lead, currentTime:{date:'2026-12-14', time:'12:07', weekday:'星期一'},
  storySettings:{storyPeriod:'1997', currentStoryYear:1997, storyWorld:'modern'},
  memories:[{category:'preference',text:'咖啡無糖'}, {category:'preference',text:'紅茶半糖'}],
  groupContext:'瑪莎：我們在二樓', voomContext:'大家去公園', historyRecallContext:'昨天約好去看海'
};
const user = content => ({role:'user',content});
const msgs = (n=100, text='今天去哪') => [...history(fixture.slice(0,n),600,90000,text),user(text)];
const system = req => req.messages.filter(m=>m.role==='system').map(m=>m.content).join('');
const turns = req => req.messages.filter(m=>m.role!=='system');
let runs, log, failure, usage, received, repair=false;
const saved = {fetch:globalThis.fetch, info:console.info};
console.info = (title, data) => { if (title.includes('completion received')) log=data };
globalThis.fetch = async (url,init) => {
  const req = JSON.parse(init.body);
  runs.push(req);
  if (failure && runs.length===1) return Response.json({error:{message:failure}}, {status:400});
  const content = repair && runs.length===1 ? '（低頭笑了）' : req.response_format ? '{"messages":[{"speaker":"masa","text":"走啊"}]}' : '好啊，走';
  return Response.json({choices:[{message:{content},finish_reason:'stop'}],usage});
};
async function send(body={},error='') {
  runs=[]; failure=error; log=undefined;
  const res=await worker.fetch(new Request('https://example.test/chat',{method:'POST',
    headers:{Origin:'https://zzymumu.github.io','Content-Type':'application/json'},
    body:JSON.stringify({...base,messages:msgs(),...body})}),{});
  received=await res.json();
  assert.equal(res.status,200,received.error);
  assert.equal(runs.length,error||repair?2:1);
  return runs.at(-1);
}

try {
  const first = await send({messages:msgs(100,'咖啡')});
  const next = await send({messages:msgs(100,'紅茶')});
  assert.deepEqual(turns(first),JSON.parse(JSON.stringify(msgs(100,'咖啡'))));
  assert.equal(first.messages.filter(m=>m.role==='system').length,2);
  assert.ok(system(first).includes('咖啡無糖') && system(first).includes('紅茶半糖'));
  assert.equal(system(first).indexOf('咖啡無糖')<system(first).indexOf('紅茶半糖'),
    system(next).indexOf('咖啡無糖')<system(next).indexOf('紅茶半糖'));
  assert.equal(first.thinking.type,lead==='chen'?'enabled':'disabled');
  if (lead==='chen') assert.equal(first.reasoning_effort,'high');
  assert.equal(log.cacheMissRatePercent,null);
  assert.equal(received.cacheUsage,undefined);
  usage={prompt_tokens:1000,prompt_cache_hit_tokens:500,prompt_cache_miss_tokens:250};
  await send();
  assert.equal(received.cacheUsage,undefined);
  assert.equal(log.cacheMissRatePercent,null);
  usage={prompt_tokens:1000,prompt_cache_hit_tokens:875,prompt_cache_miss_tokens:125};
  const changed=await send({messages:msgs(102),historyRecallContext:'今晚改去夜市',
    currentTime:{date:'2026-12-14',time:'12:17'},memories:[{category:'shared',text:'不喝牛奶'}]});
  assert.deepEqual(received.cacheUsage,{hit:875,miss:125});
  assert.equal(log.cacheMissRatePercent,12.5);
  assert.equal(log.cacheHitRatePercent,87.5);
  assert.deepEqual(first.messages.slice(0,65),changed.messages.slice(0,65));
  assert.deepEqual(changed.messages.at(-1),user('今天去哪'));
  assert.match(system(changed),/12:17/);
  assert.doesNotMatch(system(changed),/12:15/);
  assert.match(system(changed),/今晚改去夜市/);
  assert.match(system(changed),/不喝牛奶/);
  assert.doesNotMatch(system(changed),/昨天約好去看海|咖啡無糖/);
  // Same story, changing public context, clock, retrieved memories and voice.
  // Neither the character instructions nor the old exchanges should change.
  const activity=await send({messages:msgs(104,'還記得附中吉他社嗎'),groupContext:'瑪莎：等一下見',
    voomContext:'別的留言',currentTime:{date:'2026-12-14',time:'13:33'},
    proactiveVoiceEligible:true,historyRecallContext:'週末要去海邊'});
  assert.deepEqual(first.messages.slice(0,97),activity.messages.slice(0,97));
  assert.match(system(activity),/等一下見/);
  assert.match(system(activity),/別的留言/);
  assert.match(system(activity),/週末要去海邊/);
  assert.doesNotMatch(system(activity),/我們在二樓|大家去公園|昨天約好去看海/);
  assert.equal(activity.thinking.type,'disabled');
  assert.equal(activity.messages.at(-1).content,'還記得附中吉他社嗎');
  repair=true;
  const retry=await send();
  assert.deepEqual(retry.messages.slice(0,-2),runs[0].messages);
  assert.deepEqual(received.cacheUsage,{hit:1750,miss:250});
  repair=false;
  const other=await send({storySettings:{...base.storySettings,currentStoryYear:2008},
    characterId:'stone',groupContext:'新群聊',voomContext:'另一篇',historyRecallContext:''});
  assert.match(system(other),/目前故事年份 2008/);
  assert.doesNotMatch(system(other),/我們在二樓|大家去公園|昨天約好去看海/);
  assert.notEqual(first.messages[0].content,other.messages[0].content);
  const files=await send({uploadedSimulatorMode:true,uploadedDocuments:[{name:'角色設定',text:'獨立宇宙測試'}]});
  assert.ok(files.messages[0].content.includes('獨立宇宙測試'));
  assert.doesNotMatch(system(files),/咖啡無糖/);
  const group=await send({characterId:'group',groupMode:true,groupContext:'',memories:[],historyRecallContext:''});
  assert.doesNotMatch(system(group),/昨天約好去看海|咖啡無糖/);
  const fallback=await send({},'System messages must come first');
  assert.equal(system(fallback),system(runs[0]));
  assert.deepEqual(turns(fallback),turns(runs[0]));
  assert.equal(fallback.messages.length,102);
  for (const options of [{channelMode:'instagram'}, {channelMode:'voom'},
    {apiConfig:{...base.apiConfig,provider:'openai'}}, {voiceReplyMode:true},
    {apiConfig:{...base.apiConfig,provider:'custom',baseUrl:'https://example.com/v1'}}]) {
    const req=await send(options);
    assert.equal(req.messages.filter(m=>m.role==='system').length,1);
  }
  for(let i=600;i<650;i+=2) {
    const list=msgs(i);
    assert.ok(list.length>=599&&list.length<=615);
    if ((i-600)%16) assert.deepEqual(list[0],msgs(i-2)[0]);
    assert.deepEqual(JSON.parse(JSON.stringify(list.slice(-599,-1))),fixture.slice(i-598,i));
    const req=await send({messages:list});
    assert.deepEqual(turns(req),JSON.parse(JSON.stringify(list)));
    assert.ok(turns(req).reduce((len,m)=>len+m.content.length,0)<=90000);
  }
  const dense=fixture.map(m=>({...m,content:'字'.repeat(450)}));
  const trimmed=history(dense,600,90000,'再一則');
  assert.ok(trimmed.length*450+3<=90000);
  const photo=fixture.slice(0,610);
  photo[0]=user([{type:'image_url',image_url:{url:'data:image/png;base64,AAAA'}}]);
  assert.deepEqual(history(photo,600,90000,'哈囉'),history(photo,600,90000));
  // Dense chat must include the entire original 90k window verbatim. The
  // optional leading pairs stay real, in order, and never exceed 4500 chars.
  const denseChat=fixture.map((m,i)=>({...m,content:String(i)+'x'.repeat(i%2?665:112)}));
  let normalMoves=0,cacheMoves=0,prevNormal,prevCached;
  for(let n=680;n<=728;n+=2){
    const raw=denseChat.slice(0,n);
    const normal=history(raw,600,90000,'這一輪');
    const cached=history(raw,600,90000,'這一輪',true);
    assert.deepEqual(cached.slice(-normal.length),normal);
    assert.deepEqual(JSON.parse(JSON.stringify(cached)),raw.slice(-cached.length));
    assert.equal(cached[0].role,'user');
    const length=list=>list.reduce((sum,m)=>sum+m.content.length,0);
    assert.ok(length(cached)-length(normal)<=4500);
    assert.ok(length(cached)+3<=94500);
    if(n>680){
      normalMoves+=Number(normal[0].content!==prevNormal);
      cacheMoves+=Number(cached[0].content!==prevCached);
    }
    prevNormal=normal[0].content;prevCached=cached[0].content;
    if(n===680||n===728){
      const messages=[...cached,user('這一輪')];
      const upstream=await send({messages});
      assert.deepEqual(turns(upstream),JSON.parse(JSON.stringify(messages)));
    }
  }
  assert.ok(cacheMoves<normalMoves/3);
  assert.deepEqual(history(fixture,600,90000,'你好',true),history(fixture,600,90000,'你好'));
  const exact=[...Array.from({length:12},(_,i)=>({role:i%2?'assistant':'user',content:'字'.repeat(7800)})),user('好'.repeat(900))];
  await send({messages:exact});
  for(const changes of [{messages:[...exact.slice(0,-1),user('好'.repeat(901))]},
     {channelMode:'instagram',messages:exact},{apiConfig:{...base.apiConfig,provider:'openai'},messages:exact}]){
    runs=[];
    const denied=await worker.fetch(new Request('https://example.test/chat',{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({...base,...changes})}),{});
    assert.equal(denied.status,400);assert.equal(runs.length,0);
  }
  const imageChat=fixture.slice(0,620);
  imageChat[66]=user([{type:'text',text:'舊照片'},{type:'image_url',image_url:{url:'data:image/png;base64,AAAA',detail:'low'}}]);
  function withImage(n){
    return [...history(imageChat.slice(0,n),600,90000,'圖片還在',true),user('圖片還在')];
  }
  // If the 601st input is an image, it must stay outside the normal window.
  const edge=fixture.slice(0,610);
  edge[10]=imageChat[66];
  assert.deepEqual(JSON.parse(JSON.stringify(history(edge,600,90000,'哈囉',true))),fixture.slice(12,610));
  const visionConfig={...base.apiConfig,visionModel:'deepseek-flash'};
  const previousPhoto=await send({messages:withImage(602),apiConfig:visionConfig});
  const nextPhoto=await send({messages:withImage(604),apiConfig:visionConfig,voomContext:'有留言'});
  assert.equal(nextPhoto.model,visionConfig.visionModel);
  assert.deepEqual(previousPhoto.messages.slice(0,577),nextPhoto.messages.slice(0,577));
  assert.deepEqual(turns(nextPhoto),JSON.parse(JSON.stringify(withImage(604))));
  assert.equal(turns(nextPhoto).filter(m=>Array.isArray(m.content)).length,1);

  // Immersive stories keep every line and every fresh memory. In a stable
  // scene even crossing the next 4-turn block must preserve the whole input.
  const storySettings={...base.storySettings,outputMode:'story',storyWorld:'custom',
    playerName:'小河',currentPlot:'原本的故事在海邊'};
  const chapter=(n,receipt={v:1},options={})=>send({storySettings,lineStoryCache:receipt,
    messages:fixture.slice(0,n+1),...options});
  const scene=await chapter(104);
  const receipt=received.lineStoryCache;
  assert.equal(received.storyMode,true);
  assert.equal(receipt.change,'first');
  assert.equal(receipt.boundary,96);
  assert.equal(scene.lineStoryCache,undefined);
  assert.doesNotMatch(JSON.stringify(receipt),/小河|海邊|在老地方喔|offline-only/);
  assert.deepEqual(turns(scene),fixture.slice(0,105));
  const continuation=await chapter(106,receipt);
  assert.deepEqual(continuation.messages.slice(0,scene.messages.length),scene.messages);
  assert.equal(received.lineStoryCache.change,'append');
  assert.equal(received.lineStoryCache.boundary,receipt.boundary);
  const nextReceipt=received.lineStoryCache;
  const newMemory=await chapter(108,nextReceipt,{historyRecallContext:'後來約在車站碰面'});
  assert.equal(received.lineStoryCache.change,'context');
  assert.equal(received.lineStoryCache.boundary,104);
  assert.match(system(newMemory),/後來約在車站碰面/);
  assert.doesNotMatch(system(newMemory),/昨天約好去看海/);
  assert.deepEqual(turns(newMemory),fixture.slice(0,109));
  const b=await chapter(108,nextReceipt,{storySettings:{...storySettings,playerName:'海星',currentPlot:'另一條線在台北'}});
  assert.equal(received.lineStoryCache.change,'settings');
  assert.match(system(b),/海星/);
  assert.doesNotMatch(system(b),/小河|原本的故事在海邊/);
  assert.doesNotMatch(system(scene),/海星|另一條線在台北/);
  const common=scene.messages[0].content.split('小河')[0];
  assert.ok(common.includes('沉浸式私聊的寫法')&&b.messages[0].content.startsWith(common));
  const moved=await chapter(108,nextReceipt,{messages:fixture.slice(2,109)});
  assert.equal(received.lineStoryCache.change,'start');
  assert.deepEqual(turns(moved),fixture.slice(2,109));
  const revision=fixture.slice(0,109);
  revision[42]=user('訂正舊對話');
  const corrected=await chapter(108,nextReceipt,{messages:revision});
  assert.equal(received.lineStoryCache.change,'context');
  assert.deepEqual(turns(corrected),revision);
  const invalidLayout=await chapter(108,{...nextReceipt,boundary:9999});
  assert.equal(received.lineStoryCache.change,'first');
  assert.deepEqual(turns(invalidLayout),fixture.slice(0,109));
  assert.equal(system(invalidLayout),system(scene));
  await chapter(108,receipt,{messages:withImage(604),apiConfig:visionConfig});
  assert.equal(received.lineStoryCache,undefined);
  assert.equal(runs[0].model,visionConfig.visionModel);
  assert.deepEqual(turns(runs[0]),JSON.parse(JSON.stringify(withImage(604))));
  await send({storySettings,lineStoryCache:receipt,messages:fixture.slice(0,109)},'system role not supported here');
  assert.equal(received.lineStoryCache.change,'fallback');
  assert.equal(received.lineStoryCache.boundary,0);
  assert.equal(system(runs[0]),system(runs[1]));
  assert.deepEqual(turns(runs[0]),turns(runs[1]));
  for(const options of [{storySettings:base.storySettings},{channelMode:'instagram'},
    {apiConfig:{...base.apiConfig,provider:'openai'}},{uploadedSimulatorMode:true,uploadedDocuments:[{name:'人設',text:'測試設定'}]}]){
    await chapter(106,receipt,options);
    assert.equal(received.lineStoryCache,undefined);
  }

  // Count tokens, not a mean of per-request percentages. Unknowns never
  // become misses. Store no chats, player identifiers, model secrets or replies.
  const storage=new Map([['1128-test:dm-usage-v1','[{"hit":0,"miss":50000}]']]);
  let branch=null;
  const context={
    PLAYER_API_STORAGE_KEY:'1128-test',STORY_BRANCH_KEY:'branch',
    lineActiveCharacterId:lead,lineStore:{storySettings},lineDisplayNameFor:id=>id,lineEscape:s=>s,
    localStorage:{getItem:k=>k==='branch'?branch:null},
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}
  };
  const meter=runInNewContext(html.slice(html.indexOf('  const lineCacheKey='),
    html.indexOf('  function renderAISettings('))+
    ';({recordLineUsage,lineCacheSummary,recentLineUsage,lineUsageScope,moveLineUsage,clearLineUsage,lineStoryLayouts})',context);
  for(const invalid of [undefined,null,{hit:-1,miss:2},{hit:0,miss:0},{miss:30}])meter.recordLineUsage(invalid);
  assert.equal(meter.recentLineUsage().length,0);
  meter.recordLineUsage({hit:0,miss:100});
  meter.recordLineUsage({hit:810,miss:90,text:'聊天內容',apiKey:'never-save'});
  assert.match(meter.lineCacheSummary(),/19\.0%/);
  assert.doesNotMatch([...storage.values()].join(''),/never-save|聊天內容/);
  for(let i=0;i<20;i++)meter.recordLineUsage({hit:70,miss:30});
  assert.equal(meter.recentLineUsage().length,20);
  assert.match(meter.lineCacheSummary(),/30\.0%/);

  // Original story gets a branch id on the first fork. Follow that id,
  // never transfer usage to the new story, and capture the sender before await.
  meter.moveLineUsage('main','save-A');
  branch='save-B';
  const scopeB=meter.lineUsageScope();
  assert.equal(meter.recentLineUsage().length,0);
  assert.match(meter.lineCacheSummary(),/還沒有用量回報/);
  branch='save-A';
  meter.recordLineUsage({hit:300,miss:700},scopeB,receipt);
  assert.equal(meter.recentLineUsage().length,20);
  assert.equal(meter.lineStoryLayouts.has(meter.lineUsageScope().key),false);
  branch='save-B';
  assert.match(meter.lineCacheSummary(),/未命中 70\.0%/);
  assert.match(meter.lineCacheSummary(),/沉浸式劇情/);
  assert.doesNotMatch([...storage.values()].join(''),new RegExp(receipt.stamp+'|'+receipt.head+'|'+receipt.first));
  context.lineActiveCharacterId='stone';
  assert.equal(meter.recentLineUsage().length,0);
  context.lineActiveCharacterId=lead;
  context.lineStore.storySettings={outputMode:'line'};
  assert.equal(meter.recentLineUsage().length,0);
  context.lineStore.storySettings=storySettings;
  meter.recordLineUsage({hit:9700,miss:300},scopeB,nextReceipt);
  assert.match(meter.lineCacheSummary(),/未命中 9\.1%/);
  assert.match(meter.lineCacheSummary(),/70\.0% → 3\.0%/);
  assert.match(meter.lineCacheSummary(),/查看這 2 次明細/);
  meter.recordLineUsage(undefined,scopeB);
  assert.equal(meter.lineStoryLayouts.has(scopeB.key),false);
  assert.equal(meter.recentLineUsage().length,2);
  meter.clearLineUsage();
  assert.equal(meter.recentLineUsage().length,0);
  assert.equal(meter.lineStoryLayouts.size,0);
  context.sessionStorage.getItem=()=>{throw Error('storage blocked')};
  context.sessionStorage.setItem=()=>{throw Error('storage blocked')};
  meter.recordLineUsage({hit:100,miss:50});
  assert.equal(meter.recentLineUsage().length,0);

  const author=lead==='chen'?'ashin':lead;
  const note={apiConfig:base.apiConfig,roleFriendChat:true,gameMode:'shared-notes',
    members:[{id:author,name:lead==='chen'?'陳信宏':'溫尚翊'}],
    storySettings:base.storySettings,transcript:[{speaker:'user',text:'記得買牛奶'}]};
  const drafts=[];
  for (const noteComment of [false,true]) {
    runs=[];
    globalThis.fetch=async (_,init)=>{
      const req=JSON.parse(init.body);
      runs.push(req);
      drafts.push(system(req));
      const content=JSON.stringify({replies:[{speaker:author,text:'還要買蛋'}]});
      return Response.json({choices:[{message:{content}}]});
    };
    const res=await worker.fetch(new Request('https://example.test/chat',{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({...note,noteComment})}),{});
    assert.equal(res.status,200);
    assert.equal(runs.length,1);
  }
  assert.ok(drafts[0].length>4000);
  assert.equal(drafts[0].slice(0,-500),drafts[1].slice(0,drafts[0].length-500));
  assert.match(drafts[0],/備忘錄全文/);
  assert.match(drafts[1],/留言內容/);
  console.log(lead,'LINE and Notes cache tests passed');
} finally {
  globalThis.fetch=saved.fetch;
  console.info=saved.info;
}
