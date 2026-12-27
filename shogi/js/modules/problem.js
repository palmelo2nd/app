// [SG-PROB] 機能の記号（資料はshogi/docs/problem.md）
// (1) インポート
import * as S from './shogi.js?v=6';
import { parseKif } from './kif.js?v=6';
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

// ===== 別解の判定（詰将棋だけ。2026-12-27、報告書の返信#1） =====
// 本の手順に無い攻め方の手を、盤面から詰みを探して確かめる。エンジンは使わない（圏外でも動き、3手・5手詰なら一瞬で済むため）。
// 決まり：攻め方は毎回王手。残りの手数（本筋の長さ−指した手数）以内に、玉方がどう逃げても詰めば正解。
// 歩を打っての詰み（打ち歩詰め）は詰みに数えない。無駄合い（取られるだけで取り返せない合駒）は応手に数えない

// 調べた局面の覚え（同じ局面を何度も調べないため。外から呼ぶ関数の入口で空にする）
let memo = new Map();
const MEMO_MAX = 200000;
// 調べる時間の上限（スマホで固まらないため）。超えたら「確かめきれない」として打ち切る
let TIME_MAX_MS = 2000;  // 画面と同じ所で調べるとき。別の働き手（js/mate_worker.js）では長くする
export function setTimeLimit(ms) { TIME_MAX_MS = ms; }
let deadline = 0;
let work = 0;
const TOO_LONG = new Error('too long');
function resetSearch() { memo = new Map(); work = 0; strict = 0; deadline = Date.now() + TIME_MAX_MS; }
function tick() { if ((++work & 255) === 0 && Date.now() > deadline) throw TOO_LONG; }

// 攻め方の手番の局面posから、d手（奇数）以内に詰むか
function canMate(pos, d) {
    if (d < 1) return false;
    const key = S.toSfen(pos) + '|' + d + '|' + strict;
    if (memo.has(key)) return memo.get(key);
    tick();
    let found = false;
    for (const m of S.legalMoves(pos)) if (mateAfter(pos, m, d)) { found = true; break; }
    if (memo.size < MEMO_MAX) memo.set(key, found);
    return found;
}

const sameSq = (a, b) => a.file === b.file && a.rank === b.rank;

// 合駒（打つ・玉以外の駒を取らずに動かす）か。王手を受ける手で、玉を動かさず駒も取らないものは合駒だけ
function isBlock(pos, r) {
    if (r.drop) return true;
    return S.baseOf(S.pieceAt(pos, r.from.file, r.from.rank)) !== 'K' && !S.pieceAt(pos, r.to.file, r.to.rank);
}

// 玉方の応手rが無駄合いか：合駒を攻め方が取って、そこから元の王手と同じ手数（d手、取る手を含む）で詰むもの
// 詰将棋の決まりでは無駄合いは手数に数えないので、応手から除く（取って詰むなら、合駒と取る手の2手は数えない）
// 無駄合いを認めるのは2段まで（取ったあとの詰みの中で、もう1回だけ無駄合いを認める）。それより深くは合駒をすべて応手に数える。
// 何段でも認めると、遠くからの王手に合駒が続く局面で、詰まない手まで別解になった（2026-12-27、検査役の指摘）。
// 1段だけにすると、本の正解手が3手詰で3問・5手詰で4問「詰まない」になった。2段で本の400問の正解手が通る
// (2) インプット：pos（王手を受ける側の手番）、r（応手）、d（攻め方の残りの手数。王手を掛けた手を含む）
let strict = 0;  // 取ったあとの詰みを調べている深さ。STRICT_DEPTH以上なら無駄合いを認めない
const STRICT_DEPTH = 2;
function isUselessBlock(pos, r, d) {
    if (strict >= STRICT_DEPTH || !isBlock(pos, r)) return false;
    const after = S.applyMove(pos, r);
    strict++;
    try {
        return S.legalMoves(after).some((c) => !c.drop && sameSq(c.to, r.to) && mateAfter(after, c, d));
    } finally { strict--; }
}

// 王手を掛けた局面の、手数に数える応手（無駄合いを除く）。応手が無ければnull（詰み）
function realReplies(next, d) {
    const replies = S.legalMoves(next);
    if (!replies.length) return null;
    return replies.filter((r) => !isUselessBlock(next, r, d));
}

