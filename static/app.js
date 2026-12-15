const SETTINGS_KEY = "slideLecture.settings.v1";
const GEMINI_KEY = "slideLecture.geminiKey";
const TTS_KEY = "slideLecture.ttsKey";
const SESSION_KEY = "slideLecture.sessionId";

const state = {
  sessionId: null,
  slides: [],
  models: [],
  voices: [],
  videoReady: false,
  videoFresh: false,
  subtitleWarning: "",
  busy: false,
  stop: false,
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
  document.querySelectorAll(".slide .generate, .slide .synth, .slide .delete").forEach((el) => {
    el.disabled = busy;
  });
}

async function parseError(res) {
  const text = await res.text();
  try {
    const data = JSON.parse(text);
    const detail = data.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      return detail.map((item) => item.msg || JSON.stringify(item)).join("；");
    }
  } catch {
    /* 保留原文 */
  }
  return text || "請求失敗";
}

async function api(url, options) {
  let res;
  try {
    res = await fetch(url, options);
  } catch {
    throw new Error("連不到本機程式。請確認啟動視窗還沒關掉。");
  }
  if (!res.ok) throw new Error(await parseError(res));
  const type = res.headers.get("content-type") || "";
  if (type.includes("json")) return res.json();
  return res;
}

function jsonOptions(method, body) {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function currentProvider() {
  return document.querySelector("input[name=provider]:checked").value;
}

function currentEngine() {
  return document.querySelector("input[name=ttsEngine]:checked").value;
}

function selectedVision() {
  const name = $("#ollamaModel").value.trim();
  const found = state.models.find((model) => model.name === name || model.name.split(":")[0] === name);
  if (!found || !found.capabilitiesKnown) return null;
  return !!found.vision;
}

function voicePayload() {
  return {
    engine: currentEngine(),
    voice: $("#voice").value,
    voice_override: $("#voiceOverride").value.trim(),
    rate: $("#rate").value,
    pitch: $("#pitch").value,
    model_path: $("#modelPath").value.trim(),
    speaker: $("#speaker").value.trim(),
    base_url: $("#ttsBase").value.trim(),
    service_model: $("#ttsModel").value.trim(),
    tts_voice: $("#ttsVoice").value.trim(),
    api_key: $("#ttsKey").value.trim(),
  };
}

function currentSig() {
  const body = voicePayload();
  if (body.engine === "edge") {
    return `edge|${body.voice_override || body.voice}|${body.rate}|${body.pitch}`;
  }
  if (body.model_path) return `piper|${body.model_path}|${body.speaker}`;
  return `openai|${body.base_url}|${body.service_model}|${body.tts_voice}`;
}

function llmPayload(extra) {
  return Object.assign(
    {
      provider: currentProvider(),
      ollama_url: $("#ollamaUrl").value.trim(),
      ollama_model: $("#ollamaModel").value.trim(),
      gemini_api_key: $("#geminiKey").value.trim(),
      gemini_model: $("#geminiModel").value.trim() || "gemini-2.5-flash",
      style: $("#style").value,
      custom_prompt: $("#prompt").value.trim(),
      language: $("#language").value,
      seconds: Number($("#defaultSeconds").value) || 20,
      previous_slide_text: "",
      current_text: "",
      regenerate: false,
      instruction: "",
      model_vision: selectedVision(),
    },
    extra,
  );
}

function budget(seconds, language) {
  const safe = Math.max(5, Math.min(180, Number(seconds) || 20));
  if (language === "en") {
    const mid = safe * 2.3;
    const low = Math.max(12, Math.round(mid * 0.8));
    const high = Math.max(low + 4, Math.round(mid * 1.15));
    return { low, high, unit: "個英文單字" };
  }
  const mid = safe * 4;
  const low = Math.max(12, Math.round(mid * 0.75));
  const high = Math.max(low + 6, Math.round(mid * 1.15));
  return { low, high, unit: "字" };
}

function countUnits(text, language) {
  if (language === "en") return text.trim() ? text.trim().split(/\s+/).length : 0;
  return [...text.replace(/\s/g, "")].length;
}

function countLabel(seconds, text) {
  const info = budget(seconds, $("#language").value);
  const count = countUnits(text, $("#language").value);
  return `${count} ${info.unit}，目標 ${info.low}–${info.high}`;
}

function saveSettings() {
  const data = {
    provider: currentProvider(),
    ollamaUrl: $("#ollamaUrl").value,
    ollamaModel: $("#ollamaModel").value,
    geminiModel: $("#geminiModel").value,
    style: $("#style").value,
    prompt: $("#prompt").value,
    language: $("#language").value,
    seconds: $("#defaultSeconds").value,
    voiceLocale: $("#voiceLocale").value,
    voice: $("#voice").value,
    voiceOverride: $("#voiceOverride").value,
    rate: $("#rate").value,
    pitch: $("#pitch").value,
    ttsEngine: currentEngine(),
    modelPath: $("#modelPath").value,
    speaker: $("#speaker").value,
    ttsBase: $("#ttsBase").value,
    ttsModel: $("#ttsModel").value,
    ttsVoice: $("#ttsVoice").value,
    burn: $("#burnSub").checked,
  };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(data));
  localStorage.setItem(GEMINI_KEY, $("#geminiKey").value);
  localStorage.setItem(TTS_KEY, $("#ttsKey").value);
}

