import { CURATED_VOICES, edgeBrowserBlocked, fetchEdgeVoices, synthesizeEdge } from "./edge.js";

const SETTINGS_KEY = "slideLecture.settings.v1";
const GEMINI_KEY = "slideLecture.geminiKey";
const TTS_KEY = "slideLecture.ttsKey";
const MAX_SLIDES = 80;
const MAX_BYTES = 150 * 1024 * 1024;
const WIDTH = 1920;
const HEIGHT = 1080;
const PAD = "#141210";

const STYLES = {
  science: "風格：科學專業詳細解說。\n聽眾是大學生或這個領域的專業人士。\n把這一頁的概念、條件、步驟、比較或結論講清楚。\n術語要正確；圖上出現專有名詞時，直接使用，再補一句精確定義。\n可以補上理解所必需的背景，但不要編造圖上沒有的數字、年代或實驗結果。\n句子完整、緊湊。不要口頭禪，不要兒童比喻，不要空泛讚嘆。",
  popular: "風格：科普解說。\n聽眾是沒有專業背景的成人。\n先用一句話講這頁在說什麼，再用一個生活化的比喻幫助理解，然後回到圖上的內容。\n專有名詞可以出現，但要立刻用白話解釋。\n不要編造圖上沒有的數據，也不要使用兒童口吻。",
  kids: "風格：小朋友版解說。\n聽眾是國小中年級，大約九到十一歲。\n用短句、具體的事物和溫柔的語氣。\n不要丟下未解釋的術語。如果一定要提到專有名詞，馬上說「也就是……」。\n可以比喻成學校、遊樂場、動物或廚房裡的事情。\n不要恐嚇，不要說教，不要使用網路流行語。",
  interactive: "風格：互動式解說。\n這是單向配音，沒有人會真的回答，所以不要只丟問題就停住。\n先用一個貼近聽眾的小問題開口，接著說我們來看這一頁，然後自己用圖上的內容回答。\n全程最多兩個問句，每個問句後面都要有答案。\n不要編造圖上沒有的數據。",
};

const LANGUAGES = {
  "zh-Hant": "使用繁體中文。不要夾雜簡體字。",
  "zh-Hans": "使用简体中文。",
  en: "Write in spoken English.",
  auto: "使用投影片上的主要語言。若投影片是中文，請用繁體中文。若中英混雜，以繁體中文說明，專有名詞可保留英文。",
};

const TEMPERATURE = { science: 0.3, popular: 0.6, kids: 0.7, interactive: 0.7, custom: 0.5 };
const END_PUNCT = "。！？!?；;，、,：:…";
const THINK = /<think>[\s\S]*?<\/think>/gi;

const state = {
  slides: [],
  models: [],
  nextId: 1,
  busy: false,
  stop: false,
  videoUrl: "",
  srtUrl: "",
  scriptUrl: "",
  videoFingerprint: "",
  subtitleWarning: "",
  edgeVoices: CURATED_VOICES.map((voice) => ({ ...voice })),
  sample: "",
};

const $ = (sel) => document.querySelector(sel);

function setStatus(message, kind = "") {
  const line = $("#statusLine");
  line.textContent = message;
  line.dataset.kind = kind;
}