// 攻め方がmを指して、d手以内（mを含む）に詰むか
function mateAfter(pos, m, d) {
    const key = S.toSfen(pos) + '|' + S.toUsi(m) + '|' + d + '|' + strict;
    if (memo.has(key)) return memo.get(key);
    const ok = mateAfterRaw(pos, m, d);
    if (memo.size < MEMO_MAX) memo.set(key, ok);
    return ok;
}
function mateAfterRaw(pos, m, d) {
    tick();
    const next = S.applyMove(pos, m);
    if (!S.inCheck(next, next.turn)) return false;
    const replies = S.legalMoves(next);
    if (!replies.length) return m.drop !== 'P';
    // 合駒でない応手（玉が逃げる・王手の駒を取る）を先に調べる。逃れる手が見つかればそこで終わる。
    // 合駒は、詰まなかったときだけ無駄合いかを確かめる（無駄合いなら数えない）
    const order = [...replies.filter((r) => !isBlock(next, r)), ...replies.filter((r) => isBlock(next, r))];
    for (const r of order) {
        if (d >= 3 && canMate(S.applyMove(next, r), d - 2)) continue;
        if (isUselessBlock(next, r, d)) continue;
        return false;
    }
    return true;  // どの応手でも詰む（無駄合いしか無いときも詰み）
}

// 攻め方の手番の局面から、詰むまでの最短の手数（budget手以内に無ければnull）
function mateDistance(pos, budget) {
    for (let d = 1; d <= budget; d += 2) if (canMate(pos, d)) return d;
    return null;
}

// 本の手順に無い攻め方の手を確かめる
// (2) インプット：pos（攻め方の手番）、usi、budget（残りの手数）
// (4) アウトプット：{ ok, mate（この手で詰んだか）, reason（だめなときの説明） }
export function checkAltMove(pos, usi, budget) {
    resetSearch();
    try { return checkAltMoveRaw(pos, usi, budget); } catch (error) {
        if (error !== TOO_LONG) throw error;
        return { ok: false, mate: false, reason: '本の手順にない手で、詰むかどうか確かめきれませんでした' };
    }
}
function checkAltMoveRaw(pos, usi, budget) {
    const m = S.legalMoves(pos).find((x) => S.toUsi(x) === usi);
    if (!m) return { ok: false, mate: false, reason: '指せない手です' };
    const next = S.applyMove(pos, m);
    if (!S.inCheck(next, next.turn)) return { ok: false, mate: false, reason: '王手ではありません（詰将棋は王手の連続で詰めます）' };
    const replies = realReplies(next, 1);
    if (replies === null && m.drop === 'P') return { ok: false, mate: false, reason: '歩を打っての詰みは打ち歩詰めで反則です' };
    if (replies === null || !replies.length) return { ok: true, mate: true, reason: '' };  // 無駄合いしか無いときも詰み
    if (mateAfter(pos, m, budget)) return { ok: true, mate: false, reason: '' };
    return { ok: false, mate: false, reason: `この手では残り${budget}手以内に詰みません` };
}

// 本の手順を外れたあとの玉方の応手：いちばん長く逃れる手（同じ長さなら、駒を取る手→盤上の駒を動かす手→合駒の順）
// (2) インプット：pos（玉方の手番。攻め方が王手を掛けた局面）、budget（残りの手数。玉方の手を含む）
// (4) アウトプット：USIの指し手
export function longestDefense(pos, budget) {
    resetSearch();
    try { return longestDefenseRaw(pos, budget); } catch (error) {
        if (error !== TOO_LONG) throw error;
        return S.toUsi(S.legalMoves(pos)[0]);
    }
}
function longestDefenseRaw(pos, budget) {
    let best = null;
    const real = realReplies(pos, budget + 1) || [];
    for (const r of real.length ? real : S.legalMoves(pos)) {
        const after = S.applyMove(pos, r);
        const dist = mateDistance(after, budget - 1) ?? Infinity;
        const capture = !r.drop && !!S.pieceAt(pos, r.to.file, r.to.rank);
        const rank = [dist, capture ? 2 : r.drop ? 0 : 1];
        if (!best || rank[0] > best.rank[0] || (rank[0] === best.rank[0] && rank[1] > best.rank[1])) best = { usi: S.toUsi(r), rank };
    }
    return best?.usi || null;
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
