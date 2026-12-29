# [ST-LOCAL] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/local.md）
"""株価（SoftHompo）とEDINETを、手元のPCの定期処理で取って stock_data へcommit・pushする（2026-12-16、brain #-579）。

GitHubからはSoftHompoに403で断られ、EDINETのさかのぼりはGitHubの6時間の制限で遅いため、手元へ移した。
- PCのタスクスケジューラ「StockLocal」から、毎日9:30とログオン時に pythonw.exe -I で起動される（登録は register_task.ps1）
- 1つの処理の中で、株価→EDINETの順に動かす（2つが同時に stock_data を書かないため）
- 株価（fetch_softhompo.py → build_latest_prices.py → check_freshness.py・validate_prices.py）の守り：平日だけ／9時前は動かない／前回の成功から20時間たっていなければ
  動かない／1回の通信は15回まで／間隔は5秒以上。取れなかった日の分は、次に動いたときに月のzipから埋まる
- EDINET（fetch_edinet.py）：さかのぼり（edinet_status.json の backfill_done が false）か取得待ちが残る間は、
  30分ずつ区切って時間の上限なしで続け、区切りごとにcommit・pushする。スリープ・再起動で止まっても次は続きから
  （書類はdocIDごとに置き換えるので重複しない）。終われば1日1回、新しい報告書だけを取る。キーは office/research/.env
- 区切りの合間にも株価の守りを見るので、さかのぼりの途中でも朝の株価は取れる
- 失敗が続いたら %LOCALAPPDATA%/stock_local/通知.md に書き、トーストで知らせる（BrainSyncと同じ形）。直ったら「解消」を書く
- 状態の控え・記録は %LOCALAPPDATA%/stock_local/（state.json・run.log・通知.md）
- 配当予想（fetch_div_forecast.py）：株価のあと、EDINETの前に1日1回。決算の時期だけ会社のIRページを見に行く（[ST-FORECAST]）
- 銘柄の一覧の見直し（update_listings.py）：月1回、3日かその後の最初の回に、株価のあと（2026-12-17、brain #-594。
  GitHubの update-listings.yml から移した。[ST-TARGET]）。通信は2回で間は5秒。失敗した日は1回だけで、次の日に取り直す
- 配当カレンダーの決算月（build_div_calendar.py）：毎回EDINETのあとに、edinet/values.csv から銘柄ごとの決算月と
  中間配当の割合を div_calendar.csv に書き出す（2026-12-17、brain #-596。中身が変わったときだけcommit。[ST-DIVCAL]）
- 株主優待の一覧（fetch_yutai.py）：月1回、5日かその後の最初の回に、銘柄の一覧の見直しのあと（2026-12-17、brain #-602。
  かぶらいふの権利確定月別の一覧を1秒に1回、約120ページ。[ST-YUTAI]）。失敗した日は1回だけで、次の日に取り直す
- 株主優待の新設・変更・記念・廃止（fetch_yutai_news.py）：1日1回（9時以降）、月1回の一覧のあと（2026-12-28、brain #-688。
  かぶらいふのトップの更新履歴と一覧4ページだけを1秒に1回、通信5回。[ST-YUTAI]）。失敗した日は1回だけで、次の日に取り直す
- 日経平均の前日終値（fetch_nikkei_close.py）：株価のあとに1日1回（9時以降）、SBI証券の日経平均のページのデータを1回だけ読み、
  nikkei225.csv に足す（2026-12-29、brain #-690。[ST-BREAKEVEN]）。SBIのrobots.txtは自動の読み取りを断っているが、
  1日1回の自分用としてご本人の判断で動かす（2026-12-29。止めるときは NIKKEI_ENABLED=False。--nikkei-only で単独）
使い方：python -I stock_local.py [--prices-only | --edinet-only | --forecast-only | --listings-only | --calendar-only | --yutai-only
  | --yutai-news-only | --nikkei-only] [--force]
  --force は株価の「20時間」「平日」「今日は確認済み」の止めを外す（9時前・通信の上限・間隔は外さない）
"""
import datetime as dt
import json
import os
import subprocess
import sys
import time
from pathlib import Path