function setBusy(busy) {
  state.busy = busy;
  document.querySelectorAll(".lockable").forEach((el) => {
    el.disabled = busy;
  });
  $("#stopAll").hidden = !busy;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isCjkText(text) {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const letters = (text.match(/[A-Za-z]/g) || []).length;
  return cjk >= 8 && cjk >= letters;
}

function cleanScript(raw) {
  let text = String(raw || "").replace(THINK, "").replaceAll("**", "").replaceAll("__", "").trim();
  if (text.startsWith("```")) {
    text = text.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, "").trim();
  }
  if (text.length >= 2 && ((text[0] === text.at(-1) && "\"'".includes(text[0])) || (text.startsWith("「") && text.endsWith("」")))) {
    text = text.slice(1, -1).trim();
  }
  const lines = [];
  for (const original of text.split(/\r?\n/)) {
    let line = original.trim();
    if (!line) continue;
    line = line.replace(/^#{1,6}\s*/, "").replace(/^(\*|-|•|\d+[.)、])\s*/, "").replace(/^(台詞|講稿|解說|旁白|稿)\s*[:：]\s*/, "").trim();
    if (line) lines.push(line);
  }
  if (!lines.length) return "";
  const cjk = isCjkText(lines.join(""));
  const output = lines.map((line) => {
    const last = line.at(-1);
    if (cjk && !END_PUNCT.includes(last) && !"」\"'）)".includes(last)) return `${line}。`;
    return line;
  });
  return cjk ? output.join("") : output.join(" ");
}

function charBudget(seconds, language) {
  const clamped = Math.max(5, Math.min(180, Number(seconds) || 20));
  if (language === "en") {
    const mid = clamped * 2.3;
    const low = Math.max(12, Math.round(mid * 0.8));
    const high = Math.max(low + 4, Math.round(mid * 1.15));
    return [low, high, "個英文單字"];
  }
  const mid = clamped * 4;
  const low = Math.max(12, Math.round(mid * 0.75));
  const high = Math.max(low + 6, Math.round(mid * 1.15));
  return [low, high, "個字"];
}

function holdSeconds(target, audioSeconds) {
  return Math.max(Number(target) || 0, (Number(audioSeconds) || 0) + 0.35, 0.8);
}

function splitPhrases(text) {
  const raw = String(text || "").trim();
  if (!raw) return [];
  const cjk = isCjkText(raw);
  const limit = cjk ? 24 : 48;
  const source = cjk ? raw.replace(/\s+/g, "") : raw.replace(/\s+/g, " ");
  const pieces = cjk ? source.split(/(?<=[。！？!?；;])/).filter(Boolean) : source.split(/(?<=[.!?])\s+/).filter(Boolean);
  const chunks = [];
  for (const piece of pieces) chunks.push(...packPhrase(piece.trim(), limit, cjk));
  return chunks.filter(Boolean);
}

function packPhrase(text, limit, cjk) {
  if (text.length <= limit) return [text];
  const bits = cjk ? text.split(/(?<=[，、,：:])/).filter(Boolean) : text.split(" ").filter(Boolean);
  const joiner = cjk ? "" : " ";
  if (bits.length <= 1) return hardWrap(text, limit, cjk);
  const chunks = [];
  let buf = "";
  for (const bit of bits) {
    const candidate = buf ? buf + joiner + bit : bit;
    if (buf && candidate.length > limit) {
      chunks.push(buf);
      buf = bit;
    } else {
      buf = candidate;
    }
  }
  if (buf) chunks.push(buf);
  return chunks.flatMap((chunk) => (chunk.length > limit * 1.5 ? hardWrap(chunk, limit, cjk) : [chunk.trim()])).filter(Boolean);
}

function hardWrap(text, limit, cjk) {
  if (!cjk && text.includes(" ")) {
    const chunks = [];
    let buf = "";
    for (const word of text.split(" ")) {
      const candidate = buf ? `${buf} ${word}` : word;
      if (buf && candidate.length > limit) {
        chunks.push(buf);
        buf = word;
      } else {
        buf = candidate;
      }
    }
    if (buf) chunks.push(buf);
    return chunks;
  }
  const chunks = [];
  for (let i = 0; i < text.length; i += limit) chunks.push(text.slice(i, i + limit).trim());
  return chunks.filter(Boolean);
}

function phraseCues(phrases, audioSeconds) {
  const items = phrases.map((phrase) => phrase.trim()).filter(Boolean);
  if (!items.length || audioSeconds <= 0) return [];
  const weights = items.map((phrase) => Math.max(1, phrase.length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let start = 0;
  return items.map((phrase, index) => {
    const end = index === items.length - 1 ? audioSeconds : start + (audioSeconds * weights[index]) / total;
    const cue = [start, Math.max(start, end), phrase];
    start = cue[1];
    return cue;
  });
}

function srtTime(seconds) {
  const total = Math.max(0, Math.round(seconds * 1000));
  const milli = total % 1000;
  const second = Math.floor(total / 1000) % 60;
  const minute = Math.floor(total / 60000) % 60;
  const hour = Math.floor(total / 3600000);
  const pad = (value, size = 2) => String(value).padStart(size, "0");
  return `${pad(hour)}:${pad(minute)}:${pad(second)},${pad(milli, 3)}`;
}

function naturalKey(name) {
  return name.split(/(\d+)/).map((part) => (part && /^\d+$/.test(part) ? Number(part) : part.toLowerCase()));
}

function compareNatural(a, b) {
  const left = naturalKey(a);
  const right = naturalKey(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    if (left[i] === undefined) return -1;
    if (right[i] === undefined) return 1;
    if (left[i] < right[i]) return -1;
    if (left[i] > right[i]) return 1;
  }
  return 0;
}

function safeName(name) {
  const base = String(name || "").replaceAll("\\", "/").split("/").pop() || "未命名";
  return base.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 180) || "未命名";
}

function provider() {
  return document.querySelector("input[name=provider]:checked").value;
}

function ttsEngine() {
  return document.querySelector("input[name=ttsEngine]:checked").value;
}

function selectedVoice() {
  return $("#voiceOverride").value.trim() || $("#voice").value;
}

function voiceSignature() {
  if (ttsEngine() === "edge") return `edge|${selectedVoice()}|${$("#rate").value}|${$("#pitch").value}`;
  if (ttsEngine() === "offline") return `piper|${$("#offlineVoice").value}|${$("#offlineRate").value}`;
  const pack = $("#voicePack").files[0];
  if (pack) return `pack|${pack.name}|${pack.size}|${pack.lastModified}|${$("#ttsBase").value.trim()}`;
  const file = $("#modelFile").files[0];
  if (file) return `file|${file.name}|${file.size}|${$("#configFile").files[0]?.name || ""}`;
  if ($("#modelUrl").value.trim()) return `url|${$("#modelUrl").value.trim()}`;
  return `openai|${$("#ttsBase").value.trim()}|${$("#ttsModel").value.trim()}|${$("#ttsVoice").value.trim()}`;
}

function fillVoices(preferred) {
  const locale = $("#voiceLocale").value || "zh-TW";
  const select = $("#voice");
  const wanted = preferred || select.value || "zh-TW-HsiaoChenNeural";
  const voices = state.edgeVoices.filter((voice) => locale === "*" || voice.locale === locale);
  select.replaceChildren(...voices.map((voice) => {
    const option = document.createElement("option");
    option.value = voice.name;
    option.textContent = voice.label;
    return option;
  }));
  if ([...select.options].some((option) => option.value === wanted)) select.value = wanted;
}

function currentFingerprint() {
  return JSON.stringify({
    slides: state.slides.map((slide) => [slide.text, slide.seconds, slide.audioSignature]),
    burn: $("#burnSub").checked,
    voice: voiceSignature(),
  });
}

function buildPrompt(slide, index, regenerate) {
  const style = $("#style").value;
  const custom = $("#prompt").value.trim();
  const language = $("#language").value;
  const [low, high, unit] = charBudget(slide.seconds, language);
  let styleText;
  if (style === "custom") {
    if (!custom) throw new Error("選了自訂 prompt，請先寫下你要的講解方式。");
    styleText = `風格以使用者的自訂提示為準：\n${custom}\n請仍然只講這一頁看得到的內容，不要編造數字。`;
  } else {
    styleText = STYLES[style] || STYLES.popular;
    if (custom) styleText += `\n補充要求：${custom}`;
  }
  const parts = ["你是投影片口播撰稿人。請寫出可以直接交給配音員朗讀的台詞。", styleText];
  if (regenerate && slide.text.trim()) {
    parts.push(`請明顯改寫下面這一版。事實不要偏離這一頁，但句子要換一種講法。\n上一版：\n${slide.text.trim().slice(0, 800)}`);
  }
  const previous = index > 0 ? state.slides[index - 1].text.trim() : "";
  if (previous) parts.push(`上一頁已經講過這些，請接下去，不要重複：\n${previous.slice(0, 400)}`);
  if (slide.instruction?.trim()) parts.push(`本頁額外要求：${slide.instruction.trim().slice(0, 1000)}`);
  const textOnly = provider() === "ollama" && slide.modelVision === false;
  if (textOnly) {
    parts.push(`你這次看不到圖。請只根據下面的 PDF 文字層撰寫，不要補上文字裡沒有的數字或圖表結論。\n${slide.extracted.trim().slice(0, 3000)}`);
  } else if (slide.extracted.trim()) {
    parts.push(`下面是 PDF 文字層，用來核對。若和圖上內容不一致，以你看到的圖為準。\n${slide.extracted.trim().slice(0, 1500)}`);
  }
  parts.push([
    "輸出規則：",
    "- 只輸出口播台詞",
    "- 不要標題、不要條列、不要分點、不要舞台指示，也不要用引號把整段包起來",
    "- 不要以「這一張投影片」起頭，直接開始講",
    `- 這是第 ${index + 1} 頁，共 ${state.slides.length} 頁`,
    `- ${LANGUAGES[language] || LANGUAGES["zh-Hant"]}`,
    `- 長度大約 ${Math.round(slide.seconds)} 秒，約 ${low} 到 ${high} ${unit}`,
    "- 不確定的數字不要編造；圖上沒寫的數據就不要說死",
  ].join("\n"));
  return { prompt: parts.join("\n\n"), temperature: temperatureFor(style, regenerate), textOnly };
}

function temperatureFor(style, regenerate) {
  const base = TEMPERATURE[style] ?? 0.5;
  return regenerate ? Math.min(0.9, base + 0.15) : base;
}

function ollamaBase() {
  const value = $("#ollamaUrl").value.trim().replace(/\/+$/, "") || "http://127.0.0.1:11434";
  if (!/^https?:\/\//i.test(value)) throw new Error("位址需要以 http:// 或 https:// 開頭。");
  return value;
}

function ollamaHelp() {
  return `從 ${location.origin} 連不到 Ollama。請先啟動 Ollama，並在啟動前設定環境變數 OLLAMA_ORIGINS=${location.origin}，然後重新開啟 Ollama。也可以改用 Gemini。`;
}

async function ollamaModels() {
  let response;
  try {
    response = await fetch(`${ollamaBase()}/api/tags`);
  } catch {
    throw new Error(ollamaHelp());
  }
  if (!response.ok) throw new Error(`Ollama 回應錯誤（${response.status}）。`);
  const data = await response.json();
  const listed = (data.models || []).filter((item) => item.name);
  const models = await Promise.all(listed.map(describeOllamaModel));
  models.sort((a, b) => Number(b.vision) - Number(a.vision) || a.name.localeCompare(b.name));
  return models;
}

async function describeOllamaModel(item) {
  let capabilities = item.capabilities || [];
  if (!capabilities.length) {
    try {
      const response = await fetch(`${ollamaBase()}/api/show`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: item.name }),
      });
      if (response.ok) capabilities = (await response.json()).capabilities || [];
    } catch {
      capabilities = [];
    }
  }
  return {
    name: item.name,
    vision: capabilities.includes("vision"),
    capabilitiesKnown: capabilities.length > 0,
  };
}

function setLamp(stateName, text) {
  const lamp = $("#connLamp");
  lamp.dataset.state = stateName;
  $("#connLampText").textContent = text;
}

function setImportLamp(stateName, text) {
  const lamp = $("#importLamp");
  lamp.dataset.state = stateName;
  $("#importLampText").textContent = text;
}

function setVoicePackLamp(stateName, text) {
  const lamp = $("#voicePackLamp");
  lamp.hidden = false;
  lamp.dataset.state = stateName;
  $("#voicePackLampText").textContent = text;
}

const voicePackCache = { key: "", pack: null };

async function readVoicePack(file) {
  const key = `${file.name}|${file.size}|${file.lastModified}`;
  if (voicePackCache.key === key && voicePackCache.pack) return voicePackCache.pack;
  let pack;
  try {
    pack = JSON.parse(await file.text());
  } catch {
    throw new Error("這個檔案不是聲音訓練機下載的模型。");
  }
  if (pack?.format !== "slide-lecture-voice" || !pack.reference_wav_base64 || !pack.ref_text) {
    throw new Error("這個檔案不是聲音訓練機下載的模型。請下載 .slidevoice.json。");
  }
  voicePackCache.key = key;
  voicePackCache.pack = pack;
  return pack;
}

