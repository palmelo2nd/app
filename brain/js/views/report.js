// [BR-REPORT] 機能の記号（資料はbrain/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// 報告ビュー（完了日カレンダー。2026-12-13に作り替え、計画書：app_data/docs/brain/261213_報告の完了日カレンダー.md）
// brainの実際の完了日とは別に「報告日」（2026-12-14まで「完了にする日」）を成果ごとに持ち、報告先の開催日（会議・月報など）の間に置いて報告のタイミングを調整する。
// 案件＝テーマ行（親案件IDで親子）、成果＝エントリ行（終了予定＝報告日、完了日＝実際に終わった日（任意）。2026-12-14に開始日をやめた）、開催日＝タイミング行（2026-12-14まで「報告日」と呼んでいた）、報告先＝構造行（1件）。
// データ構造の詳細は js/modules/report.js 冒頭を参照。2026-12-13まであった「テーマ × 報告先のマトリクス」は外した。
//
// js/views/ は画面（DOM）を扱うファイルの置き場（js/modules/ は計算だけでDOMを触らない）。
// app.js の状態や関数は、引数の ctx（部品）経由でだけ使う。

// (1) インポート
import { MAIN_DATA_COLUMNS } from '../modules/dataModel.js?v=105';
import { formatJpDatetime } from '../modules/task.js?v=105';
import { getGanttWeekColumns, getGanttWeekMarker } from '../modules/gantt.js?v=105';
import {
    REPORT_PARA_STRUCTURE,
    REPORT_PARA_THEME,
    REPORT_PARA_ENTRY,
    REPORT_PARA_OCCASION,
    REPORT_KEY_VENUES,
    REPORT_KEY_THEME,
    REPORT_KEY_PARENT,
    REPORT_KEY_DATE_STATUS,
    REPORT_DATE_TENTATIVE,
    isReportEntryDateTentative,
    isReportStructureRow,
    isReportThemeRow,
    isReportEntryRow,
    isReportOccasionRow,
    createReportRow,
    parseReportStructure,
    assignReportNodeIds,
    stringifyReportStructure,
    flattenReportTree,
    getReportField,
    setReportField,
    getReportThemeTree,
    getReportThemeDescendantIds,
    getReportThemeParentId,
    wouldCreateThemeCycle,
    getReportEntryThemeId,
    getReportEntryDoneDate,
    getReportEntryCompletedDate,
    filterReportEntries,
    getAllReportOccasions,
    getNextReportOccasionAny,
    countReportThemeDoneBy,
} from '../modules/report.js?v=105';

/**
 * (2) インプット: ctx = {
 *   getMainData()        — 現在のmainData（配列。行の追加・編集はこの配列を直接書き換える）
 *   setMainData(rows)    — mainDataを差し替える（行の削除で filter した配列を戻すときに使う）
 *   persistLocalCache()  — 端末キャッシュへ保存
 *   jpDateOnly(dt)       — 日時文字列の日付部分
 *   isoToJP(d)           — "YYYY-MM-DD" → "YYYY/MM/DD"
 * }
 * (4) アウトプット: { render } — 報告タブ全体を再描画する
 */
