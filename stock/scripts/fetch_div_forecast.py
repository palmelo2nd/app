# [ST-FORECAST] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/forecast.md）
"""
保有銘柄と気になる銘柄（labels.csvで高配当か優待が1）の内国株式について、会社のIRページの決算短信から
配当予想（年間）を取り、dividends.csv に予想として書くスクリプト（2026-12-16、brain #-580）。

手元のPCの定期処理（stock/tools/stock_local.py）が毎日1回実行する。
  1. 対象：app_data の holdings.csv と labels.csv から、その回ごとに決める（ラベルの付け外しで次の回から変わる）
  2. 会社ごとの登録：stock_data/stock/div_forecast_sources.csv（決算短信の一覧のページ・選ぶリンクの正規表現・
     robots.txtと利用条件を確かめた日と結果・auto か manual か）。manual と未登録の会社には取りに行かない。
     一覧のURLに年や期の番号が入る会社は、URLに「{Y}」（今年。{Y+1}・{Y-1987:03}も可）を書く（#-584、list_url_candidates）
     mode が browser の会社は、一覧のページがJavaScriptで後から読み込まれるので、画面を出さないChromium（Playwright）で
     開いてからリンクを読む（2026-12-17、brain #-588、Browser）。画像・CSS・フォント・広告や計測の通信は読み込まず、
     残りの通信も1つずつ robots.txt を確かめ、1社30回までにする。会社の間は5秒、1社の一覧を開く間は同じドメインへ1秒あける
  3. 決算の時期だけ回る：前の決算短信の日から80日たつまでは見に行かない。80〜130日は3日おき、それ以外は7日おき。
     まだ取れていない会社は7日おき。1社につき1回に一覧のページ1回（年の入るURLは最大3回。新しい決算短信があればPDF1回）。通信の間隔は5秒以上
  4. 取りに行く前に毎回 robots.txt を読み、一覧のページかPDFが禁止なら取りに行かず「要手入力」にする
  5. 一覧のページで正規表現に合う最初のPDFのリンクを最新の決算短信とし、PDFの1ページ目の「配当の状況」から
     「（予想）」の行の年間の額をPyMuPDFで抜き出す。PDFは保存せず、数値だけ残す
  6. 今の株数の基準へ：決算短信の日より後の株式分割の比率で割る（split_history.csv＋price_splits.csv）
     後から分かった分割は毎回の終わりに直す（決算短信の行は割り直し、irbank・web・visualの予想は実績と比べて分割前に見えるものだけ。#-676）
  7. 書き出し：div_forecasts.csv（会社ごとの結果）と dividends.csv（その年の予想。実績がある年は書かない。source=tanshin）。
     今の予想の年より前の、仕組みが書いた予想の行（source が tanshin・irbank・web）は外す（#-589・#-594・#-608）
  読めなかった会社（年間が「－」・未定・配当の欄に株式分割の注記・PDFの証券コードが違う・決算短信が200日より古い）は、値を書かずに
  status=manual_needed にする（アプリのTOPの「要対応」に手入力のお願いとして出る）

入力: --data-dir（stock_data/stock）の master.csv・div_forecast_sources.csv・dividends.csv・split_history.csv・price_splits.csv、
      --app-data-dir（app_data/stock）の holdings.csv・labels.csv
出力: div_forecasts.csv・dividends.csv
使い方: python fetch_div_forecast.py --data-dir … --app-data-dir … [--codes 9433,2914] [--force] [--dry-run] [--browser-minutes 45]
  --force は決算の時期の止めを外す（robots.txt・間隔は外さない）。--dry-run は書き出さない
"""
import argparse
import csv
import gzip
import io
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from datetime import date, datetime, timedelta, timezone
from html import unescape
from pathlib import Path

from fetch_edinet import load_splits, read_csv, write_csv
from edinet import split_factor

JST = timezone(timedelta(hours=9))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) stock-div-forecast/1.0 (personal use)"
WAIT_SECONDS = 5
DEFAULT_LINK = r"決算短信"
# 英文・説明資料・訂正などは最新の決算短信として選ばない
SKIP_LINK = r"英文|English|\bE\b|説明|補足|プレゼン|presentation|訂正|サマリー|summary|動画|音声|Q&A|質疑"
SOON_DAYS, SEASON_END_DAYS = 80, 130   # 前の決算短信からこの日数の間が「決算の時期」
SEASON_EVERY, OFF_EVERY = 3, 7          # 見に行く間隔（日）
MAX_PDF_BYTES = 30 * 1024 * 1024
SAVE_EVERY = 20                        # この社数ごとに div_forecasts.csv を保存する
STALE_DAYS = 200                       # 選んだ決算短信がこの日数より古ければ「読めず要手入力」（四半期ごとに出るので普通は100日以内）。
                                       # 一覧の並びが読めず古い短信を選んでいた4社（#-588の検査役の指摘）でブラウザの会社に入れ、
                                       # 7531清和中央HDのように自動の会社でも起きるので全部の会社にした（#-594）
# ブラウザで読む会社（mode=browser、#-588）
BROWSER_MAX_REQUESTS = 30              # 1社の一覧を開くときの通信の上限（付随する通信を含む。超えた分は読み込まない）
BROWSER_BUDGET_SECONDS = 45 * 60       # 1回の実行でブラウザに使う時間。残りは次の回（決算の時期の止めはそのまま）
BROWSER_GAP_SECONDS = 1.0              # 1社の一覧を開く間の、同じドメインへの間隔。5秒にすると、台本を順に読む
                                       # IRの配信サービス（irpocketなど）が途中で時間切れになり一覧が出ない（#-588で確かめた）。
                                       # 会社と会社の間・PDF・robots.txtは今までどおり5秒あける
