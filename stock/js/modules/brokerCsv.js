// [ST-DIV] 機能の記号（資料はstock/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// (1) インポート
// キャッシュバスティング用の「?v=N」はjs/app.js冒頭のコメント参照。値を変更する際はそちらと揃えること。
import { parseCsvLine } from './csv.js?v=44';

/** セルの前後空白・BOM・全角スペースを正規化する。 */
function cleanCell(value) {
    const s = value == null ? '' : String(value);
    return s.replace(/﻿/g, '').replace(/　/g, ' ').trim();
}

/** 文字列から数字（0-9）だけを連結して返す（カンマ・小数点・単位等は除去）。数字が無ければ空文字。 */
function digitsOnly(value) {
    const matches = cleanCell(value).replace(/,/g, '').match(/\d+/g);
    return matches ? matches.join('') : '';
}

/** 文字列からカンマを除去し、数字と小数点だけを残す（小数を保持したい場合に使用）。 */
function numericKeepDecimal(value) {
    return cleanCell(value).replace(/,/g, '').replace(/[^\d.]/g, '');
}

/** テキストを空行区切りのブロック（各ブロックは行の配列）に分割する。 */
function splitIntoBlocks(text) {
    const lines = (text || '').split(/\r?\n/);
    const blocks = [];
    let current = [];
    lines.forEach(line => {
        if (line.trim() === '') {
            if (current.length > 0) { blocks.push(current); current = []; }
        } else {
            current.push(line);
        }
    });
    if (current.length > 0) blocks.push(current);
    return blocks;
}

/**
 * SBI証券の保有証券一覧CSV（Shift-JISでデコード済みのテキスト）をパースし、保有銘柄の配列を返す。
 *
 * ファイルは「見出し（例: 株式（特定預り）／投資信託（金額/NISA預り（つみたて投資枠）） 等）」
 * →「合計内訳（評価額合計等）」→(空行)→「同じ見出し（合計無し）」→「列ヘッダー」→「データ行」という
 * 空行区切りのブロックが繰り返される構造。「合計」で終わる見出しブロックは内訳のみでデータを含まないため無視し、
 * 実データを持つブロック（列ヘッダーに「銘柄コード」または「ファンド名」を含むもの）だけを処理する。
 * つみたて投資枠（投資信託）は保有口数を株数に変換する（÷10000）。口座区分は「特定」「NISA」のいずれか
 * （新NISAの成長投資枠／つみたて投資枠は区別せず、どちらも「NISA」に統一する）。
 *
 * (2) インプット: text — SBI証券からダウンロードした保有証券一覧CSVの内容（デコード済み文字列）
 * (3) メイン: 空行区切りのブロックに分割し、見出しブロックで口座区分を更新、データブロックで各行を抽出
 * (4) アウトプット: Array<{ code, account, shares, avg_cost }>
 */
export function parseSbiHoldingsCsv(text) {
    const blocks = splitIntoBlocks(text).map(lines => lines.map(parseCsvLine));
    const results = [];
    let currentAccount = '不明';

    const accountFromTitle = (title) => {
        if (title.includes('NISA預り')) return 'NISA';
        if (title.includes('特定預り')) return '特定';
        return '不明';
    };

    blocks.forEach(rows => {
        const first = rows.length > 0 && rows[0].length > 0 ? cleanCell(rows[0][0]) : '';

        // 見出しブロック（株式（...）／投資信託（...））。「合計」で終わるものは内訳のみのため無視する
        if (first.startsWith('株式（') || first.startsWith('投資信託（')) {
            if (!first.endsWith('合計')) currentAccount = accountFromTitle(first);
            return;
        }

        // 株式データブロック（1行目が列ヘッダー、2行目以降がデータ）
        if (first.includes('銘柄コード')) {
            rows.slice(1).forEach(row => {
                const code = row.length > 0 ? cleanCell(row[0]) : '';
                if (!code) return;
                results.push({
                    code,
                    account: currentAccount,
                    shares:   row.length > 2 ? digitsOnly(row[2]) : '',
                    avg_cost: row.length > 4 ? digitsOnly(row[4]) : '',
                });
            });
            return;
        }

        // 投資信託（つみたて投資枠）データブロック
        if (first.includes('ファンド名')) {
            rows.slice(1).forEach(row => {
                const fundName = row.length > 0 ? cleanCell(row[0]) : '';
                if (!fundName) return;
                const kuchi = parseFloat(digitsOnly(row.length > 1 ? row[1] : ''));
                if (!kuchi) return;
                results.push({
                    code: fundName,
                    account: 'NISA',
                    shares: String(kuchi / 10000),
                    avg_cost: row.length > 3 ? numericKeepDecimal(row[3]) : '',
                });
            });
        }
    });

    return results;
}

