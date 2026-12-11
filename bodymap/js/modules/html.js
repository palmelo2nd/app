// [BM-VIEW] 画面の部品。筋肉と臓器の説明で同じ形を使う（2026-12-10、brain #-452）

export function escapeHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const SOURCES = [['wikipedia.org', 'ウィキペディア'], ['ncbi.nlm.nih.gov/books', 'StatPearls（英語）'], ['ganjoho.jp', 'がん情報サービス'], ['msdmanuals.com', 'MSDマニュアル家庭版']];

export const rowHtml = (label, text) => text ? `<div><dt>${label}</dt><dd>${escapeHtml(text)}</dd></div>` : '';

export function sourcesHtml(urls) {
    const source = url => `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${SOURCES.find(([part]) => url.includes(part))?.[1] || '論文（英語）'}</a>`;
    return `<p class="sub">出典：${urls.map(source).join('、')}</p>`;
}

// 場所・働き・補足・出典
export function factsHtml(m) {
    return `<dl>${rowHtml('場所', m.場所)}${rowHtml('働き', m.働き)}${rowHtml('補足', m.補足)}</dl>${sourcesHtml(m.出典)}`;
}

// 説明の中に閉じて並べるもの（奥の筋肉・臓器のくわしい部分）
export function foldedHtml(title, rows) {
    return rows.length ? `<h3>${title}</h3>${rows.map(r => `<details><summary>${escapeHtml(r.名前)}<span class="total">${escapeHtml(r.読み)}</span></summary>${factsHtml(r)}</details>`).join('')}` : '';
}

// 分類ごとの一覧。印＝名前の後ろに付ける短い札
export function groupsHtml(title, rows, order = [...new Set(rows.map(r => r.分類))]) {
    const groups = order.filter(g => rows.some(r => r.分類 === g));
    return `<h2>${title}<span class="total">${rows.length}（下へスクロール）</span></h2><div class="group-list">${groups.map(g => `<h3>${g}</h3><div class="menus">${rows.filter(r => r.分類 === g).map(r => `<button data-pick="${r.id}">${escapeHtml(r.名前)}${r.印 ? `<span class="mark">${escapeHtml(r.印)}</span>` : ''}</button>`).join('')}</div>`).join('')}</div>`;
}