function loadSettings() {
  $("#geminiKey").value = localStorage.getItem(GEMINI_KEY) || "";
  $("#ttsKey").value = localStorage.getItem(TTS_KEY) || "";
  const raw = localStorage.getItem(SETTINGS_KEY);
  if (!raw) return;
  try {
    const data = JSON.parse(raw);
    if (data.provider) document.querySelector(`input[name=provider][value="${data.provider}"]`).checked = true;
    if (data.ttsEngine) document.querySelector(`input[name=ttsEngine][value="${data.ttsEngine}"]`).checked = true;
    const fields = [
      ["ollamaUrl", "ollamaUrl"],
      ["ollamaModel", "ollamaModel"],
      ["geminiModel", "geminiModel"],
      ["style", "style"],
      ["prompt", "prompt"],
      ["language", "language"],
      ["defaultSeconds", "seconds"],
      ["voiceLocale", "voiceLocale"],
      ["voiceOverride", "voiceOverride"],
      ["rate", "rate"],
      ["pitch", "pitch"],
      ["modelPath", "modelPath"],
      ["speaker", "speaker"],
      ["ttsBase", "ttsBase"],
      ["ttsModel", "ttsModel"],
      ["ttsVoice", "ttsVoice"],
    ];
    fields.forEach(([id, key]) => {
      if (data[key] !== undefined && $(`#${id}`)) $(`#${id}`).value = data[key];
    });
    if (typeof data.burn === "boolean") $("#burnSub").checked = data.burn;
    state.savedVoice = data.voice || "";
  } catch {
    /* 舊設定壞掉就略過 */
  }
}

function syncPanels() {
  const gemini = currentProvider() === "gemini";
  $("#ollamaPanel").hidden = gemini;
  $("#geminiPanel").hidden = !gemini;
  const custom = currentEngine() === "custom";
  $("#edgePanel").hidden = custom;
  $("#customVoice").hidden = !custom;
  const isCustomStyle = $("#style").value === "custom";
  $("#promptLabel").textContent = isCustomStyle ? "自訂 prompt" : "補充要求（可空白）";
  $("#promptHint").textContent = isCustomStyle
    ? "這段會取代四種預設風格。字數、語言，以及「只輸出台詞」的規則仍會保留。"
    : "會附加在所選風格後面。例如：請用生物老師的口吻，先講結論。";
  updateModelHint();
}

function updateModelHint() {
  const vision = selectedVision();
  if (vision === false) {
    $("#modelHint").textContent = "這個模型不能看圖。PDF 若有文字層，仍可依文字寫台詞；掃描檔和一般圖片請改用 Gemini，或先安裝視覺模型。";
  } else if (vision === true) {
    $("#modelHint").textContent = "這個模型可以看圖。";
  } else {
    $("#modelHint").textContent = "需要視覺模型才看得懂圖片，例如 qwen2.5vl、llava、llama3.2-vision、gemma3。純文字模型只能依 PDF 文字層寫稿。";
  }
}

function setPill(id, ok, label) {
  const el = document.getElementById(id);
  el.textContent = label;
  el.dataset.ok = ok ? "1" : "0";
}

async function loadHealth() {
  try {
    const data = await api("/api/health");
    setPill("pillFfmpeg", data.ffmpeg, data.ffmpeg ? "FFmpeg 可用" : "找不到 FFmpeg");
  } catch {
    setPill("pillFfmpeg", false, "找不到 FFmpeg");
  }
}

