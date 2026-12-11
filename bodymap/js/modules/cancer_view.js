// [BM-CANCER] 「病気」（がん）のレイヤーの説明・一覧（2026-12-11、brain #-454）。図は「臓器」と同じものを使う。
// 選んだものは app.js が持つ。臓器はそのid、がんは「cancer:」を付けたidで表す（同じ名前のidがあるため）
import { CANCERS, STATS, NO_CANCER, SCREENING_DATE } from './cancers.js?v=4';
import { ORGAN_BY_ID } from './organ_view.js?v=4';
import { escapeHtml, rowHtml, sourcesHtml, groupsHtml } from './html.js?v=4';

const PREFIX = 'cancer:';
const CANCER_BY_KEY = Object.fromEntries(CANCERS.map(c => [PREFIX + c.id, c]));
const inSexOf = (c, sex) => ['共通', sex[0]].includes(c.性);

export const isCancer = id => !!CANCER_BY_KEY[id];
export const cancerInSex = (id, sex) => isCancer(id) && inSexOf(CANCER_BY_KEY[id], sex);
export const organsOf = id => CANCER_BY_KEY[id].臓器;   // 図で目立たせる臓器

function statsHtml(c) {
    const s = STATS[c.統計];
    if (!s) return `<h3>統計</h3><p class="sub">参照した国の統計に、このがんの区分はありません。${escapeHtml(c.統計の注)}</p>`;
    const people = n => `${n.toLocaleString('ja-JP')}人`;
    const rate = n => n === null ? '' : `${n}%`;
    return `<details><summary>人数と5年生存率</summary>
      <p class="sub">国の統計の「${escapeHtml(s.名前)}」の数です。${c.統計の注 ? `${escapeHtml(c.統計の注)}。` : ''}</p>
      <dl>${rowHtml('診断された人（2023年）', people(s.診断))}${rowHtml('亡くなった人（2024年）', people(s.死亡))}${rowHtml('5年生存率', rate(s.生存率))}${rowHtml('その臓器にとどまっていた場合', rate(s.とどまる))}${rowHtml('遠くへ転移していた場合', rate(s.転移))}</dl>
      <p class="sub">5年生存率は、2018年に診断された人の数字です（5年相対生存率）。早く見つかった人の率が高いことだけでは、検診の効果の証明にはなりません。</p>${sourcesHtml([s.出典])}</details>`;
}

function cancerHtml(c) {
    const k = c.検診;
    const screening = k ? `${k.対象}、${k.間隔}、${k.検査}${k.補足 ? `。${k.補足}` : ''}（${SCREENING_DATE}時点）` : `国がすすめる検診はありません（${SCREENING_DATE}時点）`;
    return `<h2>${escapeHtml(c.名前)}<span class="total">${escapeHtml(c.読み)}</span></h2>
      ${c.注意 ? `<p class="caution">${escapeHtml(c.注意)}</p>` : ''}
      <p>${escapeHtml(c.説明)}</p>
      <dl>${rowHtml('図の臓器', c.臓器.map(id => ORGAN_BY_ID[id].名前).join('、'))}${rowHtml('関わる部分', c.くわしい部分)}${rowHtml('含むもの', c.含むもの)}${rowHtml('主な原因', c.原因)}${rowHtml('きっかけ', c.きっかけ)}${rowHtml('受診先', c.受診先 + (c.受診先は出典で確認 ? '' : '（目安。出典では未確認）'))}${rowHtml('国の検診', screening)}</dl>
      <p class="sub">「きっかけ」は気づくきっかけになる症状です。あてはまっても、がんとは限りません。続くときは受診の目安にしてください。</p>
      ${statsHtml(c)}${sourcesHtml(c.出典)}`;
}

export function cancerInfoHtml(id, sex) {
    if (isCancer(id)) return cancerHtml(CANCER_BY_KEY[id]);
    const o = ORGAN_BY_ID[id];
    if (!o) return '<p class="sub">下の一覧からがんを選ぶと、関係する臓器が光ります。図の臓器を押すと、その臓器に関係するがんが出ます。</p>';
    const list = CANCERS.filter(c => c.臓器.includes(id) && inSexOf(c, sex));
    if (list.length === 1) return cancerHtml(list[0]);
    return `<h2>${escapeHtml(o.名前)}<span class="total">関係するがん</span></h2>${list.length
        ? `<div class="menus">${list.map(c => `<button data-pick="${PREFIX}${c.id}">${escapeHtml(c.名前)}${c.本当の場所 ? `（場所は${escapeHtml(c.本当の場所)}）` : ''}</button>`).join('')}</div><p class="sub">押すと説明が出ます。</p>`
        : `<p>${escapeHtml(NO_CANCER[id])}</p>`}`;
}

export const cancerListHtml = sex => groupsHtml('がんの一覧', CANCERS.filter(c => inSexOf(c, sex)).map(c => ({ id: PREFIX + c.id, 名前: c.名前, 分類: c.分類, 印: c.検診 ? '検診あり' : '' })), ['頭と首', '胸', '腹', '骨盤', '全身']);
