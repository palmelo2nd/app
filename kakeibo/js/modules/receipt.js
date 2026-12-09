// (1) インポート — github.js（Contents APIの読み書き）
// [KB-RECEIPT] レシートの読み取り（アプリ側）。2026-12-07、brain #219。計画書：app_data/docs/kakeibo/261207_家計簿アプリ第2段.md
// アプリは画像を縮めて family_data/kakeibo/receipts/inbox/<id>.jpg に置くだけ。読み取りはPCの定期処理
// （tools/receipt_worker.py、1分ごと）が Claude Code で行い、receipts/results/<id>.json に明細案を書く。
// 確認の画面で登録・捨てるを選ぶと、画像と結果を消す。消し終わるまでは id を端末に覚えて、一覧から外す。
// 2026-12-09（brain #-423）：1枚の写真に複数のレシートを写してよい。結果は「レシート」の配列で、確認の画面で1枚ずつ登録する。
// 途中まで登録した写真は、済んだレシートの番号を端末に覚えて（kakeibo_receipt_progress）、開き直したら続きから出す。
import * as gh from './github.js?v=4';

const INBOX = 'kakeibo/receipts/inbox';
const RESULTS = 'kakeibo/receipts/results';
const LONG_SIDE = 2000;   // 複数のレシートを1枚に写しても品目が読めるように（2026-12-09、1,200pxから）
const QUALITY = 0.7;
const CHECK_INTERVAL = 5 * 60 * 1000;   // 一覧の確認は5分に1回まで
const STATUS_KEY = 'kakeibo_receipt_status';
const CHECKED_KEY = 'kakeibo_receipt_checked';
const DONE_KEY = 'kakeibo_receipt_done';
const PROGRESS_KEY = 'kakeibo_receipt_progress';   // { 画像のid: [登録・飛ばしたレシートの番号] }

function getJSON(key, def) { try { return JSON.parse(localStorage.getItem(key)) ?? def; } catch (_) { return def; } }
function setJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { console.warn(e); } }

