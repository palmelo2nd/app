// [BM-ORGAN] 「臓器」のレイヤーの図・説明・一覧（2026-12-10、brain #-452）。選んだ臓器・性別の状態は app.js が持つ
import { ORGANS, DETAILS, ORDER } from './organs.js?v=4';
import { escapeHtml, factsHtml, foldedHtml, groupsHtml } from './html.js?v=4';

export const SEXES = ['男性', '女性'];
const FILES = { 男性: 'organ_male', 女性: 'organ_female' };
const VERSION = new URL(import.meta.url).searchParams.get('v');
export const ORGAN_BY_ID = Object.fromEntries(ORGANS.map(o => [o.id, o]));
const TRUNK = '440 0 1240 2140';   // 頭から骨盤まで
const figures = {};                // 性別 → 図。開いたときに、その性別の分だけ読み込む

export const inSex = (id, sex) => !!id && ['共通', sex[0]].includes(ORGAN_BY_ID[id]?.性);
export const hasFigure = sex => !!figures[sex];

export async function loadFigure(sex) {
    figures[sex] ||= (await import(`./${FILES[sex]}.js?v=${VERSION}`)).FIGURE;
}

const paths = (list, attrs) => list.map(d => `<path d="${d}"${attrs}/>`).join('');

export function organFigureHtml(sex, failed) {
    const f = figures[sex];
    if (!f) return `<p class="sub">${failed ? '図を読み込めませんでした。電波を確かめて、もう一度上の「臓器」か「病気」を押してください。名前と説明は一覧から見られます。' : '図を読み込んでいます…'}</p>`;
    const organs = ORDER.filter(id => f.parts[id]).map(id => paths(f.parts[id], ` class="part tint${ORGAN_BY_ID[id].色}" data-part="${id}"`)).join('');
    return `<figure><svg class="organ-figure" viewBox="${TRUNK}" role="img" aria-label="臓器の図（${sex}、正面）"><g class="outline">${paths(f.outline, '')}</g><g class="organs">${organs}</g><g class="front"></g></svg><figcaption>正面（図の右側が、体の左側）</figcaption></figure>`;
}

// 選んだ臓器（病気のレイヤーでは複数のことがある）を一番手前に重ね、ほかを薄くする。全身のものを一覧で選んだときは全身を出す
export function paintOrgans(root, sex, ids, pinnedIds) {
    const svg = root.querySelector('.organ-figure');
    if (!svg) return;
    const f = figures[sex];
    svg.classList.toggle('has-pick', ids.length > 0);
    svg.querySelector('.front').innerHTML = [...ids].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)).map(id => paths(f.parts[id] || [], ` class="${id}"`)).join('');
    svg.setAttribute('viewBox', pinnedIds.some(id => ORGAN_BY_ID[id].分類 === '全身') ? `0 0 ${f.width} ${f.height}` : TRUNK);
}

export function organInfoHtml(id) {
    const o = ORGAN_BY_ID[id];
    if (!o) return '<p class="sub">臓器にカーソルを合わせるか押すと、名前・場所・働きが出ます。小さい臓器や全身のものは、下の一覧から選べます。</p>';
    return `<h2>${escapeHtml(o.名前)}<span class="total">${escapeHtml(o.読み)}</span><button class="link" data-cancer="${id}">この臓器のがんを見る</button></h2>
      ${o.図の注意 ? `<p class="sub">${escapeHtml(o.図の注意)}</p>` : ''}${factsHtml(o)}
      ${foldedHtml('くわしい部分・関わりの深いところ', DETAILS.filter(d => d.入れる先 === id))}`;
}

export const organListHtml = sex => groupsHtml('臓器の一覧', ORGANS.filter(o => inSex(o.id, sex)));
