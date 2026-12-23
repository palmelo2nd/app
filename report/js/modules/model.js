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
const DEPT_ORDER = ['秘書', 'システム部', '編集部', '情報部', '研究室', '設計部', '企画部', '管理部', '秘書補佐'];

// (4) アウトプット: [1段目, 2段目] か null（受信トレイ）
export function folderOf(report) {
    const [g0, g1] = report.genre;
    if (!g0 || g0 === 'その他') return null;
    if (g0 === APP_TOP) return [APP_TOP, g1 || 'その他'];
    return [report.dept || 'その他', g0];
}

// フォルダの木 [{ name, children: [{ name }] }]。アプリ→部署（呼び名の表の順）→そのほか、2段目は名前順
export function folderTree(reports) {
    const m = new Map();
    reports.forEach(r => {
        const f = folderOf(r);
        if (!f) return;
        if (!m.has(f[0])) m.set(f[0], new Set());
        m.get(f[0]).add(f[1]);
    });
    const rank = (n) => n === APP_TOP ? -1 : (DEPT_ORDER.indexOf(n) + 1 || 99);
    return [...m.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'ja'))
        .map(name => ({ name, children: [...m.get(name)].sort((a, b) => a.localeCompare(b, 'ja')).map(c => ({ name: c })) }));
}

// フォルダの鍵（'all'＝すべて、'inbox'＝受信トレイ、'アプリ'、'アプリ/stock' など）に入るか
export function inFolder(report, key) {
    if (!key || key === 'all') return true;
    const f = folderOf(report);
    if (key === 'inbox') return !f;
    if (!f) return false;
    const i = key.indexOf('/');
    return i < 0 ? f[0] === key : (f[0] === key.slice(0, i) && f[1] === key.slice(i + 1));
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

export function nowStr(d = new Date()) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
