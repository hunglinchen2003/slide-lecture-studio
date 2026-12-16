# AI 投影片講解與影片製造機

網站：<https://hunglinchen2003.github.io/slide-lecture-studio/>

上傳 PDF 投影片或圖片，用 Gemini 或你電腦上的 Ollama 看懂每一頁、寫成可朗讀的台詞，再在瀏覽器裡配音並合成可下載的 MP4。

開啟上面的網址就能用。講解網站不用安裝 Python，也不用在自己的電腦開伺服器。檔案、金鑰和成品都留在你的瀏覽器裡，不會送到這個網站。

要用自己的聲音配音時，才需要在那台電腦安裝下面的聲音訓練機。講解網站本身仍然用上面的網址。

## 你可以做的事

- 上傳 PDF，或一次選很多張圖片。PDF 每一頁會變成一張投影片，圖片依檔名排序。
- 選擇講解風格：科學專業詳細解說、科普解說、小朋友版解說、互動式解說，或自訂 prompt。
- 設定每一頁希望停留的秒數。台詞長度會跟著這個時間走。
- 逐頁修改、重寫，或只重做某一頁。
- 確定台詞之後才配音。可以選 Edge 免費語音（語言、聲音、語速、音高），也可以接自己的聲音模型。
- 在瀏覽器裡合成 1920×1080 影片。投影片會完整留在畫面裡，不裁切。
- 下載 MP4、SRT 字幕和台詞文字檔。

請用最新的 Chrome 或 Edge。影片合成使用瀏覽器的編碼功能。

## 使用順序

1. 選 Gemini 或 Ollama，選風格，設定每頁秒數。
2. 上傳 PDF 或圖片，或選範例一（粒線體）、範例二（多體學流程）。匯入成功時燈號會轉綠。
3. 產生台詞。看完後直接改文字，或按重新生成。
4. 選語言和聲音，按「確定台詞並配音」。可以先試聽，也可以調整語速和音高。
5. 合成影片，預覽後下載。

每一頁至少會停留你設定的秒數。如果配音比設定更長，影片會跟著語音延長，不會把句子截斷。

## 看懂投影片

- **Gemini**：貼上你自己的 API 金鑰。預設模型是 Gemini 3.8 Flash（`gemini-3.8-flash`）。圖片和提示從瀏覽器直接送到 Google。金鑰存在這個瀏覽器的 localStorage。若金鑰有網站限制，請加入 `https://hunglinchen2003.github.io/*`。
- **Ollama**：需要視覺模型才看得懂圖，例如 `qwen2.5vl`、`llava`、`llama3.2-vision`、`gemma3`。從這個網站連接本機時，請在啟動 Ollama 前設定：

```text
OLLAMA_ORIGINS=https://hunglinchen2003.github.io
```

然後重新開啟 Ollama。若瀏覽器仍擋住本機連線，改用 Gemini。

純文字模型看不懂圖。PDF 若有文字層，會改依文字寫台詞，並在那一頁標明。掃描檔和一般圖片沒有文字層，請改用 Gemini 或視覺模型。

## 聲音

預設使用微軟 Edge 免費語音，設定和先前一樣：

- 語言：台灣中文、香港中文、大陸中文、英文、日文，或全部。
- 常用聲音包含曉臻、曉雨、雲哲、曉曼、曉曉、Jenny、七海等。按「重新整理聲音清單」可再讀取更多。
- 也可以直接輸入 Edge 語音名稱，例如 `zh-TW-HsiaoChenNeural`。
- 語速：稍慢、微慢、標準、微快、稍快。音高：低一點、原音高、高一點。

這組語音要連上網路，而且微軟目前只接受 Microsoft Edge。其他瀏覽器會被拒絕，可以改選離線聲音。離線聲音有多語言女聲與 CSS10 女聲，第一次會下載模型。使用多語言女聲做成的影片，請註明 `Piper Plus:つくよみちゃん`。

- **自己的 Piper Plus 模型**：貼上 `.onnx` 網址（旁邊要能下載同名的 `.onnx.json`），或同時選模型檔與設定檔。
- **自己的聲音**：先依下一節在這台電腦安裝聲音訓練機。訓練結束後下載 `.slidevoice.json`，到這個網站選「自己的聲音模型」上傳。聲音訓練機要保持開啟，網站才念得出這個模型。不上傳檔案時，也可以把服務位址填 `http://127.0.0.1:8788/v1`，模型名稱填你的聲音名稱。

## 在另一台電腦安裝聲音訓練機

講解網站開 [這個網址](https://hunglinchen2003.github.io/slide-lecture-studio/) 即可，不用複製到別的電腦。聲音訓練機要裝在準備錄音、而且配音當下會開著的那台 Windows 電腦。

準備：

1. 安裝 [Git for Windows](https://git-scm.com/download/win)。
2. 安裝 [Python 3.12](https://www.python.org/downloads/windows/)。安裝時勾選 **Add python.exe to PATH**。
3. 有 NVIDIA 顯卡時，先安裝最新顯示卡驅動。沒有 NVIDIA 顯卡也可以裝，配音會改走 CPU，速度較慢。
4. 磁碟預留至少 10 GB。語音引擎和基底模型會下載到 `voice-trainer\.cache`，不會寫進這個 Git 倉庫。

安裝：

```text
git clone https://github.com/hunglinchen2003/slide-lecture-studio.git
cd slide-lecture-studio\voice-trainer
```

1. 雙擊 `start.bat`。它會建立虛擬環境、安裝網頁套件，並打開 http://127.0.0.1:8788。
2. 關掉那個視窗，雙擊 `install-voice.bat`。這一步只做一次，會下載 PyTorch 與 F5-TTS，可能要十幾分鐘。
3. 再雙擊 `start.bat`。這個黑色視窗要保持開著，關掉就沒有配音。

錄音與接到講解網站：

1. 在 http://127.0.0.1:8788 建立聲音。可以點十句範例，照著念並填上相同逐字稿。合計至少 6 秒，建議 20 秒到 3 分鐘。
2. 按「訓練這個聲音」。燈號會顯示訓練中，完成後變成訓練結束。
3. 按「下載聲音模型」，得到 `.slidevoice.json`。
4. 打開 https://hunglinchen2003.github.io/slide-lecture-studio/ ，語音來源選「自己的聲音模型」，選剛剛下載的檔。
5. Chrome 或 Edge 若詢問是否允許本機網路，請允許。聲音訓練機的視窗仍要開著。

錄音只在 `voice-trainer\voices`，不會跟著 `git push` 走。換電腦時可複製這個資料夾，或帶著下載的 `.slidevoice.json`。不要複製 `.venv`。已建立的聲音可在清單旁按「刪除這個聲音」。

基底語音權重是 CC-BY-NC，請作個人、非商業使用。
- **OpenAI 相容服務**：GPT-SoVITS、CosyVoice 等若有提供 `/v1/audio/speech`，把位址貼上。該服務必須允許 `https://hunglinchen2003.github.io` 跨來源存取。模型檔、網址和服務位址請只填一種。

## 隱私

- 投影片、台詞、語音和影片只在這個分頁裡處理，重新整理後就清除。
- Gemini 金鑰與語音服務金鑰存在 localStorage，不會寫進這個倉庫。
- 使用 Ollama 時，圖片只送到你填的位址，預設是 `http://127.0.0.1:11434`。
