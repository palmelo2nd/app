// [BR-REPORT] 機能の記号（資料はbrain/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// (1) インポート（純粋なパース・計算のみ。DOM操作はapp.js側で行う）
// キャッシュバスティング用の「?v=N」はjs/app.js冒頭のコメント参照。値を変更する際はそちらと揃えること。
import { getSystemInfo, setSystemField, KIND_REPORT, nextMainId } from './task.js?v=90';

// 報告データは通常のmainData行を流用し、システム列 { 種別: '報告', 報告区分: … } で行の種類を区別する
// (1日タスクが { 種別: '1日タスク' } で特殊行を表すのと同じ考え方。2026-10-28まではデータ区分='報告'・PARA区分で区別していた)。
// 2026-10-14、「テーマ × 報告先」のマトリクス方式へ再設計した（旧: エントリを報告先ノードにタグ付けし、
// 報告タイミング行の備考欄で報告/見送りを仕分ける方式）。
//   構造行   : 報告先（会議・月報など）の一覧。内容欄にDSL `[sN] ラベル`。通常1件のみ。
//   テーマ行 : 画面では「案件」。成果をまとめる単位（DSSなど）。タイトル=案件名、システム列の親案件ID=親の案件（任意）。
//   エントリ行: 成果1件。内容=本文、システム列のテーマID=案件行のID、開始予定=開始日（任意）、終了予定=完了にする日。
//   タイミング行: 報告日。システム列の報告先=報告先ID、開始予定=日付、内容=報告用下書き。
// （2026-10-28まで、報告先・テーマIDはInput列、報告状態はOutput列に入っていた）
export const REPORT_PARA_STRUCTURE = '構造';
export const REPORT_PARA_THEME     = 'テーマ';
export const REPORT_PARA_ENTRY     = 'エントリ';
export const REPORT_PARA_OCCASION  = 'タイミング';

// システム列の項目名
export const REPORT_KEY_VENUES = '報告先';   // タイミング行：報告先ID（2026-12-13までテーマ行の既定の報告先にも使っていた）
export const REPORT_KEY_THEME  = 'テーマID'; // エントリ行：所属案件（テーマ行）のID
export const REPORT_KEY_PARENT = '親案件ID'; // テーマ（案件）行：親の案件ID（2026-12-13）
// 2026-12-13まで、エントリ行は報告先ごとの状態（報告状態：`sN 予定|済 日付|見送り`）を持っていた。マトリクスとともに外した。

/** row が指定の報告区分の報告行かどうかを判定する。 */
function isReportKind(row, reportKind) {
    const sys = getSystemInfo(row);
    return sys['種別'] === KIND_REPORT && sys['報告区分'] === reportKind;
}

export function isReportStructureRow(row) {
    return isReportKind(row, REPORT_PARA_STRUCTURE);
}

export function isReportThemeRow(row) {
    return isReportKind(row, REPORT_PARA_THEME);
}

export function isReportEntryRow(row) {
    return isReportKind(row, REPORT_PARA_ENTRY);
}

export function isReportOccasionRow(row) {
    return isReportKind(row, REPORT_PARA_OCCASION);
}

/** 報告行のシステム列の項目（REPORT_KEY_*）を文字列で返す。 */
export function getReportField(row, key) {
    return String(getSystemInfo(row)[key] ?? '').trim();
}

/** 報告行のシステム列の項目（REPORT_KEY_*）を書き換える（空文字なら項目ごと削除）。 */
export function setReportField(row, key, value) {
    setSystemField(row, key, value);
}

/** カンマ区切りのID文字列を配列にして返す。 */
export function splitReportIds(text) {
    return String(text || '').split(',').map(s => s.trim()).filter(Boolean);
}

