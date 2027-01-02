// [IX-NOTICE] 各エリアの知らせ（2026-12-14、brain #-506。1段目#-505でmasterに書いたものをここへ移した）
// 全体マップ（master）と、家・ふるさとエリア（index_fam・index_save の絵）が同じ読み方で使う。
// 各エリアは自分の用途のトークン（loadToken(dataRepo)）で、その用途のデータだけ読む。
// (1) インポート
import { loadToken } from './storage.js?v=40';

const OWNER = 'palmelo2nd';
// エリアと、読むデータリポジトリ
export const AREA_REPO = { office: 'app_data', home: 'family_data', parents: 'save_data' };

async function gh(dataRepo, path, accept = 'application/vnd.github+json') {
    const res = await fetch(`https://api.github.com/repos/${OWNER}/${dataRepo}/${path}`, {
        headers: { Authorization: `token ${loadToken(dataRepo)}`, Accept: accept },
        cache: 'no-cache',
    });
    if (!res.ok) throw Object.assign(new Error(`${dataRepo}/${path}（${res.status}）`), { status: res.status });
    return res.json();
}
// そのフォルダの最後のコミットの日時（無ければnull）
async function lastCommit(dataRepo, dir) {
    const list = await gh(dataRepo, `commits?path=${encodeURIComponent(dir)}&per_page=1`);
    return list[0]?.commit?.committer?.date || null;
}
function daysAgo(iso) {
    const d = new Date(iso); const now = new Date();
    const day = x => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
    return Math.round((day(now) - day(d)) / 86400000);
}
function md(iso) { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}`; }
function agoText(iso) { const n = daysAgo(iso); return n <= 0 ? '今日' : `${n}日前`; }

// (2) インプット: area  (4) アウトプット — 知らせ [{ text, app }]（app＝押すと開くアプリのフォルダ名）
const READERS = {
    // オフィス：未決ボックスの件数（officeのportal.json。PCの定期処理が書く）
    office: async () => {
        const p = await gh('app_data', 'contents/office/portal.json', 'application/vnd.github.raw+json');
        const reports = (p.未確認の報告書 || []).length;
        const waits = (p.判断待ち || []).length;
        return [{ text: `未決：報告書${reports}件・判断待ち${waits}件`, app: 'office' }];
    },
    // 家：家計簿の最後の入力（family_data/kakeiboの最後のコミット）から何日
    home: async () => {
        const at = await lastCommit('family_data', 'kakeibo');
        return [{ text: at ? `家計簿：最後の入力は${agoText(at)}（${md(at)}）` : '家計簿：まだ入力がありません', app: 'family', tab: 'kakeibo' }];
    },
    // ふるさと：日記・操作ノートの最後の書き込み（save_data/diary・opnoteの最後のコミット）
    parents: async () => {
        const [diary, opnote] = await Promise.all([lastCommit('save_data', 'diary'), lastCommit('save_data', 'opnote')]);
        return [
            { text: diary ? `日記：最新は${md(diary)}（${agoText(diary)}）` : '日記：まだありません', app: 'diary' },
            { text: opnote ? `操作ノート：最新の書き込みは${md(opnote)}（${agoText(opnote)}）` : '操作ノート：まだありません', app: 'opnote' },
        ];
    },
};

export async function readNotices(area) {
    const reader = READERS[area];
    return reader ? reader() : [];
}

// 前回の知らせ（圏外のときに出す）。保存場所はページごとに分ける（masterとエリアで別のキー）
export function loadNoticeCache(key) { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } }
export function saveNoticeCache(key, map) { try { localStorage.setItem(key, JSON.stringify(map)); } catch { /* 保存できない環境では何もしない */ } }
// 古い形（文字列の配列）で残っている知らせも出せるようにそろえる
export function noticeItems(list) { return (list || []).map(n => typeof n === 'string' ? { text: n } : n); }