BROWSER_QUIET_SECONDS = 8              # 読み込み後、通信がこの秒数ないのにリンクが無ければあきらめる
BROWSER_PAGE_SECONDS = 180             # 1社の一覧を開くのに待つ最長（新しいドメインごとにrobots.txtを5秒あけて読むので、台本の多い会社は時間がかかる）
BROWSER_TYPES = {"document", "script", "xhr", "fetch"}   # これ以外（画像・CSS・フォント・動画など）は読み込まない
# 広告・計測・フォント・翻訳など、一覧の表示に要らない通信の先（読み込まない。数にも入らない）
BROWSER_SKIP_HOSTS = (
    "googletagmanager.com", "google-analytics.com", "analytics.google.com", "doubleclick.net", "googlesyndication.com",
    "googleadservices.com", "google.com", "gstatic.com", "fonts.googleapis.com", "youtube.com", "ytimg.com",
    "clarity.ms", "typekit.net", "facebook.net", "facebook.com", "twitter.com", "x.com", "yahoo.co.jp", "yimg.jp",
    "yahooapis.jp", "hotjar.com", "shutto-translation.com", "wovn.io", "adobedtm.com", "omtrdc.net", "criteo.net",
    "linkedin.com", "licdn.com", "tiktok.com", "line-scdn.net", "ptengine.jp", "ptengine.com", "mouseflow.com",
    "userheat.com", "karte.io", "marsflag.com", "cookiebot.com", "onetrust.com", "cookielaw.org", "trustarc.com",
    "newrelic.com", "nr-data.net", "sentry.io", "bing.com", "vimeo.com", "sitest.jp", "nakanohito.jp", "microad.jp",
    "logly.co.jp", "hubspot.com", "hs-scripts.com", "hs-analytics.net", "cloudflareinsights.com", "zendesk.com",
    "ladsp.com", "adingo.jp", "smartnews-ads.com", "yjtag.jp", "mieruca.com", "mierucat.com", "usergram.info",
)

SOURCE_HEADERS = ["code", "name", "target", "mode", "list_url", "link_regex", "pdf_host", "robots", "terms", "terms_url",
                  "checked_on", "note"]
FORECAST_HEADERS = ["code", "name", "status", "fiscal_year", "amount", "raw_amount", "split_ratio", "source_date",
                    "title", "pdf_url", "message", "checked_at", "updated_at"]
DIV_HEADERS = ["code", "year", "amount", "is_forecast", "updated_at", "source"]
# dividends.csv の source（書いた元。2026-12-17、brain #-594）：tanshin＝この台本／edinet＝fetch_edinet.pyの実績／
# manual＝アプリの「1株配当の手動登録」／irbank＝2026-12-14より前（IRBANKの時代）／web＝会社の公式サイトをウェブで調べて確かめた会社予想
# （2026-12-18、brain #-608。決算短信を自動で取れない会社の分）。古い予想の行を外すときの見分けに使う
SOURCE = "tanshin"


class FetchError(Exception):
    pass


# ---- 対象 ----

def target_codes(data_dir: Path, app_dir: Path) -> dict[str, str]:
    """保有と、高配当か優待のラベルが1の銘柄と、登録の表で target=extra の銘柄のうち、内国株式。code -> 社名"""
    master = {r["code"]: r for r in read_csv(data_dir / "master.csv")}
    delisted = {r["code"] for r in read_csv(data_dir / "delisted.csv")}
    codes = {r["code"] for r in read_csv(app_dir / "holdings.csv") if r.get("code")}
    codes |= {r["code"] for r in read_csv(app_dir / "labels.csv") if r.get("L_高配当") == "1" or r.get("L_優待") == "1"}
    # 2026-12-16 ご本人「合計400社まで」：業績スコアの上位から足した銘柄（ラベルとは別に、登録の表で持つ）
    codes |= {r["code"] for r in read_csv(data_dir / "div_forecast_sources.csv") if r.get("target") == "extra"}
    codes -= delisted
    return {c: master[c]["name"] for c in sorted(codes) if master.get(c, {}).get("asset_type") == "内国株式"}


def priority_codes(app_dir: Path) -> set[str]:
    """保有と、高配当か優待のラベルが1の銘柄（ブラウザで読む会社を先に回す順）。"""
    codes = {r["code"] for r in read_csv(app_dir / "holdings.csv") if r.get("code")}
    codes |= {r["code"] for r in read_csv(app_dir / "labels.csv") if r.get("L_高配当") == "1" or r.get("L_優待") == "1"}
    return codes


def due(prev: dict | None, today: date, force: bool) -> str | None:
    """見に行く日でなければ理由を返す（決算の時期だけ回る）。"""
    if force or not prev or not prev.get("checked_at"):
        return None
    checked = date.fromisoformat(prev["checked_at"][:10])
    if prev.get("source_date") and prev.get("status") == "ok":
        age = (today - date.fromisoformat(prev["source_date"])).days
        if age < SOON_DAYS:
            return f"前の決算短信（{prev['source_date']}）から{age}日"
        every = SEASON_EVERY if age <= SEASON_END_DAYS else OFF_EVERY
    else:
        every = OFF_EVERY
    if (today - checked).days < every:
        return f"前に見た日（{prev['checked_at'][:10]}）から{every}日たっていない"
    return None


# ---- 通信 ----

class Client:
    def __init__(self, wait: float, log):
        self.wait = wait
        self.last = 0.0
        self.robots: dict[str, urllib.robotparser.RobotFileParser | None] = {}
        self.log = log
        self.count = 0
        self.host_last: dict[str, float] = {}

    def throttle(self, url: str, host_gap: float, gap: float = 0.3):
        """同じドメインへは host_gap 秒以上、ほかのドメインとも gap 秒以上あける（ブラウザの通信用）。"""
        host = urllib.parse.urlsplit(url).netloc.lower()
        t = max(self.host_last.get(host, 0.0) + host_gap, self.last + gap) - time.monotonic()
        if t > 0:
            time.sleep(t)
        self.last = self.host_last[host] = time.monotonic()
        self.count += 1

    def _get(self, url: str, limit: int = MAX_PDF_BYTES) -> tuple[bytes, str, str]:
        gap = time.monotonic() - self.last
        if gap < self.wait:
            time.sleep(self.wait - gap)
        host = urllib.parse.urlsplit(url).netloc.lower()
        gap = time.monotonic() - self.host_last.get(host, 0.0)   # ブラウザで同じドメインへ通信した直後にも5秒あける
        if gap < self.wait:
            time.sleep(self.wait - gap)
        self.last = self.host_last[host] = time.monotonic()
        self.count += 1
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "ja"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                body = r.read(limit + 1)
                if len(body) > limit:
                    raise FetchError(f"大きすぎる（{url}）")
                return body, r.headers.get("Content-Type", ""), r.geturl()
        except urllib.error.HTTPError as e:
            raise FetchError(f"HTTP {e.code}（{url}）") from None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise FetchError(f"つながらない（{url}：{e}）") from None

    def allowed(self, url: str) -> bool:
        """robots.txt で禁止されていないか（1回の実行の中では、ドメインごとに1回だけ読む）。"""
        p = urllib.parse.urlsplit(url)
        root = f"{p.scheme}://{p.netloc}"
        if root not in self.robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                body, _, _ = self._get(root + "/robots.txt", 2_000_000)
                rp.parse(body.decode("utf-8", "replace").splitlines())
            except FetchError as e:
                if re.search(r"HTTP 40[0-9]|HTTP 41", str(e)) and not re.search(r"HTTP 40[13]", str(e)):
                    rp.parse([])            # robots.txt が無い＝禁止なし
                elif re.search(r"HTTP 40[13]", str(e)):
                    rp.parse(["User-agent: *", "Disallow: /"])   # 読ませてもらえない＝禁止とみなす（Pythonの標準と同じ）
                else:
                    raise FetchError(f"robots.txtを読めない：{e}") from None
            self.robots[root] = rp
        return self.robots[root].can_fetch(UA, url)

    def page(self, url: str) -> tuple[str, str]:
        body, ctype, final = self._get(url, 10_000_000)
        m = re.search(r"charset=([\w-]+)", ctype) or re.search(rb'charset=["\']?([\w-]+)', body[:4000])
        cs = (m.group(1).decode() if isinstance(m.group(1), bytes) else m.group(1)) if m else "utf-8"
        try:
            return body.decode(cs, "replace"), final
        except LookupError:
            return body.decode("utf-8", "replace"), final

    def pdf(self, url: str) -> bytes:
        body, ctype, _ = self._get(url)
        if body[:2] == b"\x1f\x8b":                 # gzipで圧縮して送る会社がある（旭化成）
            body = gzip.decompress(body)
        if b"%PDF" not in body[:1024]:
            raise FetchError(f"PDFではない（{ctype}）")
        return body


