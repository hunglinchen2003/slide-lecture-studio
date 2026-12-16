const $ = (sel) => document.querySelector(sel);

const EXAMPLES = [
  "粒線體是細胞的發電廠。它有雙層膜，也能自己複製。",
  "今天這張投影片的重點，在左上角的標題。",
  "兩組數據有明顯差異，請先看中間那一欄。",
  "樣本數是一百二十七，請把這個數字記下來。",
  "如果前提改變，後面的結論也要跟著改。",
  "下一步我們用圖來說明，為什麼會出現這個結果。",
  "這不是唯一的解釋，還需要更多證據。",
  "右下角的曲線先上升，接著慢慢下降。",
  "總結來說，這個方法可行，但仍然有限制。",
  "謝謝大家。若有問題，我們現在可以一起討論。",
];

const state = {
  voices: [],
  current: "",
  pending: null,
  recorder: null,
  chunks: [],
  training: false,
};

function setStatus(message, kind = "") {
  const line = $("#statusLine");
  line.textContent = message;
  line.dataset.kind = kind;
}

function setLamp(id, lampState, text) {
  $(id).dataset.state = lampState;
  $(id === "#engineLamp" ? "#engineLampText" : "#clipLampText").textContent = text;
}

async function api(path, options = {}) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || `請求失敗（${response.status}）`);
  return data;
}

function selectedVoice() {
  return state.voices.find((voice) => voice.id === state.current) || null;
}

function renderVoices() {
  const select = $("#voiceSelect");
  select.replaceChildren();
  if (!state.voices.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "還沒有聲音";
    select.append(option);
    state.current = "";
  } else {
    for (const voice of state.voices) {
      const option = document.createElement("option");
      option.value = voice.id;
      const mark = voice.status === "ready" ? "已訓練" : "收集中";
      option.textContent = `${voice.name} · ${mark} · ${voice.duration} 秒`;
      select.append(option);
    }
    if (!state.voices.some((voice) => voice.id === state.current)) state.current = state.voices[0].id;
    select.value = state.current;
  }
  renderClips();
  renderExamples();
  const voice = selectedVoice();
  $("#deleteVoice").disabled = !voice || state.training;
  const ready = voice?.status === "ready";
  $("#connectBox").hidden = !ready;
  $("#modelName").textContent = voice?.name || "";
  if (!state.training) {
    if (ready) showTrain("ok", "訓練結束", 100, `${voice.name} 可以下載，並上傳到講解網站。`);
    else showTrain("idle", "尚未訓練", 0, voice ? `已收集 ${voice.duration} 秒，滿 6 秒後可以訓練。` : "");
  }
  const lampText = !voice
    ? "尚未加入錄音"
    : ready
      ? `已訓練 ${voice.name}，共 ${voice.duration} 秒`
      : `已收集 ${voice.duration} 秒`;
  setLamp("#clipLamp", ready ? "ok" : voice ? "busy" : "idle", lampText);
}

function renderExamples() {
  const list = $("#examples");
  const recorded = new Set((selectedVoice()?.clips || []).map((clip) => clip.text));
  list.replaceChildren();
  EXAMPLES.forEach((sentence, index) => {
    const used = recorded.has(sentence);
    const item = document.createElement("li");
    if (used) item.classList.add("is-recorded");
    const mark = document.createElement("span");
    mark.className = "mark";
    mark.textContent = used ? "已錄" : String(index + 1);
    const button = document.createElement("button");
    button.type = "button";
    button.className = used ? "example is-recorded" : "example";
    button.textContent = sentence;
    button.addEventListener("click", () => {
      $("#transcript").value = sentence;
      setStatus(`已填入第 ${index + 1} 句。請照著這句錄音。`, "ok");
    });
    item.append(mark, button);
    list.append(item);
  });
}

function renderClips() {
  const list = $("#clipList");
  const voice = selectedVoice();
  list.replaceChildren();
  for (const clip of voice?.clips || []) {
    const item = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = `${clip.duration} 秒 · ${clip.text}`;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "刪除";
    button.addEventListener("click", () => removeClip(clip.id));
    item.append(text, button);
    list.append(item);
  }
}

async function refresh() {
  const status = await api("/api/status");
  $("#serviceUrl").textContent = status.service;
  setLamp("#engineLamp", status.ready ? "ok" : "idle", status.detail);
  state.voices = await api("/api/voices");
  renderVoices();
}