async function loadOllamaModels() {
  try {
    const data = await api("/api/ollama/models?url=" + encodeURIComponent($("#ollamaUrl").value.trim()));
    state.models = data.models || [];
    const list = $("#ollamaModels");
    list.replaceChildren();
    state.models.forEach((model) => {
      const option = document.createElement("option");
      option.value = model.name;
      if (model.capabilitiesKnown) option.label = model.vision ? `${model.name}（可看圖）` : `${model.name}（純文字）`;
      list.append(option);
    });
    if (!$("#ollamaModel").value && state.models.length) {
      const vision = state.models.find((model) => model.vision);
      const qwen = state.models.find((model) => /qwen/i.test(model.name));
      $("#ollamaModel").value = (vision || qwen || state.models[0]).name;
    }
    const visionCount = state.models.filter((model) => model.vision).length;
    setPill("pillOllama", true, visionCount ? `Ollama · ${visionCount} 個視覺模型` : "Ollama 已連線");
    updateModelHint();
  } catch (err) {
    state.models = [];
    setPill("pillOllama", false, "Ollama 未連線");
    $("#modelHint").textContent = err.message;
  }
}

function fillVoices() {
  const locale = $("#voiceLocale").value;
  const voices = locale === "*" ? state.voices : state.voices.filter((voice) => voice.locale === locale);
  const select = $("#voice");
  const current = select.value || state.savedVoice || "zh-TW-HsiaoChenNeural";
  select.replaceChildren();
  voices.forEach((voice) => {
    const option = document.createElement("option");
    option.value = voice.shortName;
    option.textContent = `${voice.label} · ${voice.shortName}`;
    select.append(option);
  });
  if ([...select.options].some((option) => option.value === current)) select.value = current;
  else if (select.options.length) select.selectedIndex = 0;
}

async function loadVoices(refresh = false) {
  const data = await api("/api/voices" + (refresh ? "?refresh=1" : ""));
  state.voices = data.voices || [];
  fillVoices();
  if (data.source === "fallback") {
    setStatus("暫時使用內建聲音清單。若要完整清單，連上網路後按重新整理。");
  }
}

function clearLocal() {
  state.sessionId = null;
  state.slides = [];
  state.videoReady = false;
  state.videoFresh = false;
  state.subtitleWarning = "";
  sessionStorage.removeItem(SESSION_KEY);
}

function mergeSession(data, { preserveLocal = true } = {}) {
  const prev = new Map(state.slides.map((slide) => [slide.index, slide]));
  state.sessionId = data.id;
  state.videoReady = !!data.videoReady;
  state.videoFresh = !!data.videoFresh;
  state.subtitleWarning = data.subtitleWarning || "";
  state.slides = (data.slides || []).map((slide) => {
    const old = preserveLocal ? prev.get(slide.index) : null;
    return {
      index: slide.index,
      name: slide.name,
      seconds: slide.seconds,
      text: slide.text || "",
      audioReady: !!slide.audioReady,
      audioSeconds: slide.audioSeconds,
      audioSignature: slide.audioSignature || "",
      stale: !!slide.stale,
      error: slide.error || "",
      notice: slide.notice || "",
      textSource: slide.textSource || "",
      instruction: old?.instruction || "",
      audioEpoch: old?.audioEpoch || 0,
      syncedText: slide.text || "",
      serverStale: !!slide.stale,
    };
  });
  if (data.id) sessionStorage.setItem(SESSION_KEY, data.id);
}

function cardsMatch() {
  const cards = [...document.querySelectorAll("#slideList .slide")];
  if (cards.length !== state.slides.length) return false;
  return cards.every((card, index) => Number(card.dataset.index) === state.slides[index].index);
}

function adopt(data, options = {}) {
  if (!data || data.deleted || !data.id) {
    clearLocal();
    renderSlides();
    return;
  }
  mergeSession(data, options);
  if (options.rerender || !cardsMatch()) renderSlides();
  else syncCards(options);
  refreshChrome();
}

function cardOf(index) {
  return document.querySelector(`#slideList .slide[data-index="${index}"]`);
}

