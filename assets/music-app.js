
(function(){
  'use strict';
  const DB_NAME='1128hbd-music-library-v1';
  const STORE_NAME='library';
  const LOCAL_KEY='1128hbd-music-library-v1';
  const AUTH_STORE='auth';
  const AUTH_RECORD_KEY='netease-session';
  let apiBase='';
  let neteaseCookieMemory='';
  let neteaseSearchResults=[];
  let neteaseSearchBusy=false;
  let neteaseBusy=false;
  const PROVIDERS={
    youtube:'YouTube',youtubemusic:'YouTube Music',spotify:'Spotify',applemusic:'Apple Music',
    netease:'網易雲音樂',qqmusic:'QQ 音樂',kugou:'酷狗音樂',kuwo:'酷我音樂',
    qishui:'汽水音樂',migu:'咪咕音樂',other:'其他音樂連結'
  };
  let state=emptyState();
  let appWindow=null,mainEl=null,playerSlot=null;
  let globalHost=null,globalStage=null,islandButton=null;
  let playerNode=null,audioElement=null,playerSongId='',playerIsPlaying=false;
  let neteaseFrame=null, lookup=null;
  let draftSong=null,pickerSongId='',activeTab='home',activePlaylistId='';
  let dbPromise=null,loaded=false,lastSavedTime=0;
  // Two sanitized snapshots, in memory only. Never store a signed URL or session data.
  let recentPlays=[];
  function beginComparison(song,result){
    const track=extractId(song.link,'netease');
    const meta=result?.diagnostic||{};
    const report={track,title:song.title,album:song.albumName,artist:song.artist,
      host:meta.host,format:meta.format,fee:meta.fee,code:meta.code,quality:result?.level,
      trial:result?.preview?'有':'未標示',catalog:song.durationMs,events:result?.miss?['初次取址未成功']:[]};
    recentPlays=[report,...recentPlays.filter(row=>row.track!==track)].slice(0,2);
    return report;
  }
  function comparisonRows(r){
    const fmt=s=>Number.isFinite(s)&&s>0?Math.floor(s/60)+':'+String(s%60).padStart(2,'0'):'—';
    return [r.title,r.album||r.artist,r.track,r.route||'載入中',fmt(r.played)+' ／ '+fmt(Math.round(r.catalog/1000)),
      r.trial,r.fee??'—',r.code??'—',r.host,r.format,r.quality,r.events.slice(-6).join('、'),r.server,r.phoneFile,r.options,r.probe,r.device,r.account];
  }
  function openComparison(){
    const dialog=document.createElement('dialog');
    dialog.className='np-compare';
    const keys=['歌曲','專輯','曲目 ID','實際來源','播放／原曲','初始試聽標記','費率代碼','取址代碼','初始主機','格式','初始音質','手機結果','後端取音','手機讀檔','其他音質','曲長檢查','本機取址','帳號檢查'];
    const columns=recentPlays.map(comparisonRows);
    dialog.innerHTML='<header><strong>播放對照</strong><button type="button">完成</button></header><p>'+
      (columns.length<2?'再播另一首歌即可對照':'本次開啟期間最近兩首歌，左邊為目前歌曲')+
      '</p><table><tbody>'+keys.map((k,i)=>'<tr><th>'+k+'</th>'+columns.map(c=>'<td>'+esc(c[i]??'—')+'</td>').join('')+'</tr>').join('')+
      '</tbody></table><p>「未標示」不代表完整授權。代碼為平台原始值，空白表示沒有收到資料。</p>';
    dialog.querySelector('button').onclick=()=>dialog.close();
    dialog.onclose=()=>dialog.remove();
    document.body.appendChild(dialog);
    dialog.showModal();
  }
  function emptyState(){
    return {songs:[],playlists:[{id:'favorites',name:'最愛歌曲',songIds:[],createdAt:Date.now()}],recent:[],currentSongId:'',currentTime:0,shuffle:false,repeat:'off',neteaseAccount:null,neteasePlaylists:[],updatedAt:Date.now()};
  }
  function esc(value){
    return String(value==null?'':value).replace(/[&<>"']/g,function(ch){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]});
  }
  function safeUrl(value){
    try{
      const u=new URL(String(value||'').trim());
      if((u.protocol!=='https:'&&u.protocol!=='http:')||u.username||u.password)return '';
      return u.href;
    }catch(_){return '';}
  }
  function safeEmbedUrl(value){
    const safe=safeUrl(value);if(!safe)return '';
    try{
      const u=new URL(safe),host=u.hostname.toLowerCase();
      if(host==='www.youtube-nocookie.com'&&u.pathname.startsWith('/embed/'))return safe;
      if(host==='open.spotify.com'&&u.pathname.startsWith('/embed/'))return safe;
      if(host==='embed.music.apple.com')return safe;
      if(host==='music.163.com'&&u.pathname==='/outchain/player')return safe;
    }catch(_){}
    return '';
  }
  function safeAudioUrl(value){
    const safe=safeUrl(value);if(!safe)return '';
    try{
      const host=new URL(safe).hostname.toLowerCase();
      return host==='audio-ssl.itunes.apple.com'||host==='audio.itunes.apple.com'||host.endsWith('.mzstatic.com')||host==='music.163.com'||host==='music.126.net'||host.endsWith('.music.126.net')||host.endsWith('.music.163.com')?safe:'';
    }catch(_){return ''}
  }
  function providerFor(value){
    const safe=safeUrl(value);if(!safe)return 'other';
    try{
      const host=new URL(safe).hostname.toLowerCase().replace(/^www\./,'');
      if(host==='youtu.be'||host==='youtube.com'||host.endsWith('.youtube.com'))return host==='music.youtube.com'?'youtubemusic':'youtube';
      if(host==='open.spotify.com'||host==='spotify.link')return 'spotify';
      if(host==='music.apple.com')return 'applemusic';
      if(host==='music.163.com'||host==='y.music.163.com'||host==='163cn.tv')return 'netease';
      if(host==='y.qq.com'||host==='i.y.qq.com'||host==='i2.y.qq.com'||host==='c.y.qq.com'||host==='c6.y.qq.com')return 'qqmusic';
      if(host==='kugou.com'||host.endsWith('.kugou.com'))return 'kugou';
      if(host==='kuwo.cn'||host.endsWith('.kuwo.cn'))return 'kuwo';
      if(host==='qishui.douyin.com'||host.endsWith('.qishui.douyin.com'))return 'qishui';
      if(host==='migu.cn'||host.endsWith('.migu.cn'))return 'migu';
    }catch(_){}
    return 'other';
  }
  function extractId(url,provider){
    try{
      const u=new URL(url);
      if(provider==='youtube'||provider==='youtubemusic'){
        return u.hostname==='youtu.be'?u.pathname.split('/').filter(Boolean)[0]||'':u.searchParams.get('v')||((u.pathname.match(/\/(?:shorts|live|embed)\/([^/?]+)/)||[])[1]||'');
      }
      if(provider==='spotify')return (u.pathname.match(/\/(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]+)/)||[]).slice(1).join(':');
      if(provider==='applemusic')return u.searchParams.get('i')||((u.pathname.match(/\/(?:album|song)\/[^/]+\/(\d+)/)||[])[1]||'');
      if(provider==='netease')return u.searchParams.get('id')||(u.hash.match(/[?&]id=(\d+)/)||[])[1]||((u.pathname.match(/\/song\/(\d+)/)||[])[1]||'');
      if(provider==='qqmusic')return u.searchParams.get('songmid')||((u.pathname.match(/\/songDetail\/([^/?]+)/)||[])[1]||'');
    }catch(_){}
    return '';
  }
  function buildEmbedUrl(url,provider){
    try{
      const u=new URL(url);
      if(provider==='youtube'||provider==='youtubemusic'){
        const id=extractId(url,provider);
        if(id)return 'https://www.youtube-nocookie.com/embed/'+encodeURIComponent(id)+'?playsinline=1&controls=1&rel=0&autoplay=1';
        const list=u.searchParams.get('list');
        if(list)return 'https://www.youtube-nocookie.com/embed/videoseries?list='+encodeURIComponent(list)+'&playsinline=1&controls=1';
      }
      if(provider==='spotify'){
        const match=u.pathname.match(/\/(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]+)/);
        if(match)return 'https://open.spotify.com/embed/'+match[1]+'/'+match[2]+'?utm_source=generator&theme=0';
      }
      if(provider==='applemusic')return u.href.replace(/^https?:\/\/music\.apple\.com\//i,'https://embed.music.apple.com/');
      if(provider==='netease'){
        const id=extractId(url,provider);
        if(id)return 'https://music.163.com/outchain/player?type=2&id='+encodeURIComponent(id)+'&auto=0&height=66';
      }
    }catch(_){}
    return '';
  }
  function guessTitle(url,provider){
    if(['youtube','youtubemusic','spotify','netease','qqmusic'].includes(provider))return '';
    try{
      const u=new URL(url),part=decodeURIComponent(u.pathname.split('/').filter(Boolean).pop()||'');
      if(!part||/^\d+$/.test(part)||['watch','track','album','playlist','song','songDetail','index'].includes(part))return '';
      return part.replace(/\.(html?|aspx)$/i,'').replace(/[-_+]/g,' ').replace(/\s+/g,' ').trim().slice(0,80);
    }catch(_){return ''}
  }
  function normalizeState(raw){
    const base=emptyState();
    if(!raw||typeof raw!=='object')return base;
    const songs=Array.isArray(raw.songs)?raw.songs.slice(0,500).map(function(item){
      if(!item||typeof item!=='object')return null;
      const link=safeUrl(item.link);if(!link)return null;
      const provider=providerFor(link);
      const id=String(item.id||provider+':'+(extractId(link,provider)||link)).slice(0,220);
      return {
        id:id,title:String(item.title||'未命名歌曲').trim().slice(0,100),
        artist:String(item.artist||'').trim().slice(0,100),albumName:String(item.albumName||'').trim().slice(0,120),
        durationMs:Number(item.durationMs)||0,link:link,provider:provider,artworkUrl:safeUrl(item.artworkUrl),previewUrl:safeAudioUrl(item.previewUrl),
        embedUrl:safeEmbedUrl(item.embedUrl)||buildEmbedUrl(link,provider),createdAt:Number(item.createdAt)||Date.now(),
        updatedAt:Number(item.updatedAt)||Date.now(),favorite:item.favorite===true
      };
    }).filter(Boolean):[];
    const validIds=new Set(songs.map(function(song){return song.id}));
    let playlists=Array.isArray(raw.playlists)?raw.playlists.slice(0,100).map(function(item){
      if(!item||typeof item!=='object')return null;
      return {id:String(item.id||'playlist-'+Math.random().toString(36).slice(2,9)),name:String(item.name||'未命名歌單').trim().slice(0,40),songIds:Array.isArray(item.songIds)?item.songIds.filter(function(id){return validIds.has(id)}):[],createdAt:Number(item.createdAt)||Date.now()};
    }).filter(Boolean):[];
    if(!playlists.some(function(p){return p.id==='favorites'}))playlists.unshift({id:'favorites',name:'最愛歌曲',songIds:songs.filter(function(s){return s.favorite}).map(function(s){return s.id}),createdAt:Date.now()});
    playlists=playlists.map(function(p){return p.id==='favorites'?Object.assign({},p,{songIds:songs.filter(function(s){return s.favorite}).map(function(s){return s.id})}):p});
    const recent=Array.isArray(raw.recent)?raw.recent.filter(function(id){return validIds.has(id)}).slice(0,50):[];
    const account=raw.neteaseAccount&&typeof raw.neteaseAccount==='object'&&/^\d+$/.test(String(raw.neteaseAccount.userId||''))?{
      userId:String(raw.neteaseAccount.userId),nickname:String(raw.neteaseAccount.nickname||'網易雲使用者').slice(0,80),
      avatarUrl:safeUrl(raw.neteaseAccount.avatarUrl||''),vipType:Number(raw.neteaseAccount.vipType)||0
    }:null;
    const neteasePlaylists=Array.isArray(raw.neteasePlaylists)?raw.neteasePlaylists.slice(0,100).map(function(item){
      if(!item||!/^\d+$/.test(String(item.id||'')))return null;
      return {id:String(item.id),name:String(item.name||'未命名歌單').slice(0,100),coverImgUrl:safeUrl(item.coverImgUrl||''),trackCount:Math.max(0,Number(item.trackCount)||0),playCount:Math.max(0,Number(item.playCount)||0),creatorName:String(item.creatorName||'').slice(0,80)};
    }).filter(Boolean):[];
    return {
      songs:songs,playlists:playlists,recent:recent,neteaseAccount:account,neteasePlaylists:neteasePlaylists,
      currentSongId:validIds.has(raw.currentSongId)?raw.currentSongId:'',
      currentTime:Math.max(0,Number(raw.currentTime)||0),
      shuffle:raw.shuffle===true,repeat:['off','all','one'].includes(raw.repeat)?raw.repeat:'off',
      updatedAt:Number(raw.updatedAt)||Date.now()
    };
  }
  function openDb(){
    if(!('indexedDB' in window))return Promise.reject(new Error('IndexedDB unavailable'));
    if(dbPromise)return dbPromise;
    dbPromise=new Promise(function(resolve,reject){
      const request=indexedDB.open(DB_NAME,2);
      request.onupgradeneeded=function(){
        const db=request.result;
        if(!db.objectStoreNames.contains(STORE_NAME))db.createObjectStore(STORE_NAME);
        if(!db.objectStoreNames.contains(AUTH_STORE))db.createObjectStore(AUTH_STORE);
      };
      request.onsuccess=function(){const db=request.result;db.onversionchange=function(){db.close()};resolve(db)};
      request.onerror=function(){reject(request.error||new Error('IndexedDB open failed'))};
      request.onblocked=function(){reject(new Error('IndexedDB is blocked'))};
    }).catch(function(error){dbPromise=null;throw error});
    return dbPromise;
  }
  async function loadState(){
    let local=null,remote=null;
    try{local=JSON.parse(localStorage.getItem(LOCAL_KEY)||'null')}catch(_){}
    try{
      const db=await openDb();
      remote=await new Promise(function(resolve,reject){
        const tx=db.transaction(STORE_NAME,'readonly'),req=tx.objectStore(STORE_NAME).get('library');
        req.onsuccess=function(){resolve(req.result||null)};
        req.onerror=function(){reject(req.error||new Error('IndexedDB read failed'))};
      });
    }catch(_){}
    const best=(remote&&Number(remote.updatedAt)>Number(local&&local.updatedAt)?remote:local)||remote||emptyState();
    state=normalizeState(best);loaded=true;
    if(!state.playlists.some(function(p){return p.id==='favorites'}))state.playlists.unshift({id:'favorites',name:'最愛歌曲',songIds:[],createdAt:Date.now()});
    persist();
    return state;
  }
  function persist(){
    // The phone can go into the background before Music has ever been opened.
    if(!loaded)return;
    state.updatedAt=Date.now();
    const snapshot=JSON.parse(JSON.stringify(state));
    try{localStorage.setItem(LOCAL_KEY,JSON.stringify(snapshot))}catch(_){}
    openDb().then(function(db){
      return new Promise(function(resolve,reject){
        const tx=db.transaction(STORE_NAME,'readwrite');
        tx.objectStore(STORE_NAME).put(snapshot,'library');
        tx.oncomplete=resolve;tx.onerror=function(){reject(tx.error||new Error('IndexedDB write failed'))};
        tx.onabort=function(){reject(tx.error||new Error('IndexedDB write aborted'))};
      });
    }).catch(function(){});
  }
  function authStoreRequest(mode,operation){
    return openDb().then(function(db){
      return new Promise(function(resolve,reject){
        const tx=db.transaction(AUTH_STORE,mode),store=tx.objectStore(AUTH_STORE);
        let request;
        try{request=operation(store)}catch(error){reject(error);return}
        request.onsuccess=function(){resolve(request.result)};
        request.onerror=function(){reject(request.error||new Error('帳號資料讀取失敗'))};
      });
    });
  }
  async function saveNeteaseSession(cookie,account){
    neteaseCookieMemory=String(cookie||'');
    if(!window.crypto||!window.crypto.subtle)return false;
    try{
      const key=await window.crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
      const iv=window.crypto.getRandomValues(new Uint8Array(12));
      const encrypted=await window.crypto.subtle.encrypt({name:'AES-GCM',iv:iv},key,new TextEncoder().encode(neteaseCookieMemory));
      const record={key:key,iv:Array.from(iv),cipher:Array.from(new Uint8Array(encrypted)),account:account||null};
      await authStoreRequest('readwrite',function(store){return store.put(record,AUTH_RECORD_KEY)});
      return true;
    }catch(error){
      console.warn('NetEase session could not be stored on this device:',error);
      return false;
    }
  }
  async function loadNeteaseSession(){
    if(neteaseCookieMemory)return true;
    try{
      const record=await authStoreRequest('readonly',function(store){return store.get(AUTH_RECORD_KEY)});
      if(!record||!record.key||!record.iv||!record.cipher)return false;
      const decrypted=await window.crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(record.iv)},record.key,new Uint8Array(record.cipher));
      neteaseCookieMemory=new TextDecoder().decode(decrypted);
      return !!neteaseCookieMemory;
    }catch(error){
      console.warn('NetEase session could not be restored:',error);
      return false;
    }
  }
  let accountCheck=null;
  async function checkPlaybackAccount(){
    const id=state.neteaseAccount?.userId;
    if(!id||!neteaseCookieMemory)return '登入狀態未確認';
    if(accountCheck?.id===id&&accountCheck.until>Date.now())return accountCheck.result;
    const result=neteaseRequest('status',{}).then(({account})=>{
      if(!account?.userId)return '登入狀態未確認';
      if(String(account.userId)!==String(id))return '帳號不符，請重新連接';
      return Number(account.vipType)>0?'帳號相符，有會員標記':'帳號相符，未取得會員標記';
    }).catch(error=>/失效|沒有登入/.test(error.message)?'登入失效，請重新連接':'登入狀態未確認');
    accountCheck={id,until:Date.now()+300000,result};
    return result;
  }
  async function clearNeteaseSession(){
    accountCheck=null;recentPlays=[];
    cancelLoad();if(findSong(playerSongId)?.provider==="netease")stopPlayer();
    neteaseCookieMemory='';
    try{await authStoreRequest('readwrite',function(store){return store.delete(AUTH_RECORD_KEY)})}catch(_){}
    state.neteaseAccount=null;state.neteasePlaylists=[];neteaseSearchResults=[];
    persist();renderMain();toast('已解除網易雲帳號連線');
  }
  async function getNeteaseCookie(){
    if(neteaseCookieMemory)return neteaseCookieMemory;
    await loadNeteaseSession();
    return neteaseCookieMemory;
  }
  async function neteaseRequest(action,payload,cookieOverride,signal){
    const cookie=String(cookieOverride||await getNeteaseCookie()||'');
    if(!cookie)throw new Error('請先連接你的網易雲音樂帳號');
    if(!apiBase)throw new Error('音樂服務尚未設定，請重新整理後再試');
    const response=await fetch(apiBase.replace(/\/+$/,'')+'/music/netease/'+encodeURIComponent(action),{
      method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'omit',
      signal:signal||(['song-url','status','track-options'].includes(action)&&typeof AbortSignal.timeout==='function'?AbortSignal.timeout(action==='status'?6000:12000):undefined),
      body:JSON.stringify(Object.assign({},payload||{},{cookie:cookie}))
    });
    let result={};
    try{result=await response.json()}catch(_){}
    if(!response.ok||!result||result.ok===false||result.error){
      const error=new Error(String(result&&result.error||'網易雲服務暫時無法連線'));
      error.status=response.status;
      throw error;
    }
    return result;
  }
  function neteaseAccountHtml(){
    if(state.neteaseAccount&&neteaseCookieMemory){
      const avatar=state.neteaseAccount.avatarUrl?'<img src="'+esc(state.neteaseAccount.avatarUrl)+'" alt="">':'♫';
      return '<section class="music-netease-card"><div class="music-netease-top"><span class="music-netease-avatar">'+avatar+'</span><div class="music-netease-account"><span class="music-netease-label">NETEASE CLOUD MUSIC</span><strong>'+esc(state.neteaseAccount.nickname)+'</strong><small>已連接個人帳號</small></div><span class="music-netease-status">已連接</span></div><div class="music-netease-actions"><button type="button" data-music-action="netease-sync" '+(neteaseBusy?'disabled':'')+'>'+(neteaseBusy?'同步中…':'同步我的歌單')+'</button><button type="button" class="subtle" data-music-action="netease-logout">解除連線</button></div></section>';
    }
    const warning=state.neteaseAccount?'<div class="music-netease-warning">已保存帳號資料，但本機登入憑證無法解鎖，請重新貼上 Cookie</div>':'';
    return '<section class="music-netease-card"><div class="music-netease-heading"><span class="music-netease-mark">♫</span><div><strong>連接我的網易雲音樂</strong><p>同步你的個人歌單，使用自己的帳號取得可播放歌曲</p></div></div>'+warning+'<form class="music-netease-login" data-music-form="netease-login"><input id="musicNeteaseCookie" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="貼上 MUSIC_U 的 Value，或完整 Cookie" required><button type="submit">連接帳號</button></form><div class="music-netease-footnote">可以直接貼 MUSIC_U 那一列的 Value（不用自己加 MUSIC_U=）；也可以貼完整 Cookie 或整份 Request Headers。若貼整份，系統會自動找 Cookie 行。請勿複製 Response Headers，也不要輸入帳號密碼或驗證碼。憑證只在此裝置加密保存</div></section>';
  }
  function neteasePlaylistHtml(){
    if(!state.neteasePlaylists.length)return emptyStateHtml('還沒有同步歌單','連接帳號後，點選「同步我的歌單」');
    return '<div class="music-netease-playlists">'+state.neteasePlaylists.map(function(playlist){
      const cover=playlist.coverImgUrl?'<img src="'+esc(playlist.coverImgUrl)+'" alt="">':'♫';
      return '<button type="button" class="music-netease-playlist" data-music-action="open-netease-playlist" data-playlist-id="'+esc(playlist.id)+'"><span class="music-netease-playlist-cover">'+cover+'</span><span class="music-netease-playlist-info"><strong>'+esc(playlist.name)+'</strong><small>'+playlist.trackCount+' 首歌曲</small></span><span class="music-netease-playlist-arrow">›</span></button>';
    }).join('')+'</div>';
  }
  function neteaseSearchRow(song){
    const cover=song.artworkUrl?'<img src="'+esc(song.artworkUrl)+'" alt="">':'♫';
    return '<article class="music-netease-result"><span class="music-netease-result-cover">'+cover+'</span><span class="music-netease-result-info"><strong>'+esc(song.title)+'</strong><small>'+esc(song.artist||'未知歌手')+(song.albumName?' · '+esc(song.albumName):'')+'</small></span><button type="button" data-music-action="play-netease-search" data-song-id="'+esc(song.id)+'" aria-label="播放">▶</button><button type="button" data-music-action="add-netease-search" data-song-id="'+esc(song.id)+'" aria-label="加入收藏">＋</button></article>';
  }
  function neteaseSearchHtml(){
    if(!state.neteaseAccount||!neteaseCookieMemory)return '';
    return '<section class="music-section music-netease-search"><div class="music-section-head"><h3>搜尋網易雲歌曲</h3></div><form class="music-netease-search-form" data-music-form="netease-search"><input id="musicNeteaseSearch" maxlength="100" placeholder="搜尋歌名或歌手" required><button type="submit" '+(neteaseSearchBusy?'disabled':'')+'>'+(neteaseSearchBusy?'搜尋中…':'搜尋')+'</button></form>'+(neteaseSearchResults.length?'<div class="music-netease-results">'+neteaseSearchResults.map(neteaseSearchRow).join('')+'</div>':'')+'</section>';
  }
  function neteaseSongToLocal(item){
    const id=String(item&&item.id||'');
    if(!/^\d+$/.test(id))return null;
    const link='https://music.163.com/song?id='+encodeURIComponent(id);
    const existing=state.songs.find(function(song){return song.id==='netease:'+id||song.link===link});
    const song={
      id:'netease:'+id,title:String(item.title||'未命名歌曲').slice(0,100),artist:String(item.artist||'').slice(0,120),
      albumName:String(item.albumName||'').slice(0,120),link:link,provider:'netease',
      durationMs:Number(item.durationMs)||existing?.durationMs||0,artworkUrl:safeUrl(item.artworkUrl||''),previewUrl:'',embedUrl:buildEmbedUrl(link,'netease'),createdAt:existing?existing.createdAt:Date.now(),
      updatedAt:Date.now(),favorite:existing?existing.favorite:false
    };
    if(existing){Object.assign(existing,song);return existing}
    state.songs.unshift(song);
    state.songs=state.songs.slice(0,500);
    return song;
  }
  async function syncNeteasePlaylists(){
    if(!state.neteaseAccount)return;
    neteaseBusy=true;renderMain();
    try{
      const result=await neteaseRequest('playlists',{userId:state.neteaseAccount.userId,limit:100,offset:0});
      state.neteasePlaylists=Array.isArray(result.playlists)?result.playlists:[];
      persist();toast('已同步 '+state.neteasePlaylists.length+' 個網易雲歌單');
    }catch(error){toast(error.message||'歌單同步失敗')}
    finally{neteaseBusy=false;renderMain()}
  }
  async function openNeteasePlaylist(playlistId){
    if(neteaseBusy)return;
    neteaseBusy=true;renderMain();
    try{
      const result=await neteaseRequest('playlist',{playlistId:playlistId});
      const imported=(Array.isArray(result.songs)?result.songs:[]).slice(0,500);
      const songIds=[];
      imported.forEach(function(item){const song=neteaseSongToLocal(item);if(song)songIds.push(song.id)});
      const localId='netease-'+String(playlistId);
      let local=getPlaylist(localId);
      if(!local){local={id:localId,name:String(result.playlist&&result.playlist.name||'網易雲歌單').slice(0,40),songIds:[],createdAt:Date.now()};state.playlists.push(local)}
      local.name=String(result.playlist&&result.playlist.name||local.name).slice(0,40);
      local.songIds=songIds;
      persist();activePlaylistId=localId;activeTab='playlist';renderMain();renderTabs();
      toast('已匯入 '+songIds.length+' 首歌曲');
    }catch(error){toast(error.message||'歌單讀取失敗')}
    finally{neteaseBusy=false;renderMain()}
  }
  function addNeteaseSearchSong(songId){
    const item=neteaseSearchResults.find(function(song){return String(song.id)===String(songId)});
    if(!item)return;
    const song=neteaseSongToLocal(item);
    if(song){persist();pickerSongId=song.id;renderMain()}
  }
  function toast(message,duration){
    if(!appWindow)return;
    let el=appWindow.querySelector('.music-toast');
    if(!el){el=document.createElement('div');el.className='music-toast';appWindow.appendChild(el)}
    el.textContent=message;el.hidden=false;
    clearTimeout(el._timer);el._timer=setTimeout(function(){el.hidden=true},Number(duration)||2200);
  }
  function findSong(id){return state.songs.find(function(song){return song.id===id})||null}
  function getPlaylist(id){return state.playlists.find(function(p){return p.id===id})||null}
  function ensureGlobalHost(){
    if(globalHost&&globalHost.isConnected)return;
    const screen=document.querySelector('.screen');if(!screen)return;
    globalHost=document.createElement('div');globalHost.className='music-global-host';
    globalHost.innerHTML='<button type="button" class="music-island" aria-label="開啟音樂 App"><i class="music-island-dot"></i><span class="music-island-title">正在播放</span></button><div class="music-global-stage"></div>';
    screen.appendChild(globalHost);
    globalStage=globalHost.querySelector('.music-global-stage');
    islandButton=globalHost.querySelector('.music-island');
    islandButton.addEventListener('click',function(){if(typeof window.__phoneLaunchMusic==='function')window.__phoneLaunchMusic()});
    globalHost.addEventListener('click',function(event){
      const button=event.target.closest('[data-music-action]');if(!button)return;
      const action=button.dataset.musicAction,id=button.dataset.songId||'';
      if(action==='open-original'){const song=findSong(id);if(song)window.open(song.link,'_blank','noopener,noreferrer')}
      else if(action==='stop-player')stopPlayer();
      else if(action==='next')playAdjacent(1);
      else if(action==='previous')playAdjacent(-1);
      else if(action==='shuffle'){state.shuffle=!state.shuffle;persist()}
      else if(action==='repeat'){state.repeat=state.repeat==='off'?'all':state.repeat==='all'?'one':'off';persist()}
    });
  }
  function updateIsland(){
    ensureGlobalHost();
    if(!islandButton)return;
    const song=findSong(state.currentSongId);
    const title=islandButton.querySelector('.music-island-title');
    if(title)title.textContent=song?song.title:'正在播放';
    globalHost.classList.toggle('visible',!!playerNode&&(playerNode.parentElement===globalStage||(!audioElement||playerIsPlaying)));
  }
  function updateSongRowButtons(){
    if(!appWindow)return;
    appWindow.querySelectorAll('.music-song-row [data-music-action="play"]').forEach(function(button){
      button.textContent=button.dataset.songId===state.currentSongId&&playerIsPlaying?'Ⅱ':'▶';
    });
  }
  function coverHtml(song,size){
    const style='width:'+size+'px;height:'+size+'px';
    return song.artworkUrl?'<span class="music-cover" style="'+style+'"><img src="'+esc(song.artworkUrl)+'" alt=""></span>':'<span class="music-cover" style="'+style+'">♫</span>';
  }
  function songRow(song,context){
    const active=state.currentSongId===song.id&&playerIsPlaying;
    return '<article class="music-song-row">'+coverHtml(song,52)+'<div class="music-song-info"><div class="music-song-title">'+esc(song.title)+'</div><div class="music-song-artist">'+esc(song.artist||'未知歌手')+'</div><div class="music-song-provider">'+esc(PROVIDERS[song.provider]||PROVIDERS.other)+'</div></div><div class="music-song-actions"><button class="music-round-action play" data-music-action="play" data-song-id="'+esc(song.id)+'" aria-label="播放">'+(active?'Ⅱ':'▶')+'</button><button class="music-round-action favorite '+(song.favorite?'active':'')+'" data-music-action="favorite" data-song-id="'+esc(song.id)+'" aria-label="收藏">'+(song.favorite?'♥':'♡')+'</button><button class="music-round-action" data-music-action="pick-playlist" data-song-id="'+esc(song.id)+'" aria-label="加入歌單">＋</button>'+(context==='playlist'?'<button class="music-round-action" data-music-action="remove-from-playlist" data-song-id="'+esc(song.id)+'" aria-label="從歌單移除">−</button>':'')+'</div></article>';
  }
  function playlistCard(playlist){
    const first=findSong(playlist.songIds[0]),art=first&&first.artworkUrl?'<img src="'+esc(first.artworkUrl)+'" alt="">':'♫';
    return '<button class="music-playlist-card" data-music-action="open-playlist" data-playlist-id="'+esc(playlist.id)+'"><span class="music-playlist-art">'+art+'</span><span class="music-playlist-meta"><span class="music-playlist-name">'+esc(playlist.name)+'</span><span class="music-playlist-count">'+playlist.songIds.length+' 首歌曲</span></span></button>';
  }
  function section(title,content,action){
    return '<section class="music-section"><div class="music-section-head"><h3>'+esc(title)+'</h3>'+(action||'')+'</div>'+content+'</section>';
  }
  function emptyStateHtml(title,detail){
    return '<div class="music-empty"><div class="music-empty-icon">♫</div><b>'+esc(title)+'</b><br>'+esc(detail)+'</div>';
  }
  function songList(songs,context){
    return songs.length?'<div class="music-song-list">'+songs.map(function(song){return songRow(song,context)}).join('')+'</div>':emptyStateHtml('這裡還沒有歌曲','貼上音樂連結，就能開始建立自己的收藏');
  }
  function draftHtml(){
    if(!draftSong)return '';
    return '<section class="music-draft"><div class="music-draft-top">'+coverHtml(draftSong,60)+'<div><div class="music-draft-label">已辨識連結 · '+esc(PROVIDERS[draftSong.provider]||PROVIDERS.other)+'</div><div style="font-size:11px;color:#9297a0;margin-top:5px">確認歌曲資料後加入你的音樂庫</div></div></div><div class="music-draft-field"><label for="musicDraftTitle">歌曲名稱</label><input id="musicDraftTitle" maxlength="100" value="'+esc(draftSong.title)+'" placeholder="輸入歌曲名稱"></div><div class="music-draft-field"><label for="musicDraftArtist">歌手</label><input id="musicDraftArtist" maxlength="100" value="'+esc(draftSong.artist)+'" placeholder="輸入歌手名稱"></div><div class="music-draft-actions"><button class="music-secondary-button" data-music-action="cancel-draft">取消</button><button class="music-primary-button" data-music-action="save-draft">加入我的音樂</button></div></section>';
  }
  function playlistGrid(){
    return state.playlists.length?'<div class="music-playlist-grid">'+state.playlists.map(playlistCard).join('')+'</div>':emptyStateHtml('還沒有歌單','建立一個歌單，把喜歡的歌曲放在一起');
  }
  function renderMain(){
    if(!mainEl)return;
    const newest=state.songs.slice().sort(function(a,b){return b.createdAt-a.createdAt});
    let html='';
    if(activeTab==='home'){
      html='<section class="music-hero"><div class="music-hero-kicker">YOUR MUSIC SPACE</div><h3>把喜歡的歌，留在這裡</h3><p>貼上歌曲分享連結，試著自動辨識歌名、歌手與封面</p><form class="music-link-form" data-music-form="recognize"><input id="musicLinkInput" type="url" inputmode="url" autocomplete="url" placeholder="貼上 YouTube / Spotify / Apple Music 連結" required><button type="submit">辨識歌曲</button></form><div class="music-hint">外部分享連結免登入 · 網易雲個人歌單需連接自己的帳號 · 播放權限依平台規則</div></section>'+draftHtml()+neteaseAccountHtml();
      if(state.neteaseAccount&&neteaseCookieMemory){html+=section('我的網易雲歌單',neteasePlaylistHtml());html+=neteaseSearchHtml()}
      const recentlyPlayed=state.recent.map(findSong).filter(Boolean);
      html+=section('最近播放',songList(recentlyPlayed.slice(0,5)));
      html+=section('最近加入',songList(newest.slice(0,5)),state.songs.length?'<button class="music-text-button" data-music-action="tab" data-tab="library">查看全部</button>':'');
      html+=section('我的歌單',playlistGrid(),'<button class="music-text-button" data-music-action="tab" data-tab="playlists">管理</button>');
    }else if(activeTab==='library'){
      html='<div class="music-section-head"><h3>全部歌曲</h3><span style="font-size:10px;color:#9a9ea6">'+state.songs.length+' 首</span></div>'+songList(newest);
    }else if(activeTab==='playlists'){
      html='<div class="music-section-head"><h3>我的歌單</h3><span style="font-size:10px;color:#9a9ea6">'+state.playlists.length+' 個</span></div><form class="music-create-form" data-music-form="create-playlist"><input id="musicPlaylistName" maxlength="40" placeholder="新歌單名稱" required><button type="submit">建立</button></form>'+playlistGrid();
    }else if(activeTab==='playlist'){
      const playlist=getPlaylist(activePlaylistId);
      if(!playlist){activeTab='playlists';renderMain();return}
      const songs=playlist.songIds.map(findSong).filter(Boolean);
      html='<div class="music-section-head"><button class="music-text-button" data-music-action="tab" data-tab="playlists">‹ 歌單</button><h3>'+esc(playlist.name)+'</h3><span style="font-size:10px;color:#999">'+songs.length+' 首</span></div>'+songList(songs,'playlist');
    }
    if(pickerSongId){
      html+='<div class="music-overlay"><div class="music-sheet"><h3>加入歌單</h3>'+state.playlists.map(function(p){return '<div class="music-sheet-row"><span>'+esc(p.name)+'</span><button data-music-action="choose-playlist" data-playlist-id="'+esc(p.id)+'">加入</button></div>'}).join('')+'<button class="music-sheet-close" data-music-action="close-picker">取消</button></div></div>';
    }
    mainEl.innerHTML=html;
  }
  function renderPlayerSlot(){
    if(!playerSlot)return;
    playerSlot.classList.toggle('visible',!!playerNode||!!state.currentSongId);
    if(playerNode){
      playerSlot.innerHTML='';
      playerSlot.appendChild(playerNode);
      updateIsland();
    }else if(state.currentSongId){
      const song=findSong(state.currentSongId);
      const resumeLabel=song&&(song.previewUrl||song.embedUrl)?'上次播放 · 點一下繼續':'來源連結 · 點一下開啟原平台';
      playerSlot.innerHTML=song?'<div class="music-player-placeholder">'+coverHtml(song,42)+'<div class="music-song-info"><div class="music-song-title">'+esc(song.title)+'</div><div class="music-song-artist">'+resumeLabel+'</div></div><button class="music-round-action play" data-music-action="play" data-song-id="'+esc(song.id)+'">▶</button></div>':'';
    }else playerSlot.innerHTML='';
  }
  function renderTabs(){
    const tabs=appWindow.querySelectorAll('[data-music-action="tab"]');
    tabs.forEach(function(tab){tab.classList.toggle('active',tab.dataset.tab===activeTab)});
  }
  function renderUI(){
    if(!appWindow)return;
    appWindow.classList.add('music-window');
    appWindow.innerHTML='<div class="app-status-spacer"></div><div class="music-app-root"><header class="music-nav"><div><div class="music-nav-title">音樂</div><div class="music-nav-subtitle">你的私人音樂收藏</div></div><div class="music-nav-actions"><button class="music-icon-button" data-music-action="tab" data-tab="playlists" aria-label="歌單">♫</button></div></header><main class="music-scroll" id="musicMain"></main><div class="music-player-slot" id="musicPlayerSlot"></div><nav class="music-tabbar"><button class="music-tab" data-music-action="tab" data-tab="home"><span>⌂</span>首頁</button><button class="music-tab" data-music-action="tab" data-tab="library"><span>▤</span>歌曲</button><button class="music-tab" data-music-action="tab" data-tab="playlists"><span>▧</span>歌單</button></nav></div><div class="app-homebar"></div>';
    mainEl=appWindow.querySelector('#musicMain');playerSlot=appWindow.querySelector('#musicPlayerSlot');
    if(!appWindow.dataset.musicBound){
      appWindow.dataset.musicBound='1';
      appWindow.addEventListener('click',onClick);
      appWindow.addEventListener('submit',onSubmit);
    }
    ensureGlobalHost();
    renderMain();renderPlayerSlot();renderTabs();
  }
  async function identifyLink(value){
    const link=safeUrl(value);if(!link)throw new Error('請貼上有效的 http 或 https 音樂連結');
    const provider=providerFor(link),meta={title:'',artist:'',albumName:'',artworkUrl:'',previewUrl:''};
    let resolvedEmbedUrl=buildEmbedUrl(link,provider);
    if(provider==='youtube'||provider==='youtubemusic'||provider==='spotify'){
      const endpoint=provider==='spotify'?'https://open.spotify.com/oembed?url=':'https://www.youtube.com/oembed?url=';
      try{
        const response=await fetch(endpoint+encodeURIComponent(link)+'&format=json',{mode:'cors'});
        if(response.ok){
          const data=await response.json();
          meta.title=String(data.title||'').slice(0,100);
          meta.artist=String(data.author_name||'').trim().toLowerCase()==='spotify'?'':String(data.author_name||'').slice(0,100);
          meta.artworkUrl=safeUrl(data.thumbnail_url);
          if(provider==='spotify'&&typeof data.html==='string'){
            const src=(data.html.match(/src=[\"']([^\"']+)[\"']/i)||[])[1]||'';
            const embedded=safeUrl(src);
            if(embedded&&new URL(embedded).hostname==='open.spotify.com'&&new URL(embedded).pathname.includes('/embed/'))resolvedEmbedUrl=embedded;
          }
        }
      }catch(_){}
    }
    if(provider==='applemusic'){
      try{
        const u=new URL(link),id=u.searchParams.get('i')||((u.pathname.match(/\/(?:album|song)\/[^/]+\/(\d+)/)||[])[1]||'');
        if(id){
          const response=await fetch('https://itunes.apple.com/lookup?id='+encodeURIComponent(id)+'&entity=song&limit=10',{mode:'cors'});
          if(response.ok){
            const data=await response.json(),item=(data.results||[]).find(function(x){return x.wrapperType==='track'})||(data.results||[])[0];
            if(item){
              meta.title=String(item.trackName||item.collectionName||'').slice(0,100);
              meta.artist=String(item.artistName||'').slice(0,100);
              meta.albumName=String(item.collectionName||'').slice(0,120);
              meta.artworkUrl=safeUrl(item.artworkUrl512||item.artworkUrl100);
              meta.previewUrl=safeAudioUrl(item.previewUrl);
              if(item.trackViewUrl)meta.appleTrackUrl=safeUrl(item.trackViewUrl);
            }
          }
        }
      }catch(_){}
    }
    const embedUrl=resolvedEmbedUrl;
    if(!meta.title)meta.title=guessTitle(link,provider);
    return {
      id:provider+':'+(extractId(link,provider)||link),
      title:meta.title||'未命名歌曲',artist:meta.artist||'',albumName:meta.albumName||'',
      link:link,provider:provider,artworkUrl:meta.artworkUrl||'',previewUrl:meta.previewUrl||'',
      embedUrl:embedUrl,createdAt:Date.now(),updatedAt:Date.now(),favorite:false
    };
  }
  function showDraft(song){
    draftSong=song;renderMain();
    const title=mainEl.querySelector('#musicDraftTitle');if(title)title.focus();
  }
  function addDraft(){
    if(!draftSong)return;
    const title=(mainEl.querySelector('#musicDraftTitle')?.value||draftSong.title||'').trim();
    const artist=(mainEl.querySelector('#musicDraftArtist')?.value||draftSong.artist||'').trim();
    if(!title){toast('先填入歌曲名稱');return}
    const existing=state.songs.find(function(song){return song.link===draftSong.link||song.id===draftSong.id});
    if(existing){
      existing.title=title;existing.artist=artist;existing.artworkUrl=draftSong.artworkUrl||existing.artworkUrl;
      existing.previewUrl=draftSong.previewUrl||existing.previewUrl;existing.updatedAt=Date.now();
    }else{
      state.songs.unshift(Object.assign({},draftSong,{title:title,artist:artist,createdAt:Date.now(),updatedAt:Date.now()}));
    }
    draftSong=null;persist();activeTab='library';renderMain();renderTabs();toast(existing?'已更新歌曲資料':'已加入我的音樂');
  }
  function addSongToPlaylist(songId,playlistId){
    const playlist=getPlaylist(playlistId),song=findSong(songId);if(!playlist||!song)return;
    if(!playlist.songIds.includes(songId))playlist.songIds.push(songId);
    if(playlistId==='favorites')song.favorite=true;
    persist();pickerSongId='';renderMain();toast('已加入「'+playlist.name+'」');
  }
  function toggleFavorite(songId){
    const song=findSong(songId);if(!song)return;
    song.favorite=!song.favorite;
    const favorites=getPlaylist('favorites');
    if(favorites){
      favorites.songIds=favorites.songIds.filter(function(id){return id!==songId});
      if(song.favorite)favorites.songIds.unshift(songId);
    }
    persist();renderMain();
  }
  function createPlaylist(name){
    const clean=String(name||'').trim().slice(0,40);if(!clean){toast('請輸入歌單名稱');return}
    if(state.playlists.some(function(p){return p.name.toLowerCase()===clean.toLowerCase()})){toast('已經有同名歌單了');return}
    state.playlists.push({id:'playlist-'+Date.now().toString(36),name:clean,songIds:[],createdAt:Date.now()});
    persist();activeTab='playlists';renderMain();renderTabs();toast('歌單建立好了');
  }
  // Keep the Blob separate from the JSON library, by project, account and recording.
  function fileKey(song){
    const id=extractId(song.link,'netease'),owner=String(state.neteaseAccount?.userId||'');
    return song.provider==='netease'&&/^\d+$/.test(id)&&/^\d+$/.test(owner)?'audio:'+owner+':'+id:'';
  }
  async function localTrack(key,operation='get',blob){
    if(!key)return;
    const db=await openDb();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(STORE_NAME,operation==='get'?'readonly':'readwrite');
      const store=tx.objectStore(STORE_NAME);
      const req=operation==='get'?store.get(key):operation==='put'?store.put(blob,key):store.delete(key);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=tx.onerror=()=>reject(tx.error||new Error('儲存空間無法使用'));
    });
  }
  function playableFile(file){
    return new Promise((resolve,reject)=>{
      const a=document.createElement('audio'),src=URL.createObjectURL(file);
      const finish=ok=>{
        clearTimeout(timer);
        a.onloadedmetadata=a.oncanplay=a.onerror=null;
        a.removeAttribute('src');a.load();URL.revokeObjectURL(src);
        ok?resolve():reject(new Error('手機無法播放這個檔案，請選擇可播放的 MP3 或 M4A'));
      };
      const timer=setTimeout(()=>finish(false),12000);
      a.preload='auto';
      a.onloadedmetadata=a.oncanplay=()=>{if(Number.isFinite(a.duration)&&a.duration>0)finish(true)};
      a.onerror=()=>finish(false);
      a.src=src;a.load();
    });
  }
  function localControls(node,song,local){
    const key=fileKey(song);
    if(!key)return;
    const row=document.createElement('div');
    row.className='np-files';
    row.innerHTML='<input type="file" hidden accept="audio/*,.mp3,.m4a,.aac,.wav,.flac"><button type="button"></button>'+
      (local?'<button type="button">解除綁定</button>':'<span>僅存於這台裝置</span>');
    const [input,pick,reset]=row.children;
    pick.textContent=local?'更換音檔':'選擇音檔';
    pick.onclick=()=>input.click();
    input.onchange=async()=>{
      const file=input.files?.[0];input.value='';
      if(!file||node!==playerNode||key!==fileKey(song))return;
      pick.disabled=true;
      pick.textContent='檢查音檔中…';
      try{
        if(!file.size||(!file.type.startsWith('audio/')&&!/\.(mp3|m4a|wav|flac|aac)$/i.test(file.name)))
          throw Error('請選擇音訊檔案');
        const mime=file.type||({mp3:'audio/mpeg',m4a:'audio/mp4',flac:'audio/flac',aac:'audio/aac',wav:'audio/wav'})[file.name.split('.').pop().toLowerCase()];
        const blob=file.slice(0,file.size,mime);
        await playableFile(blob);
        if(node!==playerNode||key!==fileKey(song))return;
        let saved=true;
        try{await localTrack(key,'put',blob)}catch(_){saved=false}
        if(node!==playerNode||key!==fileKey(song))return;
        await playSong(song.id,{blob,temporary:!saved});
        if(!saved)toast('儲存空間不足或無法使用，這次播放有效',5000);
      }catch(error){toast(error.message||'無法讀取音檔',4500)}
      finally{pick.disabled=false;pick.textContent=local?'更換音檔':'選擇音檔'}
    };
    if(local)reset.onclick=async()=>{
      if(!window.confirm('解除這首歌的綁定並移除遊戲內的副本？手機原檔會保留。'))return;
      try{
        await localTrack(key,'delete');
        if(node===playerNode){stopPlayer();toast('已解除綁定，播放時會使用網易雲音源')}
      }catch(_){toast('解除綁定失敗，請再試一次')}
    };
    node.appendChild(row);
  }
  function deleteSong(songId){
    const song=findSong(songId);if(!song)return;
    if(fileKey(song))localTrack(fileKey(song),'delete').catch(()=>toast('本機副本未能移除'));
    state.songs=state.songs.filter(function(item){return item.id!==songId});
    state.playlists.forEach(function(p){p.songIds=p.songIds.filter(function(id){return id!==songId})});
    state.recent=state.recent.filter(function(id){return id!==songId});
    if(state.currentSongId===songId)stopPlayer();
    persist();renderMain();
  }
  // Only NetEase media uses this document. Keep the main phone's policy intact
  // and leave the playing element in place when moving the controls to the island.
  function ensureNeteaseFrame(){
    if(neteaseFrame?.isConnected)return;
    const frame=document.createElement('iframe');
    frame.hidden=true;
    frame.title='網易雲音訊';
    frame.allow='autoplay';
    frame.srcdoc='<!doctype html><meta name="referrer" content="no-referrer"><body></body>';
    document.body.appendChild(frame);
    neteaseFrame=frame;
  }
  function newNeteaseAudio(){
    const doc=neteaseFrame?.contentDocument;
    const owner=doc?.body&&doc.querySelector('meta[name="referrer"]')?doc:document;
    const audio=owner.createElement('audio');
    audio.hidden=true;
    audio.playsInline=true;
    audio.preload='auto';
    if(owner!==document)owner.body.appendChild(audio);
    return audio;
  }
  function disposeAudio(audio){
    if(!audio)return;
    clearTimeout(audio.streamTimer);
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    audio.remove();
  }
  function startLookup(song){
    const audio=newNeteaseAudio();
    // Start the requested element during the actual tap, before IndexedDB or
    // the network can consume the user activation. Never play a dummy clip.
    try{audio.play()?.catch(()=>{})}catch(_){}
    const request={id:song.id,audio,controller:new AbortController()};
    request.timer=setTimeout(()=>{
      if(lookup===request)toast('正在連接網易雲…',3000);
    },700);
    lookup=request;
    return request;
  }
  function finishLookup(request,keep=false){
    if(!request||request!==lookup)return;
    lookup=null;
    clearTimeout(request.timer);
    clearTimeout(request.deadline);
    if(!keep){
      request.controller.abort();
      disposeAudio(request.audio);
    }
  }
  let playVersion=0, pendingAudio=null, activeBlob='';
  function cancelLoad(){
    finishLookup(lookup);
    audioElement?.clipController?.abort();
    audioElement?.fileController?.abort();
    clearTimeout(audioElement?.streamTimer);
    playVersion++;
    if(pendingAudio)pendingAudio.abort();
    pendingAudio=null;
  }
  function releaseBlob(){
    if(activeBlob)URL.revokeObjectURL(activeBlob);
    activeBlob='';
  }
  function parseLyrics(raw){
    const rows=[], offset=Number((raw.match(/\[offset:([+-]?\d+)\]/i)||[])[1]||0);
    for(const line of raw.split(/\r?\n/)){
      const stamp=/\[(\d+):(\d{1,2})(?:[.:](\d+))?\]/g;
      const label=line.replace(stamp,'').trim();
      if(!label)continue;
      for(const m of line.matchAll(stamp)){
        rows.push({time:+m[1]*60 + +m[2] + Number('0.'+(m[3]||0))-offset/1000,label});
      }
    }
    return rows.sort((a,b)=>a.time-b.time);
  }
  function addNowPlaying(node,head,media,audio,song){
    audio.controls=false;
    audio.hidden=true;
    const panel=document.createElement('div');
    panel.className='np-lines';
    const bar=document.createElement('div');
    bar.className='np-bar';
    bar.innerHTML='<button type="button" class="np-toggle" aria-label="播放">▶</button><button type="button" class="np-track" aria-label="展開歌詞"><span></span></button><input type="range" min="0" step="0.1" value="0" aria-label="播放進度"><small>0:00</small><button type="button" class="np-expand">歌詞</button>';
    media.append(panel,bar);
    const toggle=bar.firstChild,track=bar.children[1],seek=bar.children[2],clock=bar.children[3],expand=bar.lastChild;
    let rows=[],selected=-1,requested=false,manualUntil=0;
    function sync(){
      const t=audio.currentTime||0,d=Number.isFinite(audio.duration)?audio.duration:0;
      seek.disabled=!d;
      seek.max=d||1;seek.value=t;
      track.firstChild.style.width=(d?100*t/d:0)+'%';
      clock.textContent=Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
      toggle.textContent=(audio.error||audio.dataset?.failed)?'↻':audio.paused?'▶':'Ⅱ';
      toggle.setAttribute('aria-label',(audio.error||audio.dataset?.failed)?'重試':audio.paused?'播放':'暫停');
      if(!node.classList.contains('np-open')||!rows.length)return;
      let i=rows.findIndex(r=>r.time>t);
      i=(i<0?rows.length:i)-1;
      if(i===selected)return;
      panel.children[selected]?.classList.remove('current');
      selected=i;
      const line=panel.children[i];
      if(line)line.classList.add('current');
      if(Date.now()>manualUntil)panel.scrollTo({top:line?line.offsetTop-(panel.clientHeight-line.offsetHeight)/2:0,behavior:'smooth'});
    }
    async function lyrics(){
      requested=true;
      if(song.provider!=='netease'){panel.textContent='此試聽片段沒有同步歌詞';return}
      panel.textContent='正在載入歌詞…';
      try{
        const result=await neteaseRequest('lyrics',{songId:extractId(song.link,'netease')});
        const raw=result.lyric||'';
        rows=parseLyrics(raw);
        panel.textContent=rows.length?'':raw||(result.instrumental?'純音樂':'這個版本暫無歌詞');
        for(const row of rows){
          const line=document.createElement('button');
          line.type='button';line.textContent=row.label;
          line.onclick=()=>{if(!seek.disabled){manualUntil=0;audio.currentTime=Math.max(0,row.time);sync()}};
          panel.append(line);
        }
        sync();
      }catch(_){requested=false;panel.textContent='歌詞載入失敗，收起再展開即可重試'}
    }
    function flip(){
      const open=node.classList.toggle('np-open');
      expand.textContent=open?'收起':'歌詞';
      expand.setAttribute('aria-expanded',String(open));
      selected=-1;
      panel.querySelector('.current')?.classList.remove('current');
      manualUntil=0;sync();
      if(open&&!requested)lyrics();
    }
    audio.refreshControls=sync;
    panel.ontouchstart=panel.onwheel=()=>{manualUntil=Date.now()+4000};
    head.onclick=e=>{if(node.parentElement===playerSlot&&!e.target.closest('button'))flip()};
    expand.onclick=track.onclick=flip;
    toggle.onclick=()=>playSong(song.id);
    seek.oninput=()=>{manualUntil=0;audio.currentTime=+seek.value;sync()};
    for(const event of ['timeupdate','durationchange','play','pause','error','seeking','emptied'])audio.addEventListener(event,sync);
    sync();
  }
  // Some mobile media elements require byte ranges. Try a normal file read
  // once if the server saw a denial and the browser permits the response.
  // Only use an unmodified URL for the selected track, never the login cookie.
  async function phoneFile(audio){
    const src=audio.phoneFileUrl;
    if(!src||audio.phoneFileTried||!audio.mediaDenied||audio!==audioElement)return null;
    audio.phoneFileTried=true;
    const record=value=>{if(audio.report)audio.report.phoneFile=value};
    const controller=new AbortController();
    audio.fileController=controller;
    const limit=33554432;
    const timer=setTimeout(()=>controller.abort(),9000);
    try{
      const url=new URL(src);
      if(url.protocol!=='https:'||url.username||url.password||url.port||
        !/(^|\.)music\.(126\.net|163\.com)$/.test(url.hostname))return null;
      if(navigator.connection?.saveData){record('節省流量，未讀取');return null}
      record('讀取中');
      const res=await fetch(src,{mode:'cors',credentials:'omit',cache:'no-store',
        referrerPolicy:'no-referrer',redirect:'error',signal:controller.signal});
      const mime=(res.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
      if(res.status!==200){record('HTTP '+res.status);return null}
      if(!/^audio\/[a-z0-9.+-]+$/.test(mime)&&mime!=='application/octet-stream'){
        record('非音訊回應');return null;
      }
      if(+res.headers.get('content-length')>limit){record('超過 32 MB');return null}
      const reader=res.body?.getReader?.();
      if(!reader){record('瀏覽器不支援讀檔');return null}
      let bytes=0;
      const chunks=[];
      while(true){
        const {done,value}=await reader.read();
        if(controller.signal.aborted||audio!==audioElement)return null;
        if(done)break;
        bytes+=value.byteLength;
        if(bytes>limit){record('超過 32 MB');return null}
        chunks.push(value);
      }
      if(!bytes){record('空音檔');return null}
      const blob=new Blob(chunks,{type:mime==='application/octet-stream'?'audio/mpeg':mime});
      if(/^\s*[<{]/.test(await blob.slice(0,64).text())){record('非音訊回應');return null}
      record('音檔 HTTP 200');
      return blob;
    }catch(_){
      record(controller.signal.aborted?'逾時或已取消':'瀏覽器未能讀取回應');
      return null;
    }finally{
      clearTimeout(timer);
      controller.abort();
      if(audio.fileController===controller)audio.fileController=null;
    }
  }
  function offerOriginal(audio,song){
    if(audio!==audioElement||!audio.mediaDenied)return;
    const hint=playerNode?.querySelector('.np-files span');
    const track=extractId(song.link,'netease');
    if(!hint||!/^\d{1,24}$/.test(track))return;
    const open=document.createElement('button');
    open.type='button';
    open.textContent='在網易雲收聽 ↗';
    open.onclick=()=>{
      if(audio!==audioElement)return;
      audio.pause();
      window.open('https://music.163.com/song?id='+track,'_blank','noopener,noreferrer');
    };
    hint.replaceWith(open);
  }
  async function recoverAudio(audio,song,node){
    const note=node.querySelector('.music-player-note');
    const version=playVersion;
    const failed=(reason)=>{
      const code=audio.error?.code;
      const message=reason||({2:'音源傳輸中斷',3:'裝置無法解碼這個音檔',4:'瀏覽器無法讀取此音源'})[code]||'播放失敗';
      audio.dataset.failed='1';
      if(audio.report)audio.report.route='未能播放';
      offerOriginal(audio,song);
      audio.refreshControls?.();
      note.textContent=message+' · 按 ↻ 重試或 ↗ 到原平台收聽';
    };
    clearTimeout(audio.streamTimer);
    if(audio.directQueue){tryDirect();return}
    if(song.provider!=='netease'||audio.dataset.retried==='file'){failed();return}
    const stream=!audio.dataset.retried;
    audio.dataset.retried=stream?'stream':'file';
    note.textContent=stream?'正在連接串流…':'正在載入音檔…';
    const controller=new AbortController();
    pendingAudio=controller;
    const current=()=>version===playVersion&&audio===audioElement;
    const track=String(extractId(song.link,'netease')||'');
    // If transport fails, NetEase can still serve its own public rendition.
    // Never put credentials in the media URL or retry an expired login.
    function useSources(list,serverFailure){
      if(!current())return;
      clearTimeout(timer);
      if(pendingAudio===controller)pendingAudio=null;
      if(/^\d{1,24}$/.test(track)){
        audio.publicSource='https://music.163.com/song/media/outer/url?id='+track+'.mp3';
        list.delete(audio.publicSource);
      }
      audio.directQueue=[...list].sort((a,b)=>Number(!!audio.previewLinks?.has(a))-Number(!!audio.previewLinks?.has(b)));
      if(!audio.phoneFileUrl)audio.phoneFileUrl=audio.directQueue.find(src=>!audio.previewLinks?.has(src));
      audio.triedDirect=new Set();
      if(audio.publicSource&&audio.publicSource!==audio.initialDirect)audio.directQueue.push(audio.publicSource);
      audio.directCount=audio.initialDirect?1:0;
      audio.serverFailure=serverFailure;
      tryDirect();
    }
    // One attempt per distinct source. Do not send the
    // NetEase login cookie to the CDN or persist signed links in the library.
    async function tryDirect(){
      if(version!==playVersion||audio!==audioElement)return;
      clearTimeout(audio.streamTimer);
      if(audio.publicPlaying)audio.publicFailure=audio.error?.code?'錯誤 '+audio.error.code:'未能載入';
      let src=audio.directQueue.shift();
      if(!src&&audio.mediaDenied&&audio.phoneFileUrl&&!audio.phoneFileTried){
        note.textContent='正在用手機讀取帳號音檔…';
        const blob=await phoneFile(audio);
        if(version!==playVersion||audio!==audioElement)return;
        if(blob){
          releaseBlob();
          activeBlob=URL.createObjectURL(blob);
          src=activeBlob;
        }
      }
      if(!src){
        const detail=audio.error?.code?'媒體錯誤 '+audio.error.code:'未能載入';
        const publicStatus=audio.publicFailure?' · 公開音源'+audio.publicFailure:'';
        failed('手機直連 '+audio.directCount+' 次（'+detail+'）'+publicStatus+' · 後端取音 '+audio.serverFailure);
        return;
      }
      const count=++audio.directCount;
      const active=()=>version===playVersion&&audio===audioElement&&audio.directCount===count;
      audio.removeAttribute('crossorigin');
      delete audio.dataset.failed;
      audio.checkedClip=false;audio.clipSummary='';
      audio.publicPlaying=src===audio.publicSource;
      if(!audio.publicPlaying)audio.triedDirect.add(src);
      audio.isPreview=audio.previewLinks?.has(src)||false;
      audio.route=audio.publicPlaying?'公開音源':src===activeBlob?'手機音檔':'帳號直連';
      audio.src=src;
      audio.load();
      note.textContent=audio.publicPlaying?'正在連接網易雲公開音源…':src===activeBlob?'正在開啟手機音檔…':'正在嘗試第 '+count+' 個直連音源…';
      audio.streamTimer=setTimeout(()=>{
        if(active()&&audio.readyState<2){audio.pause();tryDirect()}
      },7000);
      audio.play().catch(err=>{
        if(!active()||err.name==='AbortError'||audio.error)return;
        if(err.name==='NotAllowedError'){
          clearTimeout(audio.streamTimer);
          note.textContent='請按 ▶ 開始播放';
        }else tryDirect();
      });
    }
    let timer, reason='';
    function arm(ms){
      clearTimeout(timer);
      timer=setTimeout(()=>{
        controller.abort();
        if(current()&&audio.report)audio.report.server='載入逾時';
        useSources(new Set(),'載入逾時');
      },ms);
    }
    arm(12000);
    try{
      const response=await fetch(apiBase+'/music/netease/song-url',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'omit',
        signal:controller.signal,body:JSON.stringify({songId:extractId(song.link,'netease'),cookie:neteaseCookieMemory,media:true,stream})
      });
      if(!current()||controller.signal.aborted)return;
      let src='';
      if(audio.report)audio.report.server='HTTP '+response.status;
      if(!response.ok||!/^audio\//i.test(response.headers.get('content-type')||'')){
        const info=await response.json().catch(()=>({}));
        if(!current()||controller.signal.aborted)return;
        if(response.status===502&&info.stage==='server-media'&&Array.isArray(info.directUrls)){
          audio.mediaDenied=info.denied===true;
          if(audio.report)audio.report.server=info.mediaResults?.join('、')||info.error?.match(/HTTP [0-9]+/)?.[0]||'無音源';
          const distinct=new Set();
          audio.previewLinks=new Set(Array.isArray(info.previewUrls)?info.previewUrls.slice(0,3):[]);
          for(const raw of [...info.directUrls.slice(0,5),...audio.previewLinks]){
            const candidate=safeAudioUrl(raw);
            if(!candidate||candidate===audio.initialDirect||candidate===audio.src)continue;
            const u=new URL(candidate);
            if(u.protocol==='https:'&&!u.port&&/^(?:[a-z0-9-]+\.)*music\.(?:126\.net|163\.com)$/.test(u.hostname))
              distinct.add(candidate);
          }
          useSources(distinct,(String(info.error).match(/HTTP \d{3}/)||[])[0]||'無法取得音訊');
          return;
        }
        if(stream&&response.ok&&/^[a-f0-9-]{36}$/.test(info.ticket||'')){
          audio.isPreview=info.preview===true;
          audio.route='帳號串流'+(['standard','higher','exhigh'].includes(info.quality)?' · '+info.quality:'');
          if(audio.report)audio.report.server='分段可用';
          src=apiBase+'/music/netease/stream?ticket='+info.ticket;
        }else if(response.status>=500){
          useSources(new Set(),'HTTP '+response.status);
          return;
        }else{
          reason=response.status===401?'網易雲登入已失效，請重新連接':
            String(info.error||('音樂服務回傳 HTTP '+response.status)).slice(0,80);
          throw Error();
        }
      }else{
        audio.dataset.retried='file';
        audio.isPreview=response.headers.get('X-Music-Preview')==='yes';
        const quality=response.headers.get('X-Music-Quality');
        audio.route='帳號音檔'+(['standard','higher','exhigh'].includes(quality)?' · '+quality:'');
        if(audio.report)audio.report.server='音檔 HTTP '+response.status;
        const reader=response.body?.getReader?.();
        let blob;
        if(reader){
          const parts=[];
          let bytes=0,shown=-1;
          const total=Number(response.headers.get('content-length'));
          while(true){
            const {done,value}=await reader.read();
            if(!current()||controller.signal.aborted){await reader.cancel();return}
            if(done)break;
            arm(12000);
            bytes+=value.byteLength;
            if(bytes>33554432){await reader.cancel();reason='音檔超過 32 MB';throw Error()}
            parts.push(value);
            const progress=total?Math.min(100,Math.floor(bytes*100/total)):Math.floor(bytes/1024);
            if(shown!==progress){
              note.textContent='正在載入音檔 · '+progress+(total?'%':' KB');
              shown=progress;
            }
          }
          blob=new Blob(parts,{type:response.headers.get('content-type')});
        }else blob=await response.blob();
        if(!blob.size){reason='音源內容為空';throw Error()}
        const start=await blob.slice(0,64).text();
        if(/^\s*[<{]/.test(start)){reason='音源回傳的內容不是音訊';throw Error()}
        if(!current()||controller.signal.aborted)return;
        activeBlob=URL.createObjectURL(blob);
        src=activeBlob;
      }
      if(!current()||controller.signal.aborted)return;
      clearTimeout(timer);
      pendingAudio=null;
      if(audio.dataset.retried==='stream'){
        audio.crossOrigin='anonymous';
        audio.streamTimer=setTimeout(()=>{
          if(current()&&audio.readyState<2&&audio.dataset.retried==='stream'){
            audio.pause();
            recoverAudio(audio,song,node);
          }
        },9000);
      }else{
        audio.removeAttribute?.('crossorigin');
        audio.streamTimer=setTimeout(()=>{
          if(current()&&audio.readyState<2){audio.pause();failed('音檔緩衝逾時')}
        },9000);
      }
      delete audio.dataset.failed;
      audio.src=src;
      audio.load();
      note.textContent='正在緩衝…';
      const activeSrc=audio.src;
      await audio.play().catch(e=>{
        if(!current()||activeSrc!==audio.src||audio.error||e.name==='AbortError')return;
        if(e.name==='NotAllowedError'){
          clearTimeout(audio.streamTimer);
          note.textContent='請按 ▶ 開始播放';
        }else recoverAudio(audio,song,node);
      });
    }catch(e){
      if(current()&&!controller.signal.aborted&&(!pendingAudio||pendingAudio===controller)){
        if(reason)failed(reason);
        else if(pendingAudio===controller){
          if(audio.report)audio.report.server='連線中斷';
          useSources(new Set(),'連線中斷');
        }else if(e.name!=='AbortError')failed('裝置無法讀取音檔');
      }
    }finally{clearTimeout(timer);if(pendingAudio===controller)pendingAudio=null}
  }
  function verifyShortTrack(audio,song,note){
    if(audio!==audioElement||audio.isLocal||song.provider!=='netease'||audio.paused||
        !Number.isFinite(audio.duration)||audio.duration<=0||audio.checkedClip||audio.restoreClip)return;
    const playedMs=Math.round(audio.duration*1000);
    const catalog=Number(song.durationMs)||0;
    if(catalog>0 && catalog<=playedMs+Math.max(2500,catalog*0.015))return;
    if(!catalog&&!audio.publicPlaying&&!audio.isPreview&&audio.duration>91)return;
    const id=String(extractId(song.link,'netease'));
    if(!/^\d{1,24}$/.test(id))return;
    audio.checkedClip=true;
    const oldSrc=audio.src, oldRoute=audio.route, oldPreview=audio.isPreview, oldPublic=audio.publicPlaying;
    const oldCors=audio.crossOrigin;
    const valid=()=>audio===audioElement&&audio.src===oldSrc&&!audio.paused&&!audio.ended;
    const restore=()=>{
      if(audio!==audioElement||!audio.restoreClip)return;
      audio.restoreClip=null;
      clearTimeout(audio.streamTimer);
      if(activeBlob&&audio.src===activeBlob&&oldSrc!==activeBlob)releaseBlob();
      audio.route=oldRoute;audio.isPreview=oldPreview;audio.publicPlaying=oldPublic;
      if(oldCors)audio.crossOrigin=oldCors;
      else audio.removeAttribute('crossorigin');
      audio.src=oldSrc;
      audio.load();
      audio.play().catch(()=>{if(audio===audioElement)note.textContent='請按 ▶ 繼續播放試聽'});
    };
    async function onDevice(form){
      // Only the browser can attach its own first-party session when permitted.
      // Never copy the app's stored credentials into this request.
      if(!form||typeof form.params!=='string'||typeof form.encSecKey!=='string')return '';
      const record=value=>{if(audio.report)audio.report.device=value};
      record('查詢中');
      const controller=new AbortController();
      const timeout=setTimeout(()=>controller.abort(),4500);
      try{
        const response=await fetch('https://music.163.com/weapi/song/enhance/player/url/v1',{
          method:'POST',mode:'cors',credentials:'include',cache:'no-store',redirect:'error',
          signal:controller.signal,body:new URLSearchParams({params:form.params,encSecKey:form.encSecKey})
        });
        if(!response.ok){record('HTTP '+response.status);return ''}
        let result;
        try{result=await response.json()}catch(error){
          if(error instanceof SyntaxError){record('回應格式錯誤');return ''}
          throw error;
        }
        const item=Array.isArray(result.data)?result.data.find(x=>String(x?.id)===id):result.data;
        if(Number(result.code)!==200||String(item?.id)!==id||Number(item?.code)!==200||!item?.url){
          record('無相符音源');return '';
        }
        if(item.freeTrialInfo){record('僅試聽');return ''}
        const url=new URL(item.url);
        if(url.protocol==='http:'&&!url.port)url.protocol='https:';
        if(url.protocol!=='https:'||url.username||url.password||url.port||!/(^|\.)music\.(126\.net|163\.com)$/.test(url.hostname)){
          record('無可用 HTTPS 音源');return '';
        }
        record('取得連結');
        return url.href;
      }catch(_){
        record(controller.signal.aborted?'連線逾時':'瀏覽器未能讀取回應');
        return '';
      }finally{clearTimeout(timeout)}
    }
    // A playable clip never fires the normal media error handler.
    // Probe the account transport independently while the clip keeps playing.
    async function accountSource(){
      if(audio.dataset.retried||!neteaseCookieMemory)return null;
      const controller=new AbortController();
      audio.clipController=controller;
      const timer=setTimeout(()=>controller.abort(),12000);
      try{
        const res=await fetch(apiBase+'/music/netease/song-url',{
          method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'omit',
          signal:controller.signal,body:JSON.stringify({songId:id,cookie:neteaseCookieMemory,media:true,stream:true})
        });
        if(audio.report)audio.report.server='HTTP '+res.status;
        if(!valid()){await res.body?.cancel();return null}
        if(res.ok&&/^audio\//i.test(res.headers.get('content-type')||'')){
          if(audio.report)audio.report.server='音檔 HTTP '+res.status;
          if(res.headers.get('X-Music-Preview')==='yes'){await res.body?.cancel();return null}
          const blob=await res.blob();
          if(valid()&&blob.size&&blob.size<=33554432)return {blob,route:'帳號音檔'};
          return null;
        }
        const info=await res.json();
        if(res.ok&&!info.preview&&/^[a-f0-9-]{36}$/.test(info.ticket||'')){
          if(audio.report)audio.report.server='分段可用';
          return {src:apiBase+'/music/netease/stream?ticket='+info.ticket,route:'帳號串流',ticket:true};
        }
        if(res.status===502&&info.stage==='server-media'&&Array.isArray(info.directUrls)){
          audio.mediaDenied=info.denied===true;
          if(audio.report&&info.mediaResults?.length)audio.report.server=info.mediaResults.join('、');
          return {urls:info.directUrls.slice(0,5).filter(u=>!info.previewUrls?.includes(u))};
        }
      }catch(_){if(audio.report)audio.report.server=controller.signal.aborted?'逾時':'連線失敗'}
      finally{clearTimeout(timer);audio.clipController=null}
      return null;
    }
    async function findLonger(){
      const options=neteaseRequest('track-options',{songId:id,playedMs}).catch(()=>null);
      let data=catalog?null:await options;
      if(!valid())return;
      const duration=data?.songId===id&&Number.isFinite(data.durationMs)?data.durationMs:catalog;
      if(!duration||duration<=playedMs+Math.max(2500,duration*0.015))return;
      song.durationMs=duration;
      if(audio.report)audio.report.catalog=duration;
      const fmt=n=>Math.floor(n/60)+':'+String(n%60).padStart(2,'0');
      audio.clipSummary=oldRoute+' · 試聽 '+fmt(Math.round(playedMs/1000))+' ／ 原曲 '+fmt(Math.round(duration/1000));
      note.textContent=audio.clipSummary+' · 正在確認帳號音源…';
      const expected=duration/1000;
      const account=await accountSource();
      if(!valid())return;
      // Do not probe the same failed signed URL again after a public clip starts.
      const seen=new Set([oldSrc,audio.initialDirect,...(audio.triedDirect||[])]);
      async function* sources(){
        if(account?.route)yield account;
        // Keep the public excerpt playing while validating the original
        // account file. Only switch after the existing duration check passes.
        if(valid()&&oldPublic&&audio.mediaDenied){
          const blob=await phoneFile(audio);
          if(!valid())return;
          if(blob)yield {blob,route:'手機音檔'};
        }
        data=await options;
        if(!valid())return;
        if(data?.songId!==id)data=null;
        if(audio.report)audio.report.options=data?.results?.join('、')||'—';
        const urls=[...(data?.urls||[]),...(account?.urls||[])];
        for(const raw of urls){
          const src=safeAudioUrl(raw);
          if(!src||seen.has(src))continue;
          const u=new URL(src);
          if(u.protocol!=='https:'||u.port||u.username||u.password||!/(^|\.)music\.(126\.net|163\.com)$/.test(u.hostname))continue;
          seen.add(src);
          yield {src,route:'帳號直連'};
        }
        if(valid()&&data?.deviceForm){
          const src=await onDevice(data.deviceForm);
          if(src&&!seen.has(src))yield {src,route:'本機取址'};
        }
      }
      for await(const candidate of sources()){
        if(!valid())return;
        const src=candidate.blob?URL.createObjectURL(candidate.blob):candidate.src;
        const probe=audio.ownerDocument.createElement('audio');
        const matches=await new Promise(resolve=>{
          const finish=ok=>{
            if(audio.report)audio.report.probe=ok?'曲長相符':probe.error?'媒體錯誤 '+probe.error.code:Number.isFinite(probe.duration)?'長度 '+Math.round(probe.duration)+' 秒':'逾時';
            if(audio.report&&candidate.route==="本機取址")audio.report.device=audio.report.probe;
            if(audio.report&&candidate.route==="手機音檔")audio.report.phoneFile=audio.report.probe;
            clearTimeout(timeout);
            probe.onloadedmetadata=probe.onerror=null;
            probe.removeAttribute('src');probe.load();
            resolve(ok);
          };
          const timeout=setTimeout(()=>finish(false),4000);
          probe.preload='metadata';
          // The Worker checks Origin on both metadata and playback requests.
          // Direct CDN URLs and local files do not require CORS.
          if(candidate.ticket)probe.crossOrigin='anonymous';
          probe.onerror=()=>finish(false);
          probe.onloadedmetadata=()=>finish(Number.isFinite(probe.duration)&&probe.duration*1000>playedMs+1000&&
            Math.abs(probe.duration-expected)<=Math.max(2,expected*0.015));
          probe.src=src;
          probe.load();
        });
        if(!valid()||!matches){
          if(candidate.blob)URL.revokeObjectURL(src);
          if(!valid())return;
          continue;
        }
        if(candidate.blob)activeBlob=src;
        audio.clipPosition=audio.currentTime;
        audio.restoreClip=restore;
        audio.clipSummary='';
        audio.publicPlaying=false;audio.isPreview=false;audio.route=candidate.route;
        if(candidate.ticket)audio.crossOrigin='anonymous';
        else audio.removeAttribute('crossorigin');
        audio.src=src;
        audio.load();
        note.textContent='已找到相符曲長，正在切換…';
        audio.streamTimer=setTimeout(restore,6500);
        audio.play().catch(error=>{
          if(!audio.restoreClip||audio!==audioElement)return;
          if(error.name==='NotAllowedError'){
            clearTimeout(audio.streamTimer);
            note.textContent='請按 ▶ 播放帳號音源';
          }else if(error.name!=='AbortError')restore();
        });
        return;
      }
      if(valid()){
        audio.clipSummary+=audio.mediaDenied?' · 後端取音被拒（403）':' · 暫未取得完整音源';
        note.textContent=audio.clipSummary;
        offerOriginal(audio,song);
      }
    }
    findLonger().catch(()=>{
      if(audio.report)audio.report.probe='查詢失敗';
      if(valid()&&audio.clipSummary)note.textContent=audio.clipSummary+' · 帳號音源查詢失敗';
    }).finally(()=>{
      if(audio===audioElement&&audio.src===oldSrc&&audio.paused&&!audio.ended)audio.checkedClip=false;
    }); // Keep the playing clip if this optional check fails.
  }

  function buildPlayerCard(song,kind,audioSrc,preview=false,sourceInfo,prepared){
    const node=document.createElement('section');node.className='music-player-card';
    const head=document.createElement('div');head.className='music-player-head';
    head.innerHTML=coverHtml(song,40)+'<div class="music-song-info"><div class="music-song-title">'+esc(song.title)+'</div><div class="music-song-artist">'+esc(song.artist||PROVIDERS[song.provider]||'未知歌手')+'</div></div><button type="button" data-music-action="open-original" data-song-id="'+esc(song.id)+'" aria-label="開啟原平台">↗</button>';
    const media=document.createElement('div');media.className='music-player-media';
    if(kind==='audio'){
      const audio=prepared||document.createElement('audio');
      audio.controls=true;audio.preload='auto';audio.playsInline=true;audio.setAttribute('aria-label','播放 '+song.title);
      if(audioSrc)audio.src=audioSrc;
      if(song.provider==='netease'){
        audio.report=beginComparison(song,sourceInfo);
        const compare=document.createElement('button');
        compare.type='button';compare.className='np-check';compare.textContent='對照';
        compare.onclick=openComparison;
        head.insertBefore(compare,head.lastElementChild);
      }
      audio.initialDirect=audioSrc?audio.src:'';
      audio.isPreview=preview;
      audio.isLocal=!!sourceInfo?.local;
      audio.route=audio.isLocal?(sourceInfo.temporary?'本機音檔（本次）':'本機音檔'):'帳號直連';
      if(audio.ownerDocument===document)media.appendChild(audio);
      audioElement=audio;addNowPlaying(node,head,media,audio,song);
      if(song.provider==='netease'&&!audio.isLocal&&audioSrc){
        if(!preview)audio.phoneFileUrl=audio.initialDirect;
        audio.streamTimer=setTimeout(()=>{
          if(audio===audioElement&&!audio.dataset.retried&&audio.readyState<2&&!pendingAudio){
            audio.pause();
            recoverAudio(audio,song,node);
          }
        },8000);
      }
      audio.addEventListener('durationchange',()=>{if(audio.readyState>=2)verifyShortTrack(audio,song,note)});
      audio.addEventListener('loadedmetadata',function(){
        if(audio!==audioElement)return;
        if(audio.clipPosition!=null){
          const pos=audio.clipPosition;
          delete audio.clipPosition;
          if(pos>0&&pos<audio.duration)try{audio.currentTime=pos}catch(_){}
        }else if(!audio.restoreClip&&state.currentSongId===song.id&&state.currentTime>0&&state.currentTime<audio.duration-1){try{audio.currentTime=state.currentTime}catch(_){}}
        updateMediaSession(song,audio);
      });
      audio.addEventListener('timeupdate',function(){
        if(audio!==audioElement)return;
        if(state.currentSongId!==song.id)return;
        state.currentTime=audio.currentTime||0;
        if(Date.now()-lastSavedTime>5000){lastSavedTime=Date.now();persist()}
        try{if(navigator.mediaSession&&audio.duration)navigator.mediaSession.setPositionState({duration:audio.duration,playbackRate:audio.playbackRate,position:audio.currentTime})}catch(_){}
      });
      audio.addEventListener('playing',function(){
        if(audio!==audioElement)return;
        clearTimeout(audio.streamTimer);
        delete audio.dataset.failed;
        audio.refreshControls();
        if(song.provider==='netease'){
          const seconds=Math.round(audio.duration);
          if(audio.report){
            audio.report.played=seconds;audio.report.route=audio.route;
            const event=audio.route+'可播';
            if(audio.report.events.at(-1)!==event)audio.report.events.push(event);
          }
          const duration=Number.isFinite(seconds)&&seconds>0?' · '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):'';
          const shortPublic=Number.isFinite(seconds)&&seconds>0&&seconds<=91;
          const catalog=Number(song.durationMs)||0;
          const shorter=catalog&&Number.isFinite(seconds)&&seconds>0&&catalog>seconds*1000+Math.max(2500,catalog*.015);
          const label=audio.isPreview||(!audio.isLocal&&shorter)?' · 試聽':audio.publicPlaying&&!catalog?' · 可能僅供試聽':'';
          const summary=audio.route+label+duration;
          note.textContent=audio.clipSummary||summary+' · 點進度條查看歌詞';
          if(!audio.isLocal&&(audio.isPreview||audio.publicPlaying||shortPublic)){
            const currentSrc=audio.src;
            checkPlaybackAccount().then(status=>{
              if(audio!==audioElement||audio.src!==currentSrc||audio.error)return;
              audio.accountLabel=status;
              if(audio.report)audio.report.account=status;
              if(audio.clipSummary)note.textContent=audio.clipSummary+' · '+status;
              else if(note.textContent.startsWith(summary))
                note.textContent=summary+' · '+status;
            });
          }
        }
        audio.restoreClip=null;
        verifyShortTrack(audio,song,note);
        playerIsPlaying=true;updateIsland();updateSongRowButtons();
        try{if(navigator.mediaSession)navigator.mediaSession.playbackState='playing'}catch(_){}
      });
      audio.addEventListener('pause',function(){
        if(audio!==audioElement)return;
        playerIsPlaying=false;persist();updateIsland();updateSongRowButtons();
        try{if(navigator.mediaSession)navigator.mediaSession.playbackState='paused'}catch(_){}
      });
      audio.addEventListener('ended',function(){
        if(audio!==audioElement)return;
        playerIsPlaying=false;state.currentTime=0;persist();updateSongRowButtons();
        if(state.repeat==='one'){audio.currentTime=0;audio.play().catch(function(){})}
        else{try{if(navigator.mediaSession)navigator.mediaSession.playbackState='paused'}catch(_){}updateIsland()}
      });
      audio.addEventListener('error',function(){
        if(audio!==audioElement)return;
        playerIsPlaying=false;updateIsland();updateSongRowButtons();
        audio.report?.events.push(audio.route+'錯誤 '+(audio.error?.code||'?'));
        if(audio.isLocal){note.textContent='本機音檔無法播放，請更換音檔或解除綁定';return}
        if(audio.restoreClip){audio.restoreClip();return}
        if(!pendingAudio)recoverAudio(audio,song,node);
      });
    }else{
      const iframe=document.createElement('iframe');
      iframe.src=song.embedUrl;iframe.title=song.title+' - '+(song.artist||'音樂播放器');
      iframe.allow='autoplay; encrypted-media; picture-in-picture; fullscreen';
      iframe.referrerPolicy='strict-origin-when-cross-origin';iframe.allowFullscreen=true;
      media.appendChild(iframe);
    }
    const controls=document.createElement('div');controls.className='music-player-controls';
    controls.innerHTML='<button type="button" data-music-action="previous" aria-label="上一首">Ⅱ◀</button><button type="button" data-music-action="shuffle" aria-label="隨機播放">⤨</button><button type="button" data-music-action="repeat" aria-label="循環播放">↻</button><button type="button" data-music-action="next" aria-label="下一首">▶Ⅱ</button><button type="button" data-music-action="stop-player" aria-label="停止播放">×</button>';
    node.appendChild(head);node.appendChild(media);node.appendChild(controls);
    const note=document.createElement('div');note.className='music-player-note';
    note.textContent=song.provider==='netease'?'點進度條查看歌詞':kind==='audio'?'官方提供的免費試聽片段；完整歌曲可能需要原平台授權或訂閱':'使用原平台官方嵌入播放器；播放與帳號限制依平台規則而定';
    node.appendChild(note);
    if(song.provider==='netease')localControls(node,song,sourceInfo?.local);
    return node;
  }
  function updateMediaSession(song,audio){
    if(!('mediaSession' in navigator)||typeof MediaMetadata==='undefined')return;
    try{
      navigator.mediaSession.metadata=new MediaMetadata({
        title:song.title,artist:song.artist||'',album:song.albumName||'',
        artwork:song.artworkUrl?[{src:song.artworkUrl,sizes:'512x512',type:'image/jpeg'}]:[]
      });
      const actions={
        play:function(){audio.play().catch(function(){})},
        pause:function(){audio.pause()},
        seekbackward:function(){audio.currentTime=Math.max(0,audio.currentTime-10)},
        seekforward:function(){audio.currentTime=Math.min(audio.duration||Infinity,audio.currentTime+10)},
        seekto:function(details){if(Number.isFinite(details.seekTime))audio.currentTime=details.seekTime},
        previoustrack:function(){playAdjacent(-1)},
        nexttrack:function(){playAdjacent(1)}
      };
      Object.keys(actions).forEach(function(name){try{navigator.mediaSession.setActionHandler(name,actions[name])}catch(_){}});
      try{navigator.mediaSession.playbackState=audio.paused?'paused':'playing'}catch(_){}
    }catch(_){}
  }
  function clearMediaSession(){
    if(!('mediaSession' in navigator))return;
    try{navigator.mediaSession.metadata=null;navigator.mediaSession.playbackState='none'}catch(_){}
    ['play','pause','seekbackward','seekforward','seekto','previoustrack','nexttrack'].forEach(function(name){try{navigator.mediaSession.setActionHandler(name,null)}catch(_){}});
  }
  function attachPlayer(){
    ensureGlobalHost();
    if(!playerNode||!playerSlot)return;
    playerSlot.innerHTML='';
    playerSlot.appendChild(playerNode);
    playerSlot.classList.add('visible');
    updateIsland();
  }
  function detach(){
    ensureGlobalHost();
    if(playerNode&&globalStage){
      if(playerNode.classList.contains('np-open'))playerNode.querySelector('.np-expand').click();
      globalStage.appendChild(playerNode);
      globalHost.classList.add('visible');
      updateIsland();
    }else if(globalHost)globalHost.classList.remove('visible');
  }
  function stopPlayer(){
    cancelLoad();releaseBlob();
    disposeAudio(audioElement);
    if(playerNode)playerNode.remove();
    playerNode=null;audioElement=null;playerSongId='';playerIsPlaying=false;
    state.currentSongId='';state.currentTime=0;clearMediaSession();persist();
    if(playerSlot){playerSlot.classList.remove('visible');playerSlot.innerHTML=''}
    if(globalHost){globalHost.classList.remove('visible');if(globalStage)globalStage.innerHTML=''}
  }
  async function playSong(songId,selection=null){
    const song=findSong(songId);if(!song)return;
    if(!selection&&lookup?.id===song.id)return;
    if(!selection&&pendingAudio&&playerSongId===song.id&&!pendingAudio.signal.aborted){
      toast('音源載入中，無需重複點擊');return;
    }
    cancelLoad();
    const version=playVersion;
    if(!selection&&playerNode&&playerSongId===song.id&&!audioElement?.error&&!audioElement?.dataset?.failed){
      if(audioElement&&!audioElement.paused){audioElement.pause();return}
      if(audioElement&&audioElement.paused){
        try{
          const retry=audioElement.play();
          if(retry&&typeof retry.catch==='function')retry.catch(function(){toast('請按播放器內的播放鍵再試一次',5000)});
        }catch(_){toast('請按播放器內的播放鍵再試一次',5000)}
      }
      return;
    }
    const request=song.provider==='netease'&&!selection?startLookup(song):null;
    let kind='',audioSrc='',preview=false,sourceInfo;
    const localKey=song.provider==='netease'?fileKey(song):'';
    const local=selection?.blob||(localKey?await localTrack(localKey).catch(()=>null):null);
    if(version!==playVersion)return;
    if(local instanceof Blob&&local.size){
      kind='audio';
      sourceInfo={local:true,temporary:!!selection?.temporary};
    }else if(song.provider==='netease'){
      const cookie=await getNeteaseCookie();
      if(version!==playVersion)return;
      if(!cookie){finishLookup(request);toast('請先連接你的網易雲音樂帳號',3500);return}
      const neteaseId=extractId(song.link,'netease');
      if(!/^\d{1,24}$/.test(neteaseId)){
        finishLookup(request);toast('找不到這首歌的網易雲編號',3500);return;
      }
      try{
        if(request)request.deadline=setTimeout(()=>request.controller.abort(),8500);
        const result=await neteaseRequest('song-url',{songId:neteaseId},cookie,request?.controller.signal);
        if(version!==playVersion)return;
        sourceInfo=result;
        preview=result.preview===true;
        audioSrc=safeAudioUrl(result.url);
        if(!audioSrc||!/^https:\/\/(?:[a-z0-9-]+\.)*music\.(126\.net|163\.com)\//i.test(audioSrc))throw new Error('無可用直連音源');
        kind='audio';
      }catch(error){
        if(version!==playVersion)return;
        if(error.status>=400&&error.status<500){
          finishLookup(request);toast(error.message,5000);return;
        }
        // The credentialed stream can succeed even when direct URL resolution
        // fails. Keep the same recording and the original tapped element.
        audioSrc='';preview=false;sourceInfo={miss:true};kind='audio';
      }
    }else if(song.previewUrl){
      kind='audio';audioSrc=song.previewUrl;
    }else if(song.embedUrl){
      kind='embed';
    }else{
      stopPlayer();
      state.currentSongId=song.id;persist();
      const opened=window.open(song.link,'_blank','noopener,noreferrer');
      if(!opened)toast('請允許開啟原平台頁面');
      return;
    }
    finishLookup(request,true);
    releaseBlob();
    if(sourceInfo?.local){activeBlob=URL.createObjectURL(local);audioSrc=activeBlob}
    const resumeTime=!selection&&state.currentSongId===song.id?state.currentTime:0;
    disposeAudio(audioElement);
    if(playerNode)playerNode.remove();
    audioElement=null;playerIsPlaying=false;
    state.currentSongId=song.id;state.currentTime=resumeTime;
    state.recent=[song.id].concat(state.recent.filter(function(id){return id!==song.id})).slice(0,50);
    persist();
    playerNode=buildPlayerCard(song,kind,audioSrc,preview,sourceInfo,request?.audio);playerSongId=song.id;
    const inMusicApp=!!(appWindow&&appWindow.classList.contains('visible')&&appWindow.classList.contains('music-window'));
    if(inMusicApp)attachPlayer();else detach();
    if(sourceInfo?.miss){
      recoverAudio(audioElement,song,playerNode);
    }else if(kind==='audio'){
      try{
        audioElement.load();
        const started=audioElement;
        const initial=started.src;
        const playPromise=started.play();
        if(playPromise&&typeof playPromise.catch==='function')playPromise.catch(function(error){
          if(started!==audioElement||started.src!==initial||started.error||error.name==='AbortError')return;
          if(error.name==='NotAllowedError'){
            clearTimeout(started.streamTimer);
            playerNode.querySelector('.music-player-note').textContent='請按 ▶ 開始播放';
          }else if(song.provider==='netease'&&!started.isLocal){
            if(!pendingAudio)recoverAudio(started,song,playerNode);
            return;
          }
          playerIsPlaying=false;updateSongRowButtons();updateIsland();
          const message=error&&error.name==='NotAllowedError'?'音源已取得，但 Safari 需要你再按一次歌曲旁或播放器內的播放鍵':'音源已取得，但瀏覽器未能開始播放，請按播放器內的播放鍵';
          toast(message,5000);
        });
      }catch(error){
        playerIsPlaying=false;
        toast('音源已取得，請按播放器內的播放鍵',5000);
      }
    }else{
      toast('已開啟官方播放器；如未自動播放，請點擊播放器內的播放鍵');
    }
    if(inMusicApp)renderMain();
    updateIsland();updateSongRowButtons();
  }

  function playAdjacent(direction){
    if(!state.songs.length)return;
    let songs=state.songs.slice().sort(function(a,b){return b.createdAt-a.createdAt});
    const current=songs.findIndex(function(song){return song.id===state.currentSongId});
    if(state.shuffle&&songs.length>1){
      const options=songs.filter(function(song){return song.id!==state.currentSongId});
      playSong(options[Math.floor(Math.random()*options.length)].id);return;
    }
    let next=current+direction;
    if(next<0||next>=songs.length){
      if(state.repeat==='all')next=(next+songs.length)%songs.length;
      else return;
    }
    if(songs[next])playSong(songs[next].id);
  }
  async function onClick(event){
    const button=event.target.closest('[data-music-action]');if(!button||!appWindow.contains(button))return;
    const action=button.dataset.musicAction,id=button.dataset.songId||'';
    if(action==='tab'){activeTab=button.dataset.tab||'home';pickerSongId='';renderMain();renderTabs();return}
    if(action==='play'){playSong(id);return}
    if(action==='netease-sync'){await syncNeteasePlaylists();return}
    if(action==='netease-logout'){await clearNeteaseSession();return}
    if(action==='open-netease-playlist'){await openNeteasePlaylist(button.dataset.playlistId||'');return}
    if(action==='play-netease-search'){const item=neteaseSearchResults.find(function(song){return String(song.id)===String(id)});if(item){const song=neteaseSongToLocal(item);persist();await playSong(song.id)}return}
    if(action==='add-netease-search'){addNeteaseSearchSong(id);return}
    if(action==='favorite'){toggleFavorite(id);return}
    if(action==='pick-playlist'){pickerSongId=id;renderMain();return}
    if(action==='choose-playlist'){addSongToPlaylist(pickerSongId,button.dataset.playlistId);return}
    if(action==='close-picker'){pickerSongId='';renderMain();return}
    if(action==='save-draft'){addDraft();return}
    if(action==='cancel-draft'){draftSong=null;renderMain();return}
    if(action==='open-playlist'){activePlaylistId=button.dataset.playlistId||'';activeTab='playlist';renderMain();renderTabs();return}
    if(action==='remove-from-playlist'){
      const p=getPlaylist(activePlaylistId);if(p)p.songIds=p.songIds.filter(function(songId){return songId!==id});
      if(activePlaylistId==='favorites'){const song=findSong(id);if(song)song.favorite=false}
      persist();renderMain();return;
    }
    if(action==='delete-song'){deleteSong(id);return}
    if(action==='open-original'){
      const song=findSong(id);if(song)window.open(song.link,'_blank','noopener,noreferrer');return;
    }
    if(action==='stop-player'){stopPlayer();return}
    if(action==='next'){playAdjacent(1);return}
    if(action==='previous'){playAdjacent(-1);return}
    if(action==='shuffle'){state.shuffle=!state.shuffle;persist();toast(state.shuffle?'已開啟隨機播放':'已關閉隨機播放');return}
    if(action==='repeat'){state.repeat=state.repeat==='off'?'all':state.repeat==='all'?'one':'off';persist();toast('循環模式：'+({off:'關閉',all:'全部循環',one:'單曲循環'}[state.repeat]));return}
  }
  async function onSubmit(event){
    const form=event.target.closest('[data-music-form]');if(!form||!appWindow.contains(form))return;
    event.preventDefault();
    if(form.dataset.musicForm==='recognize'){
      const input=form.querySelector('input'),url=input&&input.value.trim();if(!url)return;
      const button=form.querySelector('button');if(button){button.disabled=true;button.textContent='辨識中…'}
      identifyLink(url).then(function(song){
        if(!appWindow||!appWindow.isConnected)return;
        showDraft(song);
      }).catch(function(error){toast(error.message||'無法辨識這個連結')}).finally(function(){if(button&&button.isConnected){button.disabled=false;button.textContent='辨識歌曲'}});
      return;
    }
    if(form.dataset.musicForm==='create-playlist'){
      createPlaylist(form.querySelector('input')?.value||'');return;
    }
    if(form.dataset.musicForm==='netease-login'){
      const input=form.querySelector('input'),cookie=input&&input.value.trim();
      if(!cookie)return;
      const button=form.querySelector('button');
      if(button){button.disabled=true;button.textContent='正在驗證…'}
      try{
        const result=await neteaseRequest('status',{},cookie);
        const account=result.account;
        if(!account||!account.userId)throw new Error('無法讀取網易雲帳號資料');
        const previousUserId=state.neteaseAccount&&String(state.neteaseAccount.userId||'');
        if(previousUserId&&previousUserId!==String(account.userId)){
          if(findSong(playerSongId)?.provider==='netease')stopPlayer();
          state.neteasePlaylists=[];
        }
        accountCheck=null;recentPlays=[];
        const saved=await saveNeteaseSession(cookie,account);
        state.neteaseAccount={userId:String(account.userId),nickname:String(account.nickname||'網易雲使用者'),avatarUrl:safeUrl(account.avatarUrl||''),vipType:Number(account.vipType)||0};
        persist();neteaseSearchResults=[];
        if(input)input.value='';
        renderMain();
        toast(saved?'網易雲帳號連接成功，Cookie 已在本機加密保存':'帳號已連接；此瀏覽器無法安全保存憑證，關閉頁面後需重新連接');
      }catch(error){toast(error.message||'網易雲帳號驗證失敗')}
      finally{if(button&&button.isConnected){button.disabled=false;button.textContent='連接帳號'}}
      return;
    }
    if(form.dataset.musicForm==='netease-search'){
      const input=form.querySelector('input'),keywords=input&&input.value.trim();
      if(!keywords)return;
      neteaseSearchBusy=true;renderMain();
      try{
        const result=await neteaseRequest('search',{keywords:keywords,limit:20,offset:0});
        neteaseSearchResults=Array.isArray(result.songs)?result.songs:[];
        renderMain();
        if(!neteaseSearchResults.length)toast('沒有找到符合的歌曲');
      }catch(error){toast(error.message||'網易雲搜尋失敗')}
      finally{neteaseSearchBusy=false;renderMain()}
      return;
    }
  }
  async function renderApp(target,options){
    ensureNeteaseFrame();
    appWindow=target;
    apiBase=String(options&&options.apiBase||apiBase||'').replace(/\/+$/,'');
    appWindow.classList.add('music-window');
    const targetRef=target;
    if(!loaded){
      appWindow.innerHTML='<div class="app-status-spacer"></div><div class="music-app-root" style="display:grid;place-items:center;color:#9297a0;font-size:13px">正在載入音樂資料庫⋯</div><div class="app-homebar"></div>';
      await loadState();
    }
    await loadNeteaseSession();
    if(!appWindow||appWindow!==targetRef||!targetRef.isConnected||!targetRef.classList.contains('music-window'))return;
    if(playerNode&&playerNode.parentElement===appWindow)detach();
    renderUI();
  }
  function init(){
    ensureGlobalHost();
    document.addEventListener('visibilitychange',function(){if(document.hidden)persist()});
    window.addEventListener('pagehide',persist);
  }
  init();
  window.MusicApp={render:renderApp,detach:detach,stop:stopPlayer};
})();
