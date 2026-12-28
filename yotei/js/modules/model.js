// (1) インポート — なし
// [YT-DATA] 予定の年ファイル（family_data/yotei/<開始日の西暦>.json）の形と、操作の当て方。2026-12-16、brain #-516
// 予定1件：{ id, start:'yyyy-mm-dd', end:'yyyy-mm-dd'|'', time:'HH:MM'|'', endTime:'HH:MM'|'', who:[参加者のid],
//            title, tags:[タグのid], posts:[{ id, by, at, text, editedAt? }], createdBy, createdAt, updatedAt, updatedBy }
// posts[0] がメモ（予定を作った人の最初の書き込み）。その下に返信が続く（スレッド）。
// 操作は「idで1件だけ」当てる。2人が同時に書いても、送るときに読み直したファイルへ当てるので両方残る。

// [YT-PEOPLE] 参加者はidで持ち、表示名は people.json（[{ id, name }]）で直せる。2026-12-28、brain #-670
// who・by・createdBy・updatedBy・端末の「使う人」は、すべてこのid。並びと人数は固定（名前だけ直せる）
export const PEOPLE = [{ id: 'papa', name: 'パパ' }, { id: 'mama', name: 'ママ' }, { id: 'm', name: 'M' }, { id: 'all', name: '全員' }];
export const WHO = PEOPLE.map(p => p.id);
export const USERS = ['papa', 'mama'];   // この端末で使う人に選べるid（書き込みをする人）
// 名前で持っていたころ（2026-12-16〜28）の値をidへ読み替える
const LEGACY = { 'パパ': 'papa', 'ママ': 'mama', 'M': 'm', '家族': 'all' };
export const personId = v => LEGACY[v] || v;

function normEvent(ev) {
    const n = { ...ev, who: (ev.who || []).map(personId) };
    for (const k of ['createdBy', 'updatedBy']) if (n[k]) n[k] = personId(n[k]);
    if (Array.isArray(ev.posts)) n.posts = ev.posts.map(p => ({ ...p, by: personId(p.by) }));
    return n;
}

export function parseYear(text) {
    try {
        const data = JSON.parse(text || '{}');
        return Array.isArray(data.events) ? data.events.map(normEvent) : [];
    } catch (_) { return []; }
}

export function toYearJSON(events) {
    const sorted = [...events].sort((a, b) => (a.start + (a.time || '') + a.id).localeCompare(b.start + (b.time || '') + b.id));
    return JSON.stringify({ events: sorted }, null, 1) + '\n';
}

export function newId(prefix = '') {
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(4)), b => b.toString(16).padStart(2, '0')).join('');
    return `${prefix}${Date.now().toString(36)}${rand}`;
}

function pad(n) { return String(n).padStart(2, '0'); }
export function todayString() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function touch(ev, op) { return { ...ev, updatedAt: op.at, updatedBy: op.by }; }

/**
 * 操作を、その年の予定の配列に当てる。当てる先が無い操作（消えた予定への返信など）は何もしない。
 * op：{ op:'upsert', year, ev } … 項目を足す・置き換える。すでにある予定のスレッド（posts）は、ファイル側のものを残す
 *     { op:'delete', year, id }
 *     { op:'addPost', year, id, post, at, by } ／ { op:'editPost', year, id, postId, text, at, by } ／ { op:'delPost', year, id, postId, at, by }
 *     { op:'mergePosts', year, id, posts } … 年を移した予定へ、古い年のファイルにあった書き込みを足す（deleteにmovedToがあるとき送る側が作る）
 */
export function applyOp(events, op) {
    if (op.op === 'upsert') {
        const old = events.find(e => e.id === op.ev.id);
        const ev = old ? { ...op.ev, posts: old.posts || [] } : op.ev;
        return [...events.filter(e => e.id !== op.ev.id), ev];
    }
    if (op.op === 'delete') return events.filter(e => e.id !== op.id);
    return events.map(e => {
        if (e.id !== op.id) return e;
        const posts = e.posts || [];
        if (op.op === 'addPost') {
            if (posts.some(p => p.id === op.post.id)) return e;
            return touch({ ...e, posts: [...posts, op.post] }, op);
        }
        if (op.op === 'editPost') return touch({ ...e, posts: posts.map(p => p.id === op.postId ? { ...p, text: op.text, editedAt: op.at } : p) }, op);
        if (op.op === 'delPost') return { ...e, posts: posts.filter(p => p.id !== op.postId) };
        if (op.op === 'mergePosts') {   // 年を移した予定へ、古い年にあった書き込みのうち無いものを足す（日時順）
            const add = (op.posts || []).filter(p => !posts.some(x => x.id === p.id));
            return add.length ? { ...e, posts: [...posts, ...add].sort((a, b) => a.at.localeCompare(b.at)) } : e;
        }
        return e;
    });
}

/** その日にかかる予定か */
export function onDate(ev, date) { return ev.start <= date && date <= (ev.end || ev.start); }

/** 日付順（同じ日は時刻のない終日を先に、次に時刻順） */
export function byStart(a, b) { return (a.start + (a.time || '') + a.id).localeCompare(b.start + (b.time || '') + b.id); }