function readCard(index) {
  const slide = state.slides[index];
  const card = cardOf(index);
  if (!slide || !card) return slide;
  slide.text = card.querySelector("textarea").value;
  slide.seconds = Number(card.querySelector(".seconds").value) || slide.seconds;
  slide.instruction = card.querySelector(".instruction").value;
  return slide;
}

function isTextStale(slide, text) {
  if (!slide.audioReady) return false;
  if (text !== slide.syncedText) return true;
  return slide.serverStale;
}

function chipOf(slide, text) {
  if (slide.error) return { kind: "error", text: "失敗" };
  if (isTextStale(slide, text)) return { kind: "warn", text: "台詞已改，需重配" };
  if (slide.audioReady && slide.audioSignature && slide.audioSignature !== currentSig()) {
    return { kind: "warn", text: "聲音已改，需重配" };
  }
  if (slide.audioReady) {
    const hold = Math.max(Number(slide.seconds) || 0, (slide.audioSeconds || 0) + 0.35);
    return { kind: "ok", text: `語音 ${Number(slide.audioSeconds).toFixed(1)} 秒 · 畫面 ${hold.toFixed(1)} 秒` };
  }
  if (text.trim()) return { kind: "", text: "已有台詞" };
  return { kind: "", text: "尚未產生" };
}

function syncCards({ overwriteText = false } = {}) {
  state.slides.forEach((slide) => {
    const card = cardOf(slide.index);
    if (!card) return;
    const area = card.querySelector("textarea");
    const seconds = card.querySelector(".seconds");
    if (overwriteText && area.value !== slide.text) area.value = slide.text;
    if (seconds !== document.activeElement) seconds.value = String(slide.seconds);
    const liveText = area.value;
    const chip = chipOf(slide, liveText);
    const chipEl = card.querySelector(".chip");
    chipEl.textContent = chip.text;
    chipEl.dataset.kind = chip.kind;
    const error = card.querySelector(".error");
    error.textContent = slide.error || "";
    error.hidden = !slide.error;
    const notice = card.querySelector(".notice");
    notice.textContent = slide.notice || "";
    notice.hidden = !slide.notice;
    card.querySelector(".count").textContent = countLabel(seconds.value, liveText);
    card.querySelector(".generate").textContent = liveText.trim() ? "重新生成" : "產生台詞";
    const audio = card.querySelector("audio");
    if (slide.audioReady) {
      const src = `/api/sessions/${state.sessionId}/slides/${slide.index}/audio?t=${slide.audioEpoch || 1}`;
      if (audio.dataset.src !== src) {
        audio.dataset.src = src;
        audio.src = src;
      }
      audio.hidden = false;
    } else {
      audio.hidden = true;
      audio.removeAttribute("src");
      delete audio.dataset.src;
    }
  });
  refreshChrome();
}

function renderSlides() {
  const root = $("#slideList");
  root.replaceChildren();
  state.slides.forEach((slide) => root.append(buildCard(slide)));
  refreshChrome();
}