# ---- ブラウザで読む一覧のページ（mode=browser、2026-12-17、brain #-588） ----

def _skip_host(host: str) -> bool:
    host = host.lower()
    return any(host == h or host.endswith("." + h) for h in BROWSER_SKIP_HOSTS)


_GIF = bytes.fromhex("47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b")
_EMPTY = {"stylesheet": {"status": 200, "content_type": "text/css", "body": ""},
          "script": {"status": 200, "content_type": "application/javascript", "body": ""},
          "image": {"status": 200, "content_type": "image/gif", "body": _GIF}}


class Browser:
    """一覧がJavaScriptで後から読み込まれる会社の一覧のページを、画面を出さないChromium（Playwright）で開く。
    守り：画像・CSS・フォント・動画などと、広告・計測などの先（BROWSER_SKIP_HOSTS）は読み込まない（通信せず空の中身を返す）。
    残りの通信（ページ・台本・データ）は、1つずつ robots.txt を確かめて禁止なら読み込まず（PDFの置き場の
    eir-parts.net・xj-storage.jp などの台本もここで止まる）、1社 BROWSER_MAX_REQUESTS 回まで（robots.txtを含む）。
    間隔は、一覧を開き始める前に前の通信から5秒、開いている間は同じドメインへ BROWSER_GAP_SECONDS 秒。
    ほかの会社と同じ外部の台本（jQueryの配信など）は、1回の実行の中で読み直さない。PDFはここでは開かない。"""

    def __init__(self, client: "Client"):
        self.client = client
        self._pw = self._browser = None
        self.script_cache: dict[str, tuple[int, dict, bytes]] = {}
        self.spent = 0.0                              # この実行でブラウザに使った秒

    def _start(self):
        if self._browser is None:
            from playwright.sync_api import sync_playwright
            self._pw = sync_playwright().start()
            self._browser = self._pw.chromium.launch()

    def close(self):
        if self._browser is not None:
            self._browser.close()
            self._pw.stop()
            self._browser = self._pw = None

    def pages(self, url: str, link_regex: str, limit: int = BROWSER_MAX_REQUESTS) -> tuple[list[tuple[str, str]], dict]:
        """一覧のページを開き、[(HTML, そのフレームのURL)]（先頭が本体）と、通信の記録を返す。
        limit はこのページで使える通信の回数（年の入るURLで何ページか見るときは、1社の残りの回数）。
        Playwrightの異常（ブラウザが落ちた・起動できない）は FetchError にして、台本ごと止めない。"""
        try:
            return self._pages(url, link_regex, limit)
        except (FetchError, ReadError):
            raise
        except Exception as e:
            self.close_quietly()                       # 次の会社で立ち上げ直す
            raise FetchError(f"ブラウザの異常（{url}：{str(e).splitlines()[0][:120] if str(e) else type(e).__name__}）") from None

    def close_quietly(self):
        try:
            self.close()
        except Exception:
            pass
        self._browser = self._pw = None

    def _pages(self, url: str, link_regex: str, limit: int) -> tuple[list[tuple[str, str]], dict]:
        self._start()
        t0 = time.monotonic()
        stat = {"requests": 0, "blocked_robots": set(), "skipped": 0, "over": 0, "last": time.monotonic(), "redirect": None}
        c0 = self.client.count                         # robots.txt を読む通信も1社の数に入れる
        ctx = self._browser.new_context(user_agent=UA, locale="ja-JP", service_workers="block",
                                        java_script_enabled=True)
        ctx.set_default_timeout(120_000)

        def handle(route):
            req = route.request
            u = req.url
            stat["last"] = time.monotonic()
            if not u.startswith(("http://", "https://")):
                return route.continue_()                 # data: など、通信の無いもの
            host = urllib.parse.urlsplit(u).netloc
            if req.resource_type not in BROWSER_TYPES or _skip_host(host):
                # 読み込まない。通信はせず、空の中身をその場で返す（中断にすると、CSSや台本の読み込み完了を待って
                # 一覧を出す会社（irpocketなど）で一覧が出ない）
                stat["skipped"] += 1
                return route.fulfill(**_EMPTY.get(req.resource_type, {"status": 204, "body": ""}))
            if req.resource_type == "script" and u in self.script_cache and host != urllib.parse.urlsplit(url).netloc:
                status, headers, body = self.script_cache[u]
                return route.fulfill(status=status, headers=headers, body=body)
            if self.client.count - c0 >= limit:
                stat["over"] += 1
                return route.abort()
            try:
                ok = self.client.allowed(u)
            except FetchError:
                ok = False                               # robots.txt を読めない先は読み込まない
            if not ok:
                stat["blocked_robots"].add(host)
                return route.abort()
            if self.client.count - c0 >= limit:          # robots.txt の通信で上限に届いたとき
                stat["over"] += 1
                return route.abort()
            self.client.throttle(u, BROWSER_GAP_SECONDS)  # ここで1回と数える
            stat["requests"] = self.client.count - c0
            try:
                # リダイレクトは追わない。3xxをブラウザへ返すと、ブラウザは行き先をここを通さずに取りに行く
                # （#-588で確かめた）ので、中断する。本体のページだけは、行き先を開き直す（行き先もここを通る）
                resp = route.fetch(timeout=30_000, max_redirects=0)
            except Exception:
                return route.abort()
            if 300 <= resp.status < 400:
                loc = resp.headers.get("location")
                try:
                    main_nav = req.is_navigation_request() and req.frame.parent_frame is None
                except Exception:
                    main_nav = False
                if main_nav and loc:
                    stat["redirect"] = urllib.parse.urljoin(u, loc)
                return route.abort()
            try:
                if req.resource_type == "script" and resp.ok and host != urllib.parse.urlsplit(url).netloc:
                    self.script_cache[u] = (resp.status, resp.headers, resp.body())
                route.fulfill(response=resp)
            except Exception:
                pass                                     # ページが先に閉じた・中身が捨てられた（読み込まないだけ）
            stat["last"] = time.monotonic()

        ctx.route("**/*", handle)
        page = ctx.new_page()
        wait = self.client.last + self.client.wait - time.monotonic()   # 前の会社・robots.txt・PDFの通信から5秒あける
        if wait > 0:
            time.sleep(wait)
        try:
            target = url
            for _ in range(5):                         # 本体のページのリダイレクトは5回まで開き直す
                stat["redirect"] = None
                try:
                    resp = page.goto(target, wait_until="domcontentloaded", timeout=120_000)
                    break
                except Exception as e:
                    if stat["redirect"]:
                        target = stat["redirect"]
                        try:
                            ok = self.client.allowed(target)
                        except FetchError:
                            ok = False
                        if not ok:                     # 禁止は通信の失敗と違い、前に取れていても「取れた」のまま残さない
                            raise ReadError(f"一覧のページの移り先がrobots.txtで禁止（{target}）。取りに行かないので手入力")
                        page.close()                   # 中断したページは別のページへ移ろうとするので、新しいページで開く
                        page = ctx.new_page()
                        continue
                    raise FetchError(f"ブラウザで開けない（{target}：{str(e).splitlines()[0][:120]}）") from None
            else:
                raise FetchError(f"リダイレクトが多すぎる（{url}）")
            if resp is not None and resp.status >= 400:
                raise FetchError(f"HTTP {resp.status}（{url}）")
            # 読み込み後、決算短信のリンクが出るまで待つ。出ないまま通信が BROWSER_QUIET_SECONDS 秒止まるか、
            # 開き始めから BROWSER_PAGE_SECONDS 秒たったらあきらめる
            end = t0 + BROWSER_PAGE_SECONDS
            frames = []
            while True:
                frames = []
                for fr in page.frames:
                    try:
                        frames.append((fr.content(), fr.url))
                    except Exception:
                        pass
                now_t = time.monotonic()
                if any(find_latest(h, b, link_regex) for h, b in frames) or now_t > end \
                        or now_t - stat["last"] > BROWSER_QUIET_SECONDS:
                    break
                page.wait_for_timeout(2_000)
            return frames, stat
        finally:
            self.spent += time.monotonic() - t0
            try:
                ctx.close()
            except Exception:
                pass


