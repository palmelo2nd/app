// [SG-BOARD] 機能の記号（資料はshogi/docs/board.md）
// (1) インポート — なし
// 局面（盤・持ち駒・手番）と合法手、USI形式の指し手とSFENの読み書き。DOMは触らない。
// 2026-12-01、brain #-229
//
// 座標：file（筋）1〜9、rank（段）1〜9。USIの指し手は「7g7f」（7筋g段→7筋f段。a＝1段）、成りは末尾に「+」、打つは「P*5e」。
// 駒：大文字＝先手、小文字＝後手（SFENと同じ）。成り駒は「+P」のように前に「+」を付けた文字列で持つ。
// 盤：board[rank-1][9-file]（SFENと同じ並び。左上が9筋1段）。空きは null。

export const BLACK = 'b';   // 先手
export const WHITE = 'w';   // 後手
export const HAND_ORDER = ['R', 'B', 'G', 'S', 'N', 'L', 'P'];
export const STARTPOS = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';

const PROMOTABLE = new Set(['P', 'L', 'N', 'S', 'B', 'R']);

// (2) インプット：SFEN（'startpos' も可）
// (4) アウトプット：局面 { board, hands: { b: {R:0,...}, w: {...} }, turn, ply }
export function parseSfen(sfen) {
    if (!sfen || sfen === 'startpos') sfen = STARTPOS;
    const [boardPart, turn, handPart, plyPart] = sfen.trim().split(/\s+/);
    const board = [];
    for (const row of boardPart.split('/')) {
        const cells = [];
        for (let i = 0; i < row.length; i++) {
            const c = row[i];
            if (/\d/.test(c)) { for (let k = 0; k < Number(c); k++) cells.push(null); }
            else if (c === '+') { cells.push('+' + row[++i]); }
            else cells.push(c);
        }
        if (cells.length !== 9) throw new Error(`SFENの段の長さが9ではありません：${row}`);
        board.push(cells);
    }
    if (board.length !== 9) throw new Error('SFENの段の数が9ではありません');
    const hands = { b: emptyHand(), w: emptyHand() };
    if (handPart && handPart !== '-') {
        const re = /(\d*)([RBGSNLPrbgsnlp])/g;
        let m;
        while ((m = re.exec(handPart))) {
            const n = m[1] ? Number(m[1]) : 1;
            const side = m[2] === m[2].toUpperCase() ? BLACK : WHITE;
            hands[side][m[2].toUpperCase()] += n;
        }
    }
    return { board, hands, turn: turn === 'w' ? WHITE : BLACK, ply: plyPart ? Number(plyPart) : 1 };
}

export function toSfen(pos) {
    const rows = pos.board.map((row) => {
        let s = '', empty = 0;
        for (const p of row) {
            if (!p) { empty++; continue; }
            if (empty) { s += empty; empty = 0; }
            s += p;
        }
        return s + (empty || '');
    });
    let hand = '';
    for (const side of [BLACK, WHITE]) {
        for (const k of HAND_ORDER) {
            const n = pos.hands[side][k];
            if (!n) continue;
            hand += (n > 1 ? n : '') + (side === BLACK ? k : k.toLowerCase());
        }
    }
    return `${rows.join('/')} ${pos.turn} ${hand || '-'} ${pos.ply}`;
}

function emptyHand() { return { R: 0, B: 0, G: 0, S: 0, N: 0, L: 0, P: 0 }; }

export function clonePos(pos) {
    return {
        board: pos.board.map((r) => r.slice()),
        hands: { b: { ...pos.hands.b }, w: { ...pos.hands.w } },
        turn: pos.turn, ply: pos.ply,
    };
}

// 盤の1マス
export function pieceAt(pos, file, rank) { return pos.board[rank - 1][9 - file]; }
function setAt(pos, file, rank, p) { pos.board[rank - 1][9 - file] = p; }

export function ownerOf(piece) { return piece.replace('+', '') === piece.replace('+', '').toUpperCase() ? BLACK : WHITE; }
export function baseOf(piece) { return piece.replace('+', '').toUpperCase(); }    // 'P'・'R' など（成りを外した種類）
export function isPromoted(piece) { return piece.startsWith('+'); }

// USIの指し手の読み書き
const FILES = '123456789';
const RANKS = 'abcdefghi';
export function parseUsi(usi) {
    if (usi[1] === '*') {
        return { drop: usi[0].toUpperCase(), to: { file: Number(usi[2]), rank: RANKS.indexOf(usi[3]) + 1 }, promote: false };
    }
    return {
        from: { file: Number(usi[0]), rank: RANKS.indexOf(usi[1]) + 1 },
        to: { file: Number(usi[2]), rank: RANKS.indexOf(usi[3]) + 1 },
        promote: usi[4] === '+',
    };
}
export function toUsi(move) {
    const sq = (s) => FILES[s.file - 1] + RANKS[s.rank - 1];
    if (move.drop) return `${move.drop}*${sq(move.to)}`;
    return sq(move.from) + sq(move.to) + (move.promote ? '+' : '');
}