/** 口座を表す文字列を「特定」「NISA」に正規化する。どちらでもなければ元の文字列（trim済み）をそのまま返す。 */
function normalizeAccount(text) {
    const cleaned = cleanCell(text);
    if (cleaned.includes('NISA')) return 'NISA';
    if (cleaned.includes('特定')) return '特定';
    return cleaned;
}

/**
 * 楽天証券の資産残高CSV「保有商品詳細」（Shift-JISでデコード済みのテキスト）をパースし、保有銘柄の配列を返す。
 *
 * SBI証券とは異なり、口座区分ごとにセクションが分かれておらず、1つの表（列ヘッダーに「銘柄コード・ティッカー」
 * 「口座」を含む）に全保有商品がまとまっている。列ヘッダー行を見つけてから、次の空行または次のセクション見出し
 * （「■」で始まる行）までをデータ行として処理する。投資信託は銘柄コード欄が空のため銘柄名をコード代わりに使い、
 * 保有数量の単位（［単位］列）が「口」の場合は株数に変換する（÷10000。基準価額が10,000口あたりの表記のため）。
 *
 * (2) インプット: text — 楽天証券からダウンロードした資産残高CSV（「すべて」保有商品詳細）の内容（デコード済み文字列）
 * (3) メイン: 「銘柄コード・ティッカー」「口座」を含む列ヘッダー行を探し、以降のデータ行を列位置に従って抽出
 * (4) アウトプット: Array<{ code, account, shares, avg_cost }>
 */
export function parseRakutenHoldingsCsv(text) {
    const lines = (text || '').split(/\r?\n/);
    const rows = lines.map(parseCsvLine);

    const results = [];
    let colIdx = null; // null＝まだ保有商品テーブルの列ヘッダーが見つかっていない（テーブル外）

    const findCol = (header, keyContains) => {
        const idx = header.findIndex(cell => cleanCell(cell).includes(keyContains));
        return idx === -1 ? null : idx;
    };
    // 「銘柄」列は「銘柄コード・ティッカー」列も部分一致してしまうため、完全一致で探す
    const findColExact = (header, key) => {
        const idx = header.findIndex(cell => cleanCell(cell) === key);
        return idx === -1 ? null : idx;
    };

    for (const row of rows) {
        const first = row.length > 0 ? cleanCell(row[0]) : '';
        const isBlank = row.every(cell => cleanCell(cell) === '');

        if (first.startsWith('■') || isBlank) {
            colIdx = null; // 新しいセクション・空行に入ったらテーブルの読み取りを終了する
            continue;
        }

        if (!colIdx) {
            if (findCol(row, '銘柄コード') !== null && findCol(row, '口座') !== null) {
                const header = row;
                const sharesCol = findCol(header, '保有数量');
                colIdx = {
                    code:    findCol(header, '銘柄コード・ティッカー'),
                    name:    findColExact(header, '銘柄'),
                    account: findCol(header, '口座'),
                    shares:  sharesCol,
                    sharesUnit: sharesCol === null ? null : sharesCol + 1, // 「保有数量」の直後の列が単位（株／口）
                    avgCost: findCol(header, '平均取得価額'),
                };
                if (colIdx.code === null || colIdx.account === null || colIdx.shares === null || colIdx.avgCost === null) {
                    colIdx = null; // 想定した列が揃わない場合はヘッダーとして扱わない
                }
            }
            continue;
        }

        // データ行
        const name = colIdx.name !== null && row.length > colIdx.name ? cleanCell(row[colIdx.name]) : '';
        const code = (row.length > colIdx.code ? cleanCell(row[colIdx.code]) : '') || name; // 投資信託はコード欄が空のため銘柄名で代用
        if (!code) continue;

        const shares = row.length > colIdx.shares ? digitsOnly(row[colIdx.shares]) : '';
        if (!shares) continue;

        const unit = colIdx.sharesUnit !== null && row.length > colIdx.sharesUnit ? cleanCell(row[colIdx.sharesUnit]) : '';
        const sharesValue = unit === '口' ? String(parseFloat(shares) / 10000) : shares;

        results.push({
            code,
            account: normalizeAccount(row.length > colIdx.account ? row[colIdx.account] : ''),
            shares: sharesValue,
            avg_cost: row.length > colIdx.avgCost ? numericKeepDecimal(row[colIdx.avgCost]) : '',
        });
    }

    return results;
}