# ---- 一覧のページ ----

def period_key(label: str, href: str):
    """リンクの新しさの目安。(種類, 値)。期（2027年3月期第2四半期）が読めれば種類0、日付（20261029）なら種類1、無ければNone。"""
    t = norm(label)
    m = re.search(r"(\d{4}|\d{1,2})年\s*(\d{1,2})月期\s*(?:第\s*(\d)\s*四半期)?", t)
    if m:
        y = int(m.group(1)) + (2018 if len(m.group(1)) <= 2 else 0)
        return (0, (y, int(m.group(3) or 4)))
    d = re.search(r"(20\d{2})[-_/]?([01]\d)[-_/]?([0-3]\d)", href + " " + t)
    if d:
        return (1, d.group(1) + d.group(2) + d.group(3))
    return None


def find_latest(html: str, base: str, link_regex: str) -> tuple[str, str] | None:
    """正規表現に合うPDFのリンクのうち最新のもの（URL, リンクの文字）。
    一覧が新しい順とは限らない会社がある（野村不動産HDなど）ので、合うリンクの全部で期か日付が読めれば一番新しいもの、
    読めなければ最初のものを選ぶ。"""
    hits = []
    for url, label, href in _matching_links(html, base, link_regex):
        hits.append((url, label, period_key(label, href)))
        if len(hits) >= 40:
            break
    if not hits:
        return None
    kinds = {h[2][0] for h in hits if h[2]}
    if all(h[2] for h in hits) and len(kinds) == 1:
        best = max(hits, key=lambda h: h[2][1])           # 同じ値なら最初のもの（maxは最初の最大を返す）
        return best[0], best[1]
    return hits[0][0], hits[0][1]


def _matching_links(html: str, base: str, link_regex: str):
    pat = re.compile(link_regex or DEFAULT_LINK, re.I)
    skip = re.compile(SKIP_LINK, re.I)
    # HTMLのコメントの中の未公開の枠（松本油脂製薬、#-581）を最新に選ばないよう、コメントは除く
    html = re.sub(r"<!--.*?-->", " ", html, flags=re.S)
    for m in re.finditer(r"<a\b([^>]*)>(.*?)</a>", html, re.S | re.I):
        h = re.search(r"""href\s*=\s*["']([^"']+)["']""", m.group(1), re.I)
        if not h:
            continue
        href = unescape(h.group(1)).strip().replace("\\", "/")   # 「\」の混じる会社がある
        text = re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", m.group(2)))).strip()
        title = re.search(r"""title\s*=\s*["']([^"']+)["']""", m.group(1), re.I)
        label = f"{text} {unescape(title.group(1)) if title else ''}".strip()
        # 登録で絞り込み（link_regex）を指定した会社は、「.pdf」で終わらないリンク（LinkClick.aspxなど）も許す。
        # 中身がPDFかは取ったときに確かめる
        if not re.search(r"\.pdf", href, re.I) and not link_regex:
            continue
        # 絞り込みは「リンク先 リンクの文字」「リンクの文字 リンク先」のどちらの順でも当てる（登録した人の書き方による）
        if not (pat.search(href + " " + label) or pat.search(label + " " + href)) or skip.search(label):
            continue
        url = urllib.parse.quote(urllib.parse.urljoin(base, href), safe=":/?&=%#~+,;@!$'()*[]")
        # 一覧のページ自身へのリンク（メニューの「決算短信」など）は選ばない。絞り込みが文字だけの会社で、
        # PDFでないページを選んで「PDFではない」になっていた（2296伊藤ハム米久、brain #-627）
        if urllib.parse.urldefrag(url)[0].rstrip("/") == urllib.parse.urldefrag(base)[0].rstrip("/"):
            continue
        yield url, label, href