// 駒の動き。先手から見た [dfile, drank, 走るか]（rankは小さいほど相手側）。fileは盤の左（9筋）がプラス
const STEP = {
    K: [[1, 1], [0, 1], [-1, 1], [1, 0], [-1, 0], [1, -1], [0, -1], [-1, -1]],
    G: [[1, -1], [0, -1], [-1, -1], [1, 0], [-1, 0], [0, 1]],
    S: [[1, -1], [0, -1], [-1, -1], [1, 1], [-1, 1]],
    N: [[1, -2], [-1, -2]],
    P: [[0, -1]],
};
// 駒ごとの動きは同じなので覚えておく（詰みの探索で何度も呼ぶため。2026-12-27）
const VECTOR_CACHE = new Map();
function moveVectors(piece) {
    let v = VECTOR_CACHE.get(piece);
    if (!v) { v = makeVectors(piece); VECTOR_CACHE.set(piece, v); }
    return v;
}
function makeVectors(piece) {
    const base = baseOf(piece);
    const promoted = isPromoted(piece);
    const v = [];  // [df, dr, slide]
    if (promoted && ['P', 'L', 'N', 'S'].includes(base)) STEP.G.forEach(([f, r]) => v.push([f, r, false]));
    else if (base === 'R' || base === 'B') {
        const lines = base === 'R' ? [[0, 1], [0, -1], [1, 0], [-1, 0]] : [[1, 1], [1, -1], [-1, 1], [-1, -1]];
        lines.forEach(([f, r]) => v.push([f, r, true]));
        if (promoted) {
            const extra = base === 'R' ? [[1, 1], [1, -1], [-1, 1], [-1, -1]] : [[0, 1], [0, -1], [1, 0], [-1, 0]];
            extra.forEach(([f, r]) => v.push([f, r, false]));
        }
    } else if (base === 'L') v.push([0, -1, true]);
    else STEP[base].forEach(([f, r]) => v.push([f, r, false]));
    // 後手は向きを反転
    if (ownerOf(piece) === WHITE) return v.map(([f, r, s]) => [-f, -r, s]);
    return v;
}

const inBoard = (f, r) => f >= 1 && f <= 9 && r >= 1 && r <= 9;

// 相手陣（成れる段）
function inPromoZone(side, rank) { return side === BLACK ? rank <= 3 : rank >= 7; }
// 行き所のない駒（この段には成らずに置けない）
function deadEnd(base, side, rank) {
    const r = side === BLACK ? rank : 10 - rank;
    if (base === 'P' || base === 'L') return r === 1;
    if (base === 'N') return r <= 2;
    return false;
}

// 王手放置などを考えない、駒の動きだけの手
function pseudoMoves(pos) {
    const side = pos.turn;
    const moves = [];
    for (let rank = 1; rank <= 9; rank++) {
        for (let file = 1; file <= 9; file++) {
            const p = pieceAt(pos, file, rank);
            if (!p || ownerOf(p) !== side) continue;
            for (const [df, dr, slide] of moveVectors(p)) {
                let f = file + df, r = rank + dr;
                while (inBoard(f, r)) {
                    const t = pieceAt(pos, f, r);
                    if (t && ownerOf(t) === side) break;
                    const base = baseOf(p);
                    const canPromote = !isPromoted(p) && PROMOTABLE.has(base) && (inPromoZone(side, rank) || inPromoZone(side, r));
                    if (canPromote) moves.push({ from: { file, rank }, to: { file: f, rank: r }, promote: true });
                    if (isPromoted(p) || !deadEnd(base, side, r)) moves.push({ from: { file, rank }, to: { file: f, rank: r }, promote: false });
                    if (t || !slide) break;
                    f += df; r += dr;
                }
            }
        }
    }
    // 打つ手
    for (const k of HAND_ORDER) {
        if (!pos.hands[side][k]) continue;
        for (let file = 1; file <= 9; file++) {
            if (k === 'P' && hasPawnOnFile(pos, side, file)) continue;  // 二歩
            for (let rank = 1; rank <= 9; rank++) {
                if (pieceAt(pos, file, rank)) continue;
                if (deadEnd(k, side, rank)) continue;
                moves.push({ drop: k, to: { file, rank }, promote: false });
            }
        }
    }
    return moves;
}

