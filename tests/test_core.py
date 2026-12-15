import unittest

from engine.errors import AppError
from engine.textutil import (
    ass_escape,
    ass_time,
    char_budget,
    clean_script,
    hold_seconds,
    model_matches,
    phrase_cues,
    safe_display_name,
    speech_url,
    split_phrases,
    srt_time,
    strip_think,
)


class TextTests(unittest.TestCase):
    def test_clean_script_joins_chinese_bullets(self):
        raw = "台詞：\n- 粒線體是細胞的發電廠。\n- 它有自己的 DNA"
        self.assertEqual(clean_script(raw), "粒線體是細胞的發電廠。它有自己的 DNA。")

    def test_strip_think(self):
        self.assertEqual(strip_think("<think>先想一下</think>粒線體負責供能。"), "粒線體負責供能。")

    def test_char_budget(self):
        self.assertEqual(char_budget(20, "zh-Hant"), (60, 92, "個字"))
        self.assertEqual(char_budget(20, "en"), (37, 53, "個英文單字"))

    def test_split_phrases_keeps_chinese_sentences(self):
        text = "粒線體是細胞的發電廠。它有兩層膜，內膜摺成很多嵴。所以要記住雙層膜。"
        parts = split_phrases(text)
        self.assertGreaterEqual(len(parts), 2)
        self.assertEqual("".join(parts), text)

    def test_phrase_cues_end_on_audio(self):
        cues = phrase_cues(["粒線體。", "它有雙層膜。"], 10)
        self.assertEqual(cues[-1][1], 10)
        self.assertLessEqual(cues[0][0], cues[0][1])

    def test_hold_seconds_does_not_cut_speech(self):
        self.assertAlmostEqual(hold_seconds(20, 40), 40.35)
        self.assertEqual(hold_seconds(20, 10), 20)

    def test_times_and_escape(self):
        self.assertEqual(ass_time(65.2), "0:01:05.20")
        self.assertEqual(srt_time(65.2), "00:01:05,200")
        expected = "a" + chr(92) + "{b" + chr(92) + "}"
        self.assertEqual(ass_escape("a{b}"), expected)

    def test_model_and_urls(self):
        self.assertTrue(model_matches("qwen2.5vl", ["qwen2.5vl:latest"]))
        self.assertFalse(model_matches("llama3", ["llama3.2:latest"]))
        self.assertEqual(speech_url("http://127.0.0.1:9880"), "http://127.0.0.1:9880/v1/audio/speech")
        self.assertEqual(speech_url("http://127.0.0.1:9880/v1"), "http://127.0.0.1:9880/v1/audio/speech")
        self.assertEqual(speech_url("https://example.com/v1/audio/speech"), "https://example.com/v1/audio/speech")
        with self.assertRaises(AppError):
            speech_url("ftp://example.com")

    def test_display_name_drops_directories(self):
        self.assertEqual(safe_display_name("..\\secret\\slides.pdf"), "slides.pdf")
        self.assertEqual(safe_display_name(""), "未命名")


if __name__ == "__main__":
    unittest.main()