function holdPending(blob, seconds) {
  state.pending = blob;
  const player = $("#pendingPlayer");
  player.hidden = false;
  player.src = URL.createObjectURL(blob);
  $("#addClip").disabled = false;
  setStatus(`這句約 ${seconds.toFixed(1)} 秒。確認逐字稿後按「加入這一句」。`, "ok");
}

async function blobToWav(blob) {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const rate = 24000;
    const length = Math.max(1, Math.round(decoded.duration * rate));
    const offline = new OfflineAudioContext(1, length, rate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    return { wav: encodeWav(rendered.getChannelData(0), rate), seconds: decoded.duration };
  } finally {
    await context.close();
  }
}

function encodeWav(samples, sampleRate) {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const write = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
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

async function startRecord() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  state.chunks = [];
  state.recorder = new MediaRecorder(stream);
  state.recorder.addEventListener("dataavailable", (event) => {
    if (event.data.size) state.chunks.push(event.data);
  });
  state.recorder.addEventListener("stop", async () => {
    stream.getTracks().forEach((track) => track.stop());
    $("#recordBtn").textContent = "開始錄音";
    try {
      const blob = new Blob(state.chunks, { type: state.recorder.mimeType || "audio/webm" });
      const converted = await blobToWav(blob);
      holdPending(converted.wav, converted.seconds);
    } catch (error) {
      setStatus(error.message || "錄音轉檔失敗。", "error");
    }
  });
  state.recorder.start();
  $("#recordBtn").textContent = "停止錄音";
  setStatus("正在錄音…再按一次停止。");
}

async function addCurrentClip() {
  const voice = selectedVoice();
  if (!voice) throw new Error("請先建立一個聲音。");
  if (!state.pending) throw new Error("請先錄音或上傳聲音檔。");
  const transcript = $("#transcript").value.trim();
  if (transcript.length < 2) throw new Error("請先填這一句的逐字稿。");
  const body = new FormData();
  body.append("text", transcript);
  body.append("file", state.pending, "clip.wav");
  const updated = await api(`/api/voices/${voice.id}/clips`, { method: "POST", body });
  replaceVoice(updated);
  state.pending = null;
  $("#addClip").disabled = true;
  $("#pendingPlayer").hidden = true;
  $("#transcript").value = "";
  setStatus("這一句已加入。可以繼續錄下一句，或開始訓練。", "ok");
}

async function deleteVoice() {
  const voice = selectedVoice();
  if (!voice) throw new Error("沒有可刪除的聲音。");
  if (state.training) throw new Error("這個聲音正在訓練，請等訓練結束再刪除。");
  const agreed = window.confirm(`要刪除「${voice.name}」和全部錄音嗎？刪除後不能還原。`);
  if (!agreed) return;
  await api(`/api/voices/${voice.id}`, { method: "DELETE" });
  state.voices = state.voices.filter((item) => item.id !== voice.id);
  state.current = state.voices[0]?.id || "";
  renderVoices();
  setStatus(`已刪除「${voice.name}」。`, "ok");
}

async function removeClip(clipId) {
  const voice = selectedVoice();
  if (!voice) return;
  const updated = await api(`/api/voices/${voice.id}/clips/${clipId}`, { method: "DELETE" });
  replaceVoice(updated);
}

function replaceVoice(voice) {
  const index = state.voices.findIndex((item) => item.id === voice.id);
  if (index >= 0) state.voices[index] = voice;
  else state.voices.unshift(voice);
  state.current = voice.id;
  renderVoices();
}

