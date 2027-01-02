// [RP-DATA] 機能の記号（資料はreport/docs/inbox.md。2026-12-22、brain #-618）
// (1) インポート — なし（文字列の処理だけ。画面にも通信にも触らないので、Nodeでも確かめられる）
// 報告書ファイル（app_data/docs/report/<yymmdd>_<呼び名>_<件名>.md）を読む・書き換える。
// 書き方の決まりは共通の handoff スキル「ご本人への報告書」。返信は末尾の「## やりとり」の節に、1件＝見出し1行＋本文で書く：
//   ### 1｜ご本人｜2026-12-22 18:00｜対応待ち
//   本文
//   ### 1-1｜システム部｜2026-12-22 18:20
// 番号の「-」で親子を表す。札（対応待ち・対応中・完了）はご本人の返信にだけ付ける。

export const STATUSES = ['未確認', '保留', '承認'];        // 却下は2026-12-22にやめた（読むときは保留として扱う）
export const MARKS = ['対応待ち', '対応中', '完了'];
export const ME = 'ご本人';
const STATUS_RE = /確認：\s*(未確認|保留|承認|却下)/;
const THREAD_HEAD = '## やりとり';
const ENTRY_RE = /^### (\d+(?:-\d+)*)｜([^｜]+)｜([^｜]+?)(?:｜(対応待ち|対応中|完了))?\s*$/;

// ===== 読む =====

