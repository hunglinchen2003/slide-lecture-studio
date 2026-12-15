"""用 Ollama 或 Gemini 看圖，寫成可朗讀的台詞。"""

from __future__ import annotations

import base64
import io
import logging
from urllib.parse import quote

import httpx
from PIL import Image

from engine.errors import AppError
from engine.textutil import char_budget, clean_script, is_local_url, normalize_http_url

STYLES = {
    "science": (
        "風格：科學專業詳細解說。\n"
        "聽眾是大學生或這個領域的專業人士。\n"
        "把這一頁的概念、條件、步驟、比較或結論講清楚。\n"
        "術語要正確；圖上出現專有名詞時，直接使用，再補一句精確定義。\n"
        "可以補上理解所必需的背景，但不要編造圖上沒有的數字、年代或實驗結果。\n"
        "句子完整、緊湊。不要口頭禪，不要兒童比喻，不要空泛讚嘆。"
    ),
    "popular": (
        "風格：科普解說。\n"
        "聽眾是沒有專業背景的成人。\n"
        "先用一句話講這頁在說什麼，再用一個生活化的比喻幫助理解，然後回到圖上的內容。\n"
        "專有名詞可以出現，但要立刻用白話解釋。\n"
        "不要編造圖上沒有的數據，也不要使用兒童口吻。"
    ),
    "kids": (
        "風格：小朋友版解說。\n"
        "聽眾是國小中年級，大約九到十一歲。\n"
        "用短句、具體的事物和溫柔的語氣。\n"
        "不要丟下未解釋的術語。如果一定要提到專有名詞，馬上說「也就是……」。\n"
        "可以比喻成學校、遊樂場、動物或廚房裡的事情。\n"
        "不要恐嚇，不要說教，不要使用網路流行語。"
    ),
    "interactive": (
        "風格：互動式解說。\n"
        "這是單向配音，沒有人會真的回答，所以不要只丟問題就停住。\n"
        "先用一個貼近聽眾的小問題開口，接著說我們來看這一頁，然後自己用圖上的內容回答。\n"
        "全程最多兩個問句，每個問句後面都要有答案。\n"
        "不要編造圖上沒有的數據。"
    ),
}

LANGUAGES = {
    "zh-Hant": "使用繁體中文。不要夾雜簡體字。",
    "zh-Hans": "使用简体中文。",
    "en": "Write in spoken English.",
    "auto": "使用投影片上的主要語言。若投影片是中文，請用繁體中文。若中英混雜，以繁體中文說明，專有名詞可保留英文。",
}

TEMPERATURE = {
    "science": 0.3,
    "popular": 0.6,
    "kids": 0.7,
    "interactive": 0.7,
    "custom": 0.5,
}


async def generate_script(
    *,
    provider: str,
    ollama_url: str,
    ollama_model: str,
    gemini_api_key: str,
    gemini_model: str,
    style: str,
    custom_prompt: str,
    language: str,
    seconds: float,
    previous_slide_text: str,
    current_text: str,
    regenerate: bool,
    instruction: str,
    extracted: str,
    model_vision: bool | None,
    index: int,
    total: int,
    image_path,
) -> tuple[str, str]:
    if style == "custom" and not custom_prompt.strip():
        raise AppError("選了自訂 prompt，請先寫下你要的講解方式。")
    if style not in STYLES and style != "custom":
        raise AppError("不認識這個講解風格。")

    temperature = TEMPERATURE.get(style, 0.5)
    if regenerate:
        temperature = min(0.9, temperature + 0.15)

    use_text_only = provider == "ollama" and model_vision is False
    if use_text_only and len(extracted.strip()) < 20:
        raise AppError(
            "這個 Ollama 模型不能看圖，而且這一頁抽不出足夠的文字。"
            "請安裝視覺模型，例如 qwen2.5vl、llava、llama3.2-vision 或 gemma3，或改用 Gemini。"
        )

    prompt = build_prompt(
        style=style,
        custom_prompt=custom_prompt,
        language=language,
        seconds=seconds,
        previous_slide_text=previous_slide_text,
        current_text=current_text,
        regenerate=regenerate,
        instruction=instruction,
        extracted=extracted,
        text_only=use_text_only,
        index=index,
        total=total,
    )

    if provider == "gemini":
        jpeg = _jpeg_bytes(image_path)
        raw = await gemini_generate(gemini_model, gemini_api_key, prompt, jpeg, temperature)
        source = "vision"
    elif use_text_only:
        raw = await ollama_chat(ollama_url, ollama_model, prompt, None, temperature)
        source = "pdf-text"
    else:
        jpeg = _jpeg_bytes(image_path)
        try:
            raw = await ollama_chat(ollama_url, ollama_model, prompt, jpeg, temperature)
            source = "vision"
        except AppError as exc:
            if extracted.strip() and _looks_like_no_vision(exc.message):
                logging.info("ollama model cannot view images; falling back to PDF text")
                text_prompt = build_prompt(
                    style=style,
                    custom_prompt=custom_prompt,
                    language=language,
                    seconds=seconds,
                    previous_slide_text=previous_slide_text,
                    current_text=current_text,
                    regenerate=regenerate,
                    instruction=instruction,
                    extracted=extracted,
                    text_only=True,
                    index=index,
                    total=total,
                )
                raw = await ollama_chat(ollama_url, ollama_model, text_prompt, None, temperature)
                source = "pdf-text"
            else:
                raise

    script = clean_script(raw)
    if len(script) < 8:
        raise AppError("模型沒有寫出可用的台詞。請換一個視覺模型，或改寫提示再試。")
    return script, source