export function createReportView(ctx) {
    const { getMainData, setMainData, persistLocalCache, jpDateOnly, isoToJP } = ctx;

    const LAST_THEME_KEY  = 'brain_report_last_theme';
    const FILTER_KEY      = 'brain_report_filter_theme';
    const MODE_KEY        = 'brain_report_view_mode';
    const VENUE_COLORS    = ['#0969da', '#bf3989', '#1a7f37', '#9a6700', '#8250df', '#cf222e'];

    let viewMode = loadLocal(MODE_KEY) === 'gantt' ? 'gantt' : 'calendar'; // 'calendar' | 'gantt'
    let filterThemeId = loadLocal(FILTER_KEY);   // ''＝すべての案件
    let editingEntryId = null;                    // 編集欄に出している成果のID
    let selectedOccasionId = null;                // 「開催日」で選んでいる開催日のID（削除のため）
    const now = new Date();
    let viewYear = now.getFullYear();
    let viewMonth = now.getMonth();               // 0始まり

    function loadLocal(key) { try { return localStorage.getItem(key) || ''; } catch (_) { return ''; } }
    function saveLocal(key, v) { try { localStorage.setItem(key, v); } catch (_) { /* 保存できなくても動作に影響しない */ } }

    const nowStr  = () => formatJpDatetime(new Date());
    const todayJP = () => jpDateOnly(nowStr());
    const toIso   = (jp) => (jp || '').replace(/\//g, '-');
    const fromIso = (iso) => (iso ? isoToJP(iso) : '');

    /** "yyyy/mm/dd" を "M/D" 表記にする。パース不可なら空文字。 */
    function shortDate(dateJP) {
        const m = /^\d{4}\/(\d{1,2})\/(\d{1,2})/.exec(dateJP || '');
        return m ? `${+m[1]}/${+m[2]}` : '';
    }

    function entryText(row, maxLen = 30) {
        const t = (row['内容'] || row['タイトル'] || '（無題）').replace(/\s+/g, ' ');
        return t.length > maxLen ? t.slice(0, maxLen) + '…' : t;
    }

    function el(tag, className, text) {
        const e = document.createElement(tag);
        if (className) e.className = className;
        if (text !== undefined) e.textContent = text;
        return e;
    }

    // ----- 報告先・案件 -----

    /** 報告構造行を返す。無ければ空のものを作ってmainDataに足す。 */
    function getOrCreateStructureRow() {
        let row = getMainData().find(isReportStructureRow);
        if (row) return row;
        row = createReportRow(getMainData(), MAIN_DATA_COLUMNS, nowStr(), REPORT_PARA_STRUCTURE, { 'タイトル': '報告構造' });
        getMainData().push(row);
        return row;
    }

    /** 報告先を { id, label }[] で返す（構造行が無ければ空）。 */
    function getVenues() {
        const row = getMainData().find(isReportStructureRow);
        return row ? flattenReportTree(parseReportStructure(row['内容'])) : [];
    }

    function venueLabel(venueId) {
        return getVenues().find(v => v.id === venueId)?.label || '（報告先なし）';
    }

    function venueColor(venueId) {
        const idx = getVenues().findIndex(v => v.id === venueId);
        return VENUE_COLORS[(idx < 0 ? 0 : idx) % VENUE_COLORS.length];
    }

    function themeName(themeId) {
        return getMainData().find(r => isReportThemeRow(r) && String(r['ID']) === themeId)?.['タイトル'] || '（案件未設定）';
    }

    function createTheme(name, parentId = '') {
        const row = createReportRow(getMainData(), MAIN_DATA_COLUMNS, nowStr(), REPORT_PARA_THEME, { 'タイトル': name },
            parentId ? { [REPORT_KEY_PARENT]: parentId } : {});
        getMainData().push(row);
        persistLocalCache();
        return row;
    }

    /** 案件の選択肢を select に入れる（字下げで親子を表す）。extra: 先頭に足す { value, label }[]。 */
    function fillThemeSelect(sel, chosen, extra = [], excludeIds = null) {
        sel.innerHTML = '';
        extra.forEach(({ value, label }) => {
            const opt = el('option', '', label);
            opt.value = value;
            sel.appendChild(opt);
        });
        getReportThemeTree(getMainData()).forEach(n => {
            if (excludeIds && excludeIds.has(n.id)) return;
            const opt = el('option', '', '　'.repeat(n.depth) + n.name);
            opt.value = n.id;
            sel.appendChild(opt);
        });
        sel.value = chosen;
        if (sel.value !== chosen && sel.options.length > 0) sel.selectedIndex = 0;
    }

    /** 案件の絞り込みで出す案件IDの集合（null＝すべて）。 */
    function getFilterIds() {
        if (!filterThemeId) return null;
        if (!getMainData().some(r => isReportThemeRow(r) && String(r['ID']) === filterThemeId)) return null;
        return getReportThemeDescendantIds(getMainData(), filterThemeId);
    }

    // ----- 全体の描画 -----

    function render() {
        renderQuickCapture();
        renderFilter();
        renderMain();
        renderEdit();
        renderUndated();
        renderOccasions();
        renderSettings();
    }

    /** 成果・日付が変わったときの描画（設定の欄は、報告先の入力中を崩さない作りなので件数のために描き直す）。 */
    function renderData() {
        renderMain();
        renderEdit();
        renderUndated();
        renderOccasions();
        renderSettings();
    }

    // ----- 成果を書く -----

    let completedDefaultSet = false; // 完了日の欄に今日を入れるのは最初の1回と追記のあとだけ（消した欄を描き直しで戻さないため）
    function renderQuickCapture() {
        const completedEl = document.getElementById('report-quick-capture-completed');
        if (completedEl && !completedDefaultSet) { completedEl.value = toIso(todayJP()); completedDefaultSet = true; }
        const sel = document.getElementById('report-quick-capture-theme');
        if (!sel) return;
        const cur = (sel.value && sel.value !== '__new__') ? sel.value : (loadLocal(LAST_THEME_KEY) || filterThemeId);
        fillThemeSelect(sel, cur);
        const newOpt = el('option', '', '＋ 新しい案件を作成…');
        newOpt.value = '__new__';
        sel.appendChild(newOpt);
        if (!sel.value) sel.value = '__new__';
    }

    document.getElementById('report-quick-capture-theme')?.addEventListener('change', (e) => {
        const sel = e.target;
        if (sel.value === '__new__') {
            const name = (prompt('新しい案件の名前を入力してください') || '').trim();
            if (name) saveLocal(LAST_THEME_KEY, String(createTheme(name)['ID']));
            render();
            return;
        }
        saveLocal(LAST_THEME_KEY, sel.value);
    });

    function addEntry() {
        const textEl  = document.getElementById('report-quick-capture-text');
        const sel     = document.getElementById('report-quick-capture-theme');
        const doneEl  = document.getElementById('report-quick-capture-done');
        const completedEl = document.getElementById('report-quick-capture-completed');
        const tentativeEl = document.getElementById('report-quick-capture-tentative');
        const text = (textEl?.value || '').trim();
        if (!text) return;
        if (!getMainData().some(r => isReportThemeRow(r) && String(r['ID']) === sel?.value)) { alert('案件を選んでください'); return; }
        const done      = fromIso(doneEl?.value);      // 報告日（終了予定）
        const completed = fromIso(completedEl?.value); // 完了日（任意）

        const entry = createReportRow(getMainData(), MAIN_DATA_COLUMNS, nowStr(), REPORT_PARA_ENTRY, {
            'タイトル': text.slice(0, 20),
            '内容':     text,
            '終了予定': done,
            '完了日':   completed,
        }, { [REPORT_KEY_THEME]: sel.value, ...(done && tentativeEl?.checked ? { [REPORT_KEY_DATE_STATUS]: REPORT_DATE_TENTATIVE } : {}) });
        getMainData().push(entry);
        persistLocalCache();

        textEl.value = '';
        if (completedEl) completedEl.value = toIso(todayJP()); // 完了日は登録した日を初めに入れておく（2026-12-14）
        if (tentativeEl) tentativeEl.checked = false;
        if (doneEl)  doneEl.value  = ''; // 残すと次の成果に同じ日が入ってしまうため空ける
        if (done) { const [y, m] = done.split('/').map(Number); viewYear = y; viewMonth = m - 1; }
        renderData();
    }
    document.getElementById('report-quick-capture-add-btn')?.addEventListener('click', addEntry);
    document.getElementById('report-quick-capture-text')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addEntry(); }
    });

    // ----- 絞り込み・切り替え・月送り -----

    function renderFilter() {
        const sel = document.getElementById('report-filter-theme');
        if (sel) fillThemeSelect(sel, filterThemeId, [{ value: '', label: 'すべて' }]);
        if (sel && sel.value !== filterThemeId) filterThemeId = sel.value;
        document.getElementById('report-view-calendar')?.classList.toggle('gantt-unit-btn--active', viewMode === 'calendar');
        document.getElementById('report-view-gantt')?.classList.toggle('gantt-unit-btn--active', viewMode === 'gantt');
    }

    document.getElementById('report-filter-theme')?.addEventListener('change', (e) => {
        filterThemeId = e.target.value;
        saveLocal(FILTER_KEY, filterThemeId);
        renderData();
    });
    [['report-view-calendar', 'calendar'], ['report-view-gantt', 'gantt']].forEach(([id, mode]) => {
        document.getElementById(id)?.addEventListener('click', () => {
            viewMode = mode;
            saveLocal(MODE_KEY, mode);
            renderFilter();
            renderMain();
        });
    });
    function shiftMonth(delta) {
        const d = new Date(viewYear, viewMonth + delta, 1);
        viewYear = d.getFullYear();
        viewMonth = d.getMonth();
        renderMain();
    }
    document.getElementById('report-prev-btn')?.addEventListener('click', () => shiftMonth(-1));
    document.getElementById('report-next-btn')?.addEventListener('click', () => shiftMonth(1));
    document.getElementById('report-today-btn')?.addEventListener('click', () => {
        const t = new Date();
        viewYear = t.getFullYear();
        viewMonth = t.getMonth();
        renderMain();
    });

    function renderMain() {
        const label = document.getElementById('report-month-label');
        if (label) label.textContent = `${viewYear}年${viewMonth + 1}月`;
        const cal  = document.getElementById('report-calendar');
        const gWrap = document.getElementById('report-gantt-wrapper');
        if (cal)   cal.style.display   = viewMode === 'calendar' ? '' : 'none';
        if (gWrap) gWrap.style.display = viewMode === 'gantt' ? '' : 'none';
        if (viewMode === 'calendar') renderCalendar(); else renderGantt();
    }

    function openEdit(entryId) {
        editingEntryId = entryId;
        renderMain();
        renderEdit();
        document.getElementById('report-edit-section')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    // ----- カレンダー -----

    function renderCalendar() {
        const box = document.getElementById('report-calendar');
        if (!box) return;
        box.innerHTML = '';
        const pad = n => String(n).padStart(2, '0');
        const toJP = dt => `${dt.getFullYear()}/${pad(dt.getMonth() + 1)}/${pad(dt.getDate())}`;
        const today = todayJP();

        const entries = filterReportEntries(getMainData(), getFilterIds()).filter(r => getReportEntryDoneDate(r));
        const byDate = new Map();
        entries.forEach(r => {
            const d = getReportEntryDoneDate(r);
            if (!byDate.has(d)) byDate.set(d, []);
            byDate.get(d).push(r);
        });
        const occByDate = new Map();
        getAllReportOccasions(getMainData()).forEach(o => {
            const d = jpDateOnly(o['開始予定']);
            if (!occByDate.has(d)) occByDate.set(d, []);
            occByDate.get(d).push(o);
        });

        ['日', '月', '火', '水', '木', '金', '土'].forEach((w, i) => {
            box.appendChild(el('div', `report-cal-head${i === 0 ? ' report-cal-sun' : i === 6 ? ' report-cal-sat' : ''}`, w));
        });
        const first = new Date(viewYear, viewMonth, 1);
        const cursor = new Date(first);
        cursor.setDate(1 - first.getDay());
        const last = new Date(viewYear, viewMonth + 1, 0);
        const end = new Date(last);
        end.setDate(last.getDate() + (6 - last.getDay()));

        while (cursor <= end) {
            const d = toJP(cursor);
            const cell = el('div', 'report-cal-cell');
            if (cursor.getMonth() !== viewMonth) cell.classList.add('report-cal-cell--other');
            if (d === today) cell.classList.add('report-cal-cell--today');
            const occs = occByDate.get(d) || [];
            if (occs.length > 0) cell.classList.add('report-cal-cell--occasion');
            cell.appendChild(el('div', 'report-cal-day', String(cursor.getDate())));
            occs.forEach(o => {
                const venueId = getReportField(o, REPORT_KEY_VENUES);
                const badge = el('div', 'report-cal-occasion', venueLabel(venueId));
                badge.style.background = venueColor(venueId);
                badge.title = `開催日：${venueLabel(venueId)} ${o['開始予定']}`;
                cell.appendChild(badge);
            });
            (byDate.get(d) || []).forEach(r => {
                const b = el('button', 'report-cal-entry', entryText(r, 24));
                b.type = 'button';
                b.title = `${themeName(getReportEntryThemeId(r))}：${r['内容'] || ''}`;
                if (String(r['ID']) === editingEntryId) b.classList.add('report-cal-entry--active');
                if (isReportEntryDateTentative(r)) { b.classList.add('report-cal-entry--tentative'); b.title = `（報告日は予定）${b.title}`; }
                const tag = el('span', 'report-cal-entry-theme', themeName(getReportEntryThemeId(r)));
                b.prepend(tag);
                b.addEventListener('click', () => openEdit(String(r['ID'])));
                cell.appendChild(b);
            });
            box.appendChild(cell);
            cursor.setDate(cursor.getDate() + 1);
        }
    }

    // ----- ガント -----

    function renderGantt() {
        const table = document.getElementById('report-gantt-table');
        if (!table) return;
        const today = todayJP();
        const weeks = getGanttWeekColumns(viewYear, viewMonth);
        const occasions = getAllReportOccasions(getMainData());
        const next = getNextReportOccasionAny(getMainData(), today);
        const countDate = next ? jpDateOnly(next['開始予定']) : today;
        const countLabel = next ? `次の開催日 ${shortDate(countDate)} までに` : `今日までに`;

        const thead = el('thead');
        const hRow = el('tr');
        hRow.appendChild(el('th', 'gantt-fixed-col report-gantt-title-col', '案件・成果'));
        weeks.forEach(days => {
            const th = el('th', 'gantt-day-col gantt-week-col');
            if (days.includes(today)) th.classList.add('gantt-day-col--today');
            th.appendChild(el('div', '', shortDate(days[0])));
            occasions.filter(o => days.includes(jpDateOnly(o['開始予定']))).forEach(o => {
                const venueId = getReportField(o, REPORT_KEY_VENUES);
                const mark = el('div', 'report-gantt-occasion', venueLabel(venueId).slice(0, 2));
                mark.style.background = venueColor(venueId);
                mark.title = `開催日：${venueLabel(venueId)} ${o['開始予定']}`;
                th.appendChild(mark);
                th.classList.add('report-gantt-occasion-col');
            });
            hRow.appendChild(th);
        });
        thead.appendChild(hRow);

        const tbody = el('tbody');
        const filterIds = getFilterIds();
        const tree = getReportThemeTree(getMainData()).filter(n => !filterIds || filterIds.has(n.id));
        const allEntries = getMainData().filter(isReportEntryRow);
        const knownIds = new Set(getReportThemeTree(getMainData()).map(n => n.id));
        const occasionWeek = (days) => occasions.some(o => days.includes(jpDateOnly(o['開始予定'])));

        const addEntryRows = (entries, depth) => {
            entries.filter(r => getReportEntryDoneDate(r) || getReportEntryCompletedDate(r))
                .sort((a, b) => (getReportEntryDoneDate(a) || '9').localeCompare(getReportEntryDoneDate(b) || '9'))
                .forEach(r => {
                    const tr = el('tr', 'gantt-task-row');
                    if (String(r['ID']) === editingEntryId) tr.classList.add('selected-row');
                    const td = el('td', 'gantt-fixed-col report-gantt-title-col report-gantt-entry', entryText(r, 28));
                    td.style.paddingLeft = `${8 + depth * 14}px`;
                    td.title = r['内容'] || '';
                    tr.appendChild(td);
                    weeks.forEach(days => {
                        const c = el('td', 'gantt-day-col');
                        if (occasionWeek(days)) c.classList.add('report-gantt-occasion-col');
                        // 印は報告日（◁）と完了日（▼）だけ。古い成果の開始予定（開始日）は使わない
                        const marker = getGanttWeekMarker({ '終了予定': getReportEntryDoneDate(r), '完了日': getReportEntryCompletedDate(r) }, days);
                        if (marker) {
                            c.textContent = marker;
                            c.classList.add('gantt-marker', 'report-gantt-marker');
                            // 薄くするのは報告日の印（◁）だけ。完了日（▼）は確定の事実なのでそのまま
                            if (isReportEntryDateTentative(r) && marker !== '▼') { c.classList.add('report-gantt-marker--tentative'); c.title = '報告日は予定'; }
                        }
                        tr.appendChild(c);
                    });
                    tr.addEventListener('click', () => openEdit(String(r['ID'])));
                    tbody.appendChild(tr);
                });
        };

        tree.forEach(n => {
            const ids = getReportThemeDescendantIds(getMainData(), n.id);
            const all = allEntries.filter(r => ids.has(getReportEntryThemeId(r)));
            const dates = all.flatMap(r => [getReportEntryCompletedDate(r), getReportEntryDoneDate(r)]).filter(Boolean).sort();
            const span = { '開始予定': dates[0] || '', '終了予定': dates[dates.length - 1] || '' };
            const { done, total, tentative } = countReportThemeDoneBy(getMainData(), n.id, countDate);

            const tr = el('tr', 'report-gantt-theme-row');
            const td = el('td', 'gantt-fixed-col report-gantt-title-col');
            td.style.paddingLeft = `${4 + n.depth * 14}px`;
            td.appendChild(el('span', 'report-gantt-theme-name', n.name));
            td.appendChild(el('span', 'report-gantt-count', `${countLabel} ${done}／${total}件${tentative ? `（うち予定${tentative}）` : ''}`));
            tr.appendChild(td);
            weeks.forEach(days => {
                const c = el('td', 'gantt-day-col');
                if (occasionWeek(days)) c.classList.add('report-gantt-occasion-col');
                const marker = span['開始予定'] ? getGanttWeekMarker(span, days) : '';
                if (marker) { c.textContent = marker; c.classList.add('gantt-marker', 'report-gantt-theme-marker'); }
                tr.appendChild(c);
            });
            tbody.appendChild(tr);
            addEntryRows(allEntries.filter(r => getReportEntryThemeId(r) === n.id), n.depth + 1);
        });
        if (!filterIds) {
            const orphans = allEntries.filter(r => !knownIds.has(getReportEntryThemeId(r)));
            if (orphans.length > 0) {
                const tr = el('tr', 'report-gantt-theme-row');
                const td = el('td', 'gantt-fixed-col report-gantt-title-col', '（案件未設定）');
                td.colSpan = weeks.length + 1;
                tr.appendChild(td);
                tbody.appendChild(tr);
                addEntryRows(orphans, 1);
            }
        }
        if (tbody.children.length === 0) {
            const tr = el('tr');
            const td = el('td', 'empty-cell', '案件がまだありません。上の「成果を書く」から案件を作ってください');
            td.colSpan = weeks.length + 1;
            tr.appendChild(td);
            tbody.appendChild(tr);
        }
        table.replaceChildren(thead, tbody);
    }

    // ----- 成果の編集 -----

    function getEditingEntry() {
        return editingEntryId ? getMainData().find(r => isReportEntryRow(r) && String(r['ID']) === editingEntryId) : null;
    }

    function renderEdit() {
        const section = document.getElementById('report-edit-section');
        if (!section) return;
        const entry = getEditingEntry();
        if (!entry) { section.style.display = 'none'; editingEntryId = null; return; }
        section.style.display = '';
        document.getElementById('report-edit-text').value = entry['内容'] || entry['タイトル'] || '';
        const themeSel = document.getElementById('report-edit-theme');
        const cur = getReportEntryThemeId(entry);
        fillThemeSelect(themeSel, cur, getMainData().some(r => isReportThemeRow(r) && String(r['ID']) === cur) ? [] : [{ value: cur, label: '（案件未設定）' }]);
        document.getElementById('report-edit-done').value  = toIso(getReportEntryDoneDate(entry));
        document.getElementById('report-edit-completed').value = toIso(getReportEntryCompletedDate(entry));
        document.getElementById('report-edit-tentative').checked = isReportEntryDateTentative(entry);
    }

    document.getElementById('report-edit-save-btn')?.addEventListener('click', () => {
        const entry = getEditingEntry();
        if (!entry) return;
        const text = document.getElementById('report-edit-text').value.trim();
        if (!text) { alert('成果の内容を入力してください（消すときは「削除」を押してください）'); return; }
        const done  = fromIso(document.getElementById('report-edit-done').value);
        const completed = fromIso(document.getElementById('report-edit-completed').value);
        entry['内容']     = text;
        entry['タイトル'] = text.slice(0, 20);
        entry['終了予定'] = done;
        entry['完了日']   = completed;
        entry['開始予定'] = ''; // 開始日は2026-12-14に廃止。直した成果からは消す
        setReportField(entry, REPORT_KEY_THEME, document.getElementById('report-edit-theme').value);
        // 報告日が空なら予定の印も外す
        setReportField(entry, REPORT_KEY_DATE_STATUS, done && document.getElementById('report-edit-tentative').checked ? REPORT_DATE_TENTATIVE : '');
        entry['更新日時'] = nowStr();
        persistLocalCache();
        editingEntryId = null;
        renderData();
    });
    document.getElementById('report-edit-cancel-btn')?.addEventListener('click', () => {
        editingEntryId = null;
        renderData();
    });
    document.getElementById('report-edit-delete-btn')?.addEventListener('click', () => {
        const entry = getEditingEntry();
        if (!entry) return;
        if (!confirm(`「${entryText(entry)}」を削除します。よろしいですか？`)) return;
        setMainData(getMainData().filter(r => r !== entry));
        persistLocalCache();
        editingEntryId = null;
        renderData();
    });

    // ----- 報告日が未定の成果 -----

    function renderUndated() {
        const list = document.getElementById('report-undated-list');
        if (!list) return;
        list.innerHTML = '';
        const items = filterReportEntries(getMainData(), getFilterIds()).filter(r => !getReportEntryDoneDate(r))
            .sort((a, b) => (a['作成日時'] || '').localeCompare(b['作成日時'] || ''));
        if (items.length === 0) { list.appendChild(el('p', 'calendar-empty-text', 'ありません')); return; }
        items.forEach(r => {
            const row = el('div', 'report-pool-row');
            row.appendChild(el('span', 'report-theme-tag', themeName(getReportEntryThemeId(r))));
            const t = el('span', 'report-pool-row-title report-entry-text', entryText(r, 80));
            t.title = r['内容'] || '';
            t.addEventListener('click', () => openEdit(String(r['ID'])));
            row.appendChild(t);
            list.appendChild(row);
        });
    }

    // ----- 開催日（報告先ごとの会議などの日。2026-12-14に「報告日」から改名、下書きは廃止） -----

    function getSelectedOccasion() {
        return selectedOccasionId ? getMainData().find(r => isReportOccasionRow(r) && String(r['ID']) === selectedOccasionId) : null;
    }

    function renderOccasions() {
        const venueSel = document.getElementById('report-occasion-venue');
        if (venueSel) {
            const cur = venueSel.value;
            venueSel.innerHTML = '';
            getVenues().forEach(v => {
                const opt = el('option', '', v.label);
                opt.value = v.id;
                venueSel.appendChild(opt);
            });
            if (cur) venueSel.value = cur;
        }
        const dateInput = document.getElementById('report-occasion-new-date');
        if (dateInput && !dateInput.value) dateInput.value = toIso(todayJP());

        const listEl = document.getElementById('report-occasion-list');
        if (!listEl) return;
        listEl.innerHTML = '';
        const today = todayJP();
        const occasions = getAllReportOccasions(getMainData()).slice().reverse();
        if (getVenues().length === 0) listEl.appendChild(el('p', 'calendar-empty-text', '先に一番上の「案件・報告先の設定」で報告先を登録してください'));
        else if (occasions.length === 0) listEl.appendChild(el('p', 'calendar-empty-text', '開催日がまだありません'));
        occasions.forEach(o => {
            const venueId = getReportField(o, REPORT_KEY_VENUES);
            const chip = el('button', 'report-occasion-chip', `${venueLabel(venueId)} ${o['開始予定'] || ''}`);
            chip.type = 'button';
            chip.style.borderLeft = `4px solid ${venueColor(venueId)}`;
            if ((o['開始予定'] || '') < today) chip.classList.add('report-occasion-chip--past');
            if (String(o['ID']) === selectedOccasionId) chip.classList.add('report-occasion-chip--active');
            chip.addEventListener('click', () => { selectedOccasionId = String(o['ID']); renderOccasions(); });
            listEl.appendChild(chip);
        });

        const detail = document.getElementById('report-occasion-detail');
        const occ = getSelectedOccasion();
        if (!occ) { detail.style.display = 'none'; selectedOccasionId = null; return; }
        detail.style.display = '';
        document.getElementById('report-occasion-detail-title').textContent = `${venueLabel(getReportField(occ, REPORT_KEY_VENUES))} ${occ['開始予定'] || ''}`;
    }

    document.getElementById('report-occasion-add-btn')?.addEventListener('click', () => {
        const venueId = document.getElementById('report-occasion-venue')?.value;
        if (!venueId) { alert('先に報告先を登録してください'); return; }
        const dateJP = fromIso(document.getElementById('report-occasion-new-date')?.value) || todayJP();
        const occ = createReportRow(getMainData(), MAIN_DATA_COLUMNS, nowStr(), REPORT_PARA_OCCASION, {
            '開始予定': dateJP,
            'タイトル': `報告 ${venueLabel(venueId)} ${dateJP}`,
        }, { [REPORT_KEY_VENUES]: venueId });
        getMainData().push(occ);
        persistLocalCache();
        selectedOccasionId = String(occ['ID']);
        renderMain();
        renderOccasions();
    });

    document.getElementById('report-occasion-delete-btn')?.addEventListener('click', () => {
        const occ = getSelectedOccasion();
        if (!occ) return;
        if (!confirm(`開催日「${venueLabel(getReportField(occ, REPORT_KEY_VENUES))} ${occ['開始予定'] || ''}」を削除します。よろしいですか？`)) return;
        setMainData(getMainData().filter(r => r !== occ));
        selectedOccasionId = null;
        persistLocalCache();
        renderMain();
        renderOccasions();
    });

    // ----- 案件・報告先の設定（画面の一番上。2026-12-14） -----

    function renderSettings() {
        const editor = document.getElementById('report-venue-editor-text');
        if (editor && document.activeElement !== editor) {
            editor.value = getMainData().find(isReportStructureRow)?.['内容'] || '';
        }
        const listEl = document.getElementById('report-theme-list');
        if (!listEl) return;
        listEl.innerHTML = '';
        const tree = getReportThemeTree(getMainData());
        const entries = getMainData().filter(isReportEntryRow);
        if (tree.length === 0) listEl.appendChild(el('p', 'calendar-empty-text', '案件がまだありません'));

        tree.forEach(n => {
            const theme = n.row;
            const box = el('div', 'report-theme-item');
            box.style.marginLeft = `${n.depth * 16}px`;
            const head = el('div', 'report-theme-item-head');
            const nameBtn = el('button', 'report-theme-name-btn', n.name);
            nameBtn.type = 'button';
            nameBtn.title = 'クリックで名前を変える';
            nameBtn.addEventListener('click', () => {
                const name = (prompt('新しい名前を入力してください', theme['タイトル'] || '') || '').trim();
                if (!name) return;
                theme['タイトル'] = name;
                theme['更新日時'] = nowStr();
                persistLocalCache();
                render();
            });
            const count = entries.filter(e => getReportEntryThemeId(e) === n.id).length;
            const countEl = el('span', 'report-theme-count', `${count}件`);

            const parentSel = el('select', 'report-theme-parent');
            parentSel.title = '親の案件';
            fillThemeSelect(parentSel, getReportThemeParentId(theme), [{ value: '', label: '（親なし）' }],
                getReportThemeDescendantIds(getMainData(), n.id));
            parentSel.addEventListener('change', () => {
                const pid = parentSel.value;
                if (wouldCreateThemeCycle(getMainData(), n.id, pid)) { alert('自分の下の案件は親にできません'); render(); return; }
                setReportField(theme, REPORT_KEY_PARENT, pid);
                theme['更新日時'] = nowStr();
                persistLocalCache();
                render();
            });

            const delBtn = el('button', 'calendar-danger-btn', '削除');
            delBtn.type = 'button';
            delBtn.addEventListener('click', () => {
                const children = tree.filter(c => getReportThemeParentId(c.row) === n.id);
                const msg = `案件「${n.name}」を削除します。` +
                    (count > 0 ? `この案件の成果 ${count} 件も削除します。` : '') +
                    (children.length > 0 ? `下の案件 ${children.length} 件は、1つ上の階層へ移します。` : '') + 'よろしいですか？';
                if (!confirm(msg)) return;
                const parentId = getReportThemeParentId(theme);
                children.forEach(c => { setReportField(c.row, REPORT_KEY_PARENT, parentId); c.row['更新日時'] = nowStr(); });
                setMainData(getMainData().filter(r => r !== theme && !(isReportEntryRow(r) && getReportEntryThemeId(r) === n.id)));
                if (filterThemeId === n.id) { filterThemeId = ''; saveLocal(FILTER_KEY, ''); }
                persistLocalCache();
                render();
            });
            head.append(nameBtn, countEl, parentSel, delBtn);
            box.appendChild(head);
            listEl.appendChild(box);
        });
    }

    document.getElementById('report-theme-add-btn')?.addEventListener('click', () => {
        const name = (prompt('案件の名前を入力してください') || '').trim();
        if (!name) return;
        createTheme(name);
        render();
    });

    document.getElementById('report-venue-editor-save-btn')?.addEventListener('click', () => {
        const editor = document.getElementById('report-venue-editor-text');
        const tree = assignReportNodeIds(parseReportStructure(editor.value));
        const newIds = new Set(flattenReportTree(tree).map(n => n.id));
        const removed = getVenues().filter(v => !newIds.has(v.id));
        if (removed.length > 0) {
            const removedIds = new Set(removed.map(v => v.id));
            const occCount = getMainData().filter(r => isReportOccasionRow(r) && removedIds.has(getReportField(r, REPORT_KEY_VENUES))).length;
            if (!confirm(`報告先「${removed.map(v => v.label).join('、')}」を削除します。その開催日 ${occCount} 件も削除します。よろしいですか？`)) return;
            setMainData(getMainData().filter(r => !(isReportOccasionRow(r) && removedIds.has(getReportField(r, REPORT_KEY_VENUES)))));
        }
        const row = getOrCreateStructureRow();
        row['内容']     = stringifyReportStructure(tree);
        row['更新日時'] = nowStr();
        persistLocalCache();
        editor.blur();
        render();
    });

    return { render };
}