/**
 * 報告行を1件組み立てて返す（mainDataへの追加は呼び出し側で行う）。IDはtask.jsのnextMainIdで決める。
 *
 * (2) インプット: mainData（最大ID算出用）, columns（MAIN_DATA_COLUMNS）, nowStr（作成・更新日時）,
 *                 reportKind（報告区分：REPORT_PARA_*）, fields（上書きする列値）,
 *                 sysFields（システム列に追加する項目：{ [REPORT_KEY_*]: 値 }、省略可）
 * (4) アウトプット: 新しい行オブジェクト
 */
export function createReportRow(mainData, columns, nowStr, reportKind, fields, sysFields = {}) {
    const row = Object.fromEntries(columns.map(col => [col, '']));
    row['ID']        = nextMainId(mainData);
    row['システム']   = { '種別': KIND_REPORT, '報告区分': reportKind };
    row['作成日時']   = nowStr;
    row['更新日時']   = nowStr;
    Object.assign(row, fields);
    Object.entries(sysFields).forEach(([k, v]) => setSystemField(row, k, v));
    return row;
}

// ===== 報告先の構造（見出しDSL） =====

/**
 * 報告構造行の内容欄DSLを木構造にパースする。
 * 1行1ノード、全角スペースN個のインデントで深さNを表す。`[sN] ラベル`形式（[sN]は省略可）。
 *
 * (2) インプット: text — 構造行の内容欄テキスト
 * (3) メイン: 行ごとにインデント数・ID・ラベルを取り出し、インデントの浅深でスタックを使って親子付けする
 * (4) アウトプット: { id, label, children }[] のツリー配列（ルート直下のノード配列）
 */
export function parseReportStructure(text) {
    const root = [];
    const stack = [{ depth: -1, children: root }];
    const lines = (text || '').split(/\r?\n/);
    for (const rawLine of lines) {
        if (!rawLine.trim()) continue;
        const indentMatch = rawLine.match(/^(　*)/);
        const depth = indentMatch ? indentMatch[1].length : 0;
        let rest = rawLine.slice(depth);
        let id = null;
        const idMatch = rest.match(/^\[(s\d+)\]\s*/);
        if (idMatch) { id = idMatch[1]; rest = rest.slice(idMatch[0].length); }
        const label = rest.trim();
        if (!label) continue;
        const node = { id, label, children: [] };
        while (stack.length > 1 && stack[stack.length - 1].depth >= depth) stack.pop();
        stack[stack.length - 1].children.push(node);
        stack.push({ depth, children: node.children });
    }
    return root;
}

/**
 * 木構造のうちID未採番のノードに新しいID（s1, s2, ...）を採番する（既存の最大番号の続きから）。
 * 引数のtreeを直接書き換えて返す。
 */
export function assignReportNodeIds(tree) {
    let maxN = 0;
    const scan = (nodes) => {
        for (const n of nodes) {
            const m = n.id && /^s(\d+)$/.exec(n.id);
            if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
            scan(n.children);
        }
    };
    scan(tree);
    const assign = (nodes) => {
        for (const n of nodes) {
            if (!n.id) n.id = `s${++maxN}`;
            assign(n.children);
        }
    };
    assign(tree);
    return tree;
}

/** 木構造を構造行の内容欄DSLテキストに戻す。 */
export function stringifyReportStructure(tree) {
    const lines = [];
    const walk = (nodes, depth) => {
        for (const n of nodes) {
            lines.push('　'.repeat(depth) + `[${n.id}] ${n.label}`);
            walk(n.children, depth + 1);
        }
    };
    walk(tree, 0);
    return lines.join('\n');
}

/** 木構造を { id, label, depth, hasChildren } のフラット配列にする（マトリクスの列順に使う）。 */
export function flattenReportTree(tree) {
    const out = [];
    const walk = (nodes, depth) => {
        for (const n of nodes) {
            out.push({ id: n.id, label: n.label, depth, hasChildren: n.children.length > 0 });
            walk(n.children, depth + 1);
        }
    };
    walk(tree, 0);
    return out;
}