function hasPawnOnFile(pos, side, file) {
    const pawn = side === BLACK ? 'P' : 'p';
    for (let rank = 1; rank <= 9; rank++) if (pieceAt(pos, file, rank) === pawn) return true;
    return false;
}

function findKing(pos, side) {
    const king = side === BLACK ? 'K' : 'k';
    for (let rank = 1; rank <= 9; rank++) for (let file = 1; file <= 9; file++) if (pieceAt(pos, file, rank) === king) return { file, rank };
    return null;
}

// side の玉に相手の駒が利いているか
// 玉から8方向へ見て最初に当たった相手の駒と、桂の跳ぶ位置だけを調べる（盤全体を見ないので速い。2026-12-27）
const DIRS8 = [[1, 1], [0, 1], [-1, 1], [1, 0], [-1, 0], [1, -1], [0, -1], [-1, -1]];
export function inCheck(pos, side) {
    const k = findKing(pos, side);
    if (!k) return false;
    for (const [df, dr] of DIRS8) {
        let f = k.file + df, r = k.rank + dr, dist = 1;
        while (inBoard(f, r)) {
            const p = pieceAt(pos, f, r);
            if (p) {
                if (ownerOf(p) !== side && moveVectors(p).some(([vf, vr, slide]) => vf === -df && vr === -dr && (slide || dist === 1))) return true;
                break;
            }
            f += df; r += dr; dist++;
        }
    }
    const knight = side === BLACK ? 'n' : 'N';
    for (const [vf, vr] of moveVectors(knight)) {
        const f = k.file - vf, r = k.rank - vr;
        if (inBoard(f, r) && pieceAt(pos, f, r) === knight) return true;
    }
    return false;
}

// 指し手を指した後の局面（合法かは見ない）
export function applyMove(pos, move) {
    const next = clonePos(pos);
    const side = pos.turn;
    if (move.drop) {
        next.hands[side][move.drop]--;
        setAt(next, move.to.file, move.to.rank, side === BLACK ? move.drop : move.drop.toLowerCase());
    } else {
        const p = pieceAt(pos, move.from.file, move.from.rank);
        const captured = pieceAt(pos, move.to.file, move.to.rank);
        if (captured) next.hands[side][baseOf(captured)]++;
        setAt(next, move.from.file, move.from.rank, null);
        setAt(next, move.to.file, move.to.rank, move.promote ? '+' + p : p);
    }
    next.turn = side === BLACK ? WHITE : BLACK;
    next.ply = pos.ply + 1;
    return next;
}

// 合法手（王手放置を除く。打ち歩詰めは見ない）
export function legalMoves(pos) {
    return pseudoMoves(pos).filter((m) => !inCheck(applyMove(pos, m), pos.turn));
}

// USIの指し手が合法か。合法なら指した後の局面、だめなら null
export function playUsi(pos, usi) {
    const want = usi.trim();
    const move = legalMoves(pos).find((m) => toUsi(m) === want);
    return move ? applyMove(pos, move) : null;
}

// 日本語の表記（例：▲７六歩、△同　歩成）。prev は直前の指し手（「同」の判定用）
const KANJI_NUM = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const ZEN_NUM = ['', '１', '２', '３', '４', '５', '６', '７', '８', '９'];
const PIECE_NAME = { P: '歩', L: '香', N: '桂', S: '銀', G: '金', B: '角', R: '飛', K: '玉',
    '+P': 'と', '+L': '成香', '+N': '成桂', '+S': '成銀', '+B': '馬', '+R': '龍' };
export function pieceName(piece) {
    const key = isPromoted(piece) ? '+' + baseOf(piece) : baseOf(piece);
    return PIECE_NAME[key];
}
export function moveLabel(pos, usi, prevUsi) {
    const m = parseUsi(usi);
    const mark = pos.turn === BLACK ? '▲' : '△';
    const prevTo = prevUsi ? parseUsi(prevUsi).to : null;
    const same = prevTo && prevTo.file === m.to.file && prevTo.rank === m.to.rank;
    const dest = same ? '同' : ZEN_NUM[m.to.file] + KANJI_NUM[m.to.rank];
    if (m.drop) return `${mark}${dest}${PIECE_NAME[m.drop]}打`;
    const p = pieceAt(pos, m.from.file, m.from.rank);
    let suffix = m.promote ? '成' : '';
    if (!m.promote && !isPromoted(p) && PROMOTABLE.has(baseOf(p))
        && (inPromoZone(pos.turn, m.from.rank) || inPromoZone(pos.turn, m.to.rank))) suffix = '不成';
    return `${mark}${dest}${pieceName(p)}${suffix}`;
}