# ---- 決算短信のPDF ----

NUM = r"[\d,]+\.\d{1,2}|[\d,]+"
DASH = "－―ー‐–—-"  # 「－」はNFKCで「-」になる。文字クラスの最後に置く


REPEAT = re.compile(r"(\S{1,12}?)\1{2,}")
CJK = re.compile(r"[\u3040-\u9fff]")


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKC", s).replace("〜", "~")
    # 和暦で書く会社がある（令和8年8月期 → 2026年8月期）
    s = re.sub(r"令和\s*(\d{1,2}|元)\s*年", lambda m: f"{2018 + (1 if m.group(1) == '元' else int(m.group(1)))}年", s)
    # 平成も直す（直さないと一覧の「平成31年3月期」が2けたの年＝令和として2049年になり、最新に選ばれる。寺崎電気産業、#-581）
    s = re.sub(r"平成\s*(\d{1,2}|元)\s*年", lambda m: f"{1988 + (1 if m.group(1) == '元' else int(m.group(1)))}年", s)
    # 太字を重ね書きしたPDFは「年1月期年1月期年1月期」のように同じ文字が繰り返して読める。日本語を含む繰り返しだけ1つにする
    # （数字だけの繰り返しは配当の表の値かもしれないので触らない）
    return REPEAT.sub(lambda m: m.group(1) if CJK.search(m.group(1)) else m.group(0), s)


def parse_tanshin(pdf: bytes, code: str) -> dict:
    """1ページ目から、見出し・日付・コードと「（予想）」の行の年間の額を抜き出す。読めなければ ReadError。"""
    import pymupdf
    try:
        doc = pymupdf.open(stream=pdf, filetype="pdf")
    except Exception as e:
        raise ReadError(f"PDFを開けない：{e}") from None
    text = ""
    for i in range(min(2, doc.page_count)):           # 配当の状況が2ページ目に回る会社がある
        text += norm(doc[i].get_text(sort=True)) + "\n"
    head = text[:1500]
    t = re.search(r"(\d{4})年(?:\s*(\d{1,2})月期|度).{0,80}?決算短信", head)
    title = re.sub(r"\s+", " ", head[t.start():t.end() + 30].split("\n")[0]).strip() if t else ""
    d = re.search(r"(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日", head[t.end() if t else 0:])
    if not t or not d:
        raise ReadError("決算短信の見出しか日付が見つからない")
    src_date = date(int(d.group(1)), int(d.group(2)), int(d.group(3)))
    c = re.search(r"コード(?:番号)?\s*[:：]?\s*(\d{3}[0-9A-Z])", head)
    if c and c.group(1) != code[:4]:
        raise ReadError(f"PDFの証券コードが{c.group(1)}（別の会社）")
    i = text.find("配当の状況")
    if i < 0:
        raise ReadError("「配当の状況」が見つからない")
    sec = text[i:i + 2500]
    end = re.search(r"\n\s*3\s*[.．、]|\n\s*\(注\)|\n\s*※", sec[10:])
    body = sec[:10 + end.start()] if end else sec[:1500]
    # 「2027年3月期(予想)」の行。（予想）が次の行に回る会社もあるので、行をつないで見る
    lines = [l.strip() for l in body.split("\n") if l.strip()]
    # 配当の欄の列の数（「円 銭」の数。第1〜第3四半期末・期末・合計なら5）。配当性向の数字が次の文字とくっついて
    # 小数2けたに見えることがあるので、合計の位置はこの列の数で決める
    first_year = re.search(r"\n\s*\d{1,4}年\s*(?:\d{1,2}月期|度)", body)
    ncol = body[:first_year.start() if first_year else len(body)].count("円 銭") or None
    row_re = r"(\d{4}|\d{1,2})年(?:\s*(\d{1,2})月期|(度))\s*(\(予想\))?(.*)$"   # 「9年8月期」は令和の略

    def yen_tokens(text: str) -> list[str]:
        out = []
        for tok in re.findall(rf"{NUM}|[{re.escape(DASH)}]|未定", text):
            if re.fullmatch(r"[\d,]+\.\d{2}", tok) or tok in DASH:
                out.append(tok)
            elif out:
                break
        return out

    for k, line in enumerate(lines):
        m = re.match(row_re, line)
        if not m:
            continue
        rest = m.group(5)
        forecast = bool(m.group(4))
        if not forecast:
            # 「(予想)」が次の行か、数字の行をはさんだ次の行に回る会社がある（年の行・数字の行・(予想)の順）
            extra = ""
            for j in range(k + 1, min(k + 3, len(lines))):
                if lines[j].startswith("(予想)"):
                    forecast, rest = True, rest + " " + extra + " " + lines[j][4:]
                    break
                if re.match(r"\d{1,4}年", lines[j]):
                    break
                extra += " " + lines[j]
        if not forecast:
            continue
        tokens = re.findall(rf"{NUM}|[{re.escape(DASH)}]|未定", rest)
        if "未定" in tokens:
            raise ReadError(f"{m.group(1)}年{m.group(2) or "度"}{"月期" if m.group(2) else ""}の予想が未定")
        run = yen_tokens(rest)                     # 円・銭（小数2けた）か「－」が続く間が配当の欄。その後は配当性向など
        if ncol and run:
            # 期の途中の決算短信は、同じ年の実績の行（支払い済みの四半期）と予想の行（残り）に分かれる
            paid = 0
            for other in lines:
                om = re.match(row_re, other)
                if om and om.group(1) == m.group(1) and om.group(2) == m.group(2) and not om.group(4) and other is not line:
                    paid = len(yen_tokens(om.group(5)))
                    break
            take = ncol - paid
            if 0 < take <= len(run):
                run = run[:take]
        if not run:
            raise ReadError(f"{m.group(1)}年{m.group(2) or "度"}{"月期" if m.group(2) else ""}の予想の額が読めない（{rest.strip()[:40]}）")
        if run[-1] in DASH:
            raise ReadError(f"{m.group(1)}年{m.group(2) or "度"}{"月期" if m.group(2) else ""}の予想の年間が「－」（株式分割の注記を読む）")
        # 注記に、決算短信の日より後の株式分割・併合があれば、予想が分割の前後どちらの基準か読めないので手入力に回す
        n3 = re.search(r"\n\s*3\s*[.．、]", sec[10:])
        notes = sec[:10 + n3.start()] if n3 else sec[:2000]
        warn = ""
        for sm in re.finditer(r"(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日", notes):
            around = notes[max(0, sm.start() - 60):sm.end() + 60]
            if ("株式分割" in around or "株式併合" in around) and date(int(sm.group(1)), int(sm.group(2)), int(sm.group(3))) > src_date:
                warn = f"{sm.group(1)}年{sm.group(2)}月{sm.group(3)}日"
                break
        # 「2026年度」と書く会社（NTTなど）は3月決算の年度なので、決算期末の年（アプリの年）は翌年
        fy = int(m.group(1)) + (1 if m.group(3) else 0)
        if fy < 100:
            fy += 2018                                # 令和の略（9年8月期 → 2027年8月期）
        return {"fiscal_year": fy, "amount": float(run[-1].replace(",", "")), "source_date": src_date,
                "title": title, "split_note": warn}
    raise ReadError("「（予想）」の行が見つからない（決算短信の書き方が違う）")


