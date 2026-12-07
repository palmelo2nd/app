// (1) インポート — なし
// [KB-DATA] 明細のCSV（年ごとのファイル）の読み書きと集計。
// 列：id,日付,区分,科目,メモ,金額,種別,登録日時,更新日時（family_data/kakeibo/<西暦>.csv）

export const COLUMNS = ['id', '日付', '区分', '科目', 'メモ', '金額', '種別', '登録日時', '更新日時'];

/** CSVの文字列を行の配列にする（"で囲んだ値・"" の中のカンマと改行に対応） */
export function parseCSVRows(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    const src = text.replace(/^﻿/, '');
    for (let i = 0; i < src.length; i++) {
        const c = src[i];
        if (quoted) {
            if (c === '"') {
                if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
            } else field += c;
        } else if (c === '"') quoted = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && src[i + 1] === '\n') i++;
            row.push(field); field = '';
            if (row.length > 1 || row[0] !== '') rows.push(row);
            row = [];
        } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
}

/** 年ファイルのCSV → 明細の配列（金額は数） */
export function parseItems(text) {
    const rows = parseCSVRows(text || '');
    if (!rows.length) return [];
    const head = rows[0];
    return rows.slice(1).map(r => {
        const item = {};
        head.forEach((h, i) => { item[h] = r[i] ?? ''; });
        item['金額'] = Number(item['金額']) || 0;
        if (!item['種別']) item['種別'] = '日常';
        return item;
    });
}

function csvValue(v) {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 明細の配列 → CSV（日付順。同じ日は登録日時順） */
export function toCSV(items) {
    const sorted = [...items].sort((a, b) => (a['日付'] + a['登録日時']).localeCompare(b['日付'] + b['登録日時']));
    return [COLUMNS.join(','), ...sorted.map(it => COLUMNS.map(c => csvValue(it[c])).join(','))].join('\n') + '\n';
}

/** 新しい明細のid（日付＋6文字。端末をまたいでぶつからない） */
export function newId(date) {
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), b => b.toString(16).padStart(2, '0')).join('');
    return `${date.replace(/-/g, '')}-${rand}`;
}

export function nowString() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function todayString() { return nowString().slice(0, 10); }

/** 操作を明細の配列に当てる（idで1件だけ足す・置き換える・消す） */
export function applyOp(items, op) {
    const rest = items.filter(it => it.id !== (op.op === 'delete' ? op.id : op.item.id));
    return op.op === 'delete' ? rest : [...rest, op.item];
}

/** 収入・支出の合計 */
export function totals(items) {
    let income = 0, expense = 0;
    for (const it of items) {
        if (it['区分'] === '収入') income += it['金額']; else expense += it['金額'];
    }
    return { income, expense, balance: income - expense };
}

/** 科目ごとの合計（多い順） */
export function sumByCategory(items) {
    const map = new Map();
    for (const it of items) map.set(it['科目'], (map.get(it['科目']) || 0) + it['金額']);
    return [...map.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
}

export function yen(n) { return `${n < 0 ? '-' : ''}${Math.abs(n).toLocaleString('ja-JP')}円`; }
