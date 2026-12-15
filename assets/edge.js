const TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const GEC_VERSION = "2-143.0.3650.75";
const WIN_EPOCH = 11644473600;
const MASK = 0xffffffffn;

const SHA_INITIAL = bigWords(
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
);
const SHA_STATE = bigWords(
  0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a,
  0x6c006f49, 0x04bd35ab, 0xfeb0a7e4, 0x03effbd2,
);
const SHA_SCHEDULE = bigWords(
  0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba,
  0xa622ee8c, 0xd1dd9491, 0xc0dd25a0, 0xf9e70ab6,
  0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33,
  0xd258b060, 0x72766564,
);
const SHA_K = bigWords(
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
);
const SHA_ADJUST = 0xc9dc06a7n;
const SHA_BLOCK_K = SHA_K.slice();
SHA_BLOCK_K[14] = SHA_ADJUST;
const SIGMA0_ADJUST = 0x059c0b80n;
const SIGMA1_ADJUST = 0x000b92c0n;

const CS64_ROWS = [
  [0xe82e91b1n, 0xb32700d0n],
  [0x44de24c6n, 0x88dff51dn],
  [0x3beb65bcn, 0x29514038n],
  [0xc89c5933n, 0xb328cbdfn],
  [0x8d1ec211n, 0xd405b4d5n],
  [0x314ef5d5n, 0x26e55f3cn],
  [0xe92491b1n, 0x607801c6n],
  [0xf0a5b9d5n, 0x82b2c1fbn],
  [0x06064cf3n, 0xfa51a3dan],
  [0xda79fa60n, 0x207cc464n],
  [0xbed20560n, 0x3c3c74f3n],
  [0x89f9c9f8n, 0xd2d14b61n],
  [0x35fa38c6n, 0xbb04a2c1n],
  [0xcb49e3c6n, 0xc5626167n],
];

export const CURATED_VOICES = [
  { name: "zh-TW-HsiaoChenNeural", locale: "zh-TW", label: "曉臻（台灣女聲）" },
  { name: "zh-TW-HsiaoYuNeural", locale: "zh-TW", label: "曉雨（台灣女聲）" },
  { name: "zh-TW-YunJheNeural", locale: "zh-TW", label: "雲哲（台灣男聲）" },
  { name: "zh-HK-HiuMaanNeural", locale: "zh-HK", label: "曉曼（香港女聲）" },
  { name: "zh-HK-HiuGaaiNeural", locale: "zh-HK", label: "曉佳（香港女聲）" },
  { name: "zh-HK-WanLungNeural", locale: "zh-HK", label: "雲龍（香港男聲）" },
  { name: "zh-CN-XiaoxiaoNeural", locale: "zh-CN", label: "曉曉（大陸女聲）" },
  { name: "zh-CN-XiaoyiNeural", locale: "zh-CN", label: "曉伊（大陸女聲）" },
  { name: "zh-CN-YunjianNeural", locale: "zh-CN", label: "雲健（大陸男聲）" },
  { name: "zh-CN-YunxiNeural", locale: "zh-CN", label: "雲希（大陸男聲）" },
  { name: "zh-CN-YunyangNeural", locale: "zh-CN", label: "雲揚（大陸男聲）" },
  { name: "en-US-JennyNeural", locale: "en-US", label: "Jenny（美國女聲）" },
  { name: "en-US-GuyNeural", locale: "en-US", label: "Guy（美國男聲）" },
  { name: "en-US-AriaNeural", locale: "en-US", label: "Aria（美國女聲）" },
  { name: "ja-JP-NanamiNeural", locale: "ja-JP", label: "七海（日文女聲）" },
  { name: "ja-JP-KeitaNeural", locale: "ja-JP", label: "圭太（日文男聲）" },
];

const CURATED_LABELS = new Map(CURATED_VOICES.map((voice) => [voice.name, voice.label]));
const LOCALE_RANK = { "zh-TW": 0, "zh-HK": 1, "zh-CN": 2, "en-US": 3, "en-GB": 4, "ja-JP": 5 };

function bigWords(...values) {
  return values.map((value) => BigInt(value));
}

function u32(value) {
  return value & MASK;
}

function rol16(value) {
  const bits = u32(value);
  return u32((bits << 16n) | (bits >> 16n));
}

function sigma0(value) {
  const bits = u32(value);
  return u32((bits >> 7n) ^ (bits << 25n) ^ (bits >> 18n) ^ (bits << 14n) ^ (bits >> 3n));
}

function sigma1(value) {
  const bits = u32(value);
  return u32((bits >> 17n) ^ (bits << 15n) ^ (bits >> 19n) ^ (bits << 13n) ^ (bits >> 10n));
}

