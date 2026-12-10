// [BM-LOAD] メニューから筋肉ごとの合計・色の段を出す計算（2026-12-10、brain #-446・#-450）。画面には触らない
import { MUSCLES, HIDDEN } from './muscles.js?v=3';

export const MUSCLE_BY_ID = Object.fromEntries(MUSCLES.map(m => [m.id, m]));
export const ASSIST = 0.5;   // 補助の筋肉の重み（仮の目安）

// menu.jsonに書く筋肉の名前 → 色を付ける筋肉のid。奥の筋肉は「入れる先」に色を付ける
const TARGET = new Map([...MUSCLES.map(m => [m.名前, m.id]), ...HIDDEN.map(m => [m.名前, m.入れる先])]);

// 合計セット数 → 色の段（0〜4）。端数は切り上げる
export function levelOf(total) {
    const n = Math.ceil(total);
    if (n <= 0) return 0;
    if (n <= 3) return 1;
    if (n <= 6) return 2;
    if (n <= 9) return 3;
    return 4;
}

// (2) インプット: メニューの配列, レイヤー名
// (4) アウトプット: { parts: {筋肉のid: {total, level, light, items}}, problems: [文字] }。itemsの「奥」は、奥の筋肉だけに効くときのその名前
export function summarize(menus, layer) {
    const parts = {};
    const problems = [];
    menus.filter(m => m.レイヤー === layer).forEach(m => {
        const light = m.軽い運動 === true;
        const sets = Number(m.週の目標セット);
        const counted = layer === '筋トレ' && !light;
        if (counted && !(sets > 0)) problems.push(`「${m.名前}」の週の目標セットがありません`);
        // 1つのメニューの中で同じ筋肉に重なったら（脊柱起立筋と奥の多裂筋など）、足さずに重いほうを1回だけ数える。「主」を先に見る
        const hits = {};
        ['主', '補助'].forEach(role => (m[role] || []).forEach(name => {
            const id = TARGET.get(name);
            if (!id) { problems.push(`「${m.名前}」の筋肉「${name}」が図にありません`); return; }
            (hits[id] ||= { 役: role, names: [] }).names.push(name);
        }));
        Object.entries(hits).forEach(([id, hit]) => {
            const p = parts[id] ||= { total: 0, level: 0, light: false, items: [] };
            if (counted && sets > 0) p.total += sets * (hit.役 === '主' ? 1 : ASSIST);
            if (light) p.light = true;
            p.items.push({ 名前: m.名前, 役: hit.役, 軽い運動: light, 奥: hit.names.includes(MUSCLE_BY_ID[id].名前) ? '' : hit.names.join('、') });
        });
    });
    Object.values(parts).forEach(p => { p.level = levelOf(p.total); });
    return { parts, problems };
}
