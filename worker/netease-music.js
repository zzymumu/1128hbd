const NETEASE_BASE = "https://music.163.com";
const NETEASE_REFERER = "https://music.163.com/";
const NETEASE_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0";
const NETEASE_PRESET_KEY = "0CoJUm6Qyw8W8jud";
const NETEASE_IV = new TextEncoder().encode("0102030405060708");
const NETEASE_BASE62 = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const NETEASE_PUBLIC_KEY = "-----BEGIN PUBLIC KEY-----\nMIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB\n-----END PUBLIC KEY-----";

function neteaseReadDer(bytes, offset) {
  const tag = bytes[offset];
  let length = bytes[offset + 1];
  let cursor = offset + 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    length = 0;
    for (let index = 0; index < count; index += 1) {
      length = (length << 8) | bytes[cursor++];
    }
  }
  return { tag, start: cursor, end: cursor + length, next: cursor + length };
}

function neteaseBytesToHex(bytes) {
  return Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
}

function neteaseHexToBytes(hex) {
  const value = String(hex || "").replace(/^0x/i, "");
  const even = value.length % 2 ? "0" + value : value;
  const output = new Uint8Array(even.length / 2);
  for (let index = 0; index < output.length; index += 1) {
    output[index] = parseInt(even.slice(index * 2, index * 2 + 2), 16);
  }
  return output;
}

function neteaseRsaParts() {
  const encoded = NETEASE_PUBLIC_KEY.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  const outer = neteaseReadDer(der, 0);
  const algorithm = neteaseReadDer(der, outer.start);
  const bitString = neteaseReadDer(der, algorithm.next);
  const rsaSequence = neteaseReadDer(der, bitString.start + 1);
  const modulus = neteaseReadDer(der, rsaSequence.start);
  const exponent = neteaseReadDer(der, modulus.next);
  let modulusBytes = der.slice(modulus.start, modulus.end);
  while (modulusBytes.length > 1 && modulusBytes[0] === 0) modulusBytes = modulusBytes.slice(1);
  const exponentBytes = der.slice(exponent.start, exponent.end);
  return {
    modulus: BigInt("0x" + neteaseBytesToHex(modulusBytes)),
    exponent: BigInt("0x" + neteaseBytesToHex(exponentBytes)),
    byteLength: modulusBytes.length
  };
}

function neteaseModPow(base, exponent, modulus) {
  let result = 1n;
  let factor = base % modulus;
  let power = exponent;
  while (power > 0n) {
    if (power & 1n) result = (result * factor) % modulus;
    factor = (factor * factor) % modulus;
    power >>= 1n;
  }
  return result;
}

function neteaseRsaEncrypt(text) {
  const parts = neteaseRsaParts();
  const message = new TextEncoder().encode(String(text));
  if (message.length > parts.byteLength) throw new Error("登入加密初始化失敗");
  const raw = message.length ? BigInt("0x" + neteaseBytesToHex(message)) : 0n;
  const encrypted = neteaseModPow(raw, parts.exponent, parts.modulus);
  return encrypted.toString(16).padStart(parts.byteLength * 2, "0");
}

function neteaseBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return btoa(binary);
}

async function neteaseAesCbcBase64(text, keyText) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(keyText),
    { name: "AES-CBC" },
    false,
    ["encrypt"]
  );
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-CBC", iv: NETEASE_IV },
    key,
    new TextEncoder().encode(String(text))
  );
  return neteaseBase64(new Uint8Array(encrypted));
}

async function neteaseWeapiEncrypt(data) {
  const secretBytes = crypto.getRandomValues(new Uint8Array(16));
  let secretKey = "";
  for (const value of secretBytes) secretKey += NETEASE_BASE62[value % NETEASE_BASE62.length];
  const first = await neteaseAesCbcBase64(JSON.stringify(data), NETEASE_PRESET_KEY);
  const params = await neteaseAesCbcBase64(first, secretKey);
  const encSecKey = neteaseRsaEncrypt(secretKey.split("").reverse().join(""));
  return { params, encSecKey };
}