function buildCard(slide) {
  const card = document.createElement("article");
  card.className = "slide";
  card.dataset.index = String(slide.index);
  card.innerHTML = `
    <div class="thumb-wrap">
      <img alt="" />
      <p class="name"></p>
    </div>
    <div class="slide-main">
      <div class="slide-top">
        <label>這一頁秒數 <input class="seconds" type="number" min="5" max="180" step="1" /></label>
        <span class="chip"></span>
        <button type="button" class="danger delete">刪除</button>
      </div>
      <textarea rows="6" maxlength="8000"></textarea>
      <p class="count"></p>
      <p class="notice" hidden></p>
      <p class="error" hidden></p>
      <div class="row">
        <button type="button" class="ghost generate">產生台詞</button>
        <button type="button" class="ghost synth">配這一頁</button>
        <input class="instruction" type="text" maxlength="1000" placeholder="重新生成時可寫：講短一點、不要用術語" />
      </div>
      <audio controls hidden></audio>
    </div>`;
  const img = card.querySelector("img");
  img.src = `/api/sessions/${state.sessionId}/slides/${slide.index}/preview`;
  img.alt = slide.name;
  card.querySelector(".name").textContent = `第 ${slide.index + 1} 頁 · ${slide.name}`;
  card.querySelector("textarea").value = slide.text;
  card.querySelector(".seconds").value = String(slide.seconds);
  card.querySelector(".instruction").value = slide.instruction || "";
  card.querySelector("textarea").addEventListener("input", () => {
    const current = state.slides[Number(card.dataset.index)];
    if (current) current.text = card.querySelector("textarea").value;
    syncCards();
  });
  card.querySelector(".seconds").addEventListener("input", () => {
    const current = state.slides[Number(card.dataset.index)];
    if (current) current.seconds = Number(card.querySelector(".seconds").value) || current.seconds;
    syncCards();
  });
  card.querySelector(".generate").addEventListener("click", () => onGenerate(slide.index));
  card.querySelector(".synth").addEventListener("click", () => onSynth(slide.index));
  card.querySelector(".delete").addEventListener("click", () => onDelete(slide.index));
  const chip = chipOf(slide, slide.text);
  const chipEl = card.querySelector(".chip");
  chipEl.textContent = chip.text;
  chipEl.dataset.kind = chip.kind;
  card.querySelector(".count").textContent = countLabel(slide.seconds, slide.text);
  card.querySelector(".generate").textContent = slide.text.trim() ? "重新生成" : "產生台詞";
  if (slide.notice) {
    const notice = card.querySelector(".notice");
    notice.hidden = false;
    notice.textContent = slide.notice;
  }
  if (slide.error) {
    const error = card.querySelector(".error");
    error.hidden = false;
    error.textContent = slide.error;
  }
  if (slide.audioReady) {
    const audio = card.querySelector("audio");
    audio.hidden = false;
    audio.src = `/api/sessions/${state.sessionId}/slides/${slide.index}/audio?t=${slide.audioEpoch || 1}`;
  }
  return card;
}

function refreshChrome() {
  const count = state.slides.length;
  $("#slideCount").textContent = count ? `共 ${count} 頁` : "尚未上傳";
  $("#noSlides").hidden = count > 0;
  $("#slideTools").hidden = count === 0;
  $("#deleteSession").hidden = !state.sessionId;
  const texts = state.slides.map((slide) => {
    const area = cardOf(slide.index)?.querySelector("textarea");
    return area ? area.value.trim() : slide.text.trim();
  });
  const hasAllText = count > 0 && texts.every(Boolean);
  const hasAnyText = texts.some(Boolean);
  const sig = currentSig();
  const audioOk = count > 0 && state.slides.every((slide, index) => {
    return slide.audioReady && !isTextStale(slide, texts[index] || slide.text) && (!slide.audioSignature || slide.audioSignature === sig);
  });
  const flags = {
    "step-upload": count > 0,
    "step-style": hasAnyText,
    "step-script": hasAllText,
    "step-voice": audioOk,
    "step-out": state.videoReady && state.videoFresh,
  };
  let marked = false;
  Object.keys(flags).forEach((id) => {
    const el = document.getElementById(id);
    el.classList.toggle("is-done", flags[id]);
    const current = !flags[id] && !marked;
    el.classList.toggle("is-current", current);
    if (current) marked = true;
  });
  $("#outputReady").hidden = !state.videoReady;
  $("#subtitleWarning").hidden = !state.subtitleWarning;
  $("#subtitleWarning").textContent = state.subtitleWarning || "";
  $("#staleVideo").hidden = !(state.videoReady && !state.videoFresh);
  if (state.sessionId && state.videoReady) {
    const stamp = state.videoFresh ? state.sessionId : `${state.sessionId}-stale`;
    const player = $("#player");
    const src = `/api/sessions/${state.sessionId}/video?t=${stamp}`;
    if (player.dataset.src !== src) {
      player.dataset.src = src;
      player.src = src;
    }
    $("#downloadVideo").href = `/api/sessions/${state.sessionId}/download?kind=video`;
    $("#downloadSrt").href = `/api/sessions/${state.sessionId}/download?kind=srt`;
    $("#downloadScript").href = `/api/sessions/${state.sessionId}/download?kind=script`;
  }
}

async function uploadFiles(files) {
  const list = [...files].filter((file) => file && file.size >= 0);
  if (!list.length) return;
  const body = new FormData();
  list.forEach((file) => body.append("files", file));
  body.append("seconds", $("#defaultSeconds").value || "20");
  setBusy(true);
  setStatus(`正在讀取 ${list.length} 個檔案…`);
  try {
    const data = await api("/api/sessions", { method: "POST", body });
    adopt(data, { rerender: true, preserveLocal: false });
    setStatus(`已讀入 ${data.slides.length} 頁。接著可以產生台詞。`, "ok");
  } catch (err) {
    setStatus(err.message, "error");
  } finally {
    setBusy(false);
    $("#fileInput").value = "";
  }
}