/** 新しい画像のid（撮った日時＋6文字） */
function newReceiptId() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), b => b.toString(16).padStart(2, '0')).join('');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${rand}`;
}

/** 写真を白黒・長い辺2,000pxのJPEGに縮め、base64で返す（Safariは ctx.filter が効かないので画素で白黒にする） */
export async function shrinkImage(file) {
    const url = URL.createObjectURL(file);
    try {
        const img = await new Promise((resolve, reject) => {
            const im = new Image();
            im.onload = () => resolve(im);
            im.onerror = () => reject(new Error('画像を読めませんでした'));
            im.src = url;
        });
        const scale = Math.min(1, LONG_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h);
        const px = data.data;
        for (let i = 0; i < px.length; i += 4) {
            const y = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
            px[i] = px[i + 1] = px[i + 2] = y;
        }
        ctx.putImageData(data, 0, 0);
        return canvas.toDataURL('image/jpeg', QUALITY).split(',')[1];
    } finally {
        URL.revokeObjectURL(url);
    }
}

/** 写真を縮めて読み取り待ちに置く。(4) アウトプット: 画像のid */
export async function upload(token, owner, repo, file) {
    const base64 = await shrinkImage(file);
    const id = newReceiptId();
    await gh.saveBase64(token, owner, repo, `${INBOX}/${id}.jpg`, base64, `kakeibo: レシートの画像 ${id}`);
    const s = loadStatus();
    s.waiting = [...s.waiting.filter(w => w.id !== id), { id }];
    saveStatus(s);
    return id;
}

/** 前回の確認の結果（端末の写し）：{ waiting: [{id}], ready: [{id, image, result}] } */
export function loadStatus() {
    const s = getJSON(STATUS_KEY, null);
    const done = new Set(getJSON(DONE_KEY, []));
    const st = s && Array.isArray(s.waiting) ? s : { waiting: [], ready: [] };
    return { waiting: st.waiting.filter(w => !done.has(w.id)), ready: (st.ready || []).filter(r => !done.has(r.id)) };
}
function saveStatus(s) { setJSON(STATUS_KEY, s); }

/**
 * inbox と results の一覧から、読み取り待ち・確認待ちを数える（force でなければ5分に1回まで）。
 * 登録・捨てたのに消し残したものは、ここで消し直す。(4) アウトプット: 確かめたら true
 */
export async function check(token, owner, repo, force = false) {
    if (!token) return false;
    const last = Number(localStorage.getItem(CHECKED_KEY) || 0);
    if (!force && Date.now() - last < CHECK_INTERVAL) return false;
    localStorage.setItem(CHECKED_KEY, String(Date.now()));
    const [images, results] = await Promise.all([gh.listFiles(token, owner, repo, INBOX), gh.listFiles(token, owner, repo, RESULTS)]);
    const stem = n => n.replace(/\.[^.]+$/, '');
    const imgById = new Map(images.filter(f => /\.(jpe?g|png|webp)$/i.test(f.name)).map(f => [stem(f.name), f]));
    const resById = new Map(results.filter(f => f.name.endsWith('.json')).map(f => [stem(f.name), f]));
    // 消し残しの片付け（消し終えたら done から外す）
    const done = getJSON(DONE_KEY, []);
    const stillDone = [];
    for (const id of done) {
        if (!imgById.has(id) && !resById.has(id)) continue;
        try { await removeFiles(token, owner, repo, { id, image: imgById.get(id), result: resById.get(id) }); }
        catch (e) { console.warn(e); stillDone.push(id); }
        imgById.delete(id); resById.delete(id);
    }
    setJSON(DONE_KEY, stillDone);
    const waiting = [], ready = [];
    for (const [id, image] of imgById) {
        if (resById.has(id)) ready.push({ id, image, result: resById.get(id) });
        else waiting.push({ id, image });
    }
    for (const [id, result] of resById) if (!imgById.has(id)) ready.push({ id, image: null, result });
    ready.sort((a, b) => a.id.localeCompare(b.id));
    saveStatus({ waiting, ready });
    return true;
}

/** 読み取り結果（明細案）を読む */
export async function loadResult(token, owner, repo, entry) {
    const r = await gh.fetchFile(token, owner, repo, `${RESULTS}/${entry.result.name}`);
    if (!r) throw new Error('読み取り結果が見つかりません');
    return JSON.parse(r.content);
}

/**
 * 結果のレシートの一覧。古い形（画像1枚＝レシート1枚で、日付などが直下にある）も1枚として扱う。
 * レシートが無ければ（読めなかった）、手で入力するための空のレシートを1枚返す。
 */
export function receiptsOf(data, today) {
    const list = Array.isArray(data?.['レシート']) ? data['レシート'] : (data && ('明細案' in data || '日付' in data) ? [data] : []);
    if (list.length) return list;
    return [{ '日付': today, 'お店': '', '合計': 0, '品目': [], '明細案': [], '注意': '' }];
}

/** 途中まで登録した写真の、済んだレシートの番号 */
export function loadProgress(id) { return getJSON(PROGRESS_KEY, {})[id] || []; }
export function saveProgress(id, done) {
    const all = getJSON(PROGRESS_KEY, {});
    if (done && done.length) all[id] = done; else delete all[id];
    setJSON(PROGRESS_KEY, all);
}

/** 画像を表示用のURLにする（無ければ null） */
export async function loadImageUrl(token, owner, repo, entry) {
    if (!entry.image) return null;
    const blob = await gh.fetchBlob(token, owner, repo, `${INBOX}/${entry.image.name}`);
    return URL.createObjectURL(blob);
}

async function removeFiles(token, owner, repo, entry) {
    // 同時に消すとブランチの更新がぶつかるので、1つずつ（ぶつかったら1回やり直す）
    for (const [dir, f] of [[RESULTS, entry.result], [INBOX, entry.image]]) {
        if (!f) continue;
        const del = () => gh.deleteFile(token, owner, repo, `${dir}/${f.name}`, f.sha, `kakeibo: レシートを片付け ${entry.id}`);
        try { await del(); } catch (e) {
            if (e.status !== 409 && e.status !== 422) throw e;
            await new Promise(r => setTimeout(r, 800));
            await del();
        }
    }
}

/**
 * 登録・捨てたレシートの画像と結果を消す。先に id を端末に覚えて一覧から外し、消せなかったら次の確認で消し直す。
 * (4) アウトプット: 消し終えたら true
 */
export async function remove(token, owner, repo, entry) {
    const done = getJSON(DONE_KEY, []);
    if (!done.includes(entry.id)) setJSON(DONE_KEY, [...done, entry.id]);
    const s = loadStatus();
    saveStatus({ waiting: s.waiting.filter(w => w.id !== entry.id), ready: s.ready.filter(r => r.id !== entry.id) });
    saveProgress(entry.id, null);
    try {
        await removeFiles(token, owner, repo, entry);
        setJSON(DONE_KEY, getJSON(DONE_KEY, []).filter(id => id !== entry.id));
        return true;
    } catch (e) {
        console.warn(e);
        return false;
    }
}