class ReadError(Exception):
    pass


def fmt(v: float) -> str:
    return f"{v:.2f}".rstrip("0").rstrip(".")


# ---- 1社 ----

YEAR_SLOT = re.compile(r"\{Y([+-]\d+)?(?::(\d+))?\}")


def list_url_candidates(list_url: str, today: date) -> list[str]:
    """一覧のURLに年や期の番号が入る会社（五洋建設・関電工・オリンパスなど、#-584）は、登録のURLに
    「{Y}」（今年の西暦）を書く。「{Y+1}」「{Y-1987}」のように足し引きでき、「{Y-1987:03}」は3けたの0埋め（039）。
    年度が替わる前後でも取れるよう、今年の値を基準に、1年先・今年・1年前の順の候補を返す（新しいページから見る）。
    「{Y}」が無ければ、登録のURLだけを返す。"""
    if not YEAR_SLOT.search(list_url):
        return [list_url]

    def fill(y: int) -> str:
        return YEAR_SLOT.sub(lambda m: str(y + int(m.group(1) or 0)).zfill(int(m.group(2) or 0)), list_url)
    return [fill(today.year + d) for d in (1, 0, -1)]


def open_list(client: Client, list_url: str, link_regex: str, today: date, browser: Browser | None = None) -> tuple[str, str]:
    """一覧のページを開き、最新の決算短信のPDF（URL, リンクの文字）を返す。年の入るURLは、新しい年から順に見て、
    決算短信のリンクがある最初のページを使う（まだ無い年のページは404か、リンクの無いページになる）。"""
    cands = list_url_candidates(list_url, today)
    blocked = []
    notes = []
    n0 = client.count
    for url in cands:
        if not client.allowed(url):
            blocked.append(url)                    # 年の入るURLは、禁止の年だけ飛ばしてほかの年を見る
            continue
        try:
            if browser is not None:
                left = BROWSER_MAX_REQUESTS - (client.count - n0)   # 年の入るURLで何ページ見ても、1社で30回まで
                if left <= 0:
                    break
                frames, stat = browser.pages(url, link_regex, left)
                notes.append(stat)
            else:
                frames = [client.page(url)]
        except FetchError as e:
            if len(cands) > 1 and "HTTP 404" in str(e):
                continue                           # その年のページはまだ（もう）無い
            raise
        for html, final in frames:                 # ブラウザは本体のページ、続いて中の枠（iframe）の順
            hit = find_latest(html, final, link_regex)
            if hit:
                return hit
    if len(blocked) == len(cands):
        raise ReadError(f"robots.txtで一覧のページが禁止（{blocked[0]}）。取りに行かないので手入力")
    where = f"（{cands[0]}〜{cands[-1]}のどの年にも）" if len(cands) > 1 else ""
    if browser is not None:
        robots_ng = sorted({h for n in notes for h in n["blocked_robots"]})
        why = f"。robots.txtで禁止のため読み込まなかった先：{'・'.join(robots_ng)}" if robots_ng else ""
        over = "。通信の上限で読み込まなかった分あり" if any(n["over"] for n in notes) else ""
        raise ReadError(f"ブラウザで開いても一覧に決算短信のPDFのリンクが見つからない{where}{why}{over}")
    raise ReadError(f"一覧のページに決算短信のPDFのリンクが見つからない{where}（作り替え・JavaScriptで読み込みの可能性）")


