# [OF-STALL] stall_watch.pyの確かめ。一時フォルダに偽の会話の記録を作るので、本物の記録には触らない
"""使い方：python -I -X utf8 test_stall_watch.py"""
import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import stall_watch as sw  # noqa: E402

JST = dt.timezone(dt.timedelta(hours=9))
STOP = dt.datetime(2026, 12, 10, 15, 48, tzinfo=dt.timezone.utc)  # 日本時間 12/11 0:48


def line(kind, text, when, synthetic=False, side=False):
    msg = {"role": kind, "content": text if kind == "user" else [{"type": "text", "text": text}]}
    if synthetic:
        msg["model"] = "<synthetic>"
    return {"type": kind, "isSidechain": side, "timestamp": when.isoformat().replace("+00:00", "Z"), "message": msg}


class StallWatch(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, dept, name, rows):
        d = self.root / (sw.PREFIX + dept)
        d.mkdir(exist_ok=True)
        p = d / f"{name}.jsonl"
        p.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n", encoding="utf-8")
        return p

    def base(self):
        return [{"type": "session-owner"},
                line("user", "brain #-453「人体マップのがんと臓器」をお願いします（案件：#-419）", STOP - dt.timedelta(hours=2)),
                line("assistant", "かしこまりました", STOP - dt.timedelta(hours=2))]

    def notices(self, now_jst):
        now = now_jst.replace(tzinfo=JST)
        return sw.notices_of(sw.scan(now, self.root), now)

    def test_5時間枠_戻る前は出さず_戻ったら出す(self):
        self.write("research", "a", self.base() + [line("assistant", "You've hit your 5-hour limit · resets 2:10am (Asia/Tokyo)", STOP, True),
                                                   {"type": "last-prompt"}])
        self.assertEqual(self.notices(dt.datetime(2026, 12, 11, 2, 9)), [])
        got = self.notices(dt.datetime(2026, 12, 11, 2, 15))
        self.assertEqual(len(got), 1, got)
        for w in ("止まった会話1件", "情報部 #-453「人体マップのがんと臓器」", "02:10に戻りました", sw.RESUME_TEXT):
            self.assertIn(w, got[0])

    def test_週の枠はすぐ出す(self):
        self.write("lab", "b", self.base() + [line("assistant", "You've hit your weekly limit · resets Dec 14, 9am (Asia/Tokyo)", STOP, True)])
        got = self.notices(dt.datetime(2026, 12, 11, 1, 0))
        self.assertEqual(len(got), 1, got)
        self.assertIn("週の枠", got[0])
        self.assertIn("Dec 14, 9am", got[0])
        self.assertIn("設計部 #-453", got[0])

    def test_止まっていない(self):
        # 上限のあとにご本人の発言がある／上限に当たっていない／サブエージェントだけが上限に当たった
        self.write("research", "c", self.base() + [line("assistant", "You've hit your 5-hour limit · resets 2:10am (Asia/Tokyo)", STOP, True),
                                                   line("user", "続けてください", STOP + dt.timedelta(hours=8))])
        self.write("app", "d", self.base())
        self.write("book", "e", self.base() + [line("assistant", "You've hit your 5-hour limit · resets 2:10am (Asia/Tokyo)", STOP, True, side=True)])
        self.assertEqual(self.notices(dt.datetime(2026, 12, 11, 9, 0)), [])

    def test_常駐の会話は呼び名だけ_複数をまとめる(self):
        self.write("ops", "f", [line("user", "おはようございます", STOP - dt.timedelta(hours=1)),
                                line("assistant", "You've hit your 5-hour limit · resets 2:10am (Asia/Tokyo)", STOP, True)])
        self.write("research", "g", self.base() + [line("assistant", "You've hit your 5-hour limit · resets 2:10am (Asia/Tokyo)", STOP, True)])
        got = self.notices(dt.datetime(2026, 12, 11, 3, 0))
        self.assertEqual(len(got), 1, got)
        for w in ("止まった会話2件（", "管理部", "情報部 #-453"):
            self.assertIn(w, got[0])

    def test_古いものは出さない(self):
        self.write("research", "h", self.base() + [line("assistant", "You've hit your 5-hour limit · resets 2:10am (Asia/Tokyo)", STOP, True)])
        self.assertEqual(self.notices(dt.datetime(2026, 12, 12, 1, 0)), [])

    def test_戻る時刻は翌日にまたぐ(self):
        when = dt.datetime(2026, 12, 11, 23, 0, tzinfo=JST)
        self.assertEqual(sw.reset_at(when, "resets 2:10am (Asia/Tokyo)"), dt.datetime(2026, 12, 12, 2, 10, tzinfo=JST))
        self.assertEqual(sw.reset_at(when, "resets 11:40pm (Asia/Tokyo)"), dt.datetime(2026, 12, 11, 23, 40, tzinfo=JST))
        self.assertEqual(sw.reset_at(when, "resets ???"), when + dt.timedelta(hours=5))


if __name__ == "__main__":
    unittest.main()