OFFICE = Path(r"C:\Users\fuji1\Desktop\office")
CODE = OFFICE / "app" / "code"
REPO = Path(os.environ.get("STOCK_LOCAL_REPO") or OFFICE / "app" / "data" / "stock_data")  # 試験用に差し替えられる
DATA = REPO / "stock"
SCRIPTS = CODE / "stock" / "scripts"
ENV_FILE = OFFICE / "research" / ".env"

STATE_DIR = Path(os.environ.get("STOCK_LOCAL_STATE") or Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "stock_local")
STATE_FILE = STATE_DIR / "state.json"
LOG_FILE = STATE_DIR / "run.log"
NOTICE_FILE = STATE_DIR / "通知.md"
LOCK = STATE_DIR / "running.lock"
LOCK_STALE_MIN = 180     # 区切りごとに印を更新するので、これより古い印は止まった処理の残り

JST = dt.timezone(dt.timedelta(hours=9))
OPEN_HOUR = 9            # 前の営業日の分が出そろうのは8時半ごろ
MIN_HOURS_BETWEEN = 20   # 株価：前回の成功からこの時間たっていなければ動かない
MAX_REQUESTS = 15        # 株価：1回の通信の上限
WAIT_SECONDS = 5         # 株価：通信の間隔
EDINET_CHUNK_MIN = 30    # EDINET：1区切りの時間（分）
EDINET_CHUNK_DAYS = 60   # EDINET：1区切りでさかのぼる書類一覧の日数（1日4秒ほど）
# GitHubで12/16 18:33に始まったEDINETの回（最長340分）が終わるまでは、手元のEDINETを動かさない（同じファイルを書かないため）
EDINET_START_AFTER = dt.datetime(2026, 12, 17, 0, 30, tzinfo=JST)
FAIL_NOTIFY = 2          # 続けてこの回数失敗したら知らせる
PRICE_TRIES_PER_DAY = 2  # 株価：1日に取りに行く回数の上限（失敗した日に、EDINETの区切りごとに取りに行かないため）

PRICE_PATHS = ["stock/prices", "stock/price_splits.csv", "stock/bulk_update_status.json", "stock/latest_prices.csv",
               "stock/freshness_report.json", "stock/validation_report.json"]
FORECAST_PATHS = ["stock/div_forecasts.csv", "stock/dividends.csv"]
LISTINGS_PATHS = ["stock/master.csv", "stock/delisted.csv", "stock/delisting_schedule.csv", "stock/delisting_candidates.csv"]
LISTINGS_DAY = 3         # 銘柄の一覧：毎月この日以後の最初の回に1回
APP_STOCK = OFFICE / "app" / "data" / "app_data" / "stock"   # 配当予想の対象（holdings.csv・labels.csv）を読むだけ
CALENDAR_PATHS = ["stock/div_calendar.csv"]
YUTAI_PATHS = ["stock/yutai.csv"]
YUTAI_NEWS_PATHS = ["stock/yutai_news.csv"]
NIKKEI_PATHS = ["stock/nikkei225.csv"]
NIKKEI_ENABLED = True    # 日経平均の前日終値：毎回の起動で動かすか（SBIのrobots.txtの件は2026-12-29にご本人が「そのまま動かす」と決定、#-690）
NIKKEI_TRIES_PER_DAY = 2
YUTAI_DAY = 5            # 株主優待の一覧：毎月この日以後の最初の回に1回（銘柄の一覧の見直しと日をずらす）
EDINET_PATHS = ["stock/edinet", "stock/edinet_status.json", "stock/financials.csv", "stock/financials_recent.csv", "stock/dividends.csv"]
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def now():
    return dt.datetime.now(JST)


def log(msg):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    line = f"{now():%Y-%m-%d %H:%M:%S} {msg}"
    with LOG_FILE.open("a", encoding="utf-8") as f:
        f.write(line + "\n")
    if sys.stdout:
        try:
            print(line, flush=True)
        except Exception:
            pass