def run_one(client: Client, code: str, name: str, src: dict, prev: dict, splits, now: str,
            browser: Browser | None = None) -> dict:
    row = {k: prev.get(k, "") for k in FORECAST_HEADERS}
    row.update(code=code, name=name, checked_at=now)
    list_url = src.get("list_url", "")
    try:
        pdf_url, label = open_list(client, list_url, src.get("link_regex", ""), date.fromisoformat(now[:10]),
                                   browser if src.get("mode") == "browser" else None)
        if pdf_url == prev.get("pdf_url") and prev.get("status") == "ok":
            row["message"] = ""
            if prev.get("source_date"):
                stale = (date.fromisoformat(now[:10]) - date.fromisoformat(prev["source_date"])).days
                if stale > STALE_DAYS:
                    row.update(status="manual_needed",
                               message=f"一覧で選んだ決算短信が古い（{prev['source_date']}、{stale}日前）。一覧の並びか登録を見直す")
            return row                               # 新しい決算短信はまだ
        if pdf_url == prev.get("pdf_url") and prev.get("message", "").startswith("一覧で選んだ決算短信が古い"):
            return row                               # 古いと分かっている同じPDFは取り直さない
        if not client.allowed(pdf_url):
            # 禁止は通信の失敗と違い、前に取れていても「取れた」のまま残さない（要手入力にする）
            raise ReadError(f"robots.txtでPDFが禁止（{pdf_url}）。取りに行かないので手入力")
        info = parse_tanshin(client.pdf(pdf_url), code)
        if prev.get("source_date") and info["source_date"].isoformat() < prev["source_date"] and prev.get("status") == "ok":
            row["message"] = f"一覧の先頭が前より古い決算短信（{info['source_date']}）"
            return row
        ratio = split_factor(splits, info["source_date"])
        amount = info["amount"] / ratio
        row.update(fiscal_year=str(info["fiscal_year"]), raw_amount=fmt(info["amount"]), split_ratio=fmt(ratio),
                   amount=fmt(amount), source_date=info["source_date"].isoformat(), title=info["title"],
                   pdf_url=pdf_url, updated_at=now)
        stale = (date.fromisoformat(now[:10]) - info["source_date"]).days
        if stale > STALE_DAYS:
            row.update(status="manual_needed",
                       message=f"一覧で選んだ決算短信が古い（{info['source_date']}、{stale}日前）。一覧の並びか登録を見直す")
        elif info["split_note"]:
            row.update(status="manual_needed",
                       message=f"決算短信の後（{info['split_note']}）に株式分割・併合の注記（読めた額{fmt(info['amount'])}円、分割の前後どちらの基準か注記を読んで手入力）")
        else:
            row.update(status="ok", message=f"分割{fmt(ratio)}倍で割った" if ratio != 1 else "")
    except ReadError as e:
        row.update(status="manual_needed", message=str(e))
    except FetchError as e:
        # 通信の失敗は前の値を残す（前に取れていればそのまま使う）
        row.update(status=prev.get("status") if prev.get("status") == "ok" else "error", message=str(e))
    return row


# ---- 書き出し ----

def write_dividends(data_dir: Path, results: dict[str, dict], now: str) -> int:
    path = data_dir / "dividends.csv"
    div = {(r["code"], r["year"]): r for r in read_csv(path)}
    changed = 0
    for code, r in results.items():
        if r.get("status") != "ok" or not r.get("amount") or not r.get("fiscal_year"):
            continue
        key = (code, r["fiscal_year"])
        old = div.get(key)
        if old and old.get("is_forecast") == "False":
            continue                                   # 実績がある年は予想で戻さない
        if old and old.get("source") == "manual":
            continue                                   # アプリで手で入れた行は上書きしない（手動登録は常に優先。#-594、検査役の指摘）
        if (old and old["amount"] == r["amount"] and old.get("is_forecast") == "True" and old["updated_at"] >= r["updated_at"]
                and old.get("source") == SOURCE):
            continue
        div[key] = {"code": code, "year": r["fiscal_year"], "amount": r["amount"], "is_forecast": "True",
                    "updated_at": r["updated_at"] or now, "source": SOURCE}
        changed += 1
    # [ST-FORECAST] 古い予想の行の片付け（2026-12-17、brain #-589・#-594）：決算短信の予想が入った会社では、
    # 今の予想の年より前の年の予想の行のうち、仕組みが書いたもの（source が tanshin＝この台本、irbank＝IRBANKの時代）を
    # 外す（年度が進むと前の年の予想が残り、画面に古い額が出るため）。アプリで手で入れた予想（manual）・印の無い行・
    # 実績の行・予想が取れていない会社の行・今の予想より後の年の行は残す。web（ウェブ調査、#-608）と
    # visual（ご本人の目視、2026-12-19、#-609）も仕組みの予想と同じく、同じ年は決算短信で上書きし、古い年は外す
    for code, r in results.items():
        if r.get("status") != "ok" or not r.get("fiscal_year"):
            continue
        fy = int(r["fiscal_year"])
        for key in [k for k, d in div.items() if k[0] == code]:
            d = div[key]
            if (d.get("is_forecast") == "True" and int(d["year"]) < fy
                    and d.get("source") in (SOURCE, "irbank", "web", "visual")):
                del div[key]
                changed += 1
    if changed:
        write_csv(path, sorted(div.values(), key=lambda r: (r["code"], int(r["year"]))), DIV_HEADERS)
    return changed


# ---- 後から分かった株式分割（[ST-FORECAST]、2026-12-28、brain #-676） ----
# 予想を読んだ（入れた）あとに株式分割があると、予想は分割前の基準のまま残る（4616は決算短信10/15のあとの11/27の分割。
# 7921は8/12のIRBANKの分割前の額180円が残り、利回り11.4%と出た。分割後は60円）。次の2つで毎回直す

def resplit_forecasts(rows: list[dict], splits: dict, now: str, log) -> int:
    """決算短信から取れた行（status=ok）の額を、読めた額（raw_amount）と決算短信の日より後の分割から毎回計算し直す。
    PDFを読み直さない回（新しい決算短信がまだ・時期でない）も、後から分かった分割をここで反映する。"""
    n = 0
    for r in rows:
        if r.get("status") != "ok" or not r.get("raw_amount") or not r.get("source_date"):
            continue
        ratio = split_factor(splits.get(r["code"], []), date.fromisoformat(r["source_date"]))
        amount = fmt(float(r["raw_amount"]) / ratio)
        if amount == r.get("amount") and fmt(ratio) == (r.get("split_ratio") or "1"):
            continue
        log(f"{r['code']} {r.get('name', '')}：後から分かった分割で予想を直した {r.get('amount')}円→{amount}円（{fmt(ratio)}倍で割った）")
        r.update(amount=amount, split_ratio=fmt(ratio), updated_at=now,
                 message=f"分割{fmt(ratio)}倍で割った" if ratio != 1 else "")
        n += 1
    return n