function markSample(id) {
  state.sample = id || "";
  document.querySelectorAll(".sample-card").forEach((card) => {
    const selected = card.dataset.sample === state.sample;
    card.classList.toggle("is-selected", selected);
    card.setAttribute("aria-pressed", selected ? "true" : "false");
    card.querySelector(".sample-state").textContent = selected ? "已選取" : "未選取";
  });
}

function fillOllamaModels(models) {
  state.models = models;
  const select = $("#ollamaModel");
  const previous = select.value;
  select.replaceChildren();
  if (!models.length) {
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = "沒有偵測到模型";
    select.append(empty);
    return;
  }
  for (const model of models) {
    const option = document.createElement("option");
    option.value = model.name;
    const tag = model.vision ? "可看圖" : (model.capabilitiesKnown ? "純文字" : "未標能力");
    option.textContent = `${model.name} · ${tag}`;
    select.append(option);
  }
  const known = new Set(models.map((model) => model.name));
  if (previous && known.has(previous)) select.value = previous;
  else select.value = (models.find((model) => model.vision) || models[0]).name;
}

function ollamaResultText(models) {
  const vision = models.filter((model) => model.vision).length;
  if (!models.length) return "已連上，但沒有安裝模型";
  return vision
    ? `本機已連線 · ${models.length} 個模型，${vision} 個可看圖`
    : `本機已連線 · ${models.length} 個模型，都無法看圖`;
}

async function detectLocalModels() {
  setLamp("busy", "正在偵測本機模型");
  const pill = $("#pillOllama");
  try {
    const models = await ollamaModels();
    fillOllamaModels(models);
    const summary = ollamaResultText(models);
    const vision = models.filter((model) => model.vision).length;
    pill.dataset.ok = models.length ? "1" : "0";
    pill.textContent = models.length ? `Ollama · ${models.length} 個模型` : "Ollama 沒有模型";
    $("#modelHint").textContent = models.length
      ? `${summary}。請優先選標示可看圖的模型；純文字模型只依 PDF 文字層寫稿。`
      : "Ollama 已連上，但還沒有模型。可執行 ollama pull qwen2.5vl 後再偵測。";
    setLamp(models.length ? "ok" : "bad", summary);
    setStatus(summary + "。", models.length ? "ok" : "error");
  } catch (error) {
    fillOllamaModels([]);
    pill.dataset.ok = "0";
    pill.textContent = "Ollama 未連線";
    $("#modelHint").textContent = error.message;
    setLamp("bad", "本機未連線");
    setStatus(error.message, "error");
  }
}

async function jpegBase64(image) {
  const scale = Math.min(1, 1600 / Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round((image.naturalWidth || image.width) * scale));
  canvas.height = Math.max(1, Math.round((image.naturalHeight || image.height) * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x2000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x2000));
  }
  return btoa(binary);
}

async function ollamaChat(model, prompt, jpeg, temperature) {
  if (!model.trim()) throw new Error("請填寫 Ollama 模型名稱。");
  const message = { role: "user", content: prompt };
  if (jpeg) message.images = [jpeg];
  const payload = {
    model: model.trim(),
    stream: false,
    think: false,
    messages: [message],
    options: { temperature },
  };
  const post = async (body) => {
    const response = await fetch(`${ollamaBase()}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return response;
  };
  let response;
  try {
    response = await post(payload);
    if (response.status === 400) {
      const detail = await response.text();
      if (detail.toLowerCase().includes("think")) {
        delete payload.think;
        response = await post(payload);
      } else {
        throw new Error(`Ollama 回應錯誤（400）：${detail.slice(0, 500)}`);
      }
    }
  } catch (error) {
    if (error instanceof TypeError) throw new Error(ollamaHelp());
    throw error;
  }
  if (!response.ok) throw new Error(`Ollama 回應錯誤（${response.status}）：${(await response.text()).slice(0, 500)}`);
  const data = await response.json();
  const content = data.message?.content;
  const text = Array.isArray(content) ? content.map((part) => part.text || "").join("") : String(content || "");
  if (!text.trim()) throw new Error("模型沒有寫出台詞。若這是會思考的模型，請再試一次，或換一個視覺模型。");
  return text;
}

function geminiNetworkHelp() {
  return "連不到 Gemini。請確認這台電腦開得了 Google。若金鑰設了網站限制，請加入 https://hunglinchen2003.github.io/* 。在 AI Studio 新建、沒有網站限制的金鑰可以直接用。";
}

function geminiHttpError(status, data) {
  const message = data.error?.message || "";
  if (/api key not valid/i.test(message)) return "這把 Gemini 金鑰無效。請到 AI Studio 重新建立一把，再貼上來。";
  if (status === 403 || /referer|blocked/i.test(message)) {
    return `Gemini 拒絕了這把金鑰。${message} 若金鑰有網站限制，請加入 https://hunglinchen2003.github.io/* 。`;
  }
  if (status === 429) return "Gemini 目前額度用完或請求太頻繁，請稍後再試。";
  if (status === 404) return `找不到模型 ${$("#geminiModel").value.trim() || "gemini-3.8-flash"}。請確認模型名稱是 gemini-3.8-flash。`;
  return `Gemini 回應錯誤（${status}）：${message || "沒有說明"}`;
}

async function geminiGenerate(prompt, jpeg) {
  const apiKey = $("#geminiKey").value.trim();
  if (!apiKey) throw new Error("請貼上 Gemini API 金鑰。");
  const model = $("#geminiModel").value.trim() || "gemini-3.8-flash";
  const parts = [{ text: prompt }];
  if (jpeg) parts.push({ inlineData: { mimeType: "image/jpeg", data: jpeg } });
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    contents: [{ role: "user", parts }],
    generationConfig: {
      maxOutputTokens: jpeg ? 4096 : 1024,
      thinkingConfig: { thinkingLevel: "LOW" },
    },
  };
  let response = await postGemini(endpoint, apiKey, body);
  let data = await response.json().catch(() => ({}));
  if (response.status === 400 && /thinking/i.test(data.error?.message || "")) {
    delete body.generationConfig.thinkingConfig;
    response = await postGemini(endpoint, apiKey, body);
    data = await response.json().catch(() => ({}));
  }
  if (!response.ok) throw new Error(geminiHttpError(response.status, data));
  if (data.promptFeedback?.blockReason) throw new Error("Gemini 因安全篩選沒有產生台詞。可以改寫提示，或改用 Ollama。");
  const candidate = data.candidates?.[0];
  if (!candidate) throw new Error("Gemini 沒有回傳內容。請檢查金鑰與模型名稱，或這一頁被安全篩選擋住。");
  const text = visibleGeminiText(candidate);
  if (!text && candidate.finishReason === "SAFETY") throw new Error("Gemini 因安全篩選沒有產生台詞。可以改寫提示，或改用 Ollama。");
  if (!text && candidate.finishReason === "MAX_TOKENS") {
    body.generationConfig.maxOutputTokens = 8192;
    response = await postGemini(endpoint, apiKey, body);
    data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(geminiHttpError(response.status, data));
    const retried = visibleGeminiText(data.candidates?.[0]);
    if (retried) return retried;
  }
  if (!text) throw new Error("Gemini 沒有寫出台詞。請再試一次，或把模型維持在 gemini-3.8-flash。");
  return text;
}

function visibleGeminiText(candidate) {
  return (candidate?.content?.parts || []).filter((part) => part.text && !part.thought).map((part) => part.text).join("\n").trim();
}

async function postGemini(endpoint, apiKey, body) {
  try {
    return await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(geminiNetworkHelp());
  }
}

function looksLikeNoVision(message) {
  const lowered = message.toLowerCase();
  return ["image", "vision", "multimodal", "does not support", "unsupported"].some((marker) => lowered.includes(marker));
}