function expandWords(words, firstWord) {
  for (let index = firstWord; index < 64; index += 1) {
    const older = words[index - 2];
    const newer = words[index - 15];
    const high = (older >> 17n) ^ (older << 15n) ^ (older >> 19n) ^ (older << 13n) ^ (older >> 10n);
    const low = (newer >> 7n) ^ (newer << 25n) ^ (newer >> 18n) ^ (newer << 14n) ^ (newer >> 3n);
    words.push(u32(high + words[index - 7] + low + words[index - 16]));
  }
}

function mixRounds(state, words, firstRound) {
  let [a, b, c, d, e, f, g, h] = state;
  const constants = firstRound === 14 ? SHA_BLOCK_K : SHA_K;
  for (let index = firstRound; index < 64; index += 1) {
    const spunE = e * 0x100000001n;
    const spunA = a * 0x100000001n;
    const mixed = h
      + ((spunE >> 6n) ^ (spunE >> 11n) ^ (spunE >> 25n))
      + (g ^ (e & (f ^ g)))
      + constants[index]
      + words[index];
    const other = ((spunA >> 2n) ^ (spunA >> 13n) ^ (spunA >> 22n)) + ((a & b) | (c & (a | b)));
    const nextA = u32(mixed + other);
    const nextE = u32(d + mixed);
    h = g;
    g = f;
    f = e;
    e = nextE;
    d = c;
    c = b;
    b = a;
    a = nextA;
  }
  return [a, b, c, d, e, f, g, h];
}

function readBe(bytes, offset, count) {
  let value = 0n;
  for (let index = 0; index < count; index += 1) value = (value << 8n) | BigInt(bytes[offset + index]);
  return value;
}

function openingState(prefix) {
  const words = Array(14).fill(0n);
  words.push(readBe(prefix, 0, 3));
  words.push(readBe(prefix, 3, 4));
  for (let index = 16; index < 30; index += 1) {
    let value = SHA_SCHEDULE[index - 16];
    if (index - 2 >= 14) {
      const spun = sigma1(words[index - 2]);
      value += index === 16 ? (spun ^ SIGMA1_ADJUST) : spun;
    }
    if (index - 7 >= 14) value += words[index - 7];
    if (index - 15 >= 14) {
      const spun = sigma0(words[index - 15]);
      value += index === 29 ? (spun ^ SIGMA0_ADJUST) : spun;
    }
    words.push(u32(value));
  }
  words.push(u32(sigma1(words[28]) + words[23] + sigma0(words[15]) + words[14] + SHA_ADJUST - SHA_K[14]));
  expandWords(words, 31);
  const mixed = mixRounds(SHA_STATE, words, 14);
  return SHA_INITIAL.map((word, index) => u32(word + mixed[index]));
}

function sha256Token(bytes) {
  const bitLength = 57 + bytes.length;
  const tail = bytes.subarray(7);
  const pad = ((55 - bitLength) % 64 + 64) % 64;
  const padded = new Uint8Array(tail.length + 1 + pad + 8);
  padded.set(tail, 0);
  padded[tail.length] = 0x80;
  new DataView(padded.buffer).setBigUint64(padded.length - 8, BigInt(bitLength) * 8n);
  let state = openingState(bytes.subarray(0, 7));
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words = [];
    for (let index = 0; index < 16; index += 1) words.push(readBe(padded, offset + index * 4, 4));
    expandWords(words, 16);
    const mixed = mixRounds(state, words, 0);
    state = state.map((word, index) => u32(word + mixed[index]));
  }
  const digest = new Uint8Array(32);
  const view = new DataView(digest.buffer);
  state.forEach((word, index) => view.setUint32(index * 4, Number(word)));
  return digest;
}

function evenWords(bytes) {
  const words = [];
  const width = bytes.length + ((4 - (bytes.length % 4)) % 4);
  for (let offset = 0; offset < width; offset += 4) {
    let word = 0n;
    for (let index = 0; index < 4; index += 1) word |= BigInt(bytes[offset + index] || 0) << BigInt(index * 8);
    words.push(word);
  }
  if (words.length % 2) words.push(0n);
  return words;
}

