// [BM-LOAD] 部位の名前と、メニューから部位ごとの合計・色の段を出す計算（2026-12-10、brain #-446）。画面には触らない

// 選べる部位（筋肉など）の日本語の名前。図にあってここに無いもの（頭・髪・手・足・ひざ）は押せない
export const PART_NAMES = {
    neck: '首', trapezius: '首〜肩の上・背中の中央（僧帽筋）', deltoids: '肩', chest: '胸', biceps: '力こぶ', triceps: '腕の裏',
    forearm: '前腕', abs: '腹', obliques: '脇腹', 'upper-back': '背中の上と横', 'lower-back': '腰（背骨沿い）', gluteal: 'お尻',
    quadriceps: '太もも前', hamstring: 'もも裏', adductors: '内もも', calves: 'ふくらはぎ', tibialis: 'すね', ankles: '足首',
};
export const ASSIST = 0.5;   // 補助の筋肉の重み（仮の目安）

// 合計セット数 → 色の段（0〜4）。端数は切り上げる
export function levelOf(total) {
    const n = Math.ceil(total);
    if (n <= 0) return 0;
    if (n <= 3) return 1;
    if (n <= 6) return 2;
    if (n <= 9) return 3;
    return 4;
}

// (2) インプット: メニューの配列, レイヤー名  (4) アウトプット: { parts: {部位: {total, level, light, items}}, problems: [文字] }
export function summarize(menus, layer) {
    const parts = {};
    const problems = [];
    menus.filter(m => m.レイヤー === layer).forEach(m => {
        const light = m.軽い運動 === true;
        const sets = Number(m.週の目標セット);
        const counted = layer === '筋トレ' && !light;
        if (counted && !(sets > 0)) problems.push(`「${m.名前}」の週の目標セットがありません`);
        [['主', 1], ['補助', ASSIST]].forEach(([role, weight]) => (m[role] || []).forEach(slug => {
            if (!Object.hasOwn(PART_NAMES, slug)) { problems.push(`「${m.名前}」の部位「${slug}」が図にありません`); return; }
            const p = parts[slug] ||= { total: 0, level: 0, light: false, items: [] };
            if (counted && sets > 0) p.total += sets * weight;
            if (light) p.light = true;
            p.items.push({ 名前: m.名前, 役: role, 軽い運動: light });
        }));
    });
    Object.values(parts).forEach(p => { p.level = levelOf(p.total); });
    return { parts, problems };
}
