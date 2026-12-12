// [RD-REPORT] 機能の記号（資料はreading/docs/report_status.md。2026-12-12、brain #-466）
// logの棚の「報告書」（l05_報告書）で、ご本人の確認の状態（未確認・保留・承認・却下）を押して変える。
// 正本は元の報告書ファイル（app_data/docs/report/<名前>.md）の「確認：〇〇」の行。押したら
//   1. 端末に「未送信」として残す（LocalStorage reading_report_pending。圏外でも押せる）
//   2. 元の報告書ファイルの「確認：」の行を書き換える
//   3. 写し（reading/04_log/l05_報告書.md）の章分けも作り直す（ほかの端末でもすぐ新しい章に並ぶ）
// 写しの作り方は毎朝の reading_copy.py の build_l05 と同じ（章＝状態の順、章の中はファイル名の新しい順、題名の頭に【状態】）。
// どちらかを変えたら、もう片方も合わせる。
import { fetchFile, saveFile } from './github.js?v=18';
import { parseFrontMatter, getSortedPages } from './dataModel.js?v=18';

export const REPORT_STATUSES = ['未確認', '保留', '承認', '却下'];
const STATUS_RE = /確認：\s*(未確認|保留|承認|却下)/;
const OWNER = 'palmelo2nd';
const REPO = 'app_data';
const COPY_PATH = 'reading/04_log/l05_報告書.md';
const PENDING_KEY = 'reading_report_pending';

export function isReportBook(mode, id) {
    return mode === 'log' && id === 'l05_報告書';
}

// ページの本文の1行目「> 元ファイル：`office/app/data/app_data/docs/report/xxx.md`」から、app_dataの中のパスを出す
export function pageSourcePath(page) {
    const m = (page['本文'] || '').match(/元ファイル：`(?:[^`]*?\/)?app_data\/(docs\/report\/[^`]+\.md)`/);
    return m ? m[1] : null;
}

export function pageStatus(page) {
    const pending = loadPending()[pageSourcePath(page)];
    if (pending) return pending.status;
    const t = (page['表示ページ'] || '').match(/^【(未確認|保留|承認|却下)】/);
    if (t) return t[1];
    const b = (page['本文'] || '').match(STATUS_RE);
    return b ? b[1] : '未確認';
}

// ===== 未送信 =====

export function loadPending() {
    try {
        return JSON.parse(localStorage.getItem(PENDING_KEY)) || {};
    } catch { return {}; }
}

function savePending(p) {
    try {
        if (Object.keys(p).length) localStorage.setItem(PENDING_KEY, JSON.stringify(p));
        else localStorage.removeItem(PENDING_KEY);
    } catch (error) {
        console.warn('未送信の確認の状態を端末に残せませんでした', error);
    }
}

export function pendingCount() {
    return Object.keys(loadPending()).length;
}

export function setPending(path, status) {
    const p = loadPending();
    p[path] = { status, at: new Date().toISOString() };
    savePending(p);
}

// ===== 章分けの作り直し（build_l05と同じ形） =====

// (2) インプット: detail { chapterData, pageData }, overrides { <元のパス>: 状態 }（未送信の分は自動で重ねる）
// (4) アウトプット: 新しい { chapterData, pageData }
export function regroup(detail, overrides = {}) {
    const pending = loadPending();
    const statusOf = (page) => {
        const path = pageSourcePath(page);
        if (path && overrides[path]) return overrides[path];
        if (path && pending[path]) return pending[path].status;
        return pageStatus(page);
    };
    const groups = Object.fromEntries(REPORT_STATUSES.map(s => [s, []]));
    for (const page of getSortedPages(detail.pageData)) {
        groups[statusOf(page)].push(page);
    }
    const name = (page) => (pageSourcePath(page) || '').split('/').pop();
    const chapterData = [];
    const pageData = [];
    for (const status of REPORT_STATUSES) {
        const items = groups[status].sort((a, b) => (name(a) < name(b) ? 1 : name(a) > name(b) ? -1 : 0));
        if (!items.length) continue;
        chapterData.push({ ID: `ch${String(chapterData.length + 1).padStart(4, '0')}`, '章タイトル': `${status}（${items.length}件）`, '開始順序': pageData.length + 1 });
        for (const page of items) {
            pageData.push({
                ...page,
                '順序': pageData.length + 1,
                '表示ページ': `【${status}】` + (page['表示ページ'] || '').replace(/^【(未確認|保留|承認|却下)】/, ''),
                '本文': (page['本文'] || '').replace(STATUS_RE, `確認：${status}`),
            });
        }
    }
    return { chapterData, pageData };
}

// 元の報告書の本文の「確認：」を書き換える。無ければ「- 日付：」の行の末尾に足す（それも無ければ1行目の見出しの下）
export function applyStatusToSource(text, status) {
    if (STATUS_RE.test(text)) return text.replace(STATUS_RE, `確認：${status}`);
    const lines = text.split('\n');
    const i = lines.findIndex(l => l.startsWith('- 日付：'));
    if (i >= 0) { lines[i] += `｜確認：${status}`; return lines.join('\n'); }
    const h = lines.findIndex(l => l.startsWith('# '));
    lines.splice(h >= 0 ? h + 1 : 0, 0, '', `- 確認：${status}`);
    return lines.join('\n');
}

// ===== 送る =====

async function putWithRetry(token, path, transform, message) {
    for (let attempt = 0; attempt < 2; attempt++) {
        const { content, sha } = await fetchFile(token, OWNER, REPO, path);
        const next = transform(content);
        if (next === content) return false;
        try {
            await saveFile(token, OWNER, REPO, path, next, sha, message);
            return true;
        } catch (error) {
            if (error.status !== 409 || attempt === 1) throw error; // 409：ほかの端末・自動処理と同時に書いた。取り直してもう1回
        }
    }
    return false;
}

// 未送信を全部送る。送れた分は未送信から消す。圏外ならエラーを投げる（未送信は残る）
// (4) アウトプット: { sent: 送った件数, detail: 写しの新しい { chapterData, pageData } or null }
let flushing = null;
export function flushPending(token) {
    if (!flushing) flushing = doFlush(token).finally(() => { flushing = null; });
    return flushing;
}

async function doFlush(token) {
    const pending = loadPending();
    const paths = Object.keys(pending);
    if (!token || !paths.length) return { sent: 0, detail: null };
    const sent = {};
    for (const path of paths) {
        const status = pending[path].status;
        try {
            await putWithRetry(token, path, (text) => applyStatusToSource(text, status), `reading: 報告書の確認を「${status}」に（${path.split('/').pop()}）`);
        } catch (error) {
            if (error.status === 404) { sent[path] = status; continue; } // 元のファイルが無い（片付け済み）。未送信からは外す
            throw error;
        }
        sent[path] = status;
    }
    let detail = null;
    await putWithRetry(token, COPY_PATH, (text) => {
        const { data, tail } = parseFrontMatter(text);
        detail = regroup({ chapterData: data.chapterData || [], pageData: data.pageData || [] }, sent);
        return '---\n' + JSON.stringify(detail, null, 2) + '\n---' + (tail || '\n');
    }, 'reading: 報告書の章分けを確認の状態に合わせる');
    // 送っている間に押し直した分は残す
    const now = loadPending();
    for (const path of Object.keys(sent)) {
        if (now[path] && now[path].at === pending[path].at) delete now[path];
    }
    savePending(now);
    return { sent: Object.keys(sent).length, detail };
}