def load_state():
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_state(st):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(st, ensure_ascii=False, indent=2), encoding="utf-8")


def notify(title, body):
    """通知ファイルに追記し、Windowsのトーストで知らせる（BrainSyncと同じ形）。"""
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    old = NOTICE_FILE.read_text(encoding="utf-8") if NOTICE_FILE.exists() else "# stockの定期取得の通知（新しいものが上）\n"
    head, _, rest = old.partition("\n")
    NOTICE_FILE.write_text(f"{head}\n\n## {now():%Y-%m-%d %H:%M} {title}\n{body}\n{rest}", encoding="utf-8")
    log(f"通知：{title}：{body}")
    ps = ("[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]|Out-Null;"
          "$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent(1);"
          "$t=$x.GetElementsByTagName('text');"
          f"$t.Item(0).AppendChild($x.CreateTextNode('stock取得：{title}'))|Out-Null;"
          "$n=[Windows.UI.Notifications.ToastNotification]::new($x);"
          "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier("
          "'{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show($n)")
    try:
        subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, timeout=30, creationflags=NO_WINDOW)
    except Exception:
        pass


def record(st, kind, ok, message=""):
    """失敗を数え、続いたら知らせる。直ったら「解消」を書く。"""
    key = f"{kind}_fails"
    if ok:
        if st.get(f"{kind}_notified"):
            notify(f"{kind}：解消", "元どおり取れました。")
        st[key], st[f"{kind}_notified"] = 0, False
        return
    st[key] = st.get(key, 0) + 1
    st[f"{kind}_last_error"] = f"{now():%Y-%m-%d %H:%M} {message}"
    if st[key] >= FAIL_NOTIFY and not st.get(f"{kind}_notified"):
        what = {"prices": "株価（SoftHompo）", "forecast": "配当予想（決算短信）",
                "calendar": "配当カレンダーの決算月の書き出し（EDINETの値から）",
                "listings": "銘柄の一覧の見直し（東証の上場廃止一覧・EDINETの会社一覧）",
                "yutai": "株主優待の一覧（かぶらいふ）",
                "yutai_news": "株主優待の新設・変更・廃止（かぶらいふの更新履歴）",
                "nikkei": "日経平均の前日終値（SBI証券の指数のページ）"}.get(kind, "EDINET")
        notify(f"{kind}：{st[key]}回続けて失敗",
               f"{what}の取得が続けて失敗しています：{message}\n"
               f"記録：{LOG_FILE}。株価・業績は前の値のままです。秘書が中身を見て、システム部へ回すか、判断が要るものだけご本人に伺ってください。")
        st[f"{kind}_notified"] = True


# ===== git =====

def git(*args, check=True):
    r = subprocess.run(["git", *args], cwd=REPO, capture_output=True, text=True, encoding="utf-8", errors="replace",
                       creationflags=NO_WINDOW)
    if check and r.returncode:
        raise RuntimeError(f"git {' '.join(args)} が失敗：{(r.stderr or r.stdout).strip()[:300]}")
    return r.stdout