function neteaseParseCookie(rawValue) {
  let raw = String(rawValue || "").replace(/\u0000/g, "").trim();
  if (!raw || raw.length > 16000) throw new Error("請貼上有效的網易雲 Cookie 或 Request Headers");

  // Accept either the Cookie header value alone, a copied "Cookie: ..." line,
  // or the full multi-line Request Headers block from browser DevTools.
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const cookieLine = lines.find(line => /^\s*cookie\s*:/i.test(line));
  if (cookieLine) {
    raw = cookieLine.replace(/^\s*cookie\s*:\s*/i, "").trim();
  } else {
    raw = raw.replace(/^cookie\s*:\s*/i, "").trim();
  }

  raw = raw.replace(/^["']|["']$/g, "").replace(/[\r\n\u0000-\u001f\u007f]/g, "");
  if (!raw || raw.length > 8192) throw new Error("Cookie 內容無效或太長，請只貼 Cookie 那一行");

  // The user may copy only the MUSIC_U row's Value from DevTools.
  // Accept that bare value as well as a complete Cookie header.
  if (!raw.includes("=") && !raw.includes(";")) raw = "MUSIC_U=" + raw;

  const values = new Map();
  for (const part of raw.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim().replace(/^["']|["']$/g, "");
    if (!/^[A-Za-z0-9_]+$/.test(name) || !value || /[\r\n;]/.test(value)) continue;
    values.set(name, value);
  }
  if (!values.has("MUSIC_U")) {
    throw new Error("這份 Cookie 沒有 MUSIC_U。請確認複製的是已登入網易雲後，music.163.com 請求的 Request Headers → Cookie，而不是 Response Headers 或其他網站的 Cookie");
  }
  return {
    header: Array.from(values, ([name, value]) => name + "=" + value).join("; "),
    csrf: values.get("__csrf") || ""
  };
}

async function neteaseApiRequest(path, payload, cookie, signal) {
  const data = { ...payload, csrf_token: cookie.csrf };
  const encrypted = await neteaseWeapiEncrypt(data);
  const response = await fetch(NETEASE_BASE + "/weapi/" + path.replace(/^\/+/, ""), {
    method: "POST",
    signal,
    redirect: "follow",
    headers: {
      "Accept": "application/json, text/plain, */*",
      "Content-Type": "application/x-www-form-urlencoded",
      "Cookie": cookie.header,
      "Referer": NETEASE_REFERER,
      "User-Agent": NETEASE_USER_AGENT
    },
    body: new URLSearchParams(encrypted).toString()
  });
  const text = await response.text();
  let result;
  try {
    result = JSON.parse(text);
  } catch (_) {
    throw new Error("網易雲回傳了非預期的內容（HTTP " + response.status + "）");
  }
  if (!response.ok) throw new Error("網易雲連線失敗（HTTP " + response.status + "）");
  const code = Number(result && result.code);
  if (code !== 200) {
    const error = new Error(code === 301 ? "網易雲登入狀態已失效，請重新連接帳號" : "網易雲暫時無法完成這項請求（代碼 " + (code || "未知") + "）");
    error.upstreamCode = code;
    throw error;
  }
  return result;
}

function neteaseNormalizeSong(song) {
  if (!song || !song.id) return null;
  const artists = Array.isArray(song.ar) ? song.ar : Array.isArray(song.artists) ? song.artists : [];
  const album = song.al || song.album || {};
  return {
    id: String(song.id),
    title: String(song.name || song.title || "未命名歌曲").slice(0, 100),
    durationMs: Number(song.dt || song.duration) || 0,
    artist: artists.map(item => item && item.name).filter(Boolean).join(" / ").slice(0, 120),
    albumName: String(album.name || "").slice(0, 120),
    artworkUrl: String(album.picUrl || album.blurPicUrl || song.picUrl || "").slice(0, 1000)
  };
}

function neteaseNormalizePlaylist(playlist) {
  return {
    id: String(playlist.id),
    name: String(playlist.name || "未命名歌單").slice(0, 100),
    coverImgUrl: String(playlist.coverImgUrl || playlist.coverImgIdUrl || "").slice(0, 1000),
    trackCount: Math.max(0, Number(playlist.trackCount) || 0),
    playCount: Math.max(0, Number(playlist.playCount) || 0),
    creatorName: String(playlist.creator && playlist.creator.nickname || "").slice(0, 80),
    userId: String(playlist.userId || playlist.creator && playlist.creator.userId || "")
  };
}

function neteaseValidId(value) {
  const id = String(value || "").trim();
  return /^\d{1,24}$/.test(id) ? id : "";
}

async function neteasePlaylistSongs(playlistId, cookie) {
  const detail = await neteaseApiRequest("v6/playlist/detail", { id: playlistId, n: 1000, s: 8 }, cookie);
  const playlist = detail.playlist;
  if (!playlist) throw new Error("找不到這個網易雲歌單");
  const trackIds = Array.isArray(playlist.trackIds)
    ? playlist.trackIds.slice(0, 1000).map(item => String(item && item.id || "")).filter(id => /^\d+$/.test(id))
    : [];
  let tracks = Array.isArray(playlist.tracks) ? playlist.tracks.slice(0, 1000) : [];
  if (trackIds.length && tracks.length < trackIds.length) {
    const collected = [];
    for (let offset = 0; offset < trackIds.length; offset += 100) {
      const ids = trackIds.slice(offset, offset + 100);
      const query = { c: JSON.stringify(ids.map(id => ({ id: Number(id) }))) };
      const result = await neteaseApiRequest("v3/song/detail", query, cookie);
      if (Array.isArray(result.songs)) collected.push(...result.songs);
    }
    if (collected.length) tracks = collected;
  }
  return {
    playlist: neteaseNormalizePlaylist(playlist),
    songs: tracks.map(neteaseNormalizeSong).filter(Boolean)
  };
}

const MUSIC_MAX_BYTES = 32 * 1024 * 1024;

function authorizedStream(value, base) {
  const u = new URL(value, base);
  const host = u.hostname;
  if (!(host === "music.126.net" || host.endsWith(".music.126.net") ||
        host === "music.163.com" || host.endsWith(".music.163.com")) ||
      !["http:", "https:"].includes(u.protocol) || u.port || u.username || u.password)
    throw new Error("untrusted media");
  u.protocol = "https:";
  return u;
}

// A CDN can stream without Content-Length. Bound those responses as bytes arrive.
function boundedMedia(body) {
  const reader = body.getReader();
  let bytes = 0;
  return new ReadableStream({
    async pull(controller) {
      const {value, done} = await reader.read();
      if (done) return controller.close();
      bytes += value.byteLength;
      if (bytes > MUSIC_MAX_BYTES) {
        controller.error(new Error("media size limit"));
        await reader.cancel();
        return;
      }
      controller.enqueue(value);
    },
    cancel(reason) { return reader.cancel(reason); }
  });
}

function isPreview(item) {
  const trial = item?.freeTrialInfo;
  return !!trial && Number(trial.end) > Number(trial.start ?? 0);
}

async function loadAuthorizedMedia(item, origin, range = "", until = Date.now()+9000) {
  let url = authorizedStream(item.url);
  if (Number(item.size) > MUSIC_MAX_BYTES) return "音檔超過 32 MB";
  for (let hop = 0; hop <= 3; hop++) {
    // Resolve redirects one hop at a time. No user headers or cookies are sent.
    // Signed media is a separate resource from the account API. Request it
    // as issued, with no cookies, fabricated page referrer, or client headers.
    const headers = {Accept:"audio/*, application/octet-stream", "Accept-Encoding":"identity"};
    if (range) headers.Range = range;
    const remaining=until-Date.now();
    if(remaining<=0)return "音源連線逾時";
    const deadline = new AbortController();
    const timer = setTimeout(()=>deadline.abort(), Math.min(5000,remaining));
    let res;
    try {
      res = await fetch(url.href, {redirect:"manual", headers, signal:deadline.signal});
    } finally { clearTimeout(timer); }
    if ([301,302,303,307,308].includes(res.status)) {
      await res.body?.cancel();
      const next = res.headers.get("location");
      if (!next) return "音源轉址缺少目的地";
      url = authorizedStream(next, url);
      continue;
    }
    const size = res.headers.get("content-length");
    let type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    let error = "";
    const partial = res.status === 206 && !!range;
    const contentRange = res.headers.get("content-range") || "";
    const bounds = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(contentRange);
    if (partial && (!bounds || +bounds[3] > MUSIC_MAX_BYTES || +bounds[2] >= +bounds[3] || +bounds[1] > +bounds[2] ||
        (size && !res.headers.has("content-encoding") && +size !== +bounds[2]-Number(bounds[1])+1) ||
        (range==="bytes=0-1" && (bounds[1]!=="0" || bounds[2]!=="1"))))
      error = "音源分段資訊不完整";
    else if (!partial && res.status !== 200) error = "音源伺服器回傳 HTTP " + res.status;
    else if (!res.body || size === "0") error = "音源內容為空";
    else if (Number(size) > MUSIC_MAX_BYTES) error = "音檔超過 32 MB";
    else if (!type || ["application/octet-stream","binary/octet-stream","application/mp3","audio/mp3","audio/x-mp3","video/mp4"].includes(type)) {
      const format = String(item.type || url.pathname.split(".").pop()).toLowerCase();
      type = ({m4a:"audio/mp4",mp4:"audio/mp4",flac:"audio/flac",aac:"audio/aac",ogg:"audio/ogg"})[format] || (type==="video/mp4"?"audio/mp4":"audio/mpeg");
    } else if (!type.startsWith("audio/")) error = "音源回傳的內容不是音訊";
    if (error) { await res.body?.cancel(); return error; }
    return new Response(size && !res.headers.has("content-encoding") ? res.body : boundedMedia(res.body),{status:res.status, headers:{
      ...(partial ? {"Content-Range":contentRange,"Accept-Ranges":"bytes"} : {}),
      ...(size && !res.headers.has("content-encoding") ? {"Content-Length":size} : {}),
      "Content-Type":type, "Access-Control-Allow-Origin":origin,
      "Access-Control-Expose-Headers":"X-Music-Preview, X-Music-Quality, Content-Range, Accept-Ranges",
      "X-Music-Quality":streamQuality(item),
      "X-Music-Preview":isPreview(item)?"yes":"unknown",
      "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff"
    }});
  }
  return "音源轉址次數過多";
}

// Cache only the short-lived, account-authorized CDN reference, never the login
// cookie or audio. A missing edge entry falls back to the authenticated POST.
function ticketKey(url, token) {
  return new Request(url.origin + "/__internal_music_ref/" + token);
}
function streamQuality(item) {
  return ["standard","higher","exhigh"].includes(item.level) ? item.level : "";
}
async function issueTicket(url, item, origin) {
  const token = crypto.randomUUID();
  const ttl = Math.max(1, Math.min(900, Number(item.expi) || 600));
  const ref = {url:authorizedStream(item.url).href, type:String(item.type||""), level:streamQuality(item), size:Number(item.size)||0, expires:Date.now()+ttl*1000};
  await caches.default.put(ticketKey(url,token),new Response(JSON.stringify(ref),{headers:{"Cache-Control":"max-age="+ttl}}));
  return Response.json({ticket:token,quality:streamQuality(item),preview:isPreview(item)},{headers:{"Access-Control-Allow-Origin":origin,"Cache-Control":"no-store"}});
}
async function playRange(request,url,origin,reply) {
  const token = url.searchParams.get("ticket") || "";
  const range = request.headers.get("range") || "";
  if (!/^[a-f0-9-]{36}$/.test(token) || (range && !/^bytes=(?:\d{1,10}-\d{0,10}|-\d{1,10})$/.test(range)))
    return reply({error:"無效的播放請求"},416,origin);
  const cached = await caches.default.match(ticketKey(url,token));
  const ref = cached && await cached.json();
  if (!ref || ref.expires <= Date.now()) return reply({error:"播放連結已過期"},410,origin);
  const media = await loadAuthorizedMedia(ref,origin,range);
  return typeof media === "string" ? reply({error:media},502,origin) : media;
}
// A different quality is optional. Only accept an explicit success for the
// requested recording. Never replace a working original with a trial clip.
async function alternateQuality(id, cookie, level, timeout=3000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const result = await neteaseApiRequest("song/enhance/player/url/v1", {
      ids:JSON.stringify([id]), level, encodeType:"mp3"
    },cookie,controller.signal);
    const item = Array.isArray(result.data) ? result.data.find(row=>String(row?.id)===String(id)) : result.data;
    if (!item || String(item.id)!==String(id)) return {status:"無相符曲目"};
    if (Number(item.code)!==200 || !item.url) return {status:"無可用連結"};
    if (isPreview(item)) return {status:"僅試聽"};
    authorizedStream(item.url);
    return {item};
  } catch (error) {
    if (Number(error?.upstreamCode)===301) return {loginError:error};
    return {status:controller.signal.aborted?"取址逾時":"取址失敗"};
  } finally { clearTimeout(timer); }
}

// A URL or an HTTP success alone does not identify a playable recording.
function matchingSource(data,id){
  const item=Array.isArray(data)?data.find(row=>String(row?.id)===String(id)):data;
  if(!item?.url||String(item.id)!==String(id)||(item.code!=null&&Number(item.code)!==200))return null;
  try{authorizedStream(item.url);return item}catch(_){return null}
}

// Keep the server's standard sources in the same order as the initial
// phone lookup. Always resolve URLs here for this session and recording.
function standardSources(id) {
  const ids=JSON.stringify([id]);
  return [
    ["song/url/v1", {id,level:"standard",encodeType:"mp3"}],
    ["song/enhance/player/url/v1", {ids,level:"standard",encodeType:"mp3"}],
    ["song/enhance/player/url", {ids,br:128000}]
  ];
}

async function compatiblePlayback(id, cookie, origin, reply, ticketUrl) {
  const seen = new Map();
  const directUrls = new Set();
  const previews = new Set();
  const mediaResults=[];
  let fileCandidate=null;
  let denied=false;
  let reason = "";
  // Return the URLs we did obtain before the client gives up on the entire
  // recovery request. One stalled CDN must not consume five separate timeouts.
  const until=Date.now()+9000;
  let probeUntil=until;
  const controller=new AbortController();
  let timer=setTimeout(()=>controller.abort(),9000);
  function rememberFile(item,quality){
    // Retain the first eligible standard rendition, even if its range
    // request times out. Do not replace it with a later high quality URL.
    const standard=(streamQuality(item)||quality)==="standard";
    const first=!fileCandidate;
    if(first || (standard && !fileCandidate.standard)) fileCandidate={item,quality,standard};
    if(!first)return;
    probeUntil=until-3500;
    clearTimeout(timer);
    timer=setTimeout(()=>controller.abort(),Math.max(0,probeUntil-Date.now()));
  }
  function mediaStatus(error){
    return error.match(/HTTP [0-9]{3}/)?.[0] ||
      (error.includes("逾時")?"逾時":error.includes("32 MB")?"超過 32 MB":"未取得音訊");
  }
  const [primary,secondary,legacy]=standardSources(id);
  // A playable standard source needs no additional quality lookups.
  let alternatives;
  const sources=[primary,secondary,["exhigh",null],["higher",null],legacy];
  try {
    for (const [path, params] of sources) {
      if(controller.signal.aborted||Date.now()>=probeUntil)break;
      let quality = params===null ? path : "standard";
      let phase="取址";
      let item;
      try {
        if(params===null && !alternatives){
          const remaining=Math.max(1,Math.min(5500,probeUntil-Date.now()));
          alternatives=new Map(["exhigh","higher"].map(level=>
            [level,alternateQuality(id,cookie,level,remaining)]));
        }
        const choice = params===null ? await alternatives.get(path) : null;
        if (choice?.loginError) throw choice.loginError;
        if (choice?.status) { mediaResults.push(quality+" "+choice.status); continue; }
        const result = choice ? {data:choice.item} : await neteaseApiRequest(path, params, cookie,controller.signal);
        item = matchingSource(result.data,id);
        if (!item) continue;
        const actual = streamQuality(item);
        if (actual && actual!==quality) quality+="→"+actual;
        const href = authorizedStream(item.url).href;
        if (seen.has(href)) {
          if (choice) mediaResults.push(quality+" 與 "+seen.get(href)+" 同址");
          continue;
        }
        seen.set(href,quality);
        if (isPreview(item)) {
          previews.add(href);
          continue;
        }
        // The CDN status for a server fetch does not describe a browser fetch.
        // Only offer exact-track, account-issued URLs from this request.
        directUrls.add(href);
        phase=ticketUrl?"分段":"音檔";
        let media = await loadAuthorizedMedia(item,origin,ticketUrl?"bytes=0-1":"",probeUntil);
        if (ticketUrl && typeof media !== "string" && media.status === 206) {
          await media.body.cancel();
          try { return await issueTicket(ticketUrl,item,origin); }
          catch (_) { phase="音檔"; media=await loadAuthorizedMedia(item,origin,"",probeUntil); }
        }else if(ticketUrl&&typeof media==="string"&&
            (/HTTP (400|405|416)$/.test(media)||media==="音源分段資訊不完整")){
          // A source without byte ranges can still be a valid bounded audio file.
          phase="音檔";
          media=await loadAuthorizedMedia(item,origin,"",probeUntil);
        }
        if (typeof media !== "string") return media;
        if (phase==="分段" && (media==="音源伺服器回傳 HTTP 403" || media==="音源連線逾時")) {
          rememberFile(item,quality);
        }
        mediaResults.push(quality+" "+phase+" "+mediaStatus(media));
        if (media==="音源伺服器回傳 HTTP 403") denied=true;
        reason = media;
      } catch (error) {
        if (Number(error.upstreamCode) === 301) throw error;
        const timeout=controller.signal.aborted||Date.now()>=probeUntil||error.name==="AbortError";
        if(timeout && phase==="分段" && item)rememberFile(item,quality);
        mediaResults.push(quality+" "+phase+(timeout?"逾時":"失敗"));
        if (!reason) reason = "網易雲音源連線失敗";
      }
    }
    // At most one ordinary GET in the remaining budget, only if no stream
    // worked. Keep the original URL, host checks, byte cap and no-cookie policy.
    clearTimeout(timer);
    if (fileCandidate && Date.now()<until) {
      const {item,quality}=fileCandidate;
      try {
        const file=await loadAuthorizedMedia(item,origin,"",until);
        if (typeof file!=="string") return file;
        if (file==="音源伺服器回傳 HTTP 403") {
          denied=true;
          reason=file;
        }
        mediaResults.push(quality+" 音檔 "+mediaStatus(file));
      } catch (error) {
        mediaResults.push(quality+" 音檔"+(error.name==="AbortError"||Date.now()>=until?"逾時":"連線失敗"));
      }
    } else if (fileCandidate) {
      mediaResults.push(fileCandidate.quality+" 音檔未執行（逾時）");
    }
  } finally { clearTimeout(timer); }
  const failure = reply({error:reason || "網易雲未提供這個版本的可播放音源",
    denied, mediaResults, directUrls:[...directUrls], previewUrls:[...previews], stage:"server-media"},502,origin);
  failure.headers.set("Cache-Control","private, no-store");
  return failure;
}

// Use the actual media duration, including public excerpts of any length.
// Match the catalog recording before considering any other account rendition.
async function longerRenditions(id, cookie, origin, playedMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const detail = await neteaseApiRequest("v3/song/detail", {
      c:JSON.stringify([{id:Number(id)}])
    }, cookie, controller.signal);
    const track = detail.songs?.find(song => String(song.id) === id);
    const duration = Number(track?.dt || track?.duration);
    const urls = new Set();
    const results=[];
    let deviceForm;
    if (Number.isFinite(duration) && duration > playedMs + Math.max(2500,duration*0.015)) {
      // A track-only form for a same-device request. No Cookie or CSRF token.
      deviceForm = await neteaseWeapiEncrypt({
        ids:JSON.stringify([id]),level:"standard",encodeType:"mp3",csrf_token:""
      }).catch(()=>undefined);
      const choices = await Promise.allSettled(["higher","exhigh"].map(level =>
        neteaseApiRequest("song/enhance/player/url/v1",
          {ids:JSON.stringify([id]),level,encodeType:"mp3"}, cookie,controller.signal)));
      for (const [index,result] of choices.entries()) {
        const name=index===0?'higher':'exhigh';
        if (result.status !== "fulfilled") {
          results.push(name+" 查詢失敗");
          if (Number(result.reason?.upstreamCode) === 301) throw result.reason;
          continue;
        }
        const data=result.value.data;
        const item=Array.isArray(data)?data.find(row=>String(row?.id)===id):data;
        results.push(name+" "+(!item||String(item.id)!==id?"無相符資料":isPreview(item)?"試聽":!item.url||Number(item.code)!==200?"無可用連結":"有連結"));
        if (!item?.url || String(item.id)!==id || Number(item.code)!==200 || isPreview(item)) continue;
        try { urls.add(authorizedStream(item.url).href); } catch (_) {}
      }
    }
    return Response.json({ok:true, songId:id, durationMs:duration||0, deviceForm, results, urls:[...urls]},{
      headers:{"Access-Control-Allow-Origin":origin,"Cache-Control":"private, no-store"}
    });
  } finally { clearTimeout(timer); }
}

export async function handleNeteaseMusicRequest(request, env, url, origin, reply) {
  if (request.method === "GET" && url.pathname === "/music/netease/stream" && origin === "https://zzymumu.github.io") {
    try { return await playRange(request,url,origin,reply); }
    catch (_) { return reply({error:"串流連線失敗"},502,origin); }
  }
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405, origin);
  if (origin !== "https://zzymumu.github.io") return reply({ error: "Forbidden" }, 403, origin);

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 16000) return reply({ error: "音樂請求資料太長了" }, 413, origin);
    body = JSON.parse(raw);
  } catch (_) {
    return reply({ error: "音樂請求格式不正確" }, 400, origin);
  }

  let cookie;
  try {
    cookie = neteaseParseCookie(body && body.cookie);
  } catch (error) {
    return reply({ error: error.message || "請重新連接網易雲帳號" }, 401, origin);
  }

  try {
    const action = url.pathname.replace(/^\/music\/netease\/?/, "");
    if (action === "status") {
      const result = await neteaseApiRequest("w/nuser/account/get", {}, cookie);
      const account = result.account || {};
      const profile = result.profile || {};
      const userId = String(profile.userId || account.id || "");
      if (!userId) return reply({ error: "這份 Cookie 沒有登入中的網易雲帳號，請重新確認" }, 401, origin);
      return reply({
        ok: true,
        account: {
          userId,
          nickname: String(profile.nickname || "網易雲使用者").slice(0, 80),
          avatarUrl: String(profile.avatarUrl || "").slice(0, 1000),
          vipType: Number(profile.vipType) || 0
        }
      }, 200, origin);
    }

    if (action === "playlists") {
      const uid = neteaseValidId(body.userId);
      if (!uid) return reply({ error: "網易雲帳號識別資料不正確" }, 400, origin);
      const limit = Math.min(100, Math.max(1, Number(body.limit) || 100));
      const offset = Math.max(0, Math.min(10000, Number(body.offset) || 0));
      const result = await neteaseApiRequest("user/playlist", { uid, limit, offset, includeVideo: true }, cookie);
      const playlists = Array.isArray(result.playlist) ? result.playlist.map(neteaseNormalizePlaylist) : [];
      return reply({ ok: true, playlists, more: playlists.length === limit }, 200, origin);
    }

    if (action === "playlist") {
      const id = neteaseValidId(body.playlistId);
      if (!id) return reply({ error: "歌單編號不正確" }, 400, origin);
      const result = await neteasePlaylistSongs(id, cookie);
      return reply({ ok: true, playlist: result.playlist, songs: result.songs }, 200, origin);
    }

    if (action === "search") {
      const keywords = String(body.keywords || "").trim().slice(0, 100);
      if (!keywords) return reply({ error: "請先輸入歌名或歌手" }, 400, origin);
      const limit = Math.min(30, Math.max(1, Number(body.limit) || 20));
      const offset = Math.max(0, Math.min(500, Number(body.offset) || 0));
      const result = await neteaseApiRequest("search/get", { s: keywords, type: 1, limit, offset }, cookie);
      const songs = result.result && Array.isArray(result.result.songs) ? result.result.songs.map(neteaseNormalizeSong).filter(Boolean) : [];
      return reply({ ok: true, songs }, 200, origin);
    }

    if (action === "lyrics") {
      const id = neteaseValidId(body.songId);
      if (!id) return reply({error:"歌曲編號不正確"},400,origin);
      const data = await neteaseApiRequest("song/lyric", {id, lv:-1, kv:-1, tv:-1}, cookie);
      return reply({ok:true, lyric:String(data.lrc?.lyric || "").slice(0,64000), instrumental:!!data.nolyric},200,origin);
    }
    if (action === "track-options") {
      const id=neteaseValidId(body.songId);
      if(!id || !Number.isSafeInteger(Number(id)))return reply({error:"歌曲編號不正確"},400,origin);
      const playedMs = Number(body.playedMs ?? 30000); // older clients only sent 30s clips
      if (!Number.isSafeInteger(playedMs) || playedMs <= 0) return reply({error:"音檔長度不正確"},400,origin);
      return await longerRenditions(id,cookie,origin,playedMs);
    }
    if (action === "song-url") {
      const id = neteaseValidId(body.songId);
      if (!id) return reply({ error: "歌曲編號不正確" }, 400, origin);
      if (body.media === true) return await compatiblePlayback(id, cookie, origin, reply, body.stream === true ? url : null);
      const [primary,secondary,legacyStandard]=standardSources(id);
      let item = null;
      let playbackError = null;
      try {
        const modern = await neteaseApiRequest(...primary,cookie);
        item = matchingSource(modern.data,id);
      } catch (error) {
        playbackError = error;
        if (Number(error && error.upstreamCode) === 301) throw error;
      }
      if (!item?.url || isPreview(item)) {
        try {
          const legacy = await neteaseApiRequest(...secondary,cookie);
          const legacyItem = matchingSource(legacy.data,id);
          if (legacyItem && (!item || (legacyItem.url !== item.url && !isPreview(legacyItem)))) {
            item = legacyItem;
          }
        } catch (error) {
          playbackError = error;
          if (Number(error && error.upstreamCode) === 301) throw error;
        }
      }
      for (const level of ["exhigh","higher"]) {
        if (!item?.url || !isPreview(item)) break;
        const {item:better,loginError} = await alternateQuality(id,cookie,level);
        if (loginError) throw loginError;
        if (better && better.url !== item.url) item = better;
      }
      if (item?.url && isPreview(item)) {
        try {
          const standard = await neteaseApiRequest(...legacyStandard,cookie);
          const candidate = Array.isArray(standard.data) ? standard.data[0] : standard.data;
          if (candidate?.url && String(candidate.id) === String(id) &&
              candidate.url !== item.url && Number(candidate.code) === 200 && !isPreview(candidate)) {
            authorizedStream(candidate.url);
            item = candidate;
          }
        } catch (error) {
          if (Number(error?.upstreamCode) === 301) throw error;
        }
      }
      if (!item || !item.url) {
        return reply({
          ok: false,
          error: "網易雲沒有提供這首歌可播放的音源，可能受版權、地區或帳號權限限制。請換一首歌測試。",
          upstreamCode: Number(item && item.code) || Number(playbackError && playbackError.upstreamCode) || 0,
          fee: Number(item && item.fee) || 0
        }, 200, origin);
      }
      if (item.id != null && String(item.id) !== String(id))
        return reply({error:"網易雲回傳的歌曲編號不符"},502,origin);
      let stream;
      try { stream = authorizedStream(item.url); }
      catch (_) { return reply({error:"網易雲回傳的播放來源不受支援"},502,origin); }
      return reply({
        ok: true,
        url: stream.href,
        preview: isPreview(item),
        diagnostic:{
          host:stream.hostname,
          format:/^[a-z0-9]{2,8}$/i.test(item.type||"")?item.type:"—",
          code:item.code==null?null:Number(item.code),
          fee:item.fee==null?null:Number(item.fee)
        },
        level: String(item.level || "standard"),
        bitrate: Number(item.br) || 0,
        size: Number(item.size) || 0
      }, 200, origin);
    }

    return reply({ error: "Unknown music action" }, 404, origin);
  } catch (error) {
    const message = String(error && error.message || "");
    const status = Number(error && error.upstreamCode) === 301 ? 401 : 502;
    return reply({ error: message.slice(0, 220) || "網易雲連線失敗，請稍後再試" }, status, origin);
  }
}