async function generateScript(slide, index, regenerate) {
  const { prompt, temperature, textOnly } = buildPrompt(slide, index, regenerate);
  if (textOnly && slide.extracted.trim().length < 20) {
    throw new Error("這個 Ollama 模型不能看圖，而且這一頁抽不出足夠的文字。請安裝視覺模型，例如 qwen2.5vl、llava、llama3.2-vision 或 gemma3，或改用 Gemini。");
  }
  let raw;
  let source = "vision";
  if (provider() === "gemini") {
    raw = await geminiGenerate(prompt, await jpegBase64(slide.image));
  } else if (textOnly) {
    raw = await ollamaChat($("#ollamaModel").value, prompt, null, temperature);
    source = "pdf-text";
  } else {
    try {
      raw = await ollamaChat($("#ollamaModel").value, prompt, await jpegBase64(slide.image), temperature);
    } catch (error) {
      if (slide.extracted.trim() && looksLikeNoVision(error.message)) {
        const fallback = buildPrompt({ ...slide, modelVision: false }, index, regenerate);
        raw = await ollamaChat($("#ollamaModel").value, fallback.prompt, null, fallback.temperature);
        source = "pdf-text";
      } else {
        throw error;
      }
    }
  }
  const script = cleanScript(raw);
  if (script.length < 8) throw new Error("模型沒有寫出可用的台詞。請換一個視覺模型，或改寫提示再試。");
  return { script, source };
}

let ortModule = null;
let piper = null;
let piperKey = "";

async function loadOrt() {
  if (!ortModule) {
    ortModule = await import("onnxruntime-web");
    ortModule.env.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";
    ortModule.env.wasm.numThreads = 1;
    ortModule.env.wasm.proxy = false;
  }
  return ortModule;
}

async function loadPiper(model, onProgress, configBlob) {
  const key = typeof model === "string" ? model : model.name + model.size;
  if (piper && piperKey === key) return piper;
  if (piper?.dispose) piper.dispose();
  piper = null;
  piperKey = "";
  const { PiperPlus } = await import("piper-plus");
  const ort = await loadOrt();
  const create = () => PiperPlus.initialize({
    model,
    ort,
    onProgress,
    showModelNotice: true,
  });
  const created = configBlob ? await withConfigFetch(model, configBlob, create) : await create();
  piper = created;
  piperKey = key;
  return piper;
}

async function withConfigFetch(modelUrl, configBlob, fn) {
  const wanted = `${modelUrl}.json`;
  const original = window.fetch;
  window.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input?.url || "";
    if (url === wanted) return original(configBlob, init);
    return original(input, init);
  };
  try {
    return await fn();
  } finally {
    window.fetch = original;
  }
}

function speechLanguage(text) {
  const language = $("#language").value;
  if (language === "en") return "en";
  if (language === "zh-Hans" || language === "zh-Hant") return "zh";
  return isCjkText(text) || /[\u4e00-\u9fff]/.test(text) ? "zh" : "en";
}

function lengthScale() {
  return Number($("#offlineRate").value) || 1;
}

async function synthesizeWithPiper(text) {
  const engine = await ensureVoice((info) => {
    const percent = Math.round((info.progress || 0) * 100);
    setStatus(info.message ? `${info.message} ${percent}%` : `正在準備聲音 ${percent}%`);
  });
  if (engine.kind === "openai" || engine.kind === "pack") return synthesizeOpenAI(text, engine);
  const result = await engine.piper.synthesize(text, {
    language: speechLanguage(text),
    lengthScale: lengthScale(),
    ssml: false,
  });
  const rms = rmsOf(result.samples);
  if (!result.samples?.length || result.duration < 0.2 || rms < 0.002) {
    throw new Error("這個聲音沒有讀出可聽到的語音。請換一個聲音，或確認模型支援這段文字的語言。");
  }
  return { samples: result.samples, sampleRate: result.sampleRate, duration: result.duration };
}

function rmsOf(samples) {
  if (!samples?.length) return 0;
  let sum = 0;
  let count = 0;
  const step = Math.max(1, Math.floor(samples.length / 8000));
  for (let i = 0; i < samples.length; i += step) {
    sum += samples[i] * samples[i];
    count += 1;
  }
  return Math.sqrt(sum / Math.max(1, count));
}

async function ensureVoice(onProgress) {
  if (ttsEngine() === "offline") {
    return { kind: "piper", piper: await loadPiper($("#offlineVoice").value, onProgress) };
  }
  const file = $("#modelFile").files[0];
  const config = $("#configFile").files[0];
  const modelUrl = $("#modelUrl").value.trim();
  const base = $("#ttsBase").value.trim();
  const packFile = $("#voicePack").files[0];
  if (packFile && (file || modelUrl)) throw new Error("聲音模型請不要和 Piper 模型一起填。");
  if (packFile) {
    const pack = await readVoicePack(packFile);
    return { kind: "pack", pack, base: base || "http://127.0.0.1:8788/v1" };
  }
  const picked = [Boolean(file), Boolean(modelUrl), Boolean(base)].filter(Boolean).length;
  if (picked > 1) throw new Error("模型檔、模型網址和語音服務請只填一種。");
  if (file) {
    if (!config) throw new Error("請一併選擇模型的 .json 設定檔。");
    const blobUrl = URL.createObjectURL(file);
    const configUrl = URL.createObjectURL(config);
    return { kind: "piper", piper: await loadPiper(blobUrl, onProgress, configUrl) };
  }
  if (modelUrl) {
    if (!/^https?:\/\//i.test(modelUrl)) throw new Error("模型網址需要以 http:// 或 https:// 開頭。");
    return { kind: "piper", piper: await loadPiper(modelUrl, onProgress) };
  }
  if (base) return { kind: "openai", base };
  throw new Error("請填上自己的模型網址、模型檔，或語音服務位址。");
}

async function synthesizeSpeech(text) {
  if (ttsEngine() !== "edge") return synthesizeWithPiper(text);
  const voice = selectedVoice();
  if (!voice) throw new Error("請選擇聲音，或輸入 Edge 語音名稱。");
  const mp3 = await synthesizeEdge({
    text,
    voice,
    rate: $("#rate").value || "+0%",
    pitch: $("#pitch").value || "+0Hz",
  });
  if (mp3.byteLength < 200) throw new Error("Edge 語音回傳的內容不是音檔。");
  const audio = await decodeAudio(mp3.buffer.slice(mp3.byteOffset, mp3.byteOffset + mp3.byteLength));
  const samples = audio.getChannelData(0);
  if (!samples.length || audio.duration < 0.2 || rmsOf(samples) < 0.002) {
    throw new Error("這個聲音沒有讀出可聽到的語音。請換一個聲音。");
  }
  return { samples, sampleRate: audio.sampleRate, duration: audio.duration };
}

function speechEndpoint(base) {
  const value = base.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(value)) throw new Error("語音服務位址需要以 http:// 或 https:// 開頭。");
  if (value.endsWith("/audio/speech")) return value;
  if (value.endsWith("/v1")) return `${value}/audio/speech`;
  return `${value}/v1/audio/speech`;
}

async function synthesizeOpenAI(text, engine) {
  const headers = { "Content-Type": "application/json" };
  const key = $("#ttsKey").value.trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  let response;
  try {
    response = await fetch(speechEndpoint(engine.base), {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: engine.pack?.name || $("#ttsModel").value.trim() || "tts-1",
        voice: engine.pack?.name || $("#ttsVoice").value.trim() || "alloy",
        input: text,
        response_format: engine.pack ? "wav" : "mp3",
        ...(engine.pack ? {
          ref_text: engine.pack.ref_text,
          reference_wav_base64: engine.pack.reference_wav_base64,
        } : {}),
      }),
    });
  } catch {
    if (engine.pack) throw new Error("連不到聲音訓練機。請在這台電腦執行 voice-trainer 的 start.bat，再開啟 http://127.0.0.1:8788。");
    throw new Error("連不到語音服務。請確認位址已允許這個網站跨來源存取，而且服務已經啟動。");
  }
  if (!response.ok) throw new Error(`語音服務回應錯誤（${response.status}）：${(await response.text()).slice(0, 400)}`);
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength < 200) throw new Error("語音服務回傳的內容不是音檔。");
  const audio = await decodeAudio(buffer);
  return { samples: audio.getChannelData(0), sampleRate: audio.sampleRate, duration: audio.duration };
}

async function decodeAudio(buffer) {
  const context = new AudioContext();
  try {
    return await context.decodeAudioData(buffer.slice(0));
  } finally {
    await context.close();
  }
}