def build_prompt(
    *,
    style: str,
    custom_prompt: str,
    language: str,
    seconds: float,
    previous_slide_text: str,
    current_text: str,
    regenerate: bool,
    instruction: str,
    extracted: str,
    text_only: bool,
    index: int,
    total: int,
) -> str:
    low, high, unit = char_budget(seconds, language)
    if style == "custom":
        style_text = "風格以使用者的自訂提示為準：\n" + custom_prompt.strip() + "\n請仍然只講這一頁看得到的內容，不要編造數字。"
    else:
        style_text = STYLES[style]
        if custom_prompt.strip():
            style_text += "\n補充要求：" + custom_prompt.strip()

    parts = [
        "你是投影片口播撰稿人。請寫出可以直接交給配音員朗讀的台詞。",
        style_text,
    ]
    if regenerate and current_text.strip():
        parts.append("請明顯改寫下面這一版。事實不要偏離這一頁，但句子要換一種講法。\n上一版：\n" + current_text.strip()[:800])
    if previous_slide_text.strip():
        parts.append("上一頁已經講過這些，請接下去，不要重複：\n" + previous_slide_text.strip()[:400])
    if instruction.strip():
        parts.append("本頁額外要求：" + instruction.strip()[:1000])
    if text_only:
        parts.append(
            "你這次看不到圖。請只根據下面的 PDF 文字層撰寫，不要補上文字裡沒有的數字或圖表結論。\n"
            + extracted.strip()[:3000]
        )
    elif extracted.strip():
        parts.append("下面是 PDF 文字層，用來核對。若和圖上內容不一致，以你看到的圖為準。\n" + extracted.strip()[:1500])
    parts.append(
        "輸出規則：\n"
        "- 只輸出口播台詞\n"
        "- 不要標題、不要條列、不要分點、不要舞台指示，也不要用引號把整段包起來\n"
        "- 不要以「這一張投影片」起頭，直接開始講\n"
        f"- 這是第 {index} 頁，共 {total} 頁\n"
        f"- {LANGUAGES.get(language, LANGUAGES['zh-Hant'])}\n"
        f"- 長度大約 {int(round(seconds))} 秒，約 {low} 到 {high} {unit}\n"
        "- 不確定的數字不要編造；圖上沒寫的數據就不要說死"
    )
    return "\n\n".join(parts)


async def ollama_models(url: str) -> list[dict]:
    base = normalize_http_url(url)
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(8.0, connect=3.0), trust_env=not is_local_url(base)) as client:
            response = await client.get(base + "/api/tags")
    except httpx.ConnectError as exc:
        raise AppError("連不到 Ollama。請確認已啟動，預設位址是 http://127.0.0.1:11434") from exc
    except httpx.TimeoutException as exc:
        raise AppError("Ollama 沒有回應。") from exc
    if response.status_code >= 400:
        raise AppError(f"Ollama 回應錯誤（{response.status_code}）。")
    models = []
    for item in response.json().get("models") or []:
        name = item.get("name") or ""
        if not name:
            continue
        capabilities = item.get("capabilities") or []
        models.append(
            {
                "name": name,
                "vision": "vision" in capabilities,
                "capabilitiesKnown": bool(capabilities),
            }
        )
    models.sort(key=lambda model: (not model["vision"], model["name"]))
    return models


async def gemini_ping(model: str, api_key: str) -> None:
    await gemini_generate(model or "gemini-3.8-flash", api_key, "Reply with OK", None, 0)


