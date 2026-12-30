// [ST-YUTAIREC] 優待の金額の計算の確かめ（2026-12-29、brain #-698）
// 使い方：node tools/yutai_value_check.mjs [yutai.csvのパス]
// 決めた例（額面の読み取り・権利月が2回の銘柄の年の価値・保有と候補の利回り・年ごとの合計）を確かめ、
// yutai.csvを渡せば全社の額面の読み取りの件数も出す。データには書き込まない。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const m = await import(pathToFileURL(join(here, '../js/modules/yutaiValue.js')).href);
const { parseCsv } = await import(pathToFileURL(join(here, '../js/modules/csv.js')).href);
const { mergeYutai } = await import(pathToFileURL(join(here, '../js/modules/yutai.js')).href);

// 1. 額面の読み取り
assert.equal(m.parseFaceValue('QUOカード（500円相当～）'), 500);
assert.equal(m.parseFaceValue('自社製品（1,000円相当）'), 1000);
assert.equal(m.parseFaceValue('1セット'), null);
assert.equal(m.parseFaceValue('100株：500円相当、1,000株：3,000円相当'), 500); // いくつかあれば最小

// 2. 直近の権利月（今月は含めない）
assert.equal(m.latestRightsMonth('3;9', '2026-12-29'), '2026-09');
assert.equal(m.latestRightsMonth('3;9', '2026-03-31'), '2025-09');
assert.equal(m.latestRightsMonth('6', '2026-07-01'), '2026-06');

// 3. 権利月が2回（3月・9月）の銘柄の年の価値
const base = { code: '9999', rights_months: '3;9', content: 'QUOカード（500円相当～）', min_shares: '100', min_invest: '100000', yutai_yield: '1.00', value_yen: '' };
const row = mergeYutai([base], [])[0];
assert.equal(m.yutaiAnnualValue(row, []).total, 1000);                                        // 記録なし：額面×2
const rec = (rights_month, value_yen, received_on = '') => ({ code: '9999', rights_month, value_yen, received_on });
assert.equal(m.yutaiAnnualValue(row, [rec('2026-03', '300')]).total, 800);                    // 3月は実感300、9月は額面500
assert.equal(m.yutaiAnnualValue(row, [rec('2025-03', '300'), rec('2026-03', '700')]).total, 1200); // 3月はいちばん新しい記録
assert.equal(m.yutaiAnnualValue(row, [rec('2026-03', '0'), rec('2026-09', '0')]).total, 0);   // 使わないもの＝0円
const manualRow = mergeYutai([base], [{ code: '9999', value_yen: '2000' }])[0];
assert.equal(m.yutaiAnnualValue(manualRow, [rec('2026-03', '1')]).total, 4000);               // 手入力が最優先（1回分）
const setRow = mergeYutai([{ ...base, content: '1セット' }], [])[0];
assert.equal(m.yutaiAnnualValue(setRow, []).total, 1000);                                     // 額面が読めない：利回り1%×10万円
assert.equal(m.yutaiAnnualValue(mergeYutai([{ ...base, content: '1セット', yutai_yield: '' }], [])[0], []).total, null); // どちらも無い：空
assert.equal(m.yutaiAnnualValue(setRow, [rec('2026-03', '400')]).total, 900);                 // 記録した月だけ実感

// 4. 利回り
const value = m.buildYutaiValueMap([row], []).get('9999');
assert.equal(m.candidateYutaiYield(value, 1000), 1);        // 1,000円 ÷（100株×1,000円）
assert.equal(m.holdingYutaiYield(value, 200, 1000), 0.5);   // 1,000円 ÷（200株×1,000円）
assert.equal(m.holdingYutaiYield(value, 99, 1000), 0);      // 必要株数に届かない
// 2つの証券会社に分けて持ち、合計で届く例（#-699）：同じ所有者×銘柄で合算し、年の価値は1回分を株数で割り振る
const split = [
    { owner: 'T', code: '9999', broker: 'A証券', shares: '60' },
    { owner: 'T', code: '9999', broker: 'B証券', shares: '40' },
    { owner: 'Y', code: '9999', broker: 'A証券', shares: '50' },  // 所有者が違えば合算しない
];
const totals = m.sumSharesByOwnerCode(split);
assert.equal(totals.get('T|9999'), 100);
assert.equal(totals.get('Y|9999'), 50);
assert.equal(m.holdingYutaiYield(value, 60, 1000, 100), 1);   // 1,000円 ÷（合計100株×1,000円）
assert.equal(m.holdingYutaiYield(value, 40, 1000, 100), 1);
assert.equal(m.holdingYutaiYield(value, 60, 1000), 0);        // 合算しなければ届かない
assert.equal(m.holdingYutaiYield(value, 50, 1000, totals.get('Y|9999')), 0);
// 二重に数えない：行ごとの優待の金額（利回り×行の評価額）の合計＝年の価値1回分
const rowYen = (s, t) => m.holdingYutaiYield(value, s, 1000, t) / 100 * s * 1000;
assert.equal(Math.round(rowYen(60, 100) + rowYen(40, 100)), 1000);
assert.equal(m.holdingYutaiYield(m.buildYutaiValueMap([setRow].map(r => ({ ...r, yutai_yield: '' })), []).get('9999'), 100, 1000), null);

// 5. 年ごと・銘柄ごとの配当＋優待
const years = m.sumDividendAndYutai(
    [{ owner: 'T', code: '9999', date: '2026-06-10', amount: '1000' }, { owner: 'Y', code: '9999', date: '2026-06-10', amount: '50' }],
    [{ owner: 'T', code: '9999', received_on: '2026-12-01', value_yen: '500' }, { owner: 'T', code: '8888', received_on: '2025-06-01', value_yen: '300' }],
    { owner: 'T' });
assert.deepEqual(years.map(y => [y.year, y.dividend, y.yutai, y.total]), [['2026', 1000, 500, 1500], ['2025', 0, 300, 300]]);

console.log('決めた例：すべて合格');

// 6. 実データの額面の読み取り（任意）
if (process.argv[2]) {
    const rows = mergeYutai(parseCsv(readFileSync(process.argv[2], 'utf8')), []);
    const map = m.buildYutaiValueMap(rows, []);
    const count = src => [...map.values()].filter(v => v.parts.length && v.parts.every(p => p.source === src)).length;
    const empty = [...map.values()].filter(v => v.total === null).length;
    console.log(`全${rows.length}社：額面で決まる ${count('face')}社・利回りから ${count('yield')}社・空 ${empty}社`);
}