def git_ready():
    """mainにいて、rebaseなどの途中でないことを確かめ、最新にする。"""
    gd = REPO / ".git"
    for name in ("rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "index.lock"):
        if (gd / name).exists():
            raise RuntimeError(f"stock_dataでgitの操作が途中です（.git/{name}）")
    branch = git("rev-parse", "--abbrev-ref", "HEAD").strip()
    if branch != "main":
        raise RuntimeError(f"stock_dataがmain以外（{branch}）にいます")
    git("pull", "--rebase", "--autostash", "-q")


def commit_push(paths, message):
    git("add", "--", *paths)
    if not git("diff", "--cached", "--name-only").strip():
        log("変更なし")
        return False
    git("commit", "-q", "-m", message)
    last = None
    for i in range(4):
        try:
            git("pull", "--rebase", "--autostash", "-q")
            git("push", "-q")
            log(f"push：{message}")
            return True
        except RuntimeError as e:
            last = e
            time.sleep(10 * (i + 1))
    raise RuntimeError(f"pushできませんでした（commitは手元に残っています）：{last}")


def run_py(script, *args, timeout=None):
    """台本を別のプロセスで動かす（pythonwから起動されても出力を記録に残す）。
    -Iは台本の場所をsys.pathに入れず、同じ場所の部品（softhompo.py・edinet.py）を読めないので使わない。"""
    py = Path(sys.executable)
    if py.name.lower() == "pythonw.exe" and (py.parent / "python.exe").exists():
        py = py.parent / "python.exe"
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
    r = subprocess.run([str(py), "-s", str(SCRIPTS / script), *args], capture_output=True, text=True, encoding="utf-8",
                       errors="replace", env=env, timeout=timeout, creationflags=NO_WINDOW)
    for line in (r.stdout + r.stderr).splitlines()[-40:]:
        log(f"  {line}")
    # 失敗の原因は、記録ファイルの古いlast_errorではなく、この回の出力の最後の行から取る
    lines = [l for l in (r.stderr or r.stdout).splitlines() if l.strip()]
    return r.returncode, (lines[-1].strip()[:300] if lines else "")


# ===== 株価 =====

def prices_due(st, force):
    t = now()
    if t.hour < OPEN_HOUR:
        return f"{OPEN_HOUR}時より前"
    if force:
        return None
    if t.weekday() >= 5:
        return "土日"
    if st.get("prices_try_date") == t.date().isoformat() and st.get("prices_tries", 0) >= PRICE_TRIES_PER_DAY:
        return f"今日はもう{PRICE_TRIES_PER_DAY}回取りに行った"
    last = st.get("prices_last_success")
    if last and t - dt.datetime.fromisoformat(last) < dt.timedelta(hours=MIN_HOURS_BETWEEN):
        return f"前回の成功（{last}）から{MIN_HOURS_BETWEEN}時間たっていない"
    return None


def check_prices():
    """保存データの鮮度・品質のチェック（1分半ほど）。株価を足すたびに動かし、アプリの「チェック」ボタンの代わりにする
    （2026-12-29、brain #-681）。問題が見つかっても止めず、結果のファイルをcommitしてTOPの「要対応」に出す。"""
    exclude = ["--exclude-file", str(DATA / "delisted.csv")]
    run_py("check_freshness.py", "--dir", str(DATA / "prices"), "--stale-days", "10", *exclude,
           "--status-file", str(DATA / "bulk_update_status.json"), "--report", str(DATA / "freshness_report.json"), timeout=900)
    run_py("validate_prices.py", "--dir", str(DATA / "prices"), *exclude,
           "--report", str(DATA / "validation_report.json"), timeout=900)


def step_prices(st, force=False):
    why = prices_due(st, force)
    if why:
        log(f"株価：動かしません（{why}）")
        return
    log("株価：開始")
    today = now().date().isoformat()
    st["prices_tries"] = st.get("prices_tries", 0) + 1 if st.get("prices_try_date") == today else 1
    st["prices_try_date"] = today
    try:
        git_ready()
        args = ["--data-dir", str(DATA), "--max-requests", str(MAX_REQUESTS), "--wait-seconds", str(WAIT_SECONDS)]
        code, tail = run_py("fetch_softhompo.py", *args, *(["--force"] if force else []), timeout=1800)
        if run_py("build_latest_prices.py", "--dir", str(DATA / "prices"), "--splits", str(DATA / "price_splits.csv"),
                  "--output", str(DATA / "latest_prices.csv"), timeout=1800)[0]:
            raise RuntimeError("最新株価の一覧を作れませんでした")
        check_prices()
        # 失敗の記録（last_error）もcommitして、アプリのTOPの「要対応」に出す
        commit_push(PRICE_PATHS, "chore: 株価データ更新（SoftHompo、手元のPC）")
        if code:
            raise RuntimeError(f"fetch_softhompo.pyが終了コード{code}：{tail}")
        st["prices_last_success"] = now().isoformat(timespec="seconds")
        record(st, "prices", True)
        log("株価：完了")
    except Exception as e:
        log(f"株価：失敗 {e}")
        record(st, "prices", False, str(e))
    finally:
        save_state(st)


# ===== 配当予想（決算短信。[ST-FORECAST]、2026-12-16、brain #-580） =====

def step_forecast(st, force=False):
    """1日1回。決算の時期かどうか・robots.txt・間隔は fetch_div_forecast.py が会社ごとに見る。"""
    t = now()
    if t.hour < OPEN_HOUR:
        log(f"配当予想：動かしません（{OPEN_HOUR}時より前）")
        return
    if st.get("forecast_last_run", "")[:10] == t.date().isoformat() and not force:
        log("配当予想：今日の分は済んでいます")
        return
    log("配当予想：開始")
    touch_lock()
    st["forecast_last_run"] = now().isoformat(timespec="seconds")
    try:
        git_ready()
        code, tail = run_py("fetch_div_forecast.py", "--data-dir", str(DATA), "--app-data-dir", str(APP_STOCK),
                            "--wait-seconds", str(WAIT_SECONDS), timeout=2 * 3600)   # 二重起動の印（180分）より短く
        if code:
            raise RuntimeError(f"fetch_div_forecast.pyが終了コード{code}：{tail}")
        commit_push(FORECAST_PATHS, "chore: 決算短信から配当予想を更新（手元のPC）")
        record(st, "forecast", True)
        log("配当予想：完了")
    except Exception as e:
        log(f"配当予想：失敗 {e}")
        record(st, "forecast", False, str(e))
    finally:
        save_state(st)


# ===== 銘柄の一覧の見直し（[ST-TARGET]、2026-12-17、brain #-594） =====

def step_listings(st, force=False):
    """月1回（LISTINGS_DAY日かその後の最初の回）。済んだ月は state の listings_done_month に残す。失敗した日は取り直さない。"""
    t = now()
    month, today = t.strftime("%Y-%m"), t.date().isoformat()
    if t.hour < OPEN_HOUR:
        log(f"銘柄の一覧：動かしません（{OPEN_HOUR}時より前）")
        return
    if not force:
        if t.day < LISTINGS_DAY or st.get("listings_done_month") == month:
            return
        if st.get("listings_try_date") == today:
            log("銘柄の一覧：今日はもう取りに行った（失敗）。次の日に取り直します")
            return
    log("銘柄の一覧：開始")
    touch_lock()
    st["listings_try_date"] = today
    try:
        git_ready()
        code, tail = run_py("update_listings.py", "--data-dir", str(DATA), "--wait-seconds", str(WAIT_SECONDS), timeout=600)
        if code:
            raise RuntimeError(f"update_listings.pyが終了コード{code}：{tail}")
        commit_push(LISTINGS_PATHS, "chore: 銘柄の一覧を見直し（東証の上場廃止一覧・EDINET、手元のPC）")
        st["listings_done_month"] = month
        st["listings_last_success"] = now().isoformat(timespec="seconds")
        record(st, "listings", True)
        log("銘柄の一覧：完了")
    except Exception as e:
        log(f"銘柄の一覧：失敗 {e}")
        record(st, "listings", False, str(e))
    finally:
        save_state(st)


# ===== 株主優待の一覧（[ST-YUTAI]、2026-12-17、brain #-602） =====

def step_yutai(st, force=False):
    """月1回（YUTAI_DAY日かその後の最初の回）。かぶらいふの権利確定月別の一覧（約120ページ、1秒に1回）。失敗した日は取り直さない。"""
    t = now()
    month, today = t.strftime("%Y-%m"), t.date().isoformat()
    if t.hour < OPEN_HOUR:
        return
    if not force:
        if t.day < YUTAI_DAY or st.get("yutai_done_month") == month:
            return
        if st.get("yutai_try_date") == today:
            log("株主優待：今日はもう取りに行った（失敗）。次の日に取り直します")
            return
    log("株主優待：開始")
    touch_lock()
    st["yutai_try_date"] = today
    try:
        git_ready()
        code, tail = run_py("fetch_yutai.py", "--data-dir", str(DATA), "--wait-seconds", "1", timeout=1800)
        if code:
            raise RuntimeError(f"fetch_yutai.pyが終了コード{code}：{tail}")
        commit_push(YUTAI_PATHS, "chore: 株主優待の一覧を更新（かぶらいふ、手元のPC）")
        st["yutai_done_month"] = month
        st["yutai_last_success"] = now().isoformat(timespec="seconds")
        record(st, "yutai", True)
        log("株主優待：完了")
    except Exception as e:
        log(f"株主優待：失敗 {e}")
        record(st, "yutai", False, str(e))
    finally:
        save_state(st)


def step_yutai_news(st, force=False):
    """1日1回（9時以降）。かぶらいふのトップと一覧4ページ（通信5回、1秒に1回）。済んだ日は yutai_news_done_date、
    失敗した日は yutai_news_try_date に残し、失敗した日は取り直さない（2026-12-28、brain #-688）。"""
    t = now()
    today = t.date().isoformat()
    if t.hour < OPEN_HOUR:
        return
    if not force and (st.get("yutai_news_done_date") == today or st.get("yutai_news_try_date") == today):
        return
    log("優待の変更：開始")
    touch_lock()
    st["yutai_news_try_date"] = today
    try:
        git_ready()
        code, tail = run_py("fetch_yutai_news.py", "--data-dir", str(DATA), "--wait-seconds", "1", timeout=600)
        if code:
            raise RuntimeError(f"fetch_yutai_news.pyが終了コード{code}：{tail}")
        commit_push(YUTAI_NEWS_PATHS, "chore: 株主優待の新設・変更・廃止を更新（かぶらいふの更新履歴、手元のPC）")
        st["yutai_news_done_date"] = today
        record(st, "yutai_news", True)
        log("優待の変更：完了")
    except Exception as e:
        log(f"優待の変更：失敗 {e}")
        record(st, "yutai_news", False, str(e))
    finally:
        save_state(st)


# ===== 日経平均の前日終値（[ST-BREAKEVEN]、2026-12-29、brain #-690） =====

def step_nikkei(st, force=False):
    """1日1回（9時以降）。通信1回。済んだ日は nikkei_done_date、失敗しても1日2回まで。"""
    t = now()
    today = t.date().isoformat()
    if t.hour < OPEN_HOUR:
        return
    if not force:
        if st.get("nikkei_done_date") == today:
            return
        if st.get("nikkei_try_date") == today and st.get("nikkei_tries", 0) >= NIKKEI_TRIES_PER_DAY:
            return
    log("日経平均：開始")
    touch_lock()
    st["nikkei_tries"] = st.get("nikkei_tries", 0) + 1 if st.get("nikkei_try_date") == today else 1
    st["nikkei_try_date"] = today
    try:
        git_ready()
        code, tail = run_py("fetch_nikkei_close.py", "--data-dir", str(DATA), timeout=120)
        if code:
            raise RuntimeError(f"fetch_nikkei_close.pyが終了コード{code}：{tail}")
        commit_push(NIKKEI_PATHS, "chore: 日経平均の前日終値を更新（SBI証券、手元のPC）")
        st["nikkei_done_date"] = today
        record(st, "nikkei", True)
        log("日経平均：完了")
    except Exception as e:
        log(f"日経平均：失敗 {e}")
        record(st, "nikkei", False, str(e))
    finally:
        save_state(st)


# ===== EDINET =====

def edinet_remaining():
    """さかのぼりが終わっていない・取得待ちが残っているか。"""
    try:
        status = json.loads((DATA / "edinet_status.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return True
    queued = status.get("doc_counts", {}).get("queued", 0)
    return not status.get("backfill_done") or queued > 0


def step_edinet(st, force=False):
    t = now()
    if t < EDINET_START_AFTER:
        log(f"EDINET：動かしません（GitHubの回が終わる{EDINET_START_AFTER:%m/%d %H:%M}より前）")
        return
    if st.get("edinet_last_success", "")[:10] == t.date().isoformat() and not force:
        try:
            git_ready()
        except Exception:
            pass
        if not edinet_remaining():
            log("EDINET：今日の分は済んでいます")
            return
    chunk = 0
    while True:
        chunk += 1
        touch_lock()
        log(f"EDINET：区切り{chunk} 開始")
        try:
            git_ready()
            code, tail = run_py("fetch_edinet.py", "--data-dir", str(DATA), "--env-file", str(ENV_FILE),
                          "--max-minutes", str(EDINET_CHUNK_MIN), "--backfill-days", str(EDINET_CHUNK_DAYS),
                          timeout=(EDINET_CHUNK_MIN + 60) * 60)
            commit_push(EDINET_PATHS, "chore: EDINETから業績・配当を更新（手元のPC）")
            if code:
                raise RuntimeError(f"fetch_edinet.pyが終了コード{code}：{tail}（キーの場所：{ENV_FILE}）")
        except Exception as e:
            log(f"EDINET：失敗 {e}")
            record(st, "edinet", False, str(e))
            save_state(st)
            return
        st["edinet_last_success"] = now().isoformat(timespec="seconds")
        record(st, "edinet", True)
        save_state(st)
        if not edinet_remaining():
            log("EDINET：完了（さかのぼり・取得待ちなし）")
            return
        # さかのぼりの途中でも、朝の株価は取る
        step_prices(st)


# ===== 配当カレンダーの決算月（[ST-DIVCAL]、2026-12-17、brain #-596） =====

def step_calendar(st):
    """毎回。数秒で終わり、中身が変わったときだけcommitする。失敗は calendar の種類で数えて知らせる。"""
    touch_lock()
    try:
        git_ready()
        code, tail = run_py("build_div_calendar.py", "--data-dir", str(DATA), timeout=600)
        if code:
            raise RuntimeError(f"build_div_calendar.pyが終了コード{code}：{tail}")
        commit_push(CALENDAR_PATHS, "chore: 配当カレンダーの決算月・中間配当の割合を更新（EDINETから、手元のPC）")
        record(st, "calendar", True)
    except Exception as e:
        log(f"配当カレンダー：失敗 {e}")
        record(st, "calendar", False, str(e))
    finally:
        save_state(st)


# ===== 起動 =====

def touch_lock():
    LOCK.write_text(f"{os.getpid()} {now().isoformat(timespec='seconds')}", encoding="utf-8")


def main():
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    if LOCK.exists() and (time.time() - LOCK.stat().st_mtime) / 60 < LOCK_STALE_MIN:
        log("ほかの回が動いているため、何もしません")
        return 0
    touch_lock()
    force = "--force" in sys.argv
    st = load_state()
    st["last_run"] = now().isoformat(timespec="seconds")
    only = [o for o in ("--prices-only", "--edinet-only", "--forecast-only", "--listings-only", "--calendar-only",
                            "--yutai-only", "--yutai-news-only", "--nikkei-only") if o in sys.argv]
    want = lambda name: not only or f"--{name}-only" in only
    try:
        if want("prices"):
            step_prices(st, force)
        if (NIKKEI_ENABLED and not only) or "--nikkei-only" in only:
            step_nikkei(st, force)
        if want("listings"):
            step_listings(st, force)
        if want("yutai"):
            step_yutai(st, force)
        if want("yutai-news"):
            step_yutai_news(st, force)
        if want("forecast"):
            step_forecast(st, force)
        if want("edinet"):
            step_edinet(st, force)
        if want("calendar"):
            step_calendar(st)
    finally:
        save_state(st)
        LOCK.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