async function speakPreview() {
  const spoken = await synthesizeSpeech("粒線體是細胞的發電廠。");
  const blob = wavBlob(spoken.samples, spoken.sampleRate);
  const url = URL.createObjectURL(blob);
  const player = $("#previewPlayer");
  player.hidden = false;
  player.src = url;
  await player.play();
}

function wavBlob(samples, sampleRate) {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const write = (offset, text) => { for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i)); };
  write(0, "RIFF");
  view.setUint32(4, 36 + pcm.byteLength, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, pcm.byteLength, true);
  return new Blob([header, pcm], { type: "audio/wav" });
}

function resample(input, fromRate, toRate) {
  if (fromRate === toRate) return input;
  const outLength = Math.max(1, Math.round(input.length * toRate / fromRate));
  const output = new Float32Array(outLength);
  const scale = fromRate / toRate;
  for (let i = 0; i < outLength; i += 1) {
    const position = i * scale;
    const left = Math.floor(position);
    const right = Math.min(left + 1, input.length - 1);
    const mix = position - left;
    output[i] = input[left] * (1 - mix) + input[right] * mix;
  }
  return output;
}

function drawFrame(ctx, image, subtitle) {
  ctx.fillStyle = PAD;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;
  const scale = Math.min(WIDTH / iw, HEIGHT / ih);
  const w = iw * scale;
  const h = ih * scale;
  ctx.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
  if (!subtitle) return;
  const font = "44px 'Microsoft JhengHei', 'PingFang TC', 'Noto Sans TC', sans-serif";
  ctx.font = font;
  const lines = wrapCanvasText(ctx, subtitle, 1680);
  const bar = 36 + lines.length * 58;
  ctx.fillStyle = "rgba(12, 11, 10, 0.78)";
  ctx.fillRect(0, HEIGHT - bar, WIDTH, bar);
  ctx.fillStyle = "#f3eee6";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  lines.forEach((line, index) => {
    ctx.fillText(line, WIDTH / 2, HEIGHT - bar + 28 + index * 58);
  });
}

function wrapCanvasText(ctx, text, maxWidth) {
  const source = text.trim();
  if (ctx.measureText(source).width <= maxWidth) return [source];
  const units = isCjkText(source) ? [...source.replace(/\s+/g, "")] : source.split(/\s+/);
  const joiner = isCjkText(source) ? "" : " ";
  const lines = [];
  let buf = "";
  for (const unit of units) {
    const candidate = buf ? buf + joiner + unit : unit;
    if (buf && ctx.measureText(candidate).width > maxWidth) {
      lines.push(buf);
      buf = unit;
    } else {
      buf = candidate;
    }
  }
  if (buf) lines.push(buf);
  return lines.slice(0, 2);
}

async function renderMovie() {
  if (!state.slides.length) throw new Error("請先上傳投影片。");
  if (state.slides.some((slide) => !slide.samples)) throw new Error("還有頁面沒有配音。請先按「確定台詞並配音」。");
  if (typeof VideoEncoder === "undefined" || typeof AudioEncoder === "undefined") {
    throw new Error("這個瀏覽器不能合成影片。請改用最新的 Chrome 或 Edge。");
  }
  const { Muxer, ArrayBufferTarget } = await import("mp4-muxer");
  const codec = await pickVideoCodec();
  const sampleRate = 48000;
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width: WIDTH, height: HEIGHT },
    audio: { codec: "aac", numberOfChannels: 1, sampleRate },
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
  });
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d", { alpha: false });
  let videoError = null;
  let audioError = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (error) => { videoError = error; },
  });
  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (error) => { audioError = error; },
  });
  videoEncoder.configure({
    codec,
    width: WIDTH,
    height: HEIGHT,
    bitrate: 2_500_000,
    framerate: 2,
    avc: { format: "avc" },
    latencyMode: "quality",
  });
  audioEncoder.configure({
    codec: "mp4a.40.2",
    sampleRate,
    numberOfChannels: 1,
    bitrate: 128000,
  });

  const burn = $("#burnSub").checked;
  let videoUs = 0;
  let audioUs = 0;
  const cues = [];
  let warned = false;
  for (const slide of state.slides) {
    if (state.stop) throw new Error("已停止。");
    const audio = resample(slide.samples, slide.sampleRate, sampleRate);
    const audioSeconds = audio.length / sampleRate;
    const hold = holdSeconds(slide.seconds, audioSeconds);
    const phrases = splitPhrases(slide.text);
    const localCues = phraseCues(phrases.length ? phrases : [slide.text], Math.min(audioSeconds, hold));
    const offset = videoUs / 1e6;
    for (const [start, end, phrase] of localCues) cues.push([offset + start, offset + end, phrase]);
    const holdUs = Math.round(hold * 1e6);
    const step = 500000;
    for (let local = 0; local < holdUs; local += step) {
      const slice = Math.min(step, holdUs - local);
      const localSeconds = local / 1e6;
      const phrase = burn ? phraseAt(localCues, localSeconds) : "";
      drawFrame(ctx, slide.image, phrase);
      const frame = new VideoFrame(canvas, { timestamp: videoUs, duration: slice });
      videoEncoder.encode(frame, { keyFrame: local === 0 });
      frame.close();
      videoUs += slice;
      if (videoError) throw videoError;
    }
    const padded = new Float32Array(Math.max(audio.length, Math.round(hold * sampleRate)));
    padded.set(audio.subarray(0, padded.length));
    const chunkFrames = 2048;
    for (let offsetFrames = 0; offsetFrames < padded.length; offsetFrames += chunkFrames) {
      const slice = padded.subarray(offsetFrames, Math.min(padded.length, offsetFrames + chunkFrames));
      const data = new Float32Array(slice);
      const audioData = new AudioData({
        format: "f32",
        sampleRate,
        numberOfFrames: data.length,
        numberOfChannels: 1,
        timestamp: audioUs,
        data,
      });
      audioEncoder.encode(audioData);
      audioData.close();
      audioUs += Math.round(data.length / sampleRate * 1e6);
      if (audioError) throw audioError;
    }
    if (burn && !document.fonts?.check?.("44px 'Microsoft JhengHei'")) warned = true;
  }
  await videoEncoder.flush();
  await audioEncoder.flush();
  if (videoError) throw videoError;
  if (audioError) throw audioError;
  muxer.finalize();
  videoEncoder.close();
  audioEncoder.close();
  const mp4 = new Blob([target.buffer], { type: "video/mp4" });
  const srt = new Blob([buildSrt(cues)], { type: "text/plain;charset=utf-8" });
  const script = new Blob([buildScript()], { type: "text/plain;charset=utf-8" });
  state.subtitleWarning = warned ? "這個瀏覽器可能沒有微軟正黑體，字幕若出現方塊，仍可下載 SRT。" : "";
  return { mp4, srt, script };
}

function phraseAt(cues, seconds) {
  if (!cues.length) return "";
  const found = cues.find(([start, end]) => seconds >= start && seconds <= end + 0.05);
  if (found) return found[2];
  if (seconds > cues.at(-1)[0]) return cues.at(-1)[2];
  return "";
}

async function pickVideoCodec() {
  const candidates = ["avc1.42E028", "avc1.420028", "avc1.4D4028", "avc1.640028"];
  for (const codec of candidates) {
    const support = await VideoEncoder.isConfigSupported({
      codec,
      width: WIDTH,
      height: HEIGHT,
      bitrate: 2_500_000,
      framerate: 2,
      avc: { format: "avc" },
    });
    if (support.supported) return codec;
  }
  throw new Error("這個瀏覽器不能編碼 1080p 影片。請改用最新的 Chrome 或 Edge。");
}

function buildSrt(cues) {
  return cues.map(([start, end, text], index) => `${index + 1}\n${srtTime(start)} --> ${srtTime(end)}\n${text}\n`).join("\n");
}

function buildScript() {
  return state.slides.map((slide, index) => `第 ${index + 1} 頁 ${slide.name}\n${slide.text}\n`).join("\n");
}