function cs64Words(data, digest) {
  const keyA = (BigInt(digest[0]) | (BigInt(digest[1]) << 8n) | (BigInt(digest[2]) << 16n) | (BigInt(digest[3]) << 24n) | 1n) & MASK;
  const keyB = (BigInt(digest[4]) | (BigInt(digest[5]) << 8n) | (BigInt(digest[6]) << 16n) | (BigInt(digest[7]) << 24n) | 1n) & MASK;
  const factors = [u32(keyA * 0x82893933n), u32(keyB * 0x82893933n)];
  const terms = CS64_ROWS.map(([coefficient], index) => u32(coefficient * factors[index % 2]));
  const offsets = CS64_ROWS.map(([, offset]) => offset);
  const seeded = new Uint8Array(data.length + 1);
  seeded.set(data, 1);
  evenWords(seeded).forEach((word, index) => {
    let term = word * (index % 2 === 0 ? keyA : keyB);
    let offset = rol16(word) * (index % 2 === 0 ? 0xef0569fbn : 0xc31713dbn);
    if (index === 0) {
      term += 0xf2f90b1an * factors[0];
      offset += 0x0b1a0000n;
    }
    terms.push(u32(term));
    offsets.push(u32(offset));
  });
  let swapAcc = 0n;
  let swapLast = 0n;
  let state = 0n;
  let acc = 0n;
  for (let index = 0; index < terms.length; index += 2) {
    const left = terms[index];
    const right = terms[index + 1];
    let turned = rol16(u32(offsets[index] + left));
    let product = u32(turned * 0x76f50f34n);
    swapAcc = u32(swapAcc + u32(rol16(product) * 0xc3efea97n + product));
    turned = rol16(u32(offsets[index + 1] + right));
    product = u32(turned * 0x1881ce3cn);
    swapLast = u32(rol16(product) * 0x35bd1ec9n + product);
    swapAcc = u32(swapAcc + swapLast);
    state = u32(state * keyA + left);
    state = u32(rol16(state) * 0xcf98b111n);
    state = u32(rol16(state) * 0x87085b9fn);
    state = u32(rol16(state) * 0x12ceb96dn);
    state = u32(rol16(state) * 0x257e1d83n);
    acc += state;
    let folded = u32(state * keyB + right);
    folded = u32(rol16(folded) * 0xa27416f5n);
    folded = u32(rol16(folded) * 0xd38396ffn);
    state = u32(rol16(u32(rol16(folded) * 0x7c932b89n)) * 0xbfa49f69n);
    acc = u32(acc + state);
  }
  return [u32(swapLast ^ state), u32(swapAcc ^ acc)];
}

function hexUpper(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function tokenMaterial(unixSeconds) {
  let ticks = Math.floor(Number(unixSeconds));
  ticks += WIN_EPOCH;
  ticks -= ticks % 300;
  ticks *= 1e7;
  return `${ticks.toFixed(0)}${TOKEN}`;
}

export function secMsGecV2(unixSeconds = Date.now() / 1000) {
  const bytes = new TextEncoder().encode(tokenMaterial(unixSeconds));
  const digest = sha256Token(bytes);
  const pair = cs64Words(bytes, digest);
  const packed = new Uint8Array(8);
  const view = new DataView(packed.buffer);
  view.setUint32(0, Number(pair[0]), true);
  view.setUint32(4, Number(pair[1]), true);
  return `${hexUpper(packed)}-${hexUpper(digest)}`;
}

function escapeXml(text) {
  return text.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
  }[char]));
}

function spokenText(text) {
  return [...text].map((char) => {
    const code = char.codePointAt(0);
    if ((code >= 0 && code <= 8) || (code >= 11 && code <= 12) || (code >= 14 && code <= 31)) return " ";
    return char;
  }).join("");
}

function edgeDate() {
  const now = new Date();
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (value) => String(value).padStart(2, "0");
  return `${days[now.getUTCDay()]} ${months[now.getUTCMonth()]} ${pad(now.getUTCDate())} ${now.getUTCFullYear()} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`;
}

function connectionId() {
  return crypto.randomUUID().replace(/-/g, "");
}

function endpointUrls(token) {
  const version = encodeURIComponent(GEC_VERSION);
  const gec = encodeURIComponent(token);
  const id = connectionId();
  return [
    `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TOKEN}&ConnectionId=${id}&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=${version}`,
    `wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1?Ocp-Apim-Subscription-Key=${TOKEN}&ConnectionId=${connectionId()}&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=${version}`,
  ];
}

function speechConfig() {
  return `X-Timestamp:${edgeDate()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`;
}

function ssmlMessage(text, voice, rate, pitch) {
  const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${escapeXml(voice)}'><prosody pitch='${pitch}' rate='${rate}' volume='+0%'>${escapeXml(spokenText(text))}</prosody></voice></speak>`;
  return `X-RequestId:${connectionId()}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${edgeDate()}Z\r\nPath:ssml\r\n\r\n${ssml}`;
}

function headerMap(bytes) {
  const headers = {};
  new TextDecoder().decode(bytes).split("\r\n").forEach((line) => {
    const cut = line.indexOf(":");
    if (cut > 0) headers[line.slice(0, cut)] = line.slice(cut + 1);
  });
  return headers;
}