// ===== 案件・成果・報告日 =====
// 2026-12-13、報告の完了日カレンダーへ作り替え（計画書：app_data/docs/brain/261213_報告の完了日カレンダー.md）。
// テーマ行を画面では「案件」と呼び、システム列の親案件IDで親子を持つ（brainの親ID列は使わない。プロジェクトツリーに混ざらないように）。
// 成果行は 開始予定（任意）〜終了予定（＝完了にする日）を持つ。brainのタスクとはつながない。
// 報告先ごとの状態（報告状態）とマトリクスはこのとき外した。

/** 案件行を作成日時の昇順（登録順）で返す。AIの採番はマイナスで減らしていくため、IDの大小では並べない（lab 261121）。 */
export function getReportThemes(mainData) {
    return mainData
        .filter(isReportThemeRow)
        .sort((a, b) => (a['作成日時'] || '').localeCompare(b['作成日時'] || ''));
}

/** 成果行の所属案件ID（案件行のID）を返す。 */
export function getReportEntryThemeId(row) {
    return getReportField(row, REPORT_KEY_THEME);
}

/** 案件行の親案件IDを返す（無ければ空文字）。 */
export function getReportThemeParentId(row) {
    return getReportField(row, REPORT_KEY_PARENT);
}

/**
 * 案件を親子の順に並べた一覧を返す（親の直後に子、字下げの深さ付き）。
 * 親が見つからない・循環している案件は最上位として扱う。
 *
 * (2) インプット: mainData
 * (4) アウトプット: { row, id, name, depth }[]
 */
export function getReportThemeTree(mainData) {
    const themes = getReportThemes(mainData);
    const ids = new Set(themes.map(t => String(t['ID'])));
    const childrenOf = new Map();
    const roots = [];
    for (const t of themes) {
        const pid = getReportThemeParentId(t);
        if (pid && ids.has(pid) && pid !== String(t['ID'])) {
            if (!childrenOf.has(pid)) childrenOf.set(pid, []);
            childrenOf.get(pid).push(t);
        } else {
            roots.push(t);
        }
    }
    const out = [];
    const seen = new Set();
    const walk = (nodes, depth) => {
        for (const t of nodes) {
            const id = String(t['ID']);
            if (seen.has(id)) continue;
            seen.add(id);
            out.push({ row: t, id, name: t['タイトル'] || '（無題）', depth });
            walk(childrenOf.get(id) || [], depth + 1);
        }
    };
    walk(roots, 0);
    // 循環していて根から辿れなかった案件も落とさない
    for (const t of themes) {
        const id = String(t['ID']);
        if (!seen.has(id)) { seen.add(id); out.push({ row: t, id, name: t['タイトル'] || '（無題）', depth: 0 }); }
    }
    return out;
}

/** 指定の案件と、その子孫の案件IDの集合を返す（循環していても止まる）。 */
export function getReportThemeDescendantIds(mainData, themeId) {
    const themes = getReportThemes(mainData);
    const result = new Set([String(themeId)]);
    let added = true;
    while (added) {
        added = false;
        for (const t of themes) {
            const id = String(t['ID']);
            if (!result.has(id) && result.has(getReportThemeParentId(t))) { result.add(id); added = true; }
        }
    }
    return result;
}

/** 案件themeIdの親をnewParentIdにすると循環するか（自分自身や子孫を親にしようとしているか）。 */
export function wouldCreateThemeCycle(mainData, themeId, newParentId) {
    if (!newParentId) return false;
    return getReportThemeDescendantIds(mainData, themeId).has(String(newParentId));
}

/** 成果行の完了にする日（終了予定の日付部分 yyyy/mm/dd、無ければ空文字）。 */
export function getReportEntryDoneDate(row) {
    return String(row['終了予定'] || '').slice(0, 10);
}

/** 成果行の開始日（開始予定の日付部分、無ければ空文字）。 */
export function getReportEntryStartDate(row) {
    return String(row['開始予定'] || '').slice(0, 10);
}