function showTrain(lampState, title, percent, detail) {
  const bounded = Math.max(0, Math.min(100, Number(percent) || 0));
  $("#trainLamp").dataset.state = lampState;
  $("#trainLampText").textContent = lampState === "busy" ? `${title} ${bounded}%` : title;
  const bar = $("#trainProgress");
  bar.hidden = lampState === "idle";
  bar.dataset.state = lampState;
  $("#trainProgressBar").style.width = `${bounded}%`;
  $("#trainDetail").textContent = detail || "";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function trainVoice() {
  const voice = selectedVoice();
  if (!voice) throw new Error("請先建立一個聲音。");
  state.training = true;
  $("#trainBtn").disabled = true;
  showTrain("busy", "訓練中", 0, "準備錄音");
  try {
    await api(`/api/voices/${voice.id}/train`, { method: "POST" });
    const updated = await waitForTrain(voice.id);
    replaceVoice(updated);
    showTrain("ok", "訓練結束", 100, `「${updated.name}」訓練結束，可以下載聲音模型。`);
    setStatus(`「${updated.name}」訓練結束。請下載聲音模型，再上傳到講解網站。`, "ok");
  } catch (error) {
    showTrain("bad", "訓練失敗", 0, error.message);
    throw error;
  } finally {
    state.training = false;
    $("#trainBtn").disabled = false;
  }
}

async function waitForTrain(voiceId) {
  for (let attempt = 0; attempt < 240; attempt += 1) {
    const job = await api(`/api/voices/${voiceId}/train`);
    if (job.state === "done" && job.voice) return job.voice;
    if (job.state === "error") throw new Error(job.message || "訓練失敗。");
    showTrain("busy", "訓練中", job.percent || 0, job.message || "訓練中");
    await sleep(250);
  }
  throw new Error("訓練逾時。請再按一次訓練。");
}

async function downloadModel() {
  const voice = selectedVoice();
  if (!voice || voice.status !== "ready") throw new Error("請先訓練這個聲音。");
  const response = await fetch(`/api/voices/${voice.id}/model`);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.detail || "下載失敗。");
  }
  const blob = await response.blob();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${voice.name}.slidevoice.json`;
  link.click();
  setStatus(`已下載「${voice.name}.slidevoice.json」。到講解網站上傳這個檔。`, "ok");
}

async function previewVoice() {
  const voice = selectedVoice();
  if (!voice || voice.status !== "ready") throw new Error("請先訓練這個聲音。");
  setLamp("#engineLamp", "busy", "正在用你的聲音試聽，第一次會下載模型");
  let audio;
  try {
    audio = await fetch(`/api/voices/${voice.id}/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: $("#previewText").value.trim() }),
    });
  } catch (error) {
    setLamp("#engineLamp", "bad", "連不到語音引擎");
    throw error;
  }
  if (!audio.ok) {
    const data = await audio.json().catch(() => ({}));
    setLamp("#engineLamp", "bad", data.detail || "試聽失敗");
    throw new Error(data.detail || "試聽失敗。");
  }
  const player = $("#previewPlayer");
  player.hidden = false;
  player.src = URL.createObjectURL(await audio.blob());
  await player.play();
  setLamp("#engineLamp", "ok", "語音引擎已載入");
  setStatus("試聽已開始播放。", "ok");
}

function bind() {
  $("#createVoice").addEventListener("click", () => run(async () => {
    const voice = await api("/api/voices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: $("#voiceName").value }),
    });
    replaceVoice(voice);
    $("#voiceName").value = "";
    setStatus(`已建立「${voice.name}」。接著加入錄音。`, "ok");
  }));
  $("#voiceSelect").addEventListener("change", () => {
    state.current = $("#voiceSelect").value;
    renderVoices();
  });
  $("#deleteVoice").addEventListener("click", () => run(deleteVoice));
  $("#recordBtn").addEventListener("click", () => run(async () => {
    if (state.recorder && state.recorder.state === "recording") {
      state.recorder.stop();
      return;
    }
    await startRecord();
  }));
  $("#fileInput").addEventListener("change", () => run(async () => {
    const file = $("#fileInput").files[0];
    $("#fileInput").value = "";
    if (!file) return;
    const converted = await blobToWav(file);
    holdPending(converted.wav, converted.seconds);
  }));
  $("#addClip").addEventListener("click", () => run(addCurrentClip));
  $("#trainBtn").addEventListener("click", () => run(trainVoice));
  $("#downloadModel").addEventListener("click", () => run(downloadModel));
  $("#previewBtn").addEventListener("click", () => run(previewVoice));
  $("#copyUrl").addEventListener("click", () => run(async () => {
    await navigator.clipboard.writeText($("#serviceUrl").textContent);
    setStatus("已複製服務位址。", "ok");
  }));
}

async function run(task) {
  try {
    await task();
  } catch (error) {
    setStatus(error.message || String(error), "error");
  }
}

bind();
refresh().catch((error) => setStatus(error.message, "error"));
