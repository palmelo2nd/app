# [OF-TASKWATCH] task_watch.pyの確かめ。偽の状態と偽の時計を渡すので、本物の定期処理には触らない
"""使い方：python -I test_task_watch.py"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import task_watch as tw  # noqa: E402

T0 = 1_800_000_000
REFUSED = 2147946720  # 2026-12-11の本物の値（動いている最中の起動が断られた）


class Fake:
    def __init__(self):
        self.now, self.broken, self.over, self.fail = T0, {}, {}, False
        self.w = tw.Watcher(probe=self.probe, clock=lambda: self.now, log=lambda m: None)

    def probe(self):
        if self.fail:
            raise RuntimeError("読めません")
        out = {}
        for name, kind, *_ in tw.TASKS:
            out[name] = {"state": "Running", "result": REFUSED, "last": self.now - 30} if kind == "常駐" else \
                {"state": "Ready", "result": 0, "last": self.now - (60 if kind == "定期" else 20 * 86400)}
            if name in self.over:
                if self.over[name] is None:
                    del out[name]
                else:
                    out[name].update(self.over[name])
        return out

    def run(self, minutes):
        """5分おきに見ながら進め、最後の知らせを返す。"""
        got = self.w.notices()
        for _ in range(minutes // 5):
            self.now += 300
            got = self.w.notices()
        return got


class TaskWatch(unittest.TestCase):
    def setUp(self):
        self.f = Fake()

    def one(self, minutes, *words):
        got = self.f.run(minutes)
        self.assertEqual(len(got), 1, got)
        for w in words + ("影響：", "直し方："):
            self.assertIn(w, got[0])
        self.assertNotIn("\n", got[0])

    def test_正常なら何も出さない(self):
        self.assertEqual(self.f.run(24 * 60), [])

    def test_未登録(self):
        for name, *_ in tw.TASKS:
            with self.subTest(name):
                self.f = Fake()
                self.f.over[name] = None
                self.one(60, name, "未登録")

    def test_無効(self):
        for name, *_ in tw.TASKS:
            with self.subTest(name):
                self.f = Fake()
                self.f.over[name] = {"state": "Disabled"}
                self.one(60, name, "無効")

    def test_古すぎる(self):
        for name, old in (("BrainSync", 31), ("KakeiboReceipt", 31), ("MorningWeatherPrep", 26 * 60 + 1)):
            with self.subTest(name):
                self.f = Fake()
                self.f.over[name] = {"last": T0 - old * 60}
                self.one(60, name, "最後の実行が")

    def test_一度も動いていない定期(self):
        self.f.over["KakeiboReceipt"] = {"last": None, "result": 0x41303}
        self.one(60, "まだ一度も")

    def test_失敗(self):
        for name, *_ in tw.TASKS:
            with self.subTest(name):
                self.f = Fake()
                self.f.over[name] = {"state": "Ready", "result": 1}
                self.one(60, name, "失敗", "0x1")

    def test_常駐が終わったまま_結果は0や起動拒否(self):
        for result in (0, REFUSED):
            self.f = Fake()
            self.f.over["SoudanWorker"] = {"state": "Ready", "result": result}
            self.one(10, "SoudanWorker", "動いていません")

    def test_常駐の立ち直りと一時の失敗は出さない(self):
        self.f.over = {"SoudanWorker": {"state": "Ready", "result": 1}, "BrainSync": {"result": 1}}
        self.assertEqual(self.f.run(5), [])
        self.f.over = {}
        self.assertEqual(self.f.run(5), [])
        self.f.over = {"SoudanWorker": {"state": "Ready", "result": 1}}
        self.assertEqual(self.f.run(5), [])  # 前の異常の時間を足さない

    def test_再起動やスリープの直後は出さない(self):
        # 見始め（起動の直後）：夜中は電源が切れていて、どれも古い
        self.f.over = {"BrainSync": {"last": T0 - 12 * 3600}, "KakeiboReceipt": {"last": T0 - 12 * 3600},
                       "MorningWeatherPrep": {"last": T0 - 36 * 3600}}
        self.assertEqual(self.f.run(10), [])
        # 異常を見始めた直後にスリープし、8時間後に戻る
        self.f.now += 8 * 3600
        self.assertEqual(self.f.run(10), [])
        self.f.over = {}
        self.assertEqual(self.f.run(120), [])

    def test_ログオンのタスクは古さを見ない(self):
        self.f.over["ClaudeRemoteControlStart"] = {"last": T0 - 90 * 86400}
        self.assertEqual(self.f.run(120), [])
        self.f.over["ClaudeRemoteControlStart"] = {"last": None, "result": 0x41303}
        self.assertEqual(self.f.run(120), [])

    def test_失敗が続く途中で実行中を見ても数え直さない(self):
        self.f.over["KakeiboReceipt"] = {"result": 1}
        self.f.run(15)
        self.f.over["KakeiboReceipt"] = {"state": "Running", "result": 0x41301}
        self.f.now += 300
        self.assertEqual(len(self.f.w.notices()), 1)

    def test_直れば消える(self):
        self.f.over["BrainSync"] = None
        self.one(30, "BrainSync")
        self.f.over = {}
        self.assertEqual(self.f.run(5), [])

    def test_状態を読めないときは未登録と取り違えない(self):
        self.f.run(5)
        self.f.fail = True
        self.f.now += 300
        self.assertEqual(self.f.run(50), [])
        got = self.f.run(15)
        self.assertEqual(len(got), 1)
        self.assertIn("読めません", got[0])
        self.f.fail = False
        self.f.now += 300
        self.assertEqual(self.f.run(5), [])

    def test_同じ異常の間は文面が変わらない(self):
        self.f.over["BrainSync"] = {"last": T0 - 3600}
        self.assertEqual(self.f.run(30), self.f.run(30))  # 変わるとportal.jsonを書き続けてしまう


if __name__ == "__main__":
    unittest.main(verbosity=2)
