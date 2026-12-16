# 聲音訓練機

在這台電腦錄下或上傳自己的聲音，做成 [AI 投影片講解與影片製造機](https://hunglinchen2003.github.io/slide-lecture-studio/) 可以用的聲音模型。

講解網站是靜態網頁，不能在瀏覽器裡訓練。這個程式開在本機，配音當下必須保持開啟。網站會把下載的聲音模型送回這台電腦來念。

## 在新電腦安裝

1. 安裝 Git，以及 Python 3.10 或 3.12。安裝 Python 時勾選 **Add python.exe to PATH**。
2. 有 NVIDIA 顯卡就先裝好驅動。沒有的話仍可安裝，會使用 CPU。
3. 預留至少 10 GB。下載的引擎與模型放在 `.cache`，不會提交到 Git。

```text
git clone https://github.com/hunglinchen2003/slide-lecture-studio.git
cd slide-lecture-studio\voice-trainer
```

4. 雙擊 `start.bat`，等瀏覽器打開 http://127.0.0.1:8788。
5. 關掉視窗，雙擊 `install-voice.bat`，等它安裝完。有 NVIDIA 顯卡會裝 CUDA 12.4 版，否則裝 CPU 版。
6. 再雙擊 `start.bat`。配音期間不要關這個視窗。

## 使用

1. 建立聲音名稱。點十句範例可把句子填進逐字稿，再用平常講課的音量照著錄。環境要安靜。合計至少 6 秒，建議 20 秒到 3 分鐘。
2. 按「訓練這個聲音」。燈號會顯示訓練中與百分比，完成後變成訓練結束。
3. 按「下載聲音模型」。
4. 打開 https://hunglinchen2003.github.io/slide-lecture-studio/ ，語音來源選「自己的聲音模型」，上傳剛下載的 `.slidevoice.json`。
5. 瀏覽器若詢問本機網路存取，請允許。

不上傳模型檔時，也可以在講解網站填：

- 服務位址：`http://127.0.0.1:8788/v1`
- 模型名稱：你的聲音名稱。只有一個已訓練聲音時，填 `tts-1` 也可以。

要移除已建立的聲音，在清單旁按「刪除這個聲音」。錄音與模型檔都在這台電腦，刪除後不能還原。

換電腦時不要複製 `.venv`。可以複製 `voices` 資料夾，或只帶走 `.slidevoice.json`。

## 授權

這個程式是 MIT。它下載的 F5-TTS 基底權重是 CC-BY-NC，只適合個人、非商業使用，不會放進這個倉庫。錄音存在 `voices/`，也不會提交。
