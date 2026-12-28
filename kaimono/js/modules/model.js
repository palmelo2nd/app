// (1) インポート — なし
// [KM-DATA] 買い物リスト（family_data/kaimono/list.json）の形と、操作の当て方。2026-12-28、brain #-672
// ファイル：{ items: [行, …] }。並び＝配列の順。
// 行：{ id, type:'item', text, done:true|false, at } … 買う物（done＝買った。横棒で消す）
//     { id, type:'head', kind:'shop'|'category'|'event', text, at } … 区切り。下に並んだ項目がその区切りのもの
// 操作は「idで1件だけ」当てる。2人が同時に書いても、送るときに読み直したファイルへ当てるので両方残る。

export const KINDS = { shop: '店', category: 'カテゴリ', event: 'イベント' };

export function parseList(text) {
    try {
        const data = JSON.parse(text || '{}');
        return Array.isArray(data.items) ? data.items.filter(r => r && r.id) : [];
    } catch (_) { return []; }
}

export function toListJSON(items) { return JSON.stringify({ items }, null, 1) + '\n'; }

export function newId(prefix = '') {
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(4)), b => b.toString(16).padStart(2, '0')).join('');
    return `${prefix}${Date.now().toString(36)}${rand}`;
}

/** row を after（id）の直後へ入れる。after が null なら先頭、見つからなければ末尾 */
function insertAfter(items, row, after) {
    if (after === null) return [row, ...items];
    const i = items.findIndex(r => r.id === after);
    if (i < 0) return [...items, row];
    return [...items.slice(0, i + 1), row, ...items.slice(i + 1)];
}

/**
 * 操作をリストに当てる。当てる先が無い操作（ほかの端末で消された行の直しなど）は何もしない。
 * op：{ op:'add', row, after }      … after：直後に入れる行のid（null＝先頭、'END'や見つからない＝末尾）
 *     { op:'edit', id, text, kind? } ／ { op:'toggle', id, done } ／ { op:'delete', id }
 *     { op:'move', id, after }       … after：直後に置く行のid（null＝先頭）。after がほかの端末で消えていたら動かさない
 *     { op:'clearDone', ids }        … 買った物を片付ける（送った時点で買った印のあるものだけ消す）
 */
export function applyOp(items, op) {
    const has = id => items.some(r => r.id === id);
    switch (op.op) {
        case 'add':
            return has(op.row.id) ? items : insertAfter(items, op.row, op.after);
        case 'edit':
            return items.map(r => r.id !== op.id ? r : { ...r, text: op.text, ...(r.type === 'head' && op.kind ? { kind: op.kind } : {}), at: op.at });
        case 'toggle':
            return items.map(r => r.id !== op.id ? r : { ...r, done: !!op.done, at: op.at });
        case 'delete':
            return items.filter(r => r.id !== op.id);
        case 'move': {
            const row = items.find(r => r.id === op.id);
            if (!row || op.after === op.id || (op.after !== null && !has(op.after))) return items;
            return insertAfter(items.filter(r => r.id !== op.id), row, op.after);
        }
        case 'clearDone': {
            const ids = new Set(op.ids || []);
            return items.filter(r => !(ids.has(r.id) && r.done));
        }
        default:
            return items;
    }
}