function showDownloads(mp4, srt, script) {
  revokeOutputs();
  state.videoUrl = URL.createObjectURL(mp4);
  state.srtUrl = URL.createObjectURL(srt);
  state.scriptUrl = URL.createObjectURL(script);
  state.videoFingerprint = currentFingerprint();
  $("#player").src = state.videoUrl;
  $("#downloadVideo").href = state.videoUrl;
  $("#downloadVideo").download = "lecture.mp4";
  $("#downloadSrt").href = state.srtUrl;
  $("#downloadSrt").download = "subtitles.srt";
  $("#downloadScript").href = state.scriptUrl;
  $("#downloadScript").download = "script.txt";
  $("#outputReady").hidden = false;
  $("#subtitleWarning").hidden = !state.subtitleWarning;
  $("#subtitleWarning").textContent = state.subtitleWarning;
  refreshStale();
}

function revokeOutputs() {
  for (const url of [state.videoUrl, state.srtUrl, state.scriptUrl]) {
    if (url) URL.revokeObjectURL(url);
  }
}

function refreshStale() {
  const stale = Boolean(state.videoUrl) && state.videoFingerprint !== currentFingerprint();
  $("#staleVideo").hidden = !stale;
}

async function loadImage(source) {
  const url = typeof source === "string" ? source : URL.createObjectURL(source);
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

async function canvasToImage(canvas) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  return loadImage(blob);
}

function addSlide(image, name, extracted) {
  state.slides.push({
    id: state.nextId,
    name,
    image,
    extracted: extracted || "",
    seconds: Number($("#defaultSeconds").value) || 20,
    text: "",
    instruction: "",
    notice: "",
    error: "",
    samples: null,
    sampleRate: 0,
    audioSeconds: 0,
    audioSource: "",
    audioSignature: "",
    modelVision: null,
  });
  state.nextId += 1;
}

async function ingestFiles(files) {
  const list = [...files].sort((a, b) => compareNatural(a.name, b.name));
  const created = [];
  for (const file of list) {
    if (file.size > MAX_BYTES) throw new Error(`${safeName(file.name)} 超過 150 MB。`);
    const name = safeName(file.name);
    if (/\.pdf$/i.test(name)) created.push(...await pdfSlides(file, name));
    else if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(name)) {
      const image = await loadImage(file);
      created.push({ image, name, extracted: "" });
    } else {
      throw new Error(`不支援 ${name}。`);
    }
    if (state.slides.length + created.length > MAX_SLIDES) throw new Error(`一次最多 ${MAX_SLIDES} 頁。`);
  }
  if (!created.length) throw new Error("沒有讀到任何頁面。");
  for (const item of created) addSlide(item.image, item.name, item.extracted);
}

async function pdfSlides(file, display) {
  const pdfjs = await import("pdfjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
  const data = new Uint8Array(await file.arrayBuffer());
  let pdf;
  try {
    pdf = await pdfjs.getDocument({ data }).promise;
  } catch (error) {
    if (String(error?.name || error).includes("Password")) throw new Error(`${display} 有密碼，請先解除後再上傳。`);
    throw new Error(`沒辦法打開 ${display}：${error.message || error}`);
  }
  if (!pdf.numPages) throw new Error(`${display} 沒有頁面。`);
  if (state.slides.length + pdf.numPages > MAX_SLIDES) {
    throw new Error(`一次最多 ${MAX_SLIDES} 頁。${display} 有 ${pdf.numPages} 頁。`);
  }
  const slides = [];
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const page = await pdf.getPage(number);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2.2, Math.max(1, WIDTH / Math.max(base.width, 1)));
    const viewport = page.getViewport({ scale });
    const draw = document.createElement("canvas");
    draw.width = Math.ceil(viewport.width);
    draw.height = Math.ceil(viewport.height);
    await page.render({ canvasContext: draw.getContext("2d"), viewport }).promise;
    const content = await page.getTextContent();
    let extracted = "";
    for (const item of content.items) {
      extracted += item.str || "";
      extracted += item.hasEOL ? "\n" : " ";
    }
    extracted = extracted.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 4000);
    slides.push({ image: await canvasToImage(draw), name: `${display} · 第 ${number} 頁`, extracted });
  }
  return slides;
}

const MITO_TEXT = [
  "粒線體：細胞的發電廠",
  "雙層膜：外膜包住胞器，內膜向內摺成嵴",
  "功能：把養分轉換成細胞能使用的能量",
  "自己的 DNA：可以自行複製，獨立於細胞核",
].join("\n");

const OMICS_TEXT = [
  "Clinical blood collection → Serum Separation",
  "IgG Glycomics: Protein G Purification, LC-ESI-QTOF (C18 / HILIC), G0F / G1F / G2F, Total of 14 Glycan Peaks Quantified (Targeted)",
  "Lipidomics: ESI, Quadrupole, Collision cell, MTBE, MS/MS, Total of 754 Lipid Species Profiled",
  "TG 77, PC 67, LPC 57, PE-P 53, SM 44, Other. Reflects Membrane Fluidity (PC/PE) Classes and Mitochondrial Stress",
  "Comprehensive Targeted Metabolomics: Methanol Extraction & Deproteinization, HILIC / RP LC-ESI-MS/MS",
  "Total of 127 Polar Metabolites Profiled: Amino Acids 37, NTPs 10, Glycolysis TCA NTPs 2, PPP 1, Other 30",
  "UDP-Sugar Precursors, TCA/UDP-Gal",
  "IgG G0F/G1F/G2F → Biological Aging Clock (Predicted Age vs Chronological Age) and Clinical Phenotypes: Inflammation, Metabolic Disease, Frailty",
  "Multi-Omics Data Integration & Clinical Translation",
].join("\n");

function mitochondriaCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#f7f4ee";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = "#e24a28";
  ctx.fillRect(0, 0, WIDTH, 18);
  ctx.fillStyle = "#1a1714";
  ctx.font = "72px 'Microsoft JhengHei', 'PingFang TC', sans-serif";
  ctx.fillText("粒線體：細胞的發電廠", 120, 250);
  ctx.fillStyle = "#3a332c";
  ctx.font = "42px 'Microsoft JhengHei', 'PingFang TC', sans-serif";
  ["雙層膜：外膜包住胞器，內膜向內摺成嵴", "功能：把養分轉換成細胞能使用的能量", "自己的 DNA：可以自行複製，獨立於細胞核"]
    .forEach((line, index) => ctx.fillText(line, 120, 420 + index * 110));
  return canvas;
}

async function useSample(id) {
  const label = id === "mitochondria" ? "範例一" : "範例二";
  setImportLamp("busy", `正在準備${label}`);
  clearSlides();
  if (id === "mitochondria") {
    addSlide(await canvasToImage(mitochondriaCanvas()), "範例一", MITO_TEXT);
  } else {
    addSlide(await loadImage("assets/sample-slide.jpg"), "範例二", OMICS_TEXT);
  }
  markSample(id);
  renderSlides(true);
  setImportLamp("ok", `已選${label}`);
  setStatus(`已放上${label}。接下來選風格，產生台詞。`, "ok");
}

async function importFiles(files) {
  setImportLamp("busy", "正在讀取檔案");
  try {
    clearSlides();
    markSample("");
    await ingestFiles(files);
    renderSlides(true);
    setImportLamp("ok", `已匯入 ${state.slides.length} 頁`);
    setStatus(`已讀入 ${state.slides.length} 頁。`, "ok");
  } catch (error) {
    setImportLamp("bad", "匯入失敗");
    throw error;
  }
}

function clearSlides() {
  state.slides = [];
  revokeOutputs();
  state.videoUrl = "";
  $("#outputReady").hidden = true;
}

function renderSlides(rebuild) {
  $("#slideCount").textContent = state.slides.length ? `${state.slides.length} 頁` : "尚未上傳";
  $("#slideTools").hidden = !state.slides.length;
  $("#noSlides").hidden = Boolean(state.slides.length);
  $("#deleteSession").hidden = !state.slides.length;
  const list = $("#slideList");
  if (rebuild || list.childElementCount !== state.slides.length) {
    list.replaceChildren(...state.slides.map((slide, index) => buildCard(slide, index)));
  } else {
    state.slides.forEach((slide, index) => updateCard(slide, index));
  }
  markSteps();
  refreshStale();
}

