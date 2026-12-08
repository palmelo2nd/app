// (1) インポート — なし
// [JP-VISIT] 行ったことのある場所のデータ（app_data/japan/visits.json）。形・id・日付・操作の当て方・ぶつかり。
// 資料：japan/docs/visits.md。計画書：app_data/docs/japan/261208_段階B_行ったことのある場所.md（brain #-414・#-417）

export const CONFLICT_PREFIX = '（別の端末の版）';

export function emptyData() { return { version: 1, trips: [], pins: [] }; }

/** visits.json の文字列 → データ（壊れていれば空の形） */
export function parseData(text) {
    try {
        const d = JSON.parse(text || '');
        return { version: d.version || 1, trips: Array.isArray(d.trips) ? d.trips : [], pins: Array.isArray(d.pins) ? d.pins : [] };
    } catch (_) {
        return emptyData();
    }
}

export function toText(data) { return JSON.stringify(data, null, 2) + '\n'; }

/** id：t-／p-＋作った日＋16進6文字（家計簿と同じ作り） */
export function newId(prefix) {
    const d = new Date();
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), b => b.toString(16).padStart(2, '0')).join('');
    return `${prefix}-${ymd}-${rand}`;
}

export function nowIso() { return new Date().toISOString(); }

// ===== 日付（YYYY・YYYY-MM・YYYY-MM-DD・空） =====

/** 年・月・日の欄 → 日付の文字列。年が空なら空（不明）、月が空なら年だけ */
export function joinDate(y, m, d) {
    y = String(y || '').trim(); m = String(m || '').trim(); d = String(d || '').trim();
    if (!/^\d{4}$/.test(y)) return '';
    if (!m) return y;
    const mm = String(Math.min(12, Math.max(1, Number(m) || 1))).padStart(2, '0');
    if (!d) return `${y}-${mm}`;
    const dd = String(Math.min(31, Math.max(1, Number(d) || 1))).padStart(2, '0');
    return `${y}-${mm}-${dd}`;
}

export function splitDate(s) {
    const [y = '', m = '', d = ''] = String(s || '').split('-');
    return { y, m: m ? String(Number(m)) : '', d: d ? String(Number(d)) : '' };
}

function fmtOne(s) {
    const { y, m, d } = splitDate(s);
    if (!y) return '';
    return `${y}年` + (m ? `${m}月` : '') + (d ? `${d}日` : '');
}

/** 時期の表示（「2025年10月12日〜2025年10月14日」。空なら「時期不明」） */
export function formatPeriod(start, end) {
    if (!start) return '時期不明';
    if (!end || end === start) return fmtOne(start);
    return `${fmtOne(start)}〜${fmtOne(end)}`;
}

// ===== 見方 =====

/** ピンの時期（旅行に入っていれば旅行の期間） */
export function pinPeriod(pin, tripById) {
    const t = pin.trip ? tripById.get(pin.trip) : null;
    return t ? { start: t.start || '', end: t.end || t.start || '' } : { start: pin.date || '', end: pin.date || '' };
}

/** 新しい順に並べるときのキー（空は一番古い扱い） */
export function sortKey(start) { return start || ''; }

/** 行ったことのある県のコードの集まり */
export function visitedPrefs(data) {
    return new Set(data.pins.map(p => p.pref).filter(Boolean));
}

// ===== 操作の当て方とぶつかり（必須④：上書きせず両方残す） =====
// 操作：{ kind: 'trip'|'pin', op: 'upsert'|'delete', item?（upsert）, id?（delete）, base（直す前の updated。新規は ''） }

function listOf(data, kind) { return kind === 'trip' ? data.trips : data.pins; }

/** ぶつかったときに足す、この端末の版の id（何度当てても同じ id になるように決まった形にする） */
export function conflictId(id) { return `${id}-x`; }

/**
 * 操作を1つ当てた新しいデータを返す（元のデータは変えない）。
 * - 新規・直す：同じ id が無いか、相手の updated が base（または自分の updated）と同じなら置き換える。
 *   違えば（ほかの端末が先に直した）上書きせず、この端末の版を別の id で足し、名前の頭に「（別の端末の版）」を付ける
 * - 消す：相手の updated が base と同じなら消す。相手が直していたら消さずに残す
 */
export function applyOp(data, op) {
    const out = { ...data, trips: data.trips.slice(), pins: data.pins.slice() };
    const list = listOf(out, op.kind);
    if (op.op === 'delete') {
        const i = list.findIndex(x => x.id === op.id);
        if (i >= 0 && (!op.base || list[i].updated === op.base)) list.splice(i, 1);
        return out;
    }
    const item = op.item;
    const i = list.findIndex(x => x.id === item.id);
    if (i < 0) {
        list.push(item);
    } else if (list[i].updated === item.updated || list[i].updated === op.base || !op.base && !list[i].updated) {
        list[i] = item;
    } else {
        const copy = { ...item, id: conflictId(item.id), name: item.name.startsWith(CONFLICT_PREFIX) ? item.name : CONFLICT_PREFIX + item.name };
        const j = list.findIndex(x => x.id === copy.id);
        if (j >= 0) list[j] = copy; else list.push(copy);
    }
    return out;
}

export function applyAll(data, ops) {
    return ops.reduce((d, op) => applyOp(d, op), data);
}
