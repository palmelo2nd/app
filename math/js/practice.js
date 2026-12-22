// [MT-PRACTICE] 学年別の出題ページ。学年→単元→問題。答え合わせはその場で行い、記録は残さない
import { judge } from './judge.js?v=1';

const $ = (sel) => document.querySelector(sel);
const params = new URLSearchParams(location.search);

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}

async function loadJson(path) {
  const r = await fetch(path, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${path} を読めませんでした（${r.status}）`);
  return r.json();
}

let units;
let state = { grade: 1, unit: null };

function renderTabs() {
  const box = $('#grade-tabs');
  box.innerHTML = '';
  for (const g of units.学年) {
    const has = units.単元.some((u) => u.学年 === g.学年 && u.状態 === '公開');
    box.append(el('button', {
      class: g.学年 === state.grade ? 'on' : '',
      ...(has ? {} : { disabled: '' }),
      title: has ? '' : '準備中',
      onclick: () => { state = { grade: g.学年, unit: null }; update(); },
    }, g.名前));
  }
}

function renderUnitList() {
  const box = $('#unit-list');
  box.innerHTML = '';
  const list = units.単元.filter((u) => u.学年 === state.grade);
  for (const u of list) {
    if (u.状態 === '公開') {
      box.append(el('a', { href: `?unit=${u.単元}` , onclick: (ev) => { ev.preventDefault(); state.unit = u.単元; update(); } },
        `${u.題}`, el('span', { class: 'muted' }, `　${u.領域}`)));
    } else {
      box.append(el('div', { class: 'soon' }, `${u.題}（準備中）`));
    }
  }
}

async function renderUnit() {
  const box = $('#problems');
  box.innerHTML = '';
  $('#score').hidden = true;
  if (!state.unit) return;
  const meta = units.単元.find((u) => u.単元 === state.unit);
  let data;
  try {
    data = await loadJson(`data/problems/${state.unit}.json`);
  } catch (e) {
    box.append(el('div', { class: 'panel' }, e.message));
    return;
  }
  const prev = data.前提.length
    ? el('span', { class: 'mark prev' }, '前の単元：', ...data.前提.map((id) => {
        const p = units.単元.find((u) => u.単元 === id);
        return p?.解説 ? el('a', { href: p.解説 }, p.題) : (p?.題 ?? id);
      }))
    : el('span', { class: 'mark prev' }, '前の単元：なし（この流れの最初）');
  box.append(
    el('h2', {}, data.題),
    el('div', { class: 'marks' },
      el('span', { class: 'mark kenzan', title: `答えは全${data.検算.問題数}問を、問題のひな形と数字から計算で確かめています` }, `検算済み（${data.検算.日付}）`),
      prev,
      meta?.解説 ? el('span', { class: 'mark' }, el('a', { href: meta.解説 }, '解説を読む')) : null),
  );
  const results = new Map();
  const total = data.問題.length;
  const scoreText = $('#score-text');
  const refresh = () => {
    const ok = [...results.values()].filter((v) => v === 'ok').length;
    scoreText.textContent = `1回目で正解 ${ok} / ${total}（答え合わせ ${results.size}問）`;
    const miss = data.問題.map((q, i) => [q, i]).filter(([q]) => results.get(q.id) === 'ng');
    if (miss.length) {
      scoreText.append('　まちがえた：', ...miss.map(([q, i]) => el('a', { href: `#${q.id}`, class: 'miss' }, `${i + 1}`)));
    }
  };
  data.問題.forEach((q, i) => {
    const input = el('input', { class: 'answer', type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': `${i + 1}問目の答え` });
    const result = el('div', { class: 'result' });
    const exp = el('div', { class: 'exp', hidden: '' }, `考え方：${q.解説}`);
    const check = () => {
      const r = judge(input.value, q);
      if (r.status === 'invalid') {
        result.className = 'result warn';
        result.textContent = r.message;
        return;
      }
      if (!results.has(q.id)) results.set(q.id, r.status); // 最初の答えで数える
      result.className = `result ${r.status}`;
      if (r.status === 'ok') {
        result.textContent = '正解';
        exp.hidden = false;
        show.hidden = true;
      } else {
        const common = (q.よくある誤り || []).find((x) => x.答え === r.value);
        result.textContent = common ? `ちがいます。${common.一言}` : 'ちがいます。ヒントを見て、もう一度どうぞ';
        hint.open = true;
        show.hidden = !exp.hidden;
      }
      refresh();
    };
    const hint = el('details', {}, el('summary', {}, 'ヒント'), el('div', { class: 'muted' }, q.ヒント));
    const show = el('button', { class: 'small', hidden: '', onclick: () => { exp.hidden = false; show.hidden = true; } }, '答えと考え方を見る');
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') check(); });
    input.addEventListener('input', () => { result.textContent = ''; result.className = 'result'; });
    box.append(el('div', { class: 'q', id: q.id },
      el('div', { class: 'head' }, `${i + 1}`, el('span', { class: 'badge' }, q.難しさ),
        q.範囲 === '発展' ? el('span', { class: 'badge hatten', title: '学習指導要領で、1年では様子を見て扱うとされている場面です' }, '発展') : null),
      el('div', { class: 'text' }, q.文),
      el('div', { class: 'row' }, input, q.単位 ? el('span', {}, q.単位) : null,
        el('button', { class: 'small primary', onclick: check }, '答え合わせ')),
      result,
      hint,
      show,
      exp,
    ));
  });
  $('#score').hidden = false;
  $('#retry').onclick = () => renderUnit();
  refresh();
}

function update() {
  const url = state.unit ? `?unit=${state.unit}` : `?grade=${state.grade}`;
  history.replaceState(null, '', url);
  renderTabs();
  renderUnitList();
  renderUnit();
}

(async function init() {
  try {
    units = await loadJson('data/units.json');
  } catch (e) {
    $('#problems').textContent = e.message;
    return;
  }
  const unit = params.get('unit');
  const u = units.単元.find((x) => x.単元 === unit && x.状態 === '公開');
  if (u) state = { grade: u.学年, unit: u.単元 };
  else {
    const g = Number(params.get('grade')) || 1;
    state.grade = g;
    const open = units.単元.filter((x) => x.学年 === g && x.状態 === '公開');
    if (open.length === 1) state.unit = open[0].単元;
  }
  update();
})();
