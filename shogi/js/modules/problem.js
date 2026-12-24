// [SG-PROB] 機能の記号（資料はshogi/docs/problem.md）
// (1) インポート
import * as S from './shogi.js?v=4';
import { parseKif } from './kif.js?v=4';
// 詰将棋・次の一手の問題集（本1冊＝1ファイル）の読み・判定・記録のまとめ。DOMは触らない。2026-12-24、brain #-632
//
// 問題集の形（app_data/shogi/problems/<本のid>.enc を復号したJSON）：
//   { id, name, kind: 'tsume'|'next', updated, problems: [ { no, title, start, root, next, nodes } ] }
//   各問題はノート（tree.js）と同じ形の木。根＝問題図（攻め方の手番）。
//   攻め方の手の子＝正解として認める手（先頭が本の正解）。玉方の手の子＝応手（先頭をアプリが指す。2番目以降は解答で見る変化）
//   攻め方の手でメモの行頭が「【誤】」のもの＝よくある間違いとその説明（指すと不正解にして、その説明を出す）
//   kind：tsume＝詰むまで（木の終わりまで）指して正解／next＝次の一手。初めの1手が合えば正解

export const KIND_LABEL = { tsume: '詰将棋', next: '次の一手' };
const WRONG = '【誤】';

// 編集部の書き起こしのテキスト（1問＝1つのKIFを「#問題 N 題」の行で区切って並べたもの）を読む
// 頭の「#問題集：名前」「#種類：詰将棋|次の一手」は本の情報。
// (2) インプット：テキスト  (4) アウトプット：{ name, kind, problems, warnings: ['第N問：…'] }
export function parseProblemText(text) {
    const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
    let name = '';
    let kind = 'tsume';
    const blocks = [];
    let cur = null;
    for (const line of lines) {
        const head = line.match(/^#問題[\s　]+(\d+)[\s　]*(.*)$/);
        if (head) { cur = { no: Number(head[1]), title: head[2].trim(), lines: [] }; blocks.push(cur); continue; }
        if (!cur) {
            const m = line.match(/^#(問題集|種類)[：:](.*)$/);
            if (m && m[1] === '問題集') name = m[2].trim();
            if (m && m[1] === '種類') kind = /次の一手/.test(m[2]) ? 'next' : 'tsume';
            continue;
        }
        cur.lines.push(line);
    }
    const problems = [];
    const warnings = [];
    const seen = new Set();
    for (const b of blocks) {
        if (seen.has(b.no)) warnings.push(`第${b.no}問：番号が重なっています`);
        seen.add(b.no);
        try {
            const { note, warnings: w } = parseKif(b.lines.join('\n'));
            w.forEach((x) => warnings.push(`第${b.no}問：${x}`));
            problems.push({ no: b.no, title: b.title, start: note.start, root: note.root, next: note.next, nodes: note.nodes });
            warnings.push(...checkProblem(problems.at(-1), kind).map((x) => `第${b.no}問：${x}`));
        } catch (error) {
            warnings.push(`第${b.no}問：読めません（${error.message}）`);
        }
    }
    problems.sort((a, b) => a.no - b.no);
    return { name, kind, problems, warnings };
}

// 問題の木の確かめ（編集部の書き起こしの確かめ用）。詰将棋は、本筋の終わりが詰み（玉方が指せる手が無い）か
function checkProblem(p, kind) {
    const out = [];
    const root = p.nodes[p.root];
    if (!root.children.length) { out.push('手順がありません'); return out; }
    if (kind !== 'tsume') return out;
    let pos = S.parseSfen(p.start);
    let id = p.root;
    while (p.nodes[id].children.length) {
        const c = p.nodes[id].children.find((x) => !isWrong(p, x));
        if (!c) break;
        pos = S.playUsi(pos, p.nodes[c].move);
        id = c;
    }
    if (S.legalMoves(pos).length) out.push('本筋の終わりの局面が詰んでいません');
    else if (/^P\*/.test(p.nodes[id].move)) out.push('本筋の最後が歩を打っての詰み（打ち歩詰めで指せない手）です');
    return out;
}

export function isWrong(p, id) { return (p.nodes[id].comment || '').startsWith(WRONG); }

// 攻め方がusiを指したときの判定。
// (2) インプット：問題、今のノードid（攻め方の手番の局面）、指した手（USI）、kind
// (4) アウトプット：{ result, id, reply }
//   result：'miss'（本の手順に無い手）／'wrong'（【誤】の手）／'continue'（合っている。玉方が reply を指す）／'solved'（正解）
export function attempt(p, at, usi, kind) {
    const id = p.nodes[at].children.find((c) => p.nodes[c].move === usi);
    if (!id) return { result: 'miss', id: null, reply: null };
    if (isWrong(p, id)) return { result: 'wrong', id, reply: null };
    if (kind === 'next' && at === p.root) return { result: 'solved', id, reply: null };
    const reply = p.nodes[id].children.find((c) => !isWrong(p, c)) || null;
    if (!reply) return { result: 'solved', id, reply: null };
    const after = p.nodes[reply].children.some((c) => !isWrong(p, c));
    return { result: after ? 'continue' : 'solved', id, reply };
}

// 攻め方の側（問題図の手番）
export function attackerOf(p) { return S.parseSfen(p.start).turn; }

// 手数（本筋の長さ。【誤】は数えない）
export function lengthOf(p) {
    let n = 0;
    let id = p.root;
    for (;;) {
        const c = p.nodes[id].children.find((x) => !isWrong(p, x));
        if (!c) return n;
        n++; id = c;
    }
}

// ===== 記録 =====
// 記録の形：{ <本のid>: { <番号>: { r: 'ok'|'ng', at: 'yyyy/mm/dd hh:mm:ss', n: 解いた回数 } } }
// 2台の記録をまとめる：問題ごとに、新しいほう（at）を採る。回数は多いほう
export function mergeRecords(a, b) {
    const out = JSON.parse(JSON.stringify(a || {}));
    for (const [book, recs] of Object.entries(b || {})) {
        out[book] ||= {};
        for (const [no, r] of Object.entries(recs)) {
            const mine = out[book][no];
            if (!mine) { out[book][no] = { ...r }; continue; }
            const n = Math.max(mine.n || 1, r.n || 1);
            out[book][no] = (r.at > mine.at ? { ...r } : { ...mine });
            out[book][no].n = n;
        }
    }
    return out;
}

// 1問の結果を記録に足す
export function addRecord(records, bookId, no, ok, at) {
    records[bookId] ||= {};
    const prev = records[bookId][no];
    records[bookId][no] = { r: ok ? 'ok' : 'ng', at, n: (prev?.n || 0) + 1 };
    return records;
}