function audioPayload(buffer) {
  if (buffer.byteLength < 2) return new Uint8Array(0);
  const view = new DataView(buffer);
  const headerLength = view.getUint16(0);
  if (headerLength > buffer.byteLength) return new Uint8Array(0);
  const headers = headerMap(new Uint8Array(buffer, 0, headerLength));
  if ((headers.Path || "").trim() !== "audio") {
    const text = new TextDecoder().decode(new Uint8Array(buffer, 2, Math.min(headerLength, buffer.byteLength - 2)));
    const shifted = headerMap(new TextEncoder().encode(text));
    if ((shifted.Path || "").trim() !== "audio") return new Uint8Array(0);
    Object.assign(headers, shifted);
  }
  const contentType = (headers["Content-Type"] || "").trim();
  const start = headerLength + 2;
  if (!contentType) return new Uint8Array(0);
  if (!contentType.includes("audio/mpeg") || start > buffer.byteLength) return new Uint8Array(0);
  return new Uint8Array(buffer.slice(start));
}

function textPath(data) {
  const marker = data.indexOf("\r\n\r\n");
  const head = marker === -1 ? data : data.slice(0, marker);
  return (headerMap(new TextEncoder().encode(head)).Path || "").trim();
}

function speakOnce(url, request) {
  return new Promise((resolve, reject) => {
    let socket;
    const pieces = [];
    let settled = false;
    const finish = (error, audio) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try { socket.close(); } catch { /* already closed */ }
      if (error) reject(error);
      else resolve(audio);
    };
    const timer = window.setTimeout(() => finish(new Error("Edge 語音逾時，沒有在時間內回傳聲音。")), 25000);
    try {
      socket = new WebSocket(url);
    } catch (error) {
      finish(error);
      return;
    }
    socket.binaryType = "arraybuffer";
    socket.addEventListener("open", () => {
      socket.send(speechConfig());
      socket.send(ssmlMessage(request.text, request.voice, request.rate, request.pitch));
    });
    socket.addEventListener("message", (event) => {
      if (typeof event.data === "string") {
        if (textPath(event.data) === "turn.end") {
          if (!pieces.length) finish(new Error("這個聲音沒有讀出語音。請換一個聲音，或縮短這段台詞。"));
          else finish(null, concatBytes(pieces));
        }
        return;
      }
      const payload = audioPayload(event.data);
      if (payload.byteLength) pieces.push(payload);
    });
    socket.addEventListener("error", () => {
      finish(new Error("EDGE_REJECTED"));
    });
    socket.addEventListener("close", () => {
      if (!settled) finish(new Error(pieces.length ? "語音傳輸中斷，這段配音不完整。" : "EDGE_REJECTED"));
    });
  });
}

function concatBytes(pieces) {
  const total = pieces.reduce((sum, piece) => sum + piece.byteLength, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  pieces.forEach((piece) => {
    output.set(piece, offset);
    offset += piece.byteLength;
  });
  return output;
}

export function edgeBrowserBlocked() {
  return typeof navigator !== "undefined" && !/Edg\//.test(navigator.userAgent);
}

export async function synthesizeEdge(request) {
  const token = secMsGecV2();
  let rejected = false;
  for (const url of endpointUrls(token)) {
    try {
      return await speakOnce(url, request);
    } catch (error) {
      if (error.message !== "EDGE_REJECTED") throw error;
      rejected = true;
    }
  }
  if (rejected && edgeBrowserBlocked()) {
    throw new Error("微軟拒絕了這個瀏覽器的語音連線。請改用 Microsoft Edge 開啟這個網站，就能使用曉臻、曉雨、雲哲和其他聲音。");
  }
  throw new Error("連不到 Edge 語音。請稍後再試，或改用自己的聲音模型。");
}

function localeOf(name, fallback) {
  if (fallback) return fallback;
  const parts = String(name || "").split("-");
  return parts.length >= 2 ? `${parts[0]}-${parts[1]}` : "";
}

export async function fetchEdgeVoices() {
  const token = secMsGecV2();
  const url = `https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list?trustedclienttoken=${TOKEN}&Sec-MS-GEC=${encodeURIComponent(token)}&Sec-MS-GEC-Version=${encodeURIComponent(GEC_VERSION)}`;
  let response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error("讀不到完整聲音清單，先用常用的聲音。也可以直接輸入 Edge 語音名稱。");
  }
  if (!response.ok) throw new Error(`聲音清單回應錯誤（${response.status}）。先用常用的聲音。`);
  const rows = await response.json();
  if (!Array.isArray(rows) || !rows.length) throw new Error("聲音清單是空的。先用常用的聲音。");
  return rows.map((row) => {
    const name = row.ShortName || row.Name || "";
    const locale = localeOf(name, row.Locale);
    return {
      name,
      locale,
      label: CURATED_LABELS.get(name) || `${row.FriendlyName || name}（${locale}）`,
    };
  }).filter((voice) => voice.name).sort((left, right) => {
    const rank = (LOCALE_RANK[left.locale] ?? 9) - (LOCALE_RANK[right.locale] ?? 9);
    return rank || left.name.localeCompare(right.name);
  });
}