async function loadSample() {
  setBusy(true);
  setStatus("正在準備範例投影片…");
  try {
    const data = await api("/api/sample-session", jsonOptions("POST", { seconds: Number($("#defaultSeconds").value) || 20 }));
    adopt(data, { rerender: true, preserveLocal: false });
    setStatus("範例已就緒。可以按產生台詞。", "ok");
  } catch (err) {
    setStatus(err.message, "error");
  } finally {
    setBusy(false);
  }
}

async function generateOne(index, opts) {
  const body = llmPayload({
    seconds: opts.seconds,
    previous_slide_text: opts.previous || "",
    current_text: opts.regenerate ? opts.current || "" : "",
    regenerate: !!opts.regenerate,
    instruction: opts.instruction || "",
    model_vision: selectedVision(),
  });
  const data = await api(`/api/sessions/${state.sessionId}/slides/${index}/script`, jsonOptions("POST", body));
  adopt(data, { overwriteText: true });
}

async function onGenerate(index) {
  if (!state.sessionId) return;
  const current = readCard(index);
  const previous = index > 0 ? readCard(index - 1).text : "";
  setBusy(true);
  setStatus(`正在寫第 ${index + 1} 頁…`);
  try {
    await generateOne(index, {
      regenerate: !!current.text.trim(),
      previous,
      current: current.text,
      instruction: current.instruction,
      seconds: current.seconds,
    });
    setStatus(`第 ${index + 1} 頁台詞已更新。可以再改，或直接配音。`, "ok");
  } catch (err) {
    setStatus(err.message, "error");
  } finally {
    setBusy(false);
  }
}

async function generateAll(rewrite) {
  if (!state.sessionId) {
    setStatus("請先上傳投影片。", "error");
    return;
  }
  if (rewrite && !window.confirm("要依目前的風格，把每一頁台詞都重寫嗎？")) return;
  state.stop = false;
  setBusy(true);
  let written = 0;
  let skipped = 0;
  let failed = 0;
  try {
    let previous = "";
    for (let index = 0; index < state.slides.length; index += 1) {
      if (state.stop) break;
      const slide = readCard(index);
      const existing = slide.text.trim();
      if (!rewrite && existing) {
        previous = existing;
        skipped += 1;
        continue;
      }
      setStatus(`正在寫第 ${index + 1} / ${state.slides.length} 頁…`);
      cardOf(index)?.scrollIntoView({ block: "nearest" });
      try {
        await generateOne(index, {
          regenerate: Boolean(rewrite && existing),
          previous,
          current: slide.text,
          instruction: slide.instruction,
          seconds: slide.seconds,
        });
        previous = state.slides[index].text;
        written += 1;
      } catch (err) {
        failed += 1;
        state.slides[index].error = err.message;
        syncCards();
        previous = existing;
      }
    }
    const stopped = state.stop ? "已停止。" : "";
    setStatus(`${stopped}新寫 ${written} 頁，略過 ${skipped} 頁${failed ? `，失敗 ${failed} 頁` : ""}。`, failed ? "error" : "ok");
  } finally {
    setBusy(false);
  }
}

async function synthOne(index) {
  const slide = readCard(index);
  if (!slide.text.trim()) throw new Error(`第 ${index + 1} 頁還沒有台詞。`);
  const body = Object.assign(voicePayload(), { text: slide.text, seconds: slide.seconds });
  const data = await api(`/api/sessions/${state.sessionId}/slides/${index}/audio`, jsonOptions("POST", body));
  mergeSession(data);
  if (state.slides[index]) state.slides[index].audioEpoch = Date.now();
  syncCards();
}

async function onSynth(index) {
  setBusy(true);
  setStatus(`正在為第 ${index + 1} 頁配音…`);
  try {
    await synthOne(index);
    setStatus(`第 ${index + 1} 頁配音完成，可以試聽。`, "ok");
  } catch (err) {
    setStatus(err.message, "error");
  } finally {
    setBusy(false);
  }
}