function buildCard(slide, index) {
  const card = document.createElement("article");
  card.className = "slide";
  card.dataset.id = String(slide.id);
  card.innerHTML = `
    <div class="thumb-wrap">
      <img alt="" />
      <p class="name"></p>
    </div>
    <div class="slide-main">
      <div class="slide-top">
        <label>這一頁的秒數 <input class="seconds" type="number" min="5" max="180" step="1" /></label>
        <span class="chip"></span>
      </div>
      <textarea rows="5" maxlength="8000"></textarea>
      <p class="count"></p>
      <p class="notice"></p>
      <p class="error"></p>
      <label class="instruction">這一頁的額外要求（可空白） <input class="extra" type="text" maxlength="1000" /></label>
      <div class="row">
        <button type="button" class="ghost generate">產生這一頁</button>
        <button type="button" class="ghost synth">配這一頁</button>
        <button type="button" class="ghost play">播放配音</button>
        <button type="button" class="danger delete">刪除</button>
      </div>
    </div>`;
  card.querySelector("img").src = slide.image.src;
  card.querySelector(".name").textContent = slide.name;
  const seconds = card.querySelector(".seconds");
  seconds.value = String(slide.seconds);
  seconds.addEventListener("input", () => {
    slide.seconds = clampSeconds(seconds.value);
    refreshStale();
  });
  const box = card.querySelector("textarea");
  box.value = slide.text;
  box.addEventListener("input", () => {
    slide.text = box.value;
    updateCard(slide, index);
    refreshStale();
  });
  const extra = card.querySelector(".extra");
  extra.value = slide.instruction || "";
  extra.addEventListener("input", () => { slide.instruction = extra.value; });
  card.querySelector(".generate").addEventListener("click", () => run(() => generateOne(index, Boolean(slide.text.trim()))));
  card.querySelector(".synth").addEventListener("click", () => run(() => speakOne(index)));
  card.querySelector(".play").addEventListener("click", () => playSlide(slide));
  card.querySelector(".delete").addEventListener("click", () => {
    state.slides.splice(index, 1);
    renderSlides(true);
  });
  updateCard(slide, index);
  return card;
}

function updateCard(slide, index) {
  const card = $("#slideList").querySelector(`[data-id="${slide.id}"]`);
  if (!card) return;
  const [low, high, unit] = charBudget(slide.seconds, $("#language").value);
  card.querySelector(".count").textContent = `建議約 ${low}–${high} ${unit}。目前 ${slide.text.trim().length} 字。`;
  card.querySelector(".notice").textContent = slide.notice || "";
  card.querySelector(".error").textContent = slide.error || "";
  const chip = card.querySelector(".chip");
  const stale = slide.samples && (slide.audioSource !== slide.text || slide.audioSignature !== voiceSignature());
  if (slide.error) {
    chip.textContent = "失敗";
    chip.dataset.kind = "error";
  } else if (stale) {
    chip.textContent = "配音需更新";
    chip.dataset.kind = "warn";
  } else if (slide.samples) {
    chip.textContent = `已配音 ${slide.audioSeconds.toFixed(1)} 秒`;
    chip.dataset.kind = "ok";
  } else if (slide.text.trim()) {
    chip.textContent = "尚未配音";
    chip.dataset.kind = "";
  } else {
    chip.textContent = `第 ${index + 1} 頁`;
    chip.dataset.kind = "";
  }
  const box = card.querySelector("textarea");
  if (document.activeElement !== box && box.value !== slide.text) box.value = slide.text;
  const generate = card.querySelector(".generate");
  generate.textContent = slide.text.trim() ? "重新生成" : "產生這一頁";
  card.querySelector(".play").hidden = !slide.samples;
}

function clampSeconds(value) {
  return Math.max(5, Math.min(180, Number(value) || 20));
}

function playSlide(slide) {
  if (!slide.samples) return;
  const url = URL.createObjectURL(wavBlob(slide.samples, slide.sampleRate));
  const audio = new Audio(url);
  audio.play();
}

async function generateOne(index, regenerate) {
  const slide = state.slides[index];
  slide.error = "";
  slide.notice = "";
  const model = state.models.find((item) => item.name === $("#ollamaModel").value.trim());
  slide.modelVision = provider() === "ollama" && model?.capabilitiesKnown ? model.vision : null;
  setStatus(`正在寫第 ${index + 1} 頁的台詞…`);
  const { script, source } = await generateScript(slide, index, regenerate);
  slide.text = script;
  slide.notice = source === "pdf-text" ? "這個模型不能看圖，台詞是依 PDF 文字層寫的，請對著投影片檢查。" : "";
  renderSlides(false);
  setStatus(`第 ${index + 1} 頁的台詞寫好了。可以先改字，再配音。`, "ok");
}

async function generateMissing(regenerateAll) {
  for (let index = 0; index < state.slides.length; index += 1) {
    if (state.stop) throw new Error("已停止。");
    const slide = state.slides[index];
    if (!regenerateAll && slide.text.trim()) continue;
    await generateOne(index, regenerateAll || Boolean(slide.text.trim()));
  }
}

async function speakOne(index) {
  const slide = state.slides[index];
  const text = slide.text.trim();
  if (text.length < 2) throw new Error(`第 ${index + 1} 頁還沒有台詞。`);
  const signature = voiceSignature();
  if (slide.samples && slide.audioSource === slide.text && slide.audioSignature === signature) {
    setStatus(`第 ${index + 1} 頁的配音沒有變，已略過。`, "ok");
    return;
  }
  setStatus(`正在為第 ${index + 1} 頁配音…`);
  const spoken = await synthesizeSpeech(text);
  slide.samples = spoken.samples;
  slide.sampleRate = spoken.sampleRate;
  slide.audioSeconds = spoken.duration;
  slide.audioSource = slide.text;
  slide.audioSignature = signature;
  slide.error = "";
  renderSlides(false);
  setStatus(`第 ${index + 1} 頁配音完成，長度 ${spoken.duration.toFixed(1)} 秒。`, "ok");
}

async function speakAll() {
  for (let index = 0; index < state.slides.length; index += 1) {
    if (state.stop) throw new Error("已停止。");
    await speakOne(index);
  }
}

function markSteps() {
  const hasSlides = state.slides.length > 0;
  const hasText = state.slides.some((slide) => slide.text.trim());
  const hasAudio = state.slides.some((slide) => slide.samples);
  const flags = {
    "step-upload": hasSlides,
    "step-style": true,
    "step-script": hasText,
    "step-voice": hasAudio,
    "step-out": Boolean(state.videoUrl),
  };
  for (const [id, done] of Object.entries(flags)) {
    $("#" + id).classList.toggle("is-done", done);
  }
}

function saveSettings() {
  const settings = {
    provider: provider(),
    ollamaUrl: $("#ollamaUrl").value,
    ollamaModel: $("#ollamaModel").value,
    geminiModel: $("#geminiModel").value,
    style: $("#style").value,
    language: $("#language").value,
    seconds: $("#defaultSeconds").value,
    prompt: $("#prompt").value,
    ttsEngine: ttsEngine(),
    voiceLocale: $("#voiceLocale").value,
    voice: $("#voice").value,
    voiceOverride: $("#voiceOverride").value,
    rate: $("#rate").value,
    pitch: $("#pitch").value,
    offlineVoice: $("#offlineVoice").value,
    offlineRate: $("#offlineRate").value,
    modelUrl: $("#modelUrl").value,
    ttsBase: $("#ttsBase").value,
    ttsModel: $("#ttsModel").value,
    ttsVoice: $("#ttsVoice").value,
    burn: $("#burnSub").checked,
  };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  localStorage.setItem(GEMINI_KEY, $("#geminiKey").value);
  localStorage.setItem(TTS_KEY, $("#ttsKey").value);
}