// (2) インプット: name（ファイル名）, text（中身）
// (4) アウトプット: { name, path, date, dept, title, status, genre, body（やりとりを除いた本文）, entries, latest（並び用の日時） }
export function parseReport(name, text) {
    const m = name.match(/^(\d{2})(\d{2})(\d{2})_([^_]+)_(.+)\.md$/);
    const date = m ? `20${m[1]}-${m[2]}-${m[3]}` : '';
    const dept = m ? m[4] : '';
    const { body, threadText } = splitThread(text);
    const h1 = (body.match(/^# (.+)$/m) || [])[1] || name.replace(/\.md$/, '');
    const title = h1.replace(new RegExp(`^${escapeRe(dept)}：`), '').trim();
    const s = (body.match(STATUS_RE) || [])[1] || '未確認';
    const status = s === '却下' ? '保留' : s;
    const g = (body.match(/^(?:- )?ジャンル：\s*(.+?)\s*$/m) || [])[1] || '';
    const genre = g.split('／').map(x => x.trim()).filter(Boolean).slice(0, 2);
    const entries = parseEntries(threadText);
    const latest = entries.reduce((a, e) => (e.at > a ? e.at : a), date);
    return { name, path: `docs/report/${name}`, date, dept, title, status, genre: genre.length ? genre : ['その他'], body, entries, latest };
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// 本文と「## やりとり」の節を分ける（節は次の「## 」の見出しかファイルの終わりまで）
export function splitThread(text) {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const start = lines.findIndex(l => l.trim() === THREAD_HEAD);
    if (start < 0) return { body: text, threadText: '', start: -1, end: -1, lines };
    let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
    if (end < 0) end = lines.length;
    const body = [...lines.slice(0, start), ...lines.slice(end)].join('\n');
    return { body, threadText: lines.slice(start + 1, end).join('\n'), start, end, lines };
}

export function parseEntries(threadText) {
    const entries = [];
    let cur = null;
    for (const line of threadText.split('\n')) {
        const m = line.match(ENTRY_RE);
        if (m) {
            cur = { id: m[1], who: m[2].trim(), at: m[3].trim(), mark: m[4] || '', text: '' };
            entries.push(cur);
        } else if (cur) {
            cur.text += (cur.text ? '\n' : '') + line;
        }
    }
    entries.forEach(e => { e.text = e.text.replace(/^\n+|\n+$/g, ''); e.depth = e.id.split('-').length - 1; });
    // 番号の順（1, 1-1, 1-1-1, 1-2, 2 …）に並べる
    return entries.sort((a, b) => cmpId(a.id, b.id));
}

function cmpId(a, b) {
    const x = a.split('-').map(Number), y = b.split('-').map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        if (x[i] === undefined) return -1;
        if (y[i] === undefined) return 1;
        if (x[i] !== y[i]) return x[i] - y[i];
    }
    return 0;
}

// 対応待ち・対応中の数（ご本人の返信のうち完了でないもの）
export function openCount(report) {
    return report.entries.filter(e => e.who === ME && e.mark && e.mark !== '完了').length;
}

// ===== [RP-FOLDER] 振り分けのフォルダ（2026-12-23、報告書の返信） =====
// 1段目：「アプリ」と各部署。2段目：アプリならアプリのフォルダ名、部署なら作業のジャンル（本・日経・調べ物…）。
// ジャンルの無いもの（その他）はどのフォルダにも入らず、受信トレイに残る。
export const APP_TOP = 'アプリ';
const DEPT_ORDER = ['秘書', 'システム部', '編集部', '情報部', '研究室', '設計部', '企画部', '管理部', '秘書補佐', '第1事業部'];
// ジャンルの1段目で、書いた部署によらず1段目を決めるもの（例：優待ブログは情報部・企画部が書いても第1事業部の下。2027-01-02、brain #-712）
// 返信の届け先は今までどおりファイル名の部署
const GENRE_OWNER = { '優待ブログ': '第1事業部' };

// (4) アウトプット: [1段目, 2段目] か [1段目, 2段目, 3段目] か null（受信トレイ）
// 部署のジャンルに2段目があれば3段目にする（例：情報部 ＞ 調べ物 ＞ 投資・業界。2026-12-26、brain #-653）
export function folderOf(report) {
    const [g0, g1] = report.genre;
    if (!g0 || g0 === 'その他') return null;
    if (g0 === APP_TOP) return [APP_TOP, g1 || 'その他'];
    const top = GENRE_OWNER[g0] || report.dept || 'その他';
    return g1 ? [top, g0, g1] : [top, g0];
}

// フォルダの木 [{ name, children: [{ name, children: [{ name }] }] }]。アプリ→部署（呼び名の表の順）→そのほか、2段目・3段目は名前順
// 3段目のある2段目に、3段目の無い報告書（分類の付け忘れ）があれば、3段目に「未分類」を出す
export const UNSORTED = '未分類';
// 3段目の並び（調べ物の分類。2026-12-26、ご本人了承の順。ここに無いものは後ろに名前順）
const SUB_ORDER = ['投資・業界', '食材', 'お店', '旅行・おでかけ', '科学・技術', 'ネット・アプリ', '健康・からだ', '暮らし・制度', '社会・人物'];
export function folderTree(reports) {
    const m = new Map();
    reports.forEach(r => {
        const f = folderOf(r);
        if (!f) return;
        if (!m.has(f[0])) m.set(f[0], new Map());
        const l2 = m.get(f[0]);
        if (!l2.has(f[1])) l2.set(f[1], new Set());
        l2.get(f[1]).add(f[2] || '');
    });
    const rank = (n) => n === APP_TOP ? -1 : (DEPT_ORDER.indexOf(n) + 1 || 99);
    const byName = (a, b) => a.localeCompare(b, 'ja');
    return [...m.keys()].sort((a, b) => rank(a) - rank(b) || byName(a, b)).map(name => ({
        name,
        children: [...m.get(name).keys()].sort(byName).map(c => {
            const l3 = m.get(name).get(c);
            const sub = (n) => SUB_ORDER.indexOf(n) + 1 || 99;
            const named = [...l3].filter(Boolean).sort((a, b) => sub(a) - sub(b) || byName(a, b));
            const kids = named.length ? [...named, ...(l3.has('') ? [UNSORTED] : [])] : [];
            return { name: c, children: kids.map(k => ({ name: k })) };
        }),
    }));
}

// フォルダの鍵（'all'＝すべて、'inbox'＝受信トレイ、'アプリ'、'アプリ/stock'、'情報部/調べ物/投資・業界' など）に入るか
// 'fav'（お気に入り）・'memo'（メモ）は報告書の中身では決まらないので、ここでは扱わない（app.js）
export function inFolder(report, key) {
    if (!key || key === 'all') return true;
    const f = folderOf(report);
    if (key === 'inbox') return !f;
    if (!f) return false;
    const k = key.split('/');
    if (k.length === 3 && k[2] === UNSORTED) return f[0] === k[0] && f[1] === k[1] && !f[2];
    return k.every((x, i) => f[i] === x);
}

// ===== [RP-SEARCH] 検索（2026-12-26、brain #-653） =====
// 全角・半角と大文字・小文字を区別しない。空白で区切ると「全部を含む」

export function normalize(s) { return String(s || '').normalize('NFKC').toLowerCase(); }
export function searchTerms(q) { return normalize(q).split(/\s+/).filter(Boolean); }

// 探す文（題名・部署・ジャンル・本文・やりとり）。報告書ごとに1回だけ作る
function haystack(r) {
    if (r._hay === undefined) {
        r._hay = normalize([r.title, r.dept, r.genre.join('／'), r.body, ...r.entries.map(e => `${e.who} ${e.text}`)].join('\n'));
    }
    return r._hay;
}
export function matches(r, terms) { const h = haystack(r); return terms.every(t => h.includes(t)); }

// 元の文の中で、言葉に当たった所 [[始め, 終わり（含まない）], …]（全角・半角と大文字・小文字の違いは見ない。表示は元の文字のまま）
export function hitRanges(text, terms) {
    let norm = '';
    const map = [];
    for (let i = 0; i < text.length; i++) { for (const ch of normalize(text[i])) { norm += ch; map.push(i); } }
    const out = [];
    terms.filter(Boolean).forEach(t => {
        for (let j = norm.indexOf(t); j >= 0; j = norm.indexOf(t, j + 1)) out.push([map[j], map[j + t.length - 1] + 1]);
    });
    return out.sort((x, y) => x[0] - y[0]);
}

// 当たった所の前後（一覧の1行の下に出す）。題名だけに当たったときは本文の頭
export function snippet(r, terms, before = 24, after = 60) {
    // 上に出している日付・確認・ジャンル・関連の行は外す
    const body = r.body.replace(/^# .+$/m, '').split('\n')
        .filter(l => !/^(?:- )?(?:日付：|\d{4}-\d{2}-\d{2}｜).*確認：/.test(l) && !/^(?:- )?(?:ジャンル|関連|work)：/.test(l)).join('\n');
    const text = [body, ...r.entries.map(e => e.text)].join('\n')
        .replace(/[#>*`|]+/g, ' ').replace(/\s+/g, ' ').trim();
    const h = hitRanges(text, terms);
    if (!h.length) return text.slice(0, before + after);
    const i = h[0][0];
    const s = Math.max(0, i - before);
    return (s > 0 ? '…' : '') + text.slice(s, i + after) + (i + after < text.length ? '…' : '');
}

// ===== [RP-KEEP] お気に入りとメモ（app_data/report/keep.md。2026-12-26、brain #-653） =====
// 1つのファイルに両方を置く（スマホとPCで同じものを見るため。報告書の本文は変えない）：
//   # 報告書のお気に入りとメモ
//   ## お気に入り
//   - <報告書のファイル名>｜<付けた日時>
//   ## メモ
//   ### <残した日時（秒まで。メモの鍵）>｜<報告書のファイル名>
//   > 報告書から選んだ文（1行ずつ「> 」）
//   ひと言（空でもよい）

export const KEEP_PATH = 'report/keep.md';
const KEEP_HEAD = '# 報告書のお気に入りとメモ';
const FAV_HEAD = '## お気に入り';
const MEMO_HEAD = '## メモ';
const MEMO_RE = /^### (\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?)｜(.+?)\s*$/;

export function emptyKeep() { return [KEEP_HEAD, '', '報告書アプリ（app/code/report）が書く。手で直すときは形を崩さない（2026-12-26、brain #-653）', '', FAV_HEAD, '', MEMO_HEAD, ''].join('\n'); }

// (4) { favs: [{ name, at }], memos: [{ key, at, name, quote, note }] }（メモは新しい順）
export function parseKeep(text) {
    const favs = [], memos = [];
    let sec = '', cur = null;
    for (const line of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
        if (line.startsWith('## ')) { sec = line.trim(); cur = null; continue; }
        if (sec === FAV_HEAD) {
            const m = line.match(/^- (.+?)(?:｜(.+?))?\s*$/);
            if (m) favs.push({ name: m[1].trim(), at: (m[2] || '').trim() });
        } else if (sec === MEMO_HEAD) {
            const m = line.match(MEMO_RE);
            if (m) { cur = { key: m[1], at: m[1], name: m[2], quoteLines: [], noteLines: [] }; memos.push(cur); continue; }
            if (!cur) continue;
            if (/^>/.test(line)) cur.quoteLines.push(line.replace(/^> ?/, ''));
            else cur.noteLines.push(line.replace(/^\\#/, '#'));
        }
    }
    const trim = (ls) => ls.join('\n').replace(/^\n+|\n+$/g, '');
    return {
        favs,
        memos: memos.map(m => ({ key: m.key, at: m.at, name: m.name, quote: trim(m.quoteLines), note: trim(m.noteLines) }))
            .sort((a, b) => b.at.localeCompare(a.at)),
    };
}

function writeKeep({ favs, memos }) {
    const out = [KEEP_HEAD, '', '報告書アプリ（app/code/report）が書く。手で直すときは形を崩さない（2026-12-26、brain #-653）', '', FAV_HEAD, ''];
    favs.forEach(f => out.push(`- ${f.name}${f.at ? '｜' + f.at : ''}`));
    if (favs.length) out.push('');
    out.push(MEMO_HEAD, '');
    [...memos].sort((a, b) => a.at.localeCompare(b.at)).forEach(m => {
        out.push(`### ${m.at}｜${m.name}`);
        String(m.quote || '').replace(/\r\n/g, '\n').trim().split('\n').forEach(l => out.push('> ' + l));
        const note = keepSanitize(m.note);
        if (note) out.push(...note.split('\n'));
        out.push('');
    });
    return out.join('\n');
}

// ひと言の中の「#」で始まる行は、頭に「\」を付ける（見出しに見えないため）。「>」で始まる行は引用に見えるので全角にする
function keepSanitize(s) {
    return String(s || '').replace(/\r\n/g, '\n').trim().split('\n')
        .map(l => (/^#/.test(l) ? '\\' + l : /^>/.test(l) ? '＞' + l.slice(1) : l)).join('\n');
}

// お気に入りを付ける・外す（on＝true で付ける）。同じなら同じ text を返す
export function applyFav(text, name, on, at) {
    const k = parseKeep(text || emptyKeep());
    const has = k.favs.some(f => f.name === name);
    if (on === has) return text;
    k.favs = on ? [...k.favs, { name, at }] : k.favs.filter(f => f.name !== name);
    return writeKeep(k);
}

// メモを足す（同じ日時・同じ報告書のメモが既にあれば足さない。送れたのに応答が届かず、もう一度送ったとき）
export function applyMemoAdd(text, { at, name, quote, note }) {
    const k = parseKeep(text || emptyKeep());
    if (k.memos.some(m => m.key === at && m.name === name)) return text;
    k.memos.push({ key: at, at, name, quote, note: keepSanitize(note) });
    return writeKeep(k);
}

export function applyMemoEdit(text, key, note) {
    const k = parseKeep(text || emptyKeep());
    const m = k.memos.find(x => x.key === key);
    if (!m || m.note === keepSanitize(note)) return text;
    m.note = keepSanitize(note);
    return writeKeep(k);
}

export function applyMemoDelete(text, key) {
    const k = parseKeep(text || emptyKeep());
    if (!k.memos.some(x => x.key === key)) return text;
    k.memos = k.memos.filter(x => x.key !== key);
    return writeKeep(k);
}

// ===== 書き換える（どれも text → 新しい text。変わらなければ同じ text を返す） =====

export function applyStatus(text, status) {
    if (STATUS_RE.test(text)) return text.replace(STATUS_RE, `確認：${status}`);
    const lines = text.split('\n');
    const i = lines.findIndex(l => /^(?:- )?日付：/.test(l));
    if (i >= 0) { lines[i] += `｜確認：${status}`; return lines.join('\n'); }
    const h = lines.findIndex(l => l.startsWith('# '));
    lines.splice(h >= 0 ? h + 1 : 0, 0, '', `- 確認：${status}`);
    return lines.join('\n');
}

// 返信を足す。番号は書くときのファイルで決める（部署の返信と番号がぶつからないため）。parentが空なら新しい話題
// 同じ人・同じ時刻・同じ本文の返信が既にあれば足さない（送れたのに応答が届かず、もう一度送ったとき）
export function applyReply(text, { parent, who, at, body }) {
    const sp = splitThread(text);
    const entries = parseEntries(sp.threadText);
    const clean = sanitize(body);
    if (entries.some(e => e.who === who && e.at === at && e.text === clean)) return text;
    const siblings = entries.filter(e => parent ? e.id.startsWith(parent + '-') && e.depth === parent.split('-').length : e.depth === 0);
    const n = siblings.reduce((a, e) => Math.max(a, Number(e.id.split('-').pop())), 0) + 1;
    const id = parent ? `${parent}-${n}` : String(n);
    const head = `### ${id}｜${who}｜${at}${who === ME ? '｜対応待ち' : ''}`;
    const block = [head, clean, ''];
    let lines = sp.lines;
    if (sp.start < 0) {
        while (lines.length && lines[lines.length - 1].trim() === '') lines = lines.slice(0, -1);
        return [...lines, '', THREAD_HEAD, '', ...block].join('\n');
    }
    // 節の終わり（次の見出しの前、末尾の空行の前）に足す
    let end = sp.end;
    while (end > sp.start + 1 && lines[end - 1].trim() === '') end--;
    const after = lines.slice(end);
    while (after.length && after[0].trim() === '') after.shift();
    return [...lines.slice(0, end), '', ...block, ...after].join('\n');
}

// 見出しで始まる行は本文の中で節や返信の区切りに見えるので、頭に「\」を付ける
function sanitize(body) {
    return String(body || '').replace(/\r\n/g, '\n').trim().split('\n').map(l => (/^#/.test(l) ? '\\' + l : l)).join('\n');
}

// 返信の札を変える（ご本人の返信だけ）
export function applyMark(text, id, mark) {
    const lines = text.split('\n');
    const i = lines.findIndex(l => { const m = l.match(ENTRY_RE); return m && m[1] === id; });
    if (i < 0) return text;
    const m = lines[i].match(ENTRY_RE);
    if (m[2].trim() !== ME) return text;
    lines[i] = `### ${m[1]}｜${m[2]}｜${m[3]}｜${mark}`;
    return lines.join('\n');
}

export function nowStr(d = new Date(), withSec = false) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}${withSec ? ':' + p(d.getSeconds()) : ''}`;
}