async function synthAll() {
  if (!state.sessionId) {
    setStatus("請先上傳投影片。", "error");
    return;
  }
  state.stop = false;
  setBusy(true);
  let done = 0;
  let skipped = 0;
  const sig = currentSig();
  try {
    for (let index = 0; index < state.slides.length; index += 1) {
      if (state.stop) break;
      const slide = readCard(index);
      if (!slide.text.trim()) throw new Error(`第 ${index + 1} 頁還沒有台詞。`);
      const fresh = slide.audioReady && !isTextStale(slide, slide.text) && slide.audioSignature === sig;
      if (fresh) {
        skipped += 1;
        continue;
      }
      setStatus(`正在配第 ${index + 1} / ${state.slides.length} 頁…`);
      cardOf(index)?.scrollIntoView({ block: "nearest" });
      await synthOne(index);
      done += 1;
    }
    const stopped = state.stop ? "已停止。" : "";
    setStatus(done === 0 && !state.stop ? "語音已經是最新的，可以直接合成影片。" : `${stopped}新配 ${done} 頁，略過 ${skipped} 頁。`, "ok");
  } catch (err) {
    setStatus(err.message, "error");
  } finally {
    setBusy(false);
  }
}

async function previewVoice() {
  setBusy(true);
  setStatus("正在試聽…");
  try {
    const res = await api("/api/voice-preview", jsonOptions("POST", voicePayload()));
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const player = $("#previewPlayer");
    player.hidden = false;
    player.src = url;
    await player.play();
    setStatus("這是目前的聲音。", "ok");
  } catch (err) {
    setStatus(err.message, "error");
  } finally {
    setBusy(false);
  }
}

async function renderVideo() {
  if (!state.sessionId) {
    setStatus("請先上傳投影片。", "error");
    return;
  }
  setBusy(true);
  setStatus("正在合成影片，頁數多的時候會久一點…");
  try {
    const data = await api(`/api/sessions/${state.sessionId}/render`, jsonOptions("POST", { burn_subtitles: $("#burnSub").checked }));
    adopt(data);
    setStatus("影片好了，可以預覽或下載。", "ok");
    $("#sec-out").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    setStatus(err.message, "error");
  } finally {
    setBusy(false);
  }
}

async function onDelete(index) {
  if (!window.confirm(`刪除第 ${index + 1} 頁？`)) return;
  setBusy(true);
  try {
    const data = await api(`/api/sessions/${state.sessionId}/slides/${index}`, { method: "DELETE" });
    adopt(data, { rerender: true, preserveLocal: false });
    setStatus(data.deleted ? "這一頁已刪除，目前沒有投影片。" : `已刪除第 ${index + 1} 頁。`, "ok");
  } catch (err) {
    setStatus(err.message, "error");
  } finally {
    setBusy(false);
  }
}

async function deleteSession() {
  if (!state.sessionId || !window.confirm("清除這次的投影片、台詞和影片？")) return;
  setBusy(true);
  try {
    await api(`/api/sessions/${state.sessionId}`, { method: "DELETE" });
    clearLocal();
    renderSlides();
    $("#player").removeAttribute("src");
    setStatus("已清除。可以重新上傳。", "ok");
  } catch (err) {
    setStatus(err.message, "error");
  } finally {
    setBusy(false);
  }
}

async function applySeconds() {
  const seconds = Number($("#defaultSeconds").value);
  if (!state.sessionId) {
    setStatus("請先上傳投影片。秒數會在上傳時套用。", "error");
    return;
  }
  setBusy(true);
  try {
    const data = await api(`/api/sessions/${state.sessionId}/seconds`, jsonOptions("PUT", { seconds }));
    adopt(data);
    setStatus(`已把每頁秒數改成 ${seconds} 秒。已寫好的台詞不會自動變長，需要的話請重寫。`, "ok");
  } catch (err) {
    setStatus(err.message, "error");
  } finally {
    setBusy(false);
  }
}

async function testProvider() {
  setBusy(true);
  setStatus("正在測試連線…");
  try {
    if (currentProvider() === "ollama") {
      const data = await api("/api/ollama/ping", jsonOptions("POST", {
        url: $("#ollamaUrl").value.trim(),
        model: $("#ollamaModel").value.trim(),
      }));
      state.models = data.models || state.models;
      const vision = (data.models || []).filter((model) => model.vision).map((model) => model.name);
      setStatus(vision.length ? `Ollama 已連線。可看圖的模型：${vision.join("、")}` : "Ollama 已連線。目前沒有可看圖的模型；有文字層的 PDF 仍可寫台詞。", "ok");
      await loadOllamaModels();
    } else {
      await api("/api/gemini/ping", jsonOptions("POST", {
        api_key: $("#geminiKey").value.trim(),
        model: $("#geminiModel").value.trim(),
      }));
      setStatus("Gemini 已連線。", "ok");
    }
  } catch (err) {
    setStatus(err.message, "error");
  } finally {
    setBusy(false);
  }
}