function restoreSettings() {
  $("#geminiKey").value = localStorage.getItem(GEMINI_KEY) || "";
  $("#ttsKey").value = localStorage.getItem(TTS_KEY) || "";
  const raw = localStorage.getItem(SETTINGS_KEY);
  let preferredVoice = "zh-TW-HsiaoChenNeural";
  if (!raw) {
    fillVoices(preferredVoice);
    return;
  }
  try {
    const settings = JSON.parse(raw);
    if (!settings.geminiModel || settings.geminiModel === "gemini-2.5-flash") settings.geminiModel = "gemini-3.8-flash";
    if (settings.provider) document.querySelector(`input[name=provider][value="${settings.provider}"]`).checked = true;
    const engineName = settings.ttsEngine === "builtin" ? "edge" : settings.ttsEngine;
    const engine = document.querySelector(`input[name=ttsEngine][value="${engineName}"]`);
    if (engine) engine.checked = true;
    preferredVoice = settings.voice || preferredVoice;
    for (const [id, key] of [["ollamaUrl", "ollamaUrl"], ["ollamaModel", "ollamaModel"], ["geminiModel", "geminiModel"], ["style", "style"], ["language", "language"], ["defaultSeconds", "seconds"], ["prompt", "prompt"], ["voiceLocale", "voiceLocale"], ["voiceOverride", "voiceOverride"], ["rate", "rate"], ["pitch", "pitch"], ["offlineVoice", "offlineVoice"], ["offlineRate", "offlineRate"], ["modelUrl", "modelUrl"], ["ttsBase", "ttsBase"], ["ttsModel", "ttsModel"], ["ttsVoice", "ttsVoice"]]) {
      if (settings[key] != null && $(`#${id}`)) $(`#${id}`).value = settings[key];
    }
    if (typeof settings.burn === "boolean") $("#burnSub").checked = settings.burn;
  } catch {
    /* 略過壞掉的設定 */
  }
  if (!/^[+-]\d+%$/.test($("#rate").value)) $("#rate").value = "+0%";
  if (!/^[+-]\d+Hz$/.test($("#pitch").value)) $("#pitch").value = "+0Hz";
  fillVoices(preferredVoice);
}

function syncPanels() {
  const useOllama = provider() === "ollama";
  $("#ollamaPanel").hidden = !useOllama;
  $("#geminiPanel").hidden = useOllama;
  const engine = ttsEngine();
  $("#customVoice").hidden = engine !== "custom";
  $("#edgePanel").hidden = engine !== "edge";
  $("#offlinePanel").hidden = engine !== "offline";
  $("#refreshVoices").hidden = engine !== "edge";
  const note = $("#edgeNote");
  note.hidden = engine !== "edge";
  note.textContent = edgeBrowserBlocked()
    ? "這個瀏覽器不能使用 Edge 語音。請改用 Microsoft Edge，或改選離線聲音。"
    : "聲音由微軟 Edge 語音提供，需要連上網路。";
  $("#voiceCredit").hidden = engine !== "offline" || $("#offlineVoice").value !== "tsukuyomi";
  const customPrompt = $("#style").value === "custom";
  $("#promptLabel").textContent = customPrompt ? "自訂 prompt" : "補充要求（可空白）";
}

async function refreshEncodePill() {
  const pill = $("#pillEncode");
  try {
    if (typeof VideoEncoder === "undefined") throw new Error("no encoder");
    await pickVideoCodec();
    pill.dataset.ok = "1";
    pill.textContent = "可在瀏覽器合成";
  } catch {
    pill.dataset.ok = "0";
    pill.textContent = "此瀏覽器不能合成";
  }
}

async function run(task) {
  if (state.busy) return;
  state.stop = false;
  setBusy(true);
  try {
    saveSettings();
    await task();
  } catch (error) {
    setStatus(error.message || String(error), "error");
  } finally {
    setBusy(false);
    renderSlides(false);
  }
}

function bind() {
  document.querySelectorAll("input[name=provider], input[name=ttsEngine], #style, #voiceLocale, #offlineVoice").forEach((el) => {
    el.addEventListener("change", () => {
      if (el.id === "voiceLocale") fillVoices();
      syncPanels();
      saveSettings();
      if (el.name === "provider" && provider() === "ollama") detectLocalModels();
      if (el.name === "provider" && provider() === "gemini") setLamp("idle", "尚未測試");
    });
  });
  $("#refreshVoices").addEventListener("click", () => run(async () => {
    setStatus("正在讀取聲音清單…");
    const voices = await fetchEdgeVoices();
    state.edgeVoices = voices;
    fillVoices();
    saveSettings();
    setStatus(`已讀到 ${voices.length} 個聲音。`, "ok");
  }));
  $("#ollamaUrl").addEventListener("change", () => {
    if (provider() === "ollama") detectLocalModels();
  });
  $("#toggleKey").addEventListener("click", () => {
    const input = $("#geminiKey");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    $("#toggleKey").textContent = show ? "隱藏" : "顯示";
  });
  $("#clearKey").addEventListener("click", () => {
    $("#geminiKey").value = "";
    $("#ttsKey").value = "";
    localStorage.removeItem(GEMINI_KEY);
    localStorage.removeItem(TTS_KEY);
    setStatus("已清除存在這個瀏覽器裡的金鑰。", "ok");
  });
  $("#testProvider").addEventListener("click", () => run(async () => {
    if (provider() === "gemini") {
      setLamp("busy", "正在測試 Gemini");
      try {
        await geminiGenerate("Reply with the single word OK.", null);
      } catch (error) {
        setLamp("bad", "Gemini 失敗");
        throw error;
      }
      setLamp("ok", "Gemini 可連線");
      setStatus("Gemini 連線成功。", "ok");
      return;
    }
    await detectLocalModels();
    if ($("#connLamp").dataset.state === "bad") throw new Error($("#statusLine").textContent);
  }));
  $("#fileInput").addEventListener("change", () => run(async () => {
    const files = [...$("#fileInput").files];
    $("#fileInput").value = "";
    if (!files.length) return;
    await importFiles(files);
  }));
  const zone = $("#dropzone");
  zone.addEventListener("dragover", (event) => { event.preventDefault(); zone.classList.add("drag"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("drag"));
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    zone.classList.remove("drag");
    const files = [...event.dataTransfer.files];
    if (!files.length) return;
    run(() => importFiles(files));
  });
  document.querySelectorAll(".sample-card").forEach((card) => {
    card.addEventListener("click", () => run(() => useSample(card.dataset.sample)));
  });
  $("#applySeconds").addEventListener("click", () => {
    const seconds = clampSeconds($("#defaultSeconds").value);
    state.slides.forEach((slide) => { slide.seconds = seconds; });
    renderSlides(true);
    saveSettings();
  });
  $("#generateAll").addEventListener("click", () => run(() => generateMissing(false)));
  $("#rewriteAll").addEventListener("click", () => {
    if (!window.confirm("要重寫每一頁的台詞嗎？你改過的字會被換掉。")) return;
    run(() => generateMissing(true));
  });
  $("#stopAll").addEventListener("click", () => { state.stop = true; });
  $("#deleteSession").addEventListener("click", () => {
    clearSlides();
    markSample("");
    setImportLamp("idle", "尚未匯入");
    renderSlides(true);
    setStatus("已清除這次製作。", "ok");
  });
  $("#voicePack").addEventListener("change", () => run(async () => {
    const file = $("#voicePack").files[0];
    if (!file) {
      $("#voicePackLamp").hidden = true;
      return;
    }
    const pack = await readVoicePack(file);
    setVoicePackLamp("ok", `已選擇 ${pack.name}`);
  }));
  $("#previewVoice").addEventListener("click", () => run(async () => {
    await speakPreview();
    setStatus("試聽已開始播放。", "ok");
  }));
  $("#synthAll").addEventListener("click", () => run(speakAll));
  $("#renderBtn").addEventListener("click", () => run(async () => {
    setStatus("正在合成影片…");
    const files = await renderMovie();
    showDownloads(files.mp4, files.srt, files.script);
    setStatus("影片合成好了，可以預覽或下載。", "ok");
  }));
  document.querySelectorAll("[data-goto]").forEach((button) => {
    button.addEventListener("click", () => document.getElementById(button.dataset.goto).scrollIntoView({ behavior: "smooth", block: "start" }));
  });
  document.addEventListener("input", (event) => {
    if (event.target.closest("#sec-style, #sec-voice, #sec-out")) saveSettings();
  });
}

restoreSettings();
syncPanels();
bind();
renderSlides(true);
refreshEncodePill();
if (provider() === "ollama") detectLocalModels();
