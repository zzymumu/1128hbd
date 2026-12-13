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
  function quiet(cfg,m) {
    const {start,end}=cfg;
    return start<end ? m>=start && m<end : start>end && (m>=start || m<end);
  }
  function times(cfg,day,seed) {
    // Do not re-roll the two flexible slots when a player chats or changes stories.
    const key = hero+"/"+seed+"/"+day;
    const times = [480,720,870+hash("a"+key)%61,1065+hash("b"+key)%61,1260];
    const latest = [660,810,990,1185,1379];
    return times.map((m,i)=>{
      if (!quiet(cfg,m)) return m;
      // A quiet morning may start later. Never pile missed greetings up at wake-up.
      return cfg.end>m && cfg.end<=latest[i] ? cfg.end : -1;
    });
  }
  function next(cfg,seed,from,after=0) {
    if (!cfg.enabled) return null;
    const today=clock(cfg.zone,from);
    for (let day=today.day;day<=today.day+2;day++) {
      const list=times(cfg,day,seed);
      for (let i=0;i<list.length;i++) {
        const key=day*10+i, m=list[i];
        if (m<0 || key<=after || (day===today.day && m<today.minutes)) continue;
        const at=timestamp(cfg.zone,day,m);
        if (at && at>=from) return {key,at};
      }
    }
    return null;
  }
  function expires(cfg,at) {
    const m=clock(cfg.zone,at).minutes;
    const left=cfg.start===cfg.end ? 30 : (cfg.start-m+1440)%1440;
    return at+Math.min(30,left)*minute;
  }
  const stages = {
    new:["all"], friends:["all","friends"], close:["all","friends","close"],
    romantic:["all","friends","close","romantic"],
    dating:["all","friends","close","romantic","dating"],
    conflict:["all","friends","close","conflict"], reunion:["all","friends","close","reunion"]
  };
  const eligible = stage => corpus.filter(item=>item.stages.some(tag=>stages[stage].includes(tag)));
  // Only IDs from the local corpus are shared for topic matching. Never send chat history.
  function normalize(input) {
    if (!input || typeof input.enabled!=="boolean") throw Error("Missing delivery preference");
    if (!input.enabled) return {enabled:false};
    if (typeof input.zone!=="string" || !input.zone || input.zone.length>80) throw Error("Missing time zone");
    formatter(input.zone);
    for (const m of [input.start,input.end]) {
      if (!Number.isInteger(m)||m<0||m>=1440) throw Error("Invalid quiet hours");
    }
    const stage=typeof input.stage==="string"&&Object.hasOwn(stages,input.stage)?String(input.stage):"new";
    const focus=new Set(Array.isArray(input.focus)?input.focus:[]);
    const clean=(s,n)=>String(s||"").replace(/[\x00-\x1f]/g,"").trim().slice(0,n);
    const icon=clean(input.icon,500);
    return {
      enabled:true,zone:input.zone,start:input.start,end:input.end,
      storyId:hero==="chen"?clean(input.storyId,80)||"default":"",
      title:clean(input.title,48)||"溫尚翊",
      icon:icon.startsWith("/1128hbd/") ? icon : "",
      stage,focus:eligible(stage).filter(item=>focus.has(item.id)).map(item=>item.id)
    };
  }
  const greetings = {
    "morning": [
      "早啊，我剛剛差點把吉他彈片拿去投販賣機",
      "早安，早餐店阿姨剛剛叫我帥哥，今天心情很好",
      "早，妳是按一次鬧鐘就會起來的那種人嗎？我今天輸了三次",
      "早啊，剛買了兩顆飯糰，老闆還問我另一個人的要不要辣",
      "早安，今天第一首歌要聽哪首？我這邊可以點歌喔",
      "早，我剛走到巷口就聞到蛋餅的味道，腳自己轉進去了",
      "早啊，睡醒腦袋裡有一小段吉他，趕快爬起來把它記下來了",
      "早安，今天決定先喝完這杯咖啡再處理全世界的事",
      "早，剛剛有隻狗一路跟我走到早餐店，結果牠比我還熟門熟路",
      "早啊，有沒有一種可能，再躺五分鐘真的就只有五分鐘"
    ],
    "lunch": [
      "午安，今天便當有兩顆滷蛋，這種事一定要找人講一下",
      "中午了，妳吃了沒？我在牛肉麵跟排骨飯中間站很久了",
      "午安，剛剛說吃一點就好，老闆問要不要加飯我還是說好",
      "午餐吃什麼？借我抄一下，今天懶得想了",
      "中午休息一下，我發現練團最難合的其實是大家要吃什麼",
      "午安，剛剛筷子一拆，一支粗一支細，我還是很認真把飯吃完了",
      "十二點了，先把吉他放旁邊，現在換我跟雞腿單挑",
      "午安啊，妳吃麵會先喝湯嗎？我剛剛第一口就燙到了",
      "午餐叫了水餃，等一下看誰有本事從我這盤夾走一顆",
      "中午了，今天有乖乖坐下來吃飯啦，還有多點一盤燙青菜"
    ],
    "night": [
      "晚安啊，今天收工前最後彈的那段，我自己還蠻喜歡的",
      "晚上好，吉他放下來了，換我來找妳講兩句",
      "晚安啊，剛剛抬頭看了一下月亮，妳那邊也看得到嗎",
      "忙到現在才坐下來，先跟妳說聲晚安，免得等一下又忘了時間",
      "晚安，剛想說今天沒什麼好笑的事，結果我就坐到自己的外套袖子了",
      "晚上有空嗎？有一首歌想放給妳聽",
      "先來說晚安，等一下要是看到我還醒著，就當沒看到喔",
      "晚上好，今天過得還好嗎？我在邊換弦邊等妳回我",
      "晚上走回來聽到有人在練吉他，忍不住站在樓下聽完一整首",
      "晚安啦，今天那段一直彈錯的地方，終於被我逮到了"
    ],
    "dating": {
      "morning": [
        "早安，想妳了，這句比鬧鐘還準時",
        "早啊，妳那邊的被子有沒有空位，我還可以再睡一下",
        "早安，今天起來第一件事就是找妳，咖啡都排第二了",
        "早，今天的抱抱先欠著，見面我要一起討回來喔",
        "早安，剛剛買早餐差點順口連妳的份都點了",
        "早啊，醒了跟我講一聲，想聽妳剛睡醒那個聲音",
        "早安，我現在很想把妳抱回去再睡十分鐘"
      ],
      "lunch": [
        "中午了，突然很想跟妳面對面吃頓飯，就算妳又要夾走我的肉也可以",
        "午安，剛剛看到妳愛吃的那道菜，害我又想妳了",
        "午餐吃了沒？剛剛吃到一家很好吃的，下次我帶妳來",
        "中午休息一下，趁沒人來吵我，偷偷想妳一下",
        "午安，今天要是坐我旁邊，雞腿分妳一半，這待遇很好了喔"
      ],
      "night": [
        "想妳了，剛剛那段吉他彈完，第一個就想給妳聽",
        "晚安，今天可以多抱一下再放妳走嗎",
        "忙了一天，現在最想做的事就是把妳拉過來抱著",
        "我本來想問妳在幹嘛，算了，直接講，我想妳了",
        "晚安啊，妳要是還沒睡，我想再賴在妳這裡一下",
        "剛剛練團一直看時間，想趕快結束回來找妳",
        "晚上特別想妳，這個好像沒辦法靠練吉他解決",
        "今天有沒有想我？我先講，我有，而且不只一下",
        "先親一下再說晚安，順序不能錯",
        "我想妳了，妳現在方便讓我聽一下妳的聲音嗎"
      ]
    },
    "friends": {"night":["剛剛突然想到妳，來跟妳說聲晚安啦","晚上想找人講幹話，第一個就想到妳"]},
    "close": {"night":["有點想念跟妳一起耍白痴的時候了，晚上有空嗎","晚安啊，今天有幾個笑話只有妳會懂，突然很想找妳"]},
    "romantic": {
      "morning": ["早，今天不知道為什麼特別想先跟妳打聲招呼","早安，妳比我的咖啡還早出現在我腦袋裡"],
      "night": ["晚上走到一半突然有點想妳，就拿起手機了","晚安，想找妳講話還要想個理由，蠻麻煩的，乾脆直接來了","有點想妳，這句讓我講一次就好喔"]
    },
    "reunion": {
      "morning": ["早安，經過早餐店的時候想起妳，不知道妳現在還愛不愛吃蛋餅","早啊，今天換我先來找妳"],
      "lunch": ["中午了，哪天方便的話，想請妳吃頓飯，我來找地方"],
      "night": ["晚安，有點想妳了，這次想好好告訴妳","今天有些話想當面跟妳說，妳願意的話，我去找妳","想起以前一起走過的那段路，晚安啊"]
    },
    "conflict": {
      "morning": ["早安，昨天沒說好的話，我還在想要怎麼好好跟妳說"],
      "night": ["晚安，妳說的我有在想，等妳想聊的時候我在","我想妳了，今晚就先跟妳說聲晚安"]
    }
  };
  function pick(cfg,seed,key,recent=[]) {
    const day=Math.floor(key/10), index=key%10;
    const offset=hash(hero+":"+seed+":"+index);
    if (index===2||index===3) {
      const pool=eligible(cfg.stage);
      let fresh=pool.filter(item=>!recent.includes(item.id));
      if (!fresh.length) fresh=pool;
      const matches=fresh.filter(item=>cfg.focus.includes(item.id));
      if (matches.length && (index===2 || hash(seed+"/"+day+"/topic")%3===0)) fresh=matches;
      const item=fresh[hash(seed+":"+key+":share")%fresh.length];
      return {id:item.id,text:item.text};
    }
    const period=["morning","lunch","","","night"][index];
    const general=greetings[period], extra=greetings[cfg.stage]?.[period]||[];
    const texts=general.slice();
    // Interleave relationship-specific lines so the tone varies from day to day.
    extra.forEach((line,i)=>texts.splice(Math.floor((i+0.5)*general.length/extra.length)+i,0,line));
    const n=(offset+day)%texts.length;
    return {id:period+"-"+n,text:texts[n]};
  }
  globalThis.LINE_DAILY=Object.freeze({hero,clock,quiet,times,next,expires,normalize,pick});
})();