/**
 * 成果を絞り込む。themeFilterIds が null なら案件で絞らない（Set なら、その案件IDに属する成果だけ）。
 * (4) アウトプット: 成果行の配列（元の配列は壊さない）
 */
export function filterReportEntries(mainData, themeFilterIds) {
    return mainData.filter(isReportEntryRow)
        .filter(r => !themeFilterIds || themeFilterIds.has(getReportEntryThemeId(r)));
}

/** 指定報告先の報告日（タイミング行）を、開始予定（日付）の新しい順で返す。 */
export function getReportOccasionsForVenue(mainData, venueId) {
    return mainData
        .filter(r => isReportOccasionRow(r) && getReportField(r, REPORT_KEY_VENUES) === venueId)
        .sort((a, b) => (b['開始予定'] || '').localeCompare(a['開始予定'] || ''));
}

/** すべての報告日（タイミング行）を日付の古い順で返す。 */
export function getAllReportOccasions(mainData) {
    return mainData.filter(isReportOccasionRow)
        .sort((a, b) => (a['開始予定'] || '').localeCompare(b['開始予定'] || ''));
}

/** 今日（yyyy/mm/dd）以降で最も近い報告日（報告先を問わない）を返す（無ければnull）。 */
export function getNextReportOccasionAny(mainData, todayJP) {
    return getAllReportOccasions(mainData).find(r => (r['開始予定'] || '') >= todayJP) || null;
}

/**
 * 案件（と子孫）の成果のうち、dateJP までに完了扱いになっている件数を返す。
 * (2) インプット: mainData, themeId, dateJP（yyyy/mm/dd）
 * (4) アウトプット: { done, total }（total は案件と子孫の成果の全件。完了にする日が未定のものも含む）
 */
export function countReportThemeDoneBy(mainData, themeId, dateJP) {
    const ids = getReportThemeDescendantIds(mainData, themeId);
    const entries = filterReportEntries(mainData, ids);
    const done = entries.filter(r => { const d = getReportEntryDoneDate(r); return d && d <= dateJP; }).length;
    return { done, total: entries.length };
}

/** 本文を箇条書き1項目にする（2行目以降は2スペースでインデント）。 */
function formatReportBullet(text) {
    const lines = String(text || '').split(/\r?\n/);
    return ['- ' + lines[0], ...lines.slice(1).map(l => '  ' + l)].join('\n');
}

/**
 * 報告日の下書きを作る。完了にする日が fromJP より後で toJP 以前（前回の報告日の翌日〜今回の報告日）の成果を、
 * 案件ごとの見出し付き箇条書きにする。fromJP が空なら toJP 以前の全部。
 *
 * (2) インプット: mainData, fromJP, toJP, themeFilterIds（null で全案件）
 * (3) メイン: 案件の木の順に、完了にする日の古い順で並べる
 * (4) アウトプット: 下書きテキスト（該当なしなら空文字）
 */
export function buildReportDraftForRange(mainData, fromJP, toJP, themeFilterIds = null) {
    const entries = filterReportEntries(mainData, themeFilterIds).filter(r => {
        const d = getReportEntryDoneDate(r);
        return d && d <= toJP && (!fromJP || d > fromJP);
    }).sort((a, b) => getReportEntryDoneDate(a).localeCompare(getReportEntryDoneDate(b)));
    const tree = getReportThemeTree(mainData);
    const known = new Set(tree.map(n => n.id));
    const groups = [...tree.map(n => ({ id: n.id, name: n.name })), { id: null, name: '（案件未設定）' }];
    const blocks = [];
    for (const g of groups) {
        const items = entries.filter(r => {
            const tid = getReportEntryThemeId(r);
            return g.id === null ? !known.has(tid) : tid === g.id;
        });
        if (items.length === 0) continue;
        blocks.push(`■${g.name}\n` + items.map(r => formatReportBullet(r['内容'] || r['タイトル'])).join('\n'));
    }
    return blocks.join('\n\n');
}