async function restoreSession() {
  const id = sessionStorage.getItem(SESSION_KEY);
  if (!id) return;
  try {
    const data = await api(`/api/sessions/${id}`);
    adopt(data, { rerender: true, preserveLocal: false });
    setStatus("已恢復上次還沒清掉的製作。", "ok");
  } catch {
    sessionStorage.removeItem(SESSION_KEY);
  }
}

function bind() {
  document.querySelectorAll("[data-goto]").forEach((button) => {
    button.addEventListener("click", () => {
      document.getElementById(button.dataset.goto).scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });
  document.querySelectorAll("input[name=provider], input[name=ttsEngine], #style").forEach((el) => {
    el.addEventListener("change", () => {
      syncPanels();
      saveSettings();
      refreshChrome();
    });
  });
  ["ollamaUrl", "ollamaModel", "geminiKey", "geminiModel", "prompt", "language", "defaultSeconds", "voiceLocale", "voice", "voiceOverride", "rate", "pitch", "modelPath", "speaker", "ttsBase", "ttsModel", "ttsVoice", "ttsKey", "burnSub"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("change", () => {
      saveSettings();
      if (id === "ollamaModel") updateModelHint();
      if (id === "voiceLocale") fillVoices();
      if (id === "language") syncCards();
      refreshChrome();
    });
    el.addEventListener("input", () => {
      if (id === "ollamaModel") updateModelHint();
      if (id === "prompt" || id === "defaultSeconds") return;
    });
  });
  $("#ollamaUrl").addEventListener("change", () => loadOllamaModels());
  $("#fileInput").addEventListener("change", () => uploadFiles($("#fileInput").files));
  $("#sampleBtn").addEventListener("click", loadSample);
  $("#testProvider").addEventListener("click", testProvider);
  $("#clearKey").addEventListener("click", () => {
    $("#geminiKey").value = "";
    $("#ttsKey").value = "";
    localStorage.removeItem(GEMINI_KEY);
    localStorage.removeItem(TTS_KEY);
    saveSettings();
    setStatus("已清除存在這個瀏覽器裡的金鑰。", "ok");
  });
  $("#toggleKey").addEventListener("click", () => {
    const input = $("#geminiKey");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    $("#toggleKey").textContent = show ? "隱藏" : "顯示";
  });
  $("#applySeconds").addEventListener("click", applySeconds);
  $("#generateAll").addEventListener("click", () => generateAll(false));
  $("#rewriteAll").addEventListener("click", () => generateAll(true));
  $("#stopAll").addEventListener("click", () => {
    state.stop = true;
    setStatus("正在停止，等這一頁完成…");
  });
  $("#deleteSession").addEventListener("click", deleteSession);
  $("#previewVoice").addEventListener("click", previewVoice);
  $("#refreshVoices").addEventListener("click", async () => {
    setBusy(true);
    try {
      await loadVoices(true);
      setStatus("聲音清單已更新。", "ok");
    } catch (err) {
      setStatus(err.message, "error");
    } finally {
      setBusy(false);
    }
  });
  $("#synthAll").addEventListener("click", synthAll);
  $("#renderBtn").addEventListener("click", renderVideo);
  const drop = $("#dropzone");
  ["dragenter", "dragover"].forEach((name) => {
    drop.addEventListener(name, (event) => {
      event.preventDefault();
      drop.classList.add("drag");
    });
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("drag"));
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    drop.classList.remove("drag");
    uploadFiles(event.dataTransfer.files);
  });
  window.addEventListener("dragover", (event) => event.preventDefault());
  window.addEventListener("drop", (event) => event.preventDefault());
  window.addEventListener("beforeunload", (event) => {
    if (state.busy) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
}

async function init() {
  loadSettings();
  syncPanels();
  bind();
  await loadHealth();
  await Promise.allSettled([loadVoices(false), loadOllamaModels(), restoreSession()]);
  refreshChrome();
}

init();