async def ollama_chat(url: str, model: str, prompt: str, jpeg: bytes | None, temperature: float) -> str:
    if not model.strip():
        raise AppError("請填寫 Ollama 模型名稱。")
    base = normalize_http_url(url)
    message: dict = {"role": "user", "content": prompt}
    if jpeg is not None:
        message["images"] = [base64.b64encode(jpeg).decode("ascii")]
    payload = {
        "model": model.strip(),
        "stream": False,
        "think": False,
        "messages": [message],
        "options": {"temperature": temperature},
    }
    timeout = httpx.Timeout(300.0, connect=5.0)
    try:
        async with httpx.AsyncClient(timeout=timeout, trust_env=not is_local_url(base)) as client:
            response = await client.post(base + "/api/chat", json=payload)
            if response.status_code == 400 and "think" in response.text.lower():
                payload.pop("think", None)
                response = await client.post(base + "/api/chat", json=payload)
    except httpx.ConnectError as exc:
        raise AppError("連不到 Ollama。請確認已啟動，並檢查位址。") from exc
    except httpx.TimeoutException as exc:
        raise AppError("Ollama 超過 5 分鐘還沒有回應。視覺模型第一次載入會比較久，請再試一次。") from exc
    if response.status_code >= 400:
        detail = response.text[:500]
        raise AppError(f"Ollama 回應錯誤（{response.status_code}）：{detail}")
    data = response.json()
    content = (data.get("message") or {}).get("content")
    text = _coerce_content(content)
    if not text.strip():
        raise AppError("模型沒有寫出台詞。若這是會思考的模型，請再試一次，或換一個視覺模型。")
    return text


async def gemini_generate(model: str, api_key: str, prompt: str, jpeg: bytes | None, temperature: float) -> str:
    if not api_key:
        raise AppError("請貼上 Gemini API 金鑰。")
    model_name = model.strip() or "gemini-3.8-flash"
    endpoint = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"{quote(model_name, safe='-._')}:generateContent"
    )
    parts: list[dict] = [{"text": prompt}]
    if jpeg is not None:
        parts.append({"inlineData": {"mimeType": "image/jpeg", "data": base64.b64encode(jpeg).decode("ascii")}})
    body = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "maxOutputTokens": 4096 if jpeg is not None else 1024,
            "thinkingConfig": {"thinkingLevel": "LOW"},
        },
    }
    _ = temperature
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(180.0, connect=10.0)) as client:
            response = await client.post(
                endpoint,
                headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
                json=body,
            )
    except httpx.TimeoutException as exc:
        raise AppError("Gemini 逾時。請稍後再試。") from exc
    except httpx.HTTPError as exc:
        raise AppError(f"連不到 Gemini：{exc}") from exc
    if response.status_code >= 400:
        message = response.text[:500]
        try:
            message = response.json().get("error", {}).get("message", message)
        except Exception:
            pass
        raise AppError(f"Gemini 回應錯誤（{response.status_code}）：{message}")
    data = response.json()
    candidates = data.get("candidates") or []
    if not candidates:
        raise AppError("Gemini 沒有回傳內容。請檢查金鑰與模型名稱，或這一頁被安全篩選擋住。")
    parts_out = (candidates[0].get("content") or {}).get("parts") or []
    texts = []
    for part in parts_out:
        if not isinstance(part, dict) or part.get("thought"):
            continue
        if part.get("text"):
            texts.append(part["text"])
    text = "\n".join(texts).strip()
    finish = candidates[0].get("finishReason") or ""
    if not text and finish == "SAFETY":
        raise AppError("Gemini 因安全篩選沒有產生台詞。可以改寫提示，或改用 Ollama。")
    if not text:
        raise AppError("Gemini 沒有寫出台詞。")
    return text


def _jpeg_bytes(path) -> bytes:
    try:
        with Image.open(path) as image:
            frame = image.convert("RGB")
            frame.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
            buffer = io.BytesIO()
            frame.save(buffer, format="JPEG", quality=82, optimize=True)
            return buffer.getvalue()
    except Exception as exc:
        raise AppError(f"沒辦法讀取這一頁的圖片：{exc}") from exc


def _coerce_content(content) -> str:
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        texts = []
        for part in content:
            if isinstance(part, dict):
                texts.append(str(part.get("text") or ""))
            else:
                texts.append(str(part))
        return "".join(texts)
    return str(content)


def _looks_like_no_vision(message: str) -> bool:
    lowered = message.lower()
    markers = ("image", "vision", "multimodal", "does not support", "unsupported")
    return any(marker in lowered for marker in markers)
