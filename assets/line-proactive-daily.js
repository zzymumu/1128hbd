// Used by the phone and the scheduled Worker. All dates refer to the player's calendar.
(function () {
  "use strict";
  const hero = "monster";
  const corpus = globalThis.LINE_PROACTIVE_CORPUS[hero];
  const minute = 60000, dayMs = 86400000;
  const formatters = new Map();
  function formatter(zone) {
    if (formatters.has(zone)) return formatters.get(zone);
    const format = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone, year:"numeric", month:"2-digit", day:"2-digit",
      hour:"2-digit", minute:"2-digit", hourCycle:"h23"
    });
    if (formatters.size >= 32) formatters.clear();
    formatters.set(zone,format);
    return format;
  }
  function clock(zone, time) {
    const parts = {};
    for (const {type,value} of formatter(zone).formatToParts(time)) {
      if (type !== "literal") parts[type] = Number(value);
    }
    return {
      day: Date.UTC(parts.year,parts.month-1,parts.day)/dayMs,
      minutes: (parts.hour%24)*60+parts.minute
    };
  }
  function timestamp(zone,day,minutes) {
    // Re-evaluate the offset on the target date, including DST changes and fractional hours.
    const target = day*dayMs + minutes*minute;
    let at = target;
    for (let n=0;n<3;n++) {
      const wall = clock(zone,at);
      const delta = target - (wall.day*dayMs + wall.minutes*minute);
      if (delta===0) return at;
      at += delta;
    }
    return 0;
  }
  function hash(text) {
    let value=2166136261;
    for (let i=0;i<text.length;i++) value=Math.imul(value^text.charCodeAt(i),16777619);
    value^=value>>>16;
    return value>>>0;
  }
  // Keep the five existing IDs. Midnight closes the previous evening (slot 5),
  // so a saved 21:00 delivery still sorts before 00:00 and the next 08:00.
  const goodnightSlot=5;
  function deliveryDay(key) {
    return Math.floor(key/10)+(key%10===goodnightSlot?1:0);
  }
  function times(_cfg,day,seed) {
    const key = hero+"/"+seed+"/"+day;
    return [480,720,870+hash("a"+key)%61,1065+hash("b"+key)%61,1260,1440];
  }
  function next(cfg,seed,from,after=0) {
    if (!cfg.enabled) return null;
    const today=clock(cfg.zone,from);
    const first=today.minutes===0?today.day-1:today.day;
    for (let day=first;day<=today.day+2;day++) {
      const list=times(cfg,day,seed);
      for (let i=day<today.day?goodnightSlot:0;i<list.length;i++) {
        const key=day*10+i, m=list[i];
        if (key<=after || (day===today.day && m<today.minutes)) continue;
        const at=timestamp(cfg.zone,day,m);
        if (at && at>=from) return {key,at};
      }
    }
    return null;
  }
  function expires(_cfg,at) {
    return at+30*minute;
  }
  const stages = {
    new:["all"], friends:["all","friends"], close:["all","friends","close"],
    romantic:["all","friends","close","romantic"],
    dating:["all","friends","close","romantic","dating"],
    conflict:["all","conflict"], reunion:["all","friends","reunion"]
  };
  const periods=["morning","lunch","afternoon","dusk","night","goodnight"];
  const byId=new Map(corpus.map(item=>[item.id,item]));
  const pools=new Map();
  function eligible(stage){
    if(!pools.has(stage))pools.set(stage,corpus.filter(item=>item.stages.some(tag=>stages[stage].includes(tag))));
    return pools.get(stage);
  }
  // Hints consist of a local-day slot number and IDs from this character's approved lines.
  // Previously saved topic lists have no date. Ignore them rather than resurrecting an old topic.
  function scopedFocus(stage,values){
    const valid=new Set(eligible(stage).filter(x=>x.category.startsWith("reply-")).map(x=>x.id));
    return [...new Set((Array.isArray(values)?values:[]).slice(0,48).filter(value=>{
      if(typeof value!=="string" || !/^\d{5,7}[0-4]:[a-z0-9-]{1,40}$/.test(value))return false;
      const id=value.split(":")[1];
      return id==="busy"||valid.has(id);
    }))];
  }
  function normalize(input) {
    if (!input || typeof input.enabled!=="boolean") throw Error("Missing delivery preference");
    if (!input.enabled) return {enabled:false};
    if (typeof input.zone!=="string" || !input.zone || input.zone.length>80) throw Error("Missing time zone");
    formatter(input.zone);
    const stage=typeof input.stage==="string"&&Object.hasOwn(stages,input.stage)?String(input.stage):"new";
    const focus=scopedFocus(stage,input.focus);
    const clean=(s,n)=>String(s||"").replace(/[\x00-\x1f]/g,"").trim().slice(0,n);
    const icon=clean(input.icon,500);
    return {
      enabled:true,zone:input.zone,
      storyId:/^[\w-]{1,80}$/.test(input.storyId||"")?String(input.storyId):"",
      title:clean(input.title,48)||"溫尚翊",
      icon:icon.startsWith("/1128hbd/") ? icon : "",
      // Legacy clients cannot reliably report a reply, so require a scoped phone.
      followScope:typeof input.followScope==="string"&&/^[a-f0-9]{32}$/.test(input.followScope)?input.followScope:"",
      followClosed:Number.isSafeInteger(input.followClosed)&&input.followClosed>0?input.followClosed:0,
      stage,focus
    };
  }
  const question=text=>/[?？]|(?:是不是|為什麼|要不要|怎麼|誰|有沒有|幾點|在哪|什麼|有空沒|哪裡|給我抄|什麼啊|要多冰)|(?:嗎|沒|呢|咧|好不好|幹嘛|哪家|哪一個|忙喔|會不會|睡飽沒|吃了沒|忙完沒|幾點|有空嗎|好嗎|哪天|睡沒|幹嘛啊|在不在)[啊呀呢喔餒啦妳～ !！]*$/.test(text);
  const emoji=text=>/\p{Extended_Pictographic}|▽|ᵔ/u.test(text);
  // Positions in subjectPatterns. Don't count several versions of "miss you"
  // or "give me a hug" as unrelated just because the sentences are different.
  const warm=(1<<0)|(1<<1)|(1<<3), reconnect=1<<2, meal=1<<4;
  const opener=text=>text.replace(/^(早安|早啊|晚安|午安)[，～ 喔啦]*/,"").replace(/^(?:剛剛|剛才|剛)/,"剛才 ").slice(0,3);
  // Compare the idea behind a line as well as its exact words. Keep this static on
  // both clients so a scheduled notification makes the same choice as the open app.
  const subjectPatterns=[
    /想妳|想我|想念|想見妳|想見我|想到妳|有想妳|愛妳|喜歡妳/,
    /抱|靠一|靠著|靠過來|親一|親妳|黏|牽|撒嬌|哄|啵/,
    /找妳|來鬧妳|吵妳|陪我|聊天|跟妳講|講兩句|講話|有空|聽妳/,
    /寶貝|女朋友|男朋友/,
    /餓|吃飯|便當|晚餐|午餐|麵|雞|鮮奶|豆花|熱炒|飯糰|蛋餅|點菜|鹽酥|小菜|鍋|夜市|水餃|午休|甜點|布丁|餐廳/,
    /賴床|再睡|睡覺|睏|眼睛|被窩|夢|棉被|鬧鐘|睡著|爬起來/,
    /吉他|音箱|琴|導線|彈|換弦|調音|背帶|拍子|錄音/,
    /打球|球場|籃|投球|投個|三分|球賽|犯規|投幾顆|進三顆/,
    /漫畫|畫|筆|紙|字|書店|翻頁/,/歌|哼|唱|旋律|副歌|音樂|和弦/,
    /電影/,/貓|狗|柴犬/,/娃娃|爪子/,/拍照|拍到|拍人|拍妳|路燈|招牌|天色|夕陽/,
    /收工|下班|忙完|休息/,/咖啡|飲料|奶茶|喝的/
  ];
  function info(item){
    const text=item.text;
    return {
      mask:subjectPatterns.reduce((m,re,i)=>re.test(text)?m|(1<<i):m,0),
      start:opener(text),
      end:text.replace(/[， ～?!？！]+/g,"").slice(-3),
      cut:text.length<=7?0:text.length<=14?1:2,
      question:question(text),emoji:emoji(text)
    };
  }
  const detail=new Map(corpus.map(item=>[item,info(item)]));
  const historySize=90;
  function record(recent,item){
    return recent.concat(item.id).slice(-historySize);
  }
  function pick(cfg,seed,key,recent=[]){
    const index=key%10, day=Math.floor(key/10), period=periods[index];
    const salt=hero+"/"+seed+"/"+key;
    const code=hash(cfg.storyId||"default").toString(36);
    const pool=eligible(cfg.stage);
    const old=[],today=[];
    for(const token of recent.slice(-historySize)){
      const [name,when,story]=String(token).split("."),item=byId.get(name);
      if(!item)continue;
      old.push(item);
      if(story===code&&Math.floor(Number(when)/10)===day&&Number(when)<key)today.push(item);
    }
    const seen=new Set(old), last=old.slice(-3).reverse().map(x=>detail.get(x));
    const asked=last[0]?.question;
    const personalChat=["close","romantic","dating"].includes(cfg.stage);
    const lastTwo=today.slice(-2);
    const reconnectNow=personalChat&&lastTwo.length===2&&lastTwo.every(x=>
      !detail.get(x).question&&!/[妳你]|一起|陪我|寶貝|女朋友|男朋友/.test(x.text));
    const questionsToday=today.filter(x=>detail.get(x).question).length;
    const personalToday=today.filter(x=>detail.get(x).mask&warm).length;
    const focus=index===goodnightSlot?[]:(cfg.focus||[]).filter(id=>id.startsWith(key+":")).map(id=>id.split(":")[1]);
    let busy=focus.includes("busy");
    const sameSlot=old.filter(x=>x.category===period).slice(-3).map(x=>detail.get(x));
    const draw=(list,purpose)=>list[hash(salt+"/"+purpose)%list.length];
    function varied(candidates){
      if(!candidates.length)return null;
      let options=candidates.filter(item=>!seen.has(item));
      if(!options.length){
        const oldest=candidates.slice().sort((a,b)=>old.lastIndexOf(a)-old.lastIndexOf(b));
        options=oldest.slice(0,Math.max(1,Math.floor(oldest.length/3)));
      }
      let best=Infinity,choices=[];
      for(const item of options){
        const note=detail.get(item);
        let cost=0;
        if(note.question&&(asked||busy||questionsToday>=2))cost+=35;
        if((note.mask&warm)&&personalToday>=2)cost+=14;
        if(sameSlot.some(x=>x.start===note.start||x.end===note.end))cost+=6;
        if(sameSlot.at(-1)?.mask&note.mask&~meal)cost+=2;
        for(const [n,prev] of last.entries()){
          const shared=note.mask&prev.mask;
          if(shared)cost+=(3-n)*((shared&(warm|reconnect))?5:2);
          if(prev.start===note.start||prev.end===note.end)cost+=8;
          if(n===0&&prev.cut===note.cut)cost++;
          if(note.emoji&&prev.emoji)cost+=5;
          if(note.question&&prev.question)cost+=3;
        }
        if(cost<best){best=cost;choices=[]}
        if(cost===best)choices.push(item);
      }
      return draw(choices,"line");
    }
    let chosen;
    const replies=pool.filter(item=>focus.includes(item.id)&&item.category.startsWith("reply-"));
    if(replies.length){
      // A recurring cue (e.g. lunch every day) should not sound like a canned reply.
      const recentCue=/^reply-(earlyMeal|lunchDone|dinnerDone|offWork|meeting|home|cat|dog|music|drawing|travel|cute|handsome|tease|claw|milkTea|hotPot|sing|guitar|hug|affection|breakfast)$/.test(replies[0].category)
        && old.slice(-7).some(prev=>prev.category===replies[0].category);
      const fresh=replies.filter(item=>!old.slice(-10).some(prev=>prev.text===item.text));
      const gentle=fresh.filter(x=>!question(x.text));
      const options=asked||questionsToday>=2?gentle:fresh;
      if(options.length&&!recentCue)chosen=varied(options);
      if(!chosen)busy=true;
    }
    // Continue a short anecdote only after a confirmed preceding slot from this story today.
    const [prior,slot,story]=String(recent.at(-1)||"").split(".");
    const lastItem=byId.get(prior);
    if(!chosen && !busy && index!==goodnightSlot && Number(slot)===key-1 && code===story && lastItem?.category.startsWith("open-")){
      chosen=pool.find(item=>item.category==="end-"+prior);
    }
    if(!chosen&&!busy&&!reconnectNow && !["new","conflict","reunion"].includes(cfg.stage)){
      const thread=hash(hero+seed+"/"+day+"/thread")%10;
      if(thread===index && index>=1 && index<=3){
        const openings=pool.filter(x=>x.category==="open-"+index&&!seen.has(x));
        if(openings.length)chosen=varied(openings);
      }
    }
    if(!chosen){
      const available=pool.filter(item=>item.category===period);
      const fresh=available.filter(x=>!seen.has(x));
      const all=fresh.length?fresh:available;
      const specific=all.filter(x=>x.stages.includes(cfg.stage));
      const affectionate=all.filter(x=>x.stages.includes("romantic")||x.stages.includes("dating"));
      const personal=cfg.stage==="dating"?affectionate:specific;
      const delicate=cfg.stage==="reunion"||cfg.stage==="conflict";
      const alreadyPersonal=today.filter(x=>x.stages.includes(cfg.stage)).length;
      const drawPersonal=delicate
        ? (index===goodnightSlot || index===(hash(seed+hero+day+"/near")%2?4:2)) && !alreadyPersonal
        : hash(salt+"/personal")%100<(index>=4?80:38);
      const base=all.filter(x=>!personal.includes(x));
      let prefer=drawPersonal&&personal.length?personal:base.length?base:all;
      const repeated=(last[0]?.mask&warm)||personalToday>=2;
      if(repeated){
        const lighter=all.filter(x=>!(detail.get(x).mask&warm)
          &&(!delicate||drawPersonal||!x.stages.includes(cfg.stage)));
        if(lighter.length)prefer=lighter;
      }
      // Don't spend several slots in a row narrating unrelated errands.
      if(reconnectNow&&!busy){
        const together=all.filter(x=>/妳|一起|陪我|寶貝|女朋友|男朋友/.test(x.text)
          &&(!repeated||!(detail.get(x).mask&warm))&&!detail.get(x).question);
        if(together.length)prefer=together;
      }
      if(busy){
        const soft=available.filter(x=>!question(x.text)&&!/醒|剛睡|睡了|早安|在忙|在幹嘛|還沒睡|有空|忙完|下班|理我|吃飯了|記得吃|要吃|吃飽一點/.test(x.text));
        const passive=soft.filter(x=>!/[你妳]|來找我|陪我|約人|給我|一起去/.test(x.text));
        if(passive.length)prefer=passive;
        else if(soft.length)prefer=soft;
      }
      const noMoreQuestions=busy||asked||questionsToday>=2;
      const selectable=noMoreQuestions?prefer.filter(x=>!question(x.text)):prefer;
      const quiet=available.filter(x=>!question(x.text));
      chosen=varied(selectable.length?selectable:noMoreQuestions&&quiet.length?quiet:prefer);
    }
    const id=chosen.id+"."+key+"."+code;
    return {id,text:chosen.text};
  }
  // Only delivered conversation slots may start a timer. A follow-up never
  // enters pick()/record(), advances the calendar or becomes another parent.
  const followDelay=30*minute, followWindow=15*minute;
  // A sign-off must stay a sign-off even in an old job with a mismatched slot.
  function followSource(key,source){
    const item=byId.get(source);
    if(!Number.isInteger(key)||key<=0||key%10>=goodnightSlot||item?.category==="goodnight")return null;
    return item;
  }
  function followFor(cfg,key,now,item){
    if(!cfg.enabled||!cfg.followScope||key<=(cfg.followClosed||0))return null;
    const source=item.id.split(".")[0];
    const parent=followSource(key,source);
    if(!parent)return null;
    // The next sync drops past-slot hints. Keep only the tone cue, never chat text.
    const cue=followCue(cfg,key,parent);
    return {key,scope:cfg.followScope,source,at:now+followDelay,...(cue?{cue}:{})};
  }
  function followActive(cfg,job,now){
    return !!(job && cfg.enabled && cfg.followScope && job.scope===cfg.followScope &&
      job.key>(cfg.followClosed||0) && followSource(job.key,job.source) &&
      now<job.at+followWindow && deliveryDay(job.key)===clock(cfg.zone,now).day);
  }
  // Test pushes and read receipts are not replies. Any kind of outgoing
  // private bubble counts, including a sticker, a photo or a send in flight.
  function followParent(messages,scope){
    for(let i=messages.length-1;i>=0;i--){
      const m=messages[i];
      if(!m||m.proactiveTest)continue;
      if(m.role==="user"||m.role==="assistant"){
        if(m.role==="assistant" && m.dailyFollow && m.dailyFollow.scope===scope &&
           m.id==="push-daily-"+m.dailyFollow.key+"-0")return m;
        break;
      }
    }
    return null;
  }
  // A second bubble asks after the person, not for a new conversation topic.
  const followLines={
    wake:[
      "欸，起床了嗎？還在睡喔",
      "還沒醒喔？那睡飽再回我啦",
      "早上那聲妳有聽到嗎？還在賴床齁",
      "睡醒了嗎？我怕我吵到妳欸",
      "人咧？還躲在棉被裡喔",
      "起來了嗎？還想睡就再瞇一下啦",
      "該不會又睡回去了吧？醒了再叫我"
    ],
    sleepy:[
      "欸，小懶豬，妳是把鬧鐘按掉又睡回去了喔？",
      "啊妳起床了嗎？還要我再叫一次喔",
      "小豬豬，還在睡喔？那我小聲一點",
      "妳的再五分鐘也太久了吧，醒了嗎",
      "欸，妳是不是眼睛睜一半又睡著了",
      "人咧？又被棉被抓回去了齁",
      "小懶豬還沒起來喔？睡飽記得理我一下啦",
      "欸，睡醒了嗎？醒了出個聲讓我知道一下啊",
      "欸，小豬，妳是打算連我的早安一起睡掉喔 🐷",
      "還賴著喔？好啦，再給妳五分鐘",
      "小豬豬起床了嗎？我還在等妳那聲早啊"
    ],
    new:[
      "欸，剛剛找妳是不是剛好在忙？",
      "剛才那個有看到嗎？不急啦",
      "妳還在忙喔？那有空再回我就好",
      "沒聽到妳回，想說是不是挑錯時間了",
      "剛剛是不是打擾到妳啦？我晚點再找妳",
      "欸，妳有收到我剛傳的嗎",
      "妳那邊現在不方便喔？晚點再講也行啦"
    ],
    friends:[
      "欸，妳怎麼不理我啦，忙喔？",
      "啊人咧？怎麼剩我在這邊講",
      "妳是不是在忙啊？剛剛傳了都沒聽到妳回",
      "喂，還在嗎？理我一下啦",
      "我還以為妳會回我欸，跑哪去啦",
      "欸，怎麼突然這麼安靜？忙翻了喔",
      "妳有看到我剛才傳的嗎？",
      "人咧人咧，換妳講一句啦",
      "啊妳怎麼都沒回？我剛一直看手機欸",
      "還在忙齁？有空再來理我一下啊",
      "欸，我在自言自語喔？妳咧"
    ],
    close:[
      "啊妳是跑去哪，怎麼都不理我啦",
      "欸，回個貼圖也好啊，讓我知道妳還在嘛",
      "喂喂，妳那邊收得到嗎？我講到快有回音了欸",
      "奇怪，平常這時候妳應該要吐槽我了啊，人咧？",
      "剛手機一震還以為是妳，啊妳在忙喔？",
      "欸，我是不是又挑到妳最忙的時候來吵妳啦",
      "理我一下會怎樣啦，齁 🥺",
      "誰把妳的回覆鍵拿走了，怎麼沒回我啊",
      "妳現在有空嗎？我還在這邊等妳回嘴欸",
      "欸，怎麼都我在講，妳也出個聲嘛",
      "啊是不理我了喔？我又跑回來看了欸"
    ],
    romantic:[
      "欸，妳怎麼都不理我啦，還在忙喔？",
      "想說看一下妳有沒有回我，結果看了好幾次欸，妳人咧",
      "啊我是不是挑錯時間了？都沒等到妳回",
      "有空理我一下嗎？有一點想妳啦",
      "我才沒在等妳回咧，騙妳的，人呢？",
      "欸，怎麼沒聲音了？我還想跟妳多講兩句欸",
      "欸，剛剛那句沒看到喔？還是妳在忙啊",
      "糟糕，有點想被妳理一下，可以嗎",
      "啊妳怎麼沒回我？害我一直拿手機起來看",
      "喂，妳在忙齁？忙完換我找妳好不好",
      "欸，人咧？我本來想等妳先回，忍不住啦"
    ],
    dating:[
      "欸，妳怎麼都不理我啦，還在忙喔？",
      "剛剛手機一震我就拿起來了，結果不是妳，妳人咧",
      "寶貝，理我一下好不好？想妳啦",
      "啊妳怎麼沒回我？我都偷看好幾次了欸",
      "還在忙齁？那忙完先理我一下啦",
      "我本來想說等妳回就好，啊妳怎麼還沒回啦",
      "欸，妳是忘記這邊還有一個我喔 🥺",
      "人咧？留我一個人在這邊想妳喔",
      "妳怎麼不理我啊？剛想說不吵妳，結果又來了",
      "欸，可以分我一點時間嗎？我在等妳欸",
      "寶貝咧？今天怎麼這麼安靜啊",
      "本來想裝一下沒在等，算了，妳怎麼還不理我啦",
      "啊妳怎麼都沒出聲？理我一下嘛",
      "欸，還沒忙完喔？我又想妳了啦",
      "傳完才發現我好像很黏，啊妳要不要理我一下",
      "手機放下又拿起來，啊妳怎麼還沒回我啦",
      "喂，給我一個貼圖也好啦，想知道妳在不在"
    ],
    gentle:[
      "還在忙齁？忙完再回我就好啦",
      "欸，現在是不是不方便？有空再理我就好",
      "妳那邊還沒忙完喔？好啦，我晚點再來",
      "剛才沒等到妳回，想說妳還在忙吧？不急啦",
      "欸，是不是剛好卡到妳的事？妳先忙",
      "還抽不開身喔？沒關係，等妳有空再講",
      "我是不是又挑錯時間找妳啦？妳忙完再說"
    ],
    quiet:[
      "妳還好嗎？剛沒聽到妳回，有點掛心啦",
      "欸，想先安靜一下喔？好，我在",
      "沒出聲是累了嗎？那先休息，晚點再理我啦",
      "妳現在想不想講話？不想也沒關係啦",
      "欸，妳那邊還好吧？有空再回我就好",
      "妳想先歇一下齁？那我晚點再來找妳",
      "剛剛沒等到妳回，想問妳還好嗎？不用急著回"
    ],
    conflict:[
      "欸，妳現在還不想理我喔？那我再等一下",
      "沒聽到妳回，還在氣我嗎？我想聽妳講",
      "妳還想自己待一下嗎？好啦，我不催妳",
      "剛才那句是不是沒講好？妳想回的時候再回我",
      "還不想講話齁？沒關係，我在啦",
      "欸，妳有看到我剛傳的嗎？不用現在回",
      "妳還好嗎？剛才沒回我，我有點在意"
    ],
    reunion:[
      "欸，剛才找妳是不是太突然了？",
      "妳還在忙喔？等妳方便再回我啦",
      "沒等到妳回，想說我是不是有點急了",
      "我這樣又跑來找妳，會不會打擾到妳啊",
      "剛剛那句有看到嗎？想回再回，不急",
      "欸，妳現在不方便講話齁？那晚點再說",
      "妳那邊還好嗎？我剛看了一下，妳還沒回"
    ]
  };
  function followCue(cfg,key,source){
    // An ordinary greeting can win over a hint in pick(). Respect that hint
    // anyway, e.g. someone already on the bus isn't still in bed.
    const cues=new Set([source.category]);
    const prefix=key+":";
    for(const token of cfg.focus||[]){
      if(!token.startsWith(prefix))continue;
      const name=token.slice(prefix.length);
      cues.add(name==="busy"?"busy":byId.get(name)?.category);
    }
    const has=(...tags)=>tags.some(tag=>cues.has("reply-"+tag));
    if(has("low","tired"))return "quiet";
    if(cues.has("busy")||has("examMorning","interview","meeting","travel","workLate")||
       /忙完再|有空再理我|不用急著回/.test(source.text))return "gentle";
    if(key%10===0){
      if(has("earlyMeal","examDone","offWork","home"))return "awake";
      if(has("poorSleep"))return "wake";
    }
    return "";
  }
  function followText(cfg,seed,job){
    const source=followSource(job.key,job.source);
    if(!source)return "";
    const slot=job.key%10, day=Math.floor(job.key/10);
    const cue=job.cue||followCue(cfg,job.key,source);
    let tone=cfg.stage;
    if(cue==="quiet"||cue==="gentle"||cue==="wake")tone=cue;
    else if(slot===0&&cue!=="awake"){
      tone=["close","romantic","dating"].includes(cfg.stage)?"sleepy":"wake";
    }
    // Rotate wake-up lines by day and all other lines by slot. Replays
    // use the same line without saving message history.
    const lines=followLines[tone]||followLines.new;
    const cursor=tone==="wake"||tone==="sleepy"?day:day*goodnightSlot+slot;
    const start=hash(hero+"/"+seed+"/"+cfg.followScope+"/"+tone);
    return lines[(start+cursor)%lines.length];
  }
  globalThis.LINE_DAILY=Object.freeze({hero,clock,goodnightSlot,deliveryDay,times,next,expires,normalize,pick,record,historySize,
    followDelay,followWindow,followFor,followActive,followParent,followText});
})();