/** 証券コード／ティッカーを正規化する（数字のみなら4桁ゼロ埋め、英字混じりは大文字化のみ）。 */
function normalizeSecurityCode(value) {
    const s = cleanCell(value).toUpperCase();
    return /^\d+$/.test(s) ? s.padStart(4, '0') : s;
}

/** '2025/1/5' 'YYYY-M-D' 等の表記ゆれを 'YYYY-MM-DD' に正規化する。分解できなければ空文字。 */
function normalizeTradeDate(value) {
    const s = cleanCell(value).replace(/\//g, '-');
    const [y, m, d] = s.split('-');
    if (!y || !m || !d) return '';
    return `${y.padStart(4, '0')}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

/**
 * 「銘柄名 コード」形式の文字列末尾から証券コード（3〜5桁の英数字）を抽出する。
 * 空白区切りの最終トークンが条件に一致すればそれを優先し、一致しなければ末尾からの正規表現検索にフォールバックする
 * （SBI国内株式CSVの「銘柄名」列が「会社名 + 半角スペース + コード」の連結になっているため）。
 * 見つからなければnull。
 */
function extractTrailingCode(value) {
    const s = cleanCell(value);
    if (!s) return null;
    const tokens = s.split(/\s+/);
    const last = tokens[tokens.length - 1];
    if (/^[0-9A-Za-z]{3,5}$/.test(last)) {
        return { code: last, name: tokens.slice(0, -1).join(' ') };
    }
    const m = s.match(/([0-9A-Za-z]{3,5})\s*$/);
    if (!m) return null;
    return { code: m[1], name: s.slice(0, s.length - m[0].length).trim() };
}

/**
 * 「銘柄名/ティッカー」形式の文字列末尾からティッカー（英数字、桁数制限なし）を抽出する。
 * extractTrailingCodeと違いコード側は3〜5桁に限定しない（外国株のティッカーは長さがまちまちのため）。
 * 見つからなければnull。
 */
function extractTrailingTicker(value) {
    const s = cleanCell(value);
    if (!s) return null;
    const tokens = s.split(/\s+/);
    const last = tokens[tokens.length - 1];
    if (last && /^[0-9A-Za-z]+$/.test(last)) {
        return { code: last.toUpperCase(), name: tokens.slice(0, -1).join(' ') };
    }
    const m = s.match(/([A-Za-z0-9]+)\s*$/);
    if (!m) return null;
    return { code: m[1].toUpperCase(), name: s.slice(0, s.length - m[0].length).trim() };
}

/**
 * SBI証券の実現損益CSV（国内株式・外国株式・投資信託で共通）から、
 * 「先頭2列が『約定日』『口座』」の取引テーブルヘッダー行を探す。見つからなければ-1。
 */
function findSbiTradeHeaderIndex(lines) {
    for (let i = 0; i < lines.length; i++) {
        const cells = parseCsvLine(lines[i]);
        if (cells.length >= 2 && cleanCell(cells[0]) === '約定日' && cleanCell(cells[1]) === '口座') return i;
    }
    return -1;
}

/**
 * SBI証券（国内株式）の実現損益CSV（Shift-JISでデコード済みのテキスト）をパースし、実現損益の配列を返す。
 * 「銘柄名」列は「会社名 + コード」の連結のため、末尾のコードを抽出してcode/nameに分離する。
 * 旧notebook（past/(chk済)_C05_(R3)譲渡益の記録.ipynb）と異なり、同日同銘柄の合算は行わず1取引1行のまま返す
 * （縦持ちの取引ログ形式で保存するため、合算せず情報量を保ったほうが扱いやすいという判断。呼び出し側で
 * 重複防止のマージを行う）。
 *
 * (2) インプット: text — SBI証券からダウンロードした実現損益（国内株式）CSVの内容（デコード済み文字列）
 * (3) メイン: 「約定日」「口座」のヘッダー行を探し、以降の行から約定日・銘柄名（→code/name分離）・実現損益を抽出
 * (4) アウトプット: Array<{ code, name, date, pnl }>
 */
export function parseSbiDomesticRealizedGainsCsv(text) {
    const lines = (text || '').split(/\r?\n/);
    const headerIdx = findSbiTradeHeaderIndex(lines);
    if (headerIdx === -1) return [];

    const header = parseCsvLine(lines[headerIdx]).map(cleanCell);
    const dateCol = header.indexOf('約定日');
    const meigaraCol = header.indexOf('銘柄名');
    const pnlCol = header.indexOf('実現損益(税引前・円)');
    if (dateCol === -1 || meigaraCol === -1 || pnlCol === -1) return [];

    const results = [];
    for (let i = headerIdx + 1; i < lines.length; i++) {
        if (lines[i].trim() === '') continue;
        const row = parseCsvLine(lines[i]);
        const date = normalizeTradeDate(row[dateCol]);
        const extracted = extractTrailingCode(row[meigaraCol]);
        const pnl = parseFloat(cleanCell(row[pnlCol]).replace(/,/g, ''));
        if (!date || !extracted || Number.isNaN(pnl)) continue;
        results.push({ code: normalizeSecurityCode(extracted.code), name: extracted.name, date, pnl });
    }
    return results;
}

/**
 * SBI証券（外国株式）の実現損益CSV（Shift-JISでデコード済みのテキスト）をパースし、実現損益の配列を返す。
 * 「銘柄名/ティッカー」列末尾のティッカーを抽出する（国内株式と異なり桁数を限定せず、ゼロ埋めもしない）。
 *
 * (2) インプット: text — SBI証券からダウンロードした実現損益（外国株式）CSVの内容（デコード済み文字列）
 * (3) メイン: 「約定日」「口座」のヘッダー行を探し、以降の行から約定日・ティッカー（→code/name分離）・実現損益を抽出
 * (4) アウトプット: Array<{ code, name, date, pnl }>
 */
export function parseSbiForeignRealizedGainsCsv(text) {
    const lines = (text || '').split(/\r?\n/);
    const headerIdx = findSbiTradeHeaderIndex(lines);
    if (headerIdx === -1) return [];

    const header = parseCsvLine(lines[headerIdx]).map(cleanCell);
    const dateCol = header.indexOf('約定日');
    const meigaraCol = header.indexOf('銘柄名/ティッカー');
    const pnlCol = header.indexOf('実現損益(税引前・円)');
    if (dateCol === -1 || meigaraCol === -1 || pnlCol === -1) return [];

    const results = [];
    for (let i = headerIdx + 1; i < lines.length; i++) {
        if (lines[i].trim() === '') continue;
        const row = parseCsvLine(lines[i]);
        const date = normalizeTradeDate(row[dateCol]);
        const extracted = extractTrailingTicker(row[meigaraCol]);
        const pnl = parseFloat(cleanCell(row[pnlCol]).replace(/,/g, ''));
        if (!date || !extracted || Number.isNaN(pnl)) continue;
        results.push({ code: extracted.code, name: extracted.name, date, pnl });
    }
    return results;
}

/**
 * SBI証券（投資信託）の実現損益CSV（Shift-JISでデコード済みのテキスト）をパースし、実現損益の配列を返す。
 * 「ファンド名」をそのままcode・name両方に使う（ファンドには証券コードに相当する短い識別子が無いため）。
 *
 * (2) インプット: text — SBI証券からダウンロードした実現損益（投資信託）CSVの内容（デコード済み文字列）
 * (3) メイン: 「約定日」「口座」のヘッダー行を探し、以降の行から約定日・ファンド名・実現損益を抽出
 * (4) アウトプット: Array<{ code, name, date, pnl }>
 */
export function parseSbiFundRealizedGainsCsv(text) {
    const lines = (text || '').split(/\r?\n/);
    const headerIdx = findSbiTradeHeaderIndex(lines);
    if (headerIdx === -1) return [];

    const header = parseCsvLine(lines[headerIdx]).map(cleanCell);
    const dateCol = header.indexOf('約定日');
    const fundCol = header.indexOf('ファンド名');
    const pnlCol = header.indexOf('実現損益(税引前・円)');
    if (dateCol === -1 || fundCol === -1 || pnlCol === -1) return [];

    const results = [];
    for (let i = headerIdx + 1; i < lines.length; i++) {
        if (lines[i].trim() === '') continue;
        const row = parseCsvLine(lines[i]);
        const date = normalizeTradeDate(row[dateCol]);
        const fundName = cleanCell(row[fundCol]);
        const pnl = parseFloat(cleanCell(row[pnlCol]).replace(/,/g, ''));
        if (!date || !fundName || Number.isNaN(pnl)) continue;
        results.push({ code: fundName, name: fundName, date, pnl });
    }
    return results;
}

/**
 * SBI証券の配当（受取履歴）CSV（Shift-JISでデコード済みのテキスト）をパースし、配当履歴の配列を返す。
 * 「受渡日」「口座」が先頭2列のテーブルヘッダー行を探す（findSbiTradeHeaderIndexと同じ考え方だが、
 * 列名が「約定日」ではなく「受渡日」のため専用に実装する）。「商品」列（国内株式(現物)／米国株式／
 * 投資信託等）でasset_typeを振り分け、国内株式は「銘柄名」列末尾のコードを、米国株式等は末尾のティッカーを
 * 分離する（投資信託はファンド名をコード・銘柄名の両方にそのまま使う。parseSbiFundRealizedGainsCsvと同じ）。
 * 「受取額(税引後・円)」列のみが提供され税額の列が無いため、taxは常に空文字で返す（2026-10-09、実データで確認。
 * 米国株式の受取額も既にこの1列に円換算済みで、サマリー欄の円合計と一致することを確認済み）。
 *
 * (2) インプット: text — SBI証券からダウンロードした配当（受取履歴）CSVの内容（デコード済み文字列）
 * (3) メイン: 「受渡日」「口座」のヘッダー行を探し、以降の行（空行まで）から各列を抽出
 * (4) アウトプット: Array<{ account, asset_type, code, name, date, amount, tax }>（taxは常に空文字）
 */
export function parseSbiDividendCsv(text) {
    const lines = (text || '').split(/\r?\n/);
    let headerIdx = -1;
    for (let i = 0; i < lines.length; i++) {
        const cells = parseCsvLine(lines[i]);
        if (cells.length >= 2 && cleanCell(cells[0]) === '受渡日' && cleanCell(cells[1]) === '口座') { headerIdx = i; break; }
    }
    if (headerIdx === -1) return [];

    const header = parseCsvLine(lines[headerIdx]).map(cleanCell);
    const dateCol    = header.indexOf('受渡日');
    const accountCol = header.indexOf('口座');
    const productCol = header.indexOf('商品');
    const nameCol     = header.indexOf('銘柄名');
    const amountCol   = header.indexOf('受取額(税引後・円)');
    if ([dateCol, accountCol, productCol, nameCol, amountCol].includes(-1)) return [];

    const results = [];
    for (let i = headerIdx + 1; i < lines.length; i++) {
        if (lines[i].trim() === '') break; // テーブルの終端（この後に別ブロックは無い想定）
        const row = parseCsvLine(lines[i]);
        const date = normalizeTradeDate(row[dateCol]);
        const account = normalizeAccount(row[accountCol]);
        const amount = parseFloat(cleanCell(row[amountCol]).replace(/,/g, ''));
        const product = cleanCell(row[productCol]);

        let asset_type, code, name;
        if (product.includes('投資信託')) {
            asset_type = '投資信託';
            name = cleanCell(row[nameCol]);
            code = name;
        } else if (product.includes('国内株式')) {
            asset_type = '国内株式';
            const extracted = extractTrailingCode(row[nameCol]);
            if (!extracted) continue;
            code = normalizeSecurityCode(extracted.code);
            name = extracted.name;
        } else {
            asset_type = '外国株式';
            const extracted = extractTrailingTicker(row[nameCol]);
            if (!extracted) continue;
            code = extracted.code;
            name = extracted.name;
        }

        if (!date || !code || Number.isNaN(amount)) continue;
        results.push({ account, asset_type, code, name, date, amount, tax: '' });
    }
    return results;
}

/**
 * 楽天証券の配当金・分配金・利金一覧CSV（Shift-JISでデコード済みのテキスト）をパースし、配当履歴の配列を返す。
 * 1行目がタイトル（「配当金・分配金・利金一覧」）、2行目が列ヘッダーの単純な1表形式。先頭セルが「入金日」で
 * 始まるヘッダー行を探す。SBIと異なり税額の列があるため、tax＝国内税額合計＋外国税額（どちらも円建て）とする。
 * amountはSBIと揃えて「受取金額(税引後)」を使う。国内株式の実データ（2026-10-15、72件）で
 * 税引前−国内税額＝受取金額を確認済み。外国株式（受取通貨が円以外）は実データ未確認のため、
 * 受取金額に為替レート列を掛けて円換算する（レートが数値でなければその行は取り込まない）。
 *
 * (2) インプット: text — 楽天証券からダウンロードした配当金・分配金・利金一覧CSVの内容（デコード済み文字列）
 * (3) メイン: 「入金日」のヘッダー行を探し、以降の行（空行まで）から各列を抽出
 * (4) アウトプット: Array<{ account, asset_type, code, name, date, amount, tax }>
 */
export function parseRakutenDividendCsv(text) {
    const lines = (text || '').split(/\r?\n/);
    const headerIdx = lines.findIndex(line => cleanCell(parseCsvLine(line)[0]).startsWith('入金日'));
    if (headerIdx === -1) return [];

    const header = parseCsvLine(lines[headerIdx]).map(cleanCell);
    const findCol = (prefix) => header.findIndex(h => h.startsWith(prefix));
    const dateCol        = findCol('入金日');
    const productCol     = findCol('商品');
    const accountCol     = findCol('口座');
    const codeCol        = findCol('銘柄コード');
    const nameCol        = header.indexOf('銘柄');
    const currencyCol    = findCol('受取通貨');
    const rateCol        = findCol('為替レート');
    const foreignTaxCol  = findCol('外国税額');
    const domesticTaxCol = findCol('国内税額');
    const amountCol      = findCol('受取金額');
    if ([dateCol, productCol, accountCol, codeCol, nameCol, amountCol].includes(-1)) return [];

    const toNumber = (value) => parseFloat(cleanCell(value).replace(/,/g, '')); // 「-」はNaNになる
    const results = [];
    for (let i = headerIdx + 1; i < lines.length; i++) {
        if (lines[i].trim() === '') break; // テーブルの終端
        const row = parseCsvLine(lines[i]);
        const date = normalizeTradeDate(row[dateCol]);
        const account = normalizeAccount(row[accountCol]);
        const product = cleanCell(row[productCol]);
        const name = cleanCell(row[nameCol]);

        let asset_type, code;
        if (product.includes('投資信託')) {
            asset_type = '投資信託';
            code = name; // 投資信託は銘柄コードを持たないためファンド名をコード代わりに使う（保有銘柄と同じ）
        } else if (product.includes('国内株式')) {
            asset_type = '国内株式';
            code = normalizeSecurityCode(row[codeCol]);
        } else {
            asset_type = '外国株式';
            code = normalizeSecurityCode(row[codeCol]);
        }

        let amount = toNumber(row[amountCol]);
        const currency = currencyCol === -1 ? '円' : cleanCell(row[currencyCol]);
        if (currency !== '円' && currency !== '') {
            const rate = rateCol === -1 ? NaN : toNumber(row[rateCol]);
            amount = Number.isNaN(rate) ? NaN : Math.round(amount * rate);
        }
        const taxParts = [domesticTaxCol, foreignTaxCol]
            .filter(col => col !== -1)
            .map(col => toNumber(row[col]))
            .filter(v => !Number.isNaN(v));
        const tax = taxParts.length > 0 ? taxParts.reduce((a, b) => a + b, 0) : '';

        if (!date || !code || Number.isNaN(amount)) continue;
        results.push({ account, asset_type, code, name, date, amount, tax });
    }
    return results;
}

/**
 * 楽天証券の譲渡益CSV（国内株式想定。Shift-JISでデコード済みのテキスト）をパースし、実現損益の配列を返す。
 * SBIと異なりブロック構造を持たず、1行目が列ヘッダーの単純な表。
 *
 * (2) インプット: text — 楽天証券からダウンロードした譲渡益CSVの内容（デコード済み文字列）
 * (3) メイン: 1行目のヘッダーから列位置を特定し、以降の行から約定日・銘柄コード・実現損益を抽出
 * 2026-12-08（brain #-192）：実データ（2026/01の譲渡益CSV）に「銘柄名」列があるためnameに入れるようにした
 * （以前は列が無い前提で常に空文字）。「実現損益[円]」は全角の［］でも読めるよう前方一致で探す。
 * (4) アウトプット: Array<{ code, name, date, pnl }>（銘柄名列が無いファイルではnameは空文字）
 */
export function parseRakutenRealizedGainsCsv(text) {
    const lines = (text || '').split(/\r?\n/).filter(l => l.trim() !== '');
    if (lines.length === 0) return [];

    const header = parseCsvLine(lines[0]).map(cleanCell);
    const dateCol = header.indexOf('約定日');
    const codeCol = header.indexOf('銘柄コード');
    const nameCol = header.indexOf('銘柄名');
    const pnlCol = header.findIndex(h => h.startsWith('実現損益'));
    if (dateCol === -1 || codeCol === -1 || pnlCol === -1) return [];

    const results = [];
    for (let i = 1; i < lines.length; i++) {
        const row = parseCsvLine(lines[i]);
        const date = normalizeTradeDate(row[dateCol]);
        const code = normalizeSecurityCode(row[codeCol]);
        const pnl = parseFloat(cleanCell(row[pnlCol]).replace(/,/g, ''));
        if (!date || !code || Number.isNaN(pnl)) continue;
        const name = nameCol === -1 ? '' : cleanCell(row[nameCol]);
        results.push({ code, name, date, pnl });
    }
    return results;
}

/**
 * 楽天証券（投資信託）の実現損益CSV（Shift-JISでデコード済みのテキスト）をパースし、実現損益の配列を返す。
 * 国内株式版（parseRakutenRealizedGainsCsv）と同じく1行目が列ヘッダーの単純な表。銘柄コードの列が無いため、
 * 「ファンド名」をそのままcode・name両方に使う（parseSbiFundRealizedGainsCsv・楽天の保有銘柄CSVと同じ扱い）。
 *
 * (2) インプット: text — 楽天証券からダウンロードした実現損益（投資信託）CSVの内容（デコード済み文字列）
 * (3) メイン: 1行目のヘッダーから列位置を特定し、以降の行から約定日・ファンド名・実現損益を抽出
 * (4) アウトプット: Array<{ code, name, date, pnl }>
 */
export function parseRakutenFundRealizedGainsCsv(text) {
    const lines = (text || '').split(/\r?\n/).filter(l => l.trim() !== '');
    if (lines.length === 0) return [];

    const header = parseCsvLine(lines[0]).map(cleanCell);
    const dateCol = header.indexOf('約定日');
    const fundCol = header.indexOf('ファンド名');
    const pnlCol = header.findIndex(h => h.startsWith('実現損益'));
    if (dateCol === -1 || fundCol === -1 || pnlCol === -1) return [];

    const results = [];
    for (let i = 1; i < lines.length; i++) {
        const row = parseCsvLine(lines[i]);
        const date = normalizeTradeDate(row[dateCol]);
        const fundName = cleanCell(row[fundCol]);
        const pnl = parseFloat(cleanCell(row[pnlCol]).replace(/,/g, ''));
        if (!date || !fundName || Number.isNaN(pnl)) continue;
        results.push({ code: fundName, name: fundName, date, pnl });
    }
    return results;
}

/**
 * [ST-UPLOAD] 証券会社CSV・アプリのCSV出力の中身（列の見出し）から、どの種類のファイルかを判定する
 * （2026-12-09、brain #-72。TOPのまとめてアップロードで使う。計画書：app_data/docs/stock/261209_まとめてアップロード.md）。
 * 判定の手がかりは各パーサーが探す見出しと同じ。どれにも当たらなければnullを返す（呼び出し側で「判定できず」と出す）。
 *
 * (2) インプット: text — デコード済みのファイルの中身
 * (3) メイン: 先頭の見出し行・ブロックの見出しを、アプリのCSV出力→配当→譲渡益→保有の順に照合
 * (4) アウトプット: 'app_holdings' | 'app_gains' | 'app_dividend' | 'sbi_dividend' | 'rakuten_dividend' |
 *     'sbi_domestic' | 'sbi_foreign' | 'sbi_fund' | 'rakuten' | 'rakuten_fund' | 'sbi_holdings' | 'rakuten_holdings' | null
 */
export function detectBrokerCsvKind(text) {
    const lines = (text || '').split(/\r?\n/).filter(l => l.trim() !== '');
    if (lines.length === 0) return null;
    const rows = lines.map(line => parseCsvLine(line).map(cleanCell));

    // アプリのCSV出力（1行目がholdings.csv・realized_gains.csv・dividend_history.csvの列名）
    const first = rows[0];
    if (first.includes('id') && first.includes('owner') && first.includes('broker')) {
        if (first.includes('avg_cost')) return 'app_holdings';
        if (first.includes('pnl')) return 'app_gains';
        if (first.includes('amount')) return 'app_dividend';
        return null;
    }

    // 楽天の譲渡益（1行目が見出しの単純な表。parseRakuten*RealizedGainsCsvと同じく1行目だけを見る）。
    // SBIの譲渡益も見出しが1行目に来ることがあるため、SBIの印（先頭2列が「約定日」「口座」）のものは除く
    if (first.includes('約定日') && first.some(h => h.startsWith('実現損益')) && !(first[0] === '約定日' && first[1] === '口座')) {
        if (first.includes('銘柄コード')) return 'rakuten';
        if (first.includes('ファンド名')) return 'rakuten_fund';
    }

    for (const row of rows) {
        const c0 = row[0] || '';
        const c1 = row[1] || '';
        if (c0 === '受渡日' && c1 === '口座') return 'sbi_dividend';
        if (c0.startsWith('入金日')) return 'rakuten_dividend';
        if (c0 === '約定日' && c1 === '口座') {
            if (row.includes('銘柄名/ティッカー')) return 'sbi_foreign';
            if (row.includes('ファンド名')) return 'sbi_fund';
            if (row.includes('銘柄名')) return 'sbi_domestic';
        }
        if (row.some(h => h.includes('銘柄コード・ティッカー')) && row.some(h => h.includes('口座')) && row.some(h => h.includes('保有数量'))) {
            return 'rakuten_holdings';
        }
    }

    // SBIの保有証券一覧（「株式（特定預り）」等の見出しブロックと、「銘柄コード」か「ファンド名」の列見出し）
    const hasSbiTitle = rows.some(r => (r[0] || '').startsWith('株式（') || (r[0] || '').startsWith('投資信託（'));
    const hasSbiHeader = rows.some(r => (r[0] || '').includes('銘柄コード') || (r[0] || '').includes('ファンド名'));
    if (hasSbiTitle && hasSbiHeader) return 'sbi_holdings';

    return null;
}
