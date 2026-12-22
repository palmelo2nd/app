// [MT-TOP] トップページ：学年の入口と、領域の流れ（単元を前提の順に並べたもの）
const $ = (sel) => document.querySelector(sel);

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}

(async function init() {
  let units;
  try {
    const r = await fetch('data/units.json', { cache: 'no-cache' });
    units = await r.json();
  } catch {
    $('#flows').textContent = '単元の一覧を読めませんでした';
    return;
  }
  const grades = $('#grades');
  for (const g of units.学年) {
    const n = units.単元.filter((u) => u.学年 === g.学年 && u.状態 === '公開').length;
    grades.append(n
      ? el('a', { class: 'btn', href: `practice.html?grade=${g.学年}` }, `${g.名前}（${n}単元）`)
      : el('span', { class: 'btn soon', title: '準備中' }, g.名前));
  }
  const flows = $('#flows');
  for (const f of units.流れ) {
    const ul = el('ul', { class: 'flow' });
    for (const id of f.単元) {
      const u = units.単元.find((x) => x.単元 === id);
      if (!u) continue;
      const g = units.学年.find((x) => x.学年 === u.学年)?.名前 ?? '';
      ul.append(el('li', {}, el('span', { class: 'g' }, g),
        u.状態 === '公開'
          ? el('span', {}, el('a', { href: u.解説 }, u.題), '　', el('a', { href: `practice.html?unit=${u.単元}`, class: 'muted' }, '問題'))
          : el('span', { class: 'soon' }, `${u.題}（準備中）`)));
    }
    flows.append(el('h3', {}, `${f.領域}：${f.名前}`), ul);
  }
})();