def fix_presplit_rows(data_dir: Path, splits: dict, now: str, log, dry_run: bool = False) -> int:
    """決算短信以外から入れた予想の行（source が irbank・web・visual）で、行を書いた日より後に権利落ちの分割があり、
    額が分割前の基準に見えるものを分割の比率で割る。分割前に入れた予想でも、会社が分割後の額で出していた場合
    （分割の発表と一緒に分割後の予想を出す会社は多い）は割ってはいけないので、直近の実績（EDINETが分割を反映した額）と
    比べ、今の額が「実績×分割の比率」に近いときだけ割る（実績の何倍かが、1倍より分割の比率に近く、比率の半分〜2倍の間）。
    手入力（manual）の行は割らず、同じ形のものを知らせに出すだけ（手動登録は常に優先）。"""
    import math
    path = data_dir / "dividends.csv"
    rows = read_csv(path)
    today = now[:10]
    last = {}
    for d in rows:
        if d.get("is_forecast") == "False" and float(d.get("amount") or 0) > 0:
            if d["code"] not in last or int(d["year"]) > int(last[d["code"]]["year"]):
                last[d["code"]] = d
    n = 0
    for d in rows:
        src = d.get("source")
        if d.get("is_forecast") != "True" or src not in ("irbank", "web", "visual", "manual") or d["code"] not in last:
            continue
        basis = (d.get("updated_at") or "")[:10]
        ratio = 1.0
        for ex, v in splits.get(d["code"], []):
            if basis < ex.isoformat() <= today:
                ratio *= v
        amount = float(d.get("amount") or 0)
        actual = float(last[d["code"]]["amount"])
        if ratio == 1 or amount <= 0:
            continue
        times = amount / actual
        if not (0.5 <= times / ratio <= 2 and abs(math.log(times / ratio)) < abs(math.log(times))):
            continue
        new = fmt(amount / ratio)
        if src == "manual":
            log(f"{d['code']} {d['year']}年の予想（手入力）{d['amount']}円は分割（{fmt(ratio)}倍）前の基準の疑い。"
                f"直すならアプリの手動登録で{new}円に")
            continue
        log(f"{d['code']} {d['year']}年の予想（{src}）が分割前の基準のため直した {d['amount']}円→{new}円（{fmt(ratio)}倍で割った）")
        d.update(amount=new, updated_at=now)
        n += 1
    if n and not dry_run:
        write_csv(path, rows, DIV_HEADERS)
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", type=Path, required=True)
    ap.add_argument("--app-data-dir", type=Path, required=True)
    ap.add_argument("--codes", default="")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--wait-seconds", type=float, default=WAIT_SECONDS)
    ap.add_argument("--browser-minutes", type=float, default=BROWSER_BUDGET_SECONDS / 60,
                    help="1回の実行でブラウザで読む会社に使う時間（分）。使い切ったら残りは次の回")
    a = ap.parse_args()
    log = lambda m: print(m, flush=True)

    now_dt = datetime.now(JST)
    now = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    today = now_dt.date()
    targets = target_codes(a.data_dir, a.app_data_dir)
    if a.codes:
        only = set(a.codes.split(","))
        targets = {c: n for c, n in targets.items() if c in only}
    sources = {r["code"]: r for r in read_csv(a.data_dir / "div_forecast_sources.csv")}
    out_path = a.data_dir / "div_forecasts.csv"
    prev_all = {r["code"]: r for r in read_csv(out_path)}
    splits = load_splits(a.data_dir)
    client = Client(max(a.wait_seconds, 1.0), log)

    results = {}
    counts = {"ok": 0, "manual": 0, "manual_needed": 0, "unregistered": 0, "error": 0, "skip": 0}

    def collect() -> list[dict]:
        # 対象から外れた会社の行は残さない（ラベルを外せば次の回から消える）。dividends.csvの予想は消さない。
        # まだ見ていない対象の会社（途中で止まったとき）と、一部だけ動かしたときのほかの会社は、前の行を残す
        keep = set(targets) | (set(prev_all) if a.codes else set())
        rows = dict(results)
        for c in keep - set(rows):
            if c in prev_all:
                rows[c] = prev_all[c]
        return [rows[c] for c in sorted(rows)]

    fetched = 0
    browser = Browser(client)
    budget = a.browser_minutes * 60
    # ブラウザの時間には上限があるので、保有・ラベルの会社から先に回す（自動の会社の結果は順番で変わらない）
    first = priority_codes(a.app_data_dir)
    order = sorted(targets, key=lambda c: (c not in first, c))
    for code in order:
        name = targets[code]
        prev = prev_all.get(code, {})
        src = sources.get(code)
        if not src or not src.get("list_url") and src.get("mode") in ("auto", "browser"):
            st = "unregistered"
        elif src.get("mode") not in ("auto", "browser"):
            st = "manual"
        else:
            st = None
        if st:
            r = {k: prev.get(k, "") for k in FORECAST_HEADERS}
            msg = (src or {}).get("note", "") if st == "manual" else "決算短信の一覧のページが未登録"
            r.update(code=code, name=name, status=st, message=msg)
            results[code] = r
            counts[st] += 1
            continue
        why = due(prev, today, a.force)
        if why:
            results[code] = prev
            counts["skip"] += 1
            continue
        if src.get("mode") == "browser" and browser.spent >= budget:
            # この回のブラウザの時間を使い切った。次の回に回す（まだ取れていなければ手入力のお願いに残る）
            r = dict(prev) if prev else {k: "" for k in FORECAST_HEADERS}
            if not prev:
                r.update(code=code, name=name, status="manual", message="ブラウザで読む会社（まだ読んでいない。次の回）")
            results[code] = r
            counts["skip"] += 1
            continue
        r = run_one(client, code, name, src, prev, splits.get(code, []), now, browser)
        results[code] = r
        counts[r["status"] if r["status"] in counts else "error"] += 1
        log(f"{code} {name}：{r['status']} {r.get('fiscal_year', '')} {r.get('amount', '')}円 {r.get('source_date', '')} {r.get('message', '')}")
        fetched += 1
        if fetched % SAVE_EVERY == 0 and not a.dry_run:
            write_csv(out_path, collect(), FORECAST_HEADERS)   # 途中で止まっても、見た分は次の回に取り直さない

    browser.close()
    rows = collect()
    resplit_forecasts(rows, splits, now, log)          # 後から分かった分割（#-676）
    log(f"対象{len(targets)}社：取れた{counts['ok']}・手入力（登録で決めた）{counts['manual']}・"
        f"読めず要手入力{counts['manual_needed']}・未登録{counts['unregistered']}・通信の失敗{counts['error']}・"
        f"時期でない・次の回{counts['skip']}（通信{client.count}回。ブラウザ{browser.spent / 60:.0f}分）")
    if a.dry_run:
        fix_presplit_rows(a.data_dir, splits, now, log, dry_run=True)
        return 0
    write_csv(out_path, rows, FORECAST_HEADERS)
    changed = write_dividends(a.data_dir, {r["code"]: r for r in rows}, now)
    log(f"dividends.csv {changed}か所に予想を書いた・古い予想の行を外した")
    fixed = fix_presplit_rows(a.data_dir, splits, now, log)
    log(f"dividends.csv 分割前の基準だった予想を{fixed}か所直した（決算短信以外から入れた行）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
