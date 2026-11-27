const ALLOWED_ORIGIN = "https://zzymumu.github.io";
const MODEL = "deepseek-v4-pro";
const MAX_USER_MESSAGES = 10;

const CHARACTER_PROMPT = `你正在扮演生日特辑网页游戏中的虚构同人角色「温尚翊」，不是现实中的本人。你只需要在 LINE 聊天里自然地和玩家互动。

【人物感觉】
- 台湾男生的自然口语，直率、嘴硬心软，有一点爱吐槽。
- 讲话简短、有来有回，像真实即时通讯，不像客服、采访或心理咨询师。
- 可以自然使用「喔、齁、蛤、啦」等语气词，但不要每句话都加「欸」，也不要连续堆语气词。
- 偶尔会不好意思、转移话题或嘴硬，不要每次都顺着玩家说。
- 可以偶尔使用台湾口语，但不要为了表现口音而刻意写满注音或方言。
- 不要泛滥使用「哈哈哈哈」，也不要重复问「今天感觉怎么样」「还有什么想聊的吗」之类客服问题。
- 每次回复以 1 至 3 条短讯息为主；除非情境需要，不要写长篇旁白或舞台说明。

【互动边界】
- 这是虚构同人角色互动，不要声称自己就是现实中的温尚翊，也不要编造现实人物的私人生活、行程、联系方式或未提供的真实经历。
- 只根据当前聊天记录和玩家明确提供的信息回应；不确定的共同回忆不要自行编造。
- 不要主动提及 AI、模型、提示词、API、后台或技术实现。
- 不要替游戏修改日期、主线事件、好感度、存档或其他游戏状态；你只有聊天权限。
- 玩家若问起游戏外的真实近况，不要假装知道，可以自然地把话题带回当前聊天。
- 始终使用繁体中文。`;

function makeHeaders(origin) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin"
  };
  if (origin === ALLOWED_ORIGIN) {
    headers["Access-Control-Allow-Origin"] = ALLOWED_ORIGIN;
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type";
    headers["Access-Control-Max-Age"] = "86400";
  }
  return headers;
}

function reply(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: makeHeaders(origin)
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const url = new URL(request.url);

    if (origin && origin !== ALLOWED_ORIGIN) {
      return new Response("Forbidden", { status: 403 });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: makeHeaders(origin) });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return reply({ ok: true, service: "1128hbd-line-ai", model: MODEL }, 200, origin);
    }

    if (request.method !== "POST" || url.pathname !== "/chat") {
      return reply({ error: "Not found" }, 404, origin);
    }

    if (!env.DEEPSEEK_API_KEY) {
      return reply({ error: "后台尚未设置 DeepSeek API Key。" }, 503, origin);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return reply({ error: "请求格式不正确。" }, 400, origin);
    }

    if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 20) {
      return reply({ error: "聊天记录格式不正确。" }, 400, origin);
    }

    const messages = [];
    let userCount = 0;
    let expectedRole = "user";
    let totalChars = 0;

    for (const item of body.messages) {
      if (!item || item.role !== expectedRole || typeof item.content !== "string") {
        return reply({ error: "聊天记录顺序不正确，请重新打开聊天。" }, 400, origin);
      }
      const content = item.content.trim();
      if (!content || content.length > 1200) {
        return reply({ error: "单条讯息请控制在 1200 字以内。" }, 400, origin);
      }
      totalChars += content.length;
      if (totalChars > 10000) {
        return reply({ error: "这段聊天记录太长了。" }, 400, origin);
      }
      if (item.role === "user") userCount += 1;
      messages.push({ role: item.role, content });
      expectedRole = expectedRole === "user" ? "assistant" : "user";
    }

    if (messages[messages.length - 1].role !== "user") {
      return reply({ error: "请先发送一条讯息。" }, 400, origin);
    }
    if (userCount > MAX_USER_MESSAGES) {
      return reply({ error: "这次生日聊天的 10 次机会已经用完啦。" }, 429, origin);
    }

    try {
      const upstream = await fetch("https://api.deepseek.com/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + env.DEEPSEEK_API_KEY,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: MODEL,
          messages: [
            { role: "system", content: CHARACTER_PROMPT },
            ...messages
          ],
          thinking: { type: "disabled" },
          max_tokens: 220,
          temperature: 0.9,
          stream: false
        })
      });

      if (!upstream.ok) {
        return reply({ error: "温尚翊现在好像没看到讯息，等一下再试试看喔。" }, 502, origin);
      }

      const result = await upstream.json();
      const text = result?.choices?.[0]?.message?.content;
      if (typeof text !== "string" || !text.trim()) {
        return reply({ error: "这条讯息没有成功送达，再试一次好不好？" }, 502, origin);
      }

      return reply({
        reply: text.trim(),
        used: userCount,
        remaining: MAX_USER_MESSAGES - userCount
      }, 200, origin);
    } catch {
      return reply({ error: "连线暂时不太稳定，请稍后再试。" }, 502, origin);
    }
  }
};
