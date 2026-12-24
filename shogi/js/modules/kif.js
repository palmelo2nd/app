// [SG-KIF] 機能の記号（資料はshogi/docs/kif.md）
// (1) インポート
import * as S from './shogi.js?v=5';
import * as T from './tree.js?v=5';
// KIF（柿木形式）の読み書き。手順・変化（分岐）・コメント・開始局面（平手・駒落ち・局面図）を扱う。DOMは触らない。
// 2026-12-01、brain #-229

const ZEN = '０１２３４５６７８９';
const KANJI = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const PIECE_FROM_KIF = { '歩': 'P', '香': 'L', '桂': 'N', '銀': 'S', '金': 'G', '角': 'B', '飛': 'R', '玉': 'K', '王': 'K',
    'と': '+P', '成香': '+L', '杏': '+L', '成桂': '+N', '圭': '+N', '成銀': '+S', '全': '+S', '馬': '+B', '龍': '+R', '竜': '+R' };
const PIECE_TO_KIF = { P: '歩', L: '香', N: '桂', S: '銀', G: '金', B: '角', R: '飛', K: '玉',
    '+P': 'と', '+L': '成香', '+N': '成桂', '+S': '成銀', '+B': '馬', '+R': '龍' };
const BOD_PIECE = { P: '歩', L: '香', N: '桂', S: '銀', G: '金', B: '角', R: '飛', K: '玉',
    '+P': 'と', '+L': '杏', '+N': '圭', '+S': '全', '+B': '馬', '+R': '龍' };

// 駒落ち（上手＝後手が先に指す）
const HANDICAP = {
    '平手': 'startpos',
    '香落ち': 'lnsgkgsn1/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
    '右香落ち': '1nsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
    '角落ち': 'lnsgkgsnl/1r7/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
    '飛車落ち': 'lnsgkgsnl/7b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
    '飛香落ち': 'lnsgkgsn1/7b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
    '二枚落ち': 'lnsgkgsnl/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
    '四枚落ち': '1nsgkgsn1/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
    '六枚落ち': '2sgkgs2/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1',
};

const toHalf = (s) => s.replace(/[０-９]/g, (c) => String(ZEN.indexOf(c)));

function kanjiNumber(s) {
    // 「十八」「二」など（持ち駒の枚数）
    if (!s) return 1;
    let n = 0;
    if (s.includes('十')) { const [a, b] = s.split('十'); n = (a ? KANJI.indexOf(a) : 1) * 10 + (b ? KANJI.indexOf(b) : 0); }
    else n = KANJI.indexOf(s);
    return n > 0 ? n : 1;
}

// ===== 読み =====
// (2) インプット：KIFの文字列
// (4) アウトプット：{ note（tree.jsの形。名前・日時は呼ぶ側で入れる）, title, warnings: [] }
export function parseKif(text) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const warnings = [];
    const header = {};
    let start = null;
    const bod = [];
    let bodHands = { b: '', w: '' };
    let whiteToMove = false;

    // 1. 見出しと開始局面（最初の指し手の行より前）
    let i = 0;
    for (; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*\d+\s+\S/.test(line) || /^変化：/.test(line)) break;
        if (/^手数[-－]/.test(line) || line.startsWith('*') || line.startsWith('#')) continue;
        if (/^\|/.test(line)) { bod.push(line); continue; }
        const m = line.match(/^([^：:]+)[：:](.*)$/);
        if (m) {
            const key = m[1].trim();
            const value = m[2].trim();
            // 詰将棋の「攻め方」「玉方」も読む（詰将棋の問題集、brain #-632）
            if (key === '先手の持駒' || key === '下手の持駒' || key === '攻め方の持駒') bodHands.b = value;
            else if (key === '後手の持駒' || key === '上手の持駒' || key === '玉方の持駒') bodHands.w = value;
            else header[key] = value;
            continue;
        }
        if (/^(後手番|上手番)/.test(line.trim())) whiteToMove = true;
    }
    if (bod.length >= 9) {
        start = parseBod(bod.slice(0, 9), bodHands, whiteToMove);
    } else if (header['手合割']) {
        const h = header['手合割'].replace(/\s/g, '');
        start = HANDICAP[h];
        if (!start) { warnings.push(`手合割「${h}」は読めないため平手にしました`); start = 'startpos'; }
    } else start = 'startpos';

    const note = T.newNote('', start);
    const startPos = S.parseSfen(start);
    const posOf = new Map([[note.root, startPos]]);
    // routes：各手順の [手数 → ノードid]。0手目は根。変化はここから探して枝分かれさせる
    const routes = [[note.root]];
    let route = routes[0];
    let lastNode = note.root;
    let stopped = false;   // この手順は終わった（投了など・読めない手）
    const preComments = [];

    // 根のコメント（最初の指し手より前の「*」行）
    for (let k = 0; k < i; k++) if (lines[k].startsWith('*')) preComments.push(lines[k].slice(1));
    if (preComments.length) { note.nodes[note.root].comment = preComments.join('\n'); }

    for (; i < lines.length; i++) {
        const line = lines[i];
        if (!line.trim() || line.startsWith('#') || line.startsWith('&')) continue;
        const branch = line.match(/^変化：\s*(\d+)\s*手/);
        if (branch) {
            const n = Number(branch[1]);
            const base = [...routes].reverse().find((r) => r[n] !== undefined && r[n - 1] !== undefined);
            if (!base) { warnings.push(`変化：${n}手 のつなぎ先が見つかりません`); stopped = true; continue; }
            route = base.slice(0, n);
            routes.push(route);
            lastNode = route[n - 1];
            stopped = false;
            continue;
        }
        if (line.startsWith('*')) {
            if (stopped) continue;
            const node = note.nodes[lastNode];
            const c = line.slice(1);
            node.comment = node.comment ? `${node.comment}\n${c}` : c;
            continue;
        }
        const mm = line.match(/^\s*(\d+)\s+(\S+(?:\s\S+)?)/);
        if (!mm) continue;
        if (stopped) continue;
        const ply = Number(mm[1]);
        let moveText = mm[2].replace(/\s*\(\s*\d+:\d+.*$/, '');
        if (/^(投了|中断|千日手|詰み|持将棋|切れ負け|反則|入玉|不戦|封じ手|不詰|まで)/.test(moveText)) { stopped = true; continue; }
        if (route.length !== ply) {
            warnings.push(`${ply}手目の手数が合いません`);
            stopped = true;
            continue;
        }
        const pos = posOf.get(lastNode);
        const prevUsi = lastNode === note.root ? null : note.nodes[lastNode].move;
        const usi = kifMoveToUsi(pos, moveText, prevUsi);
        if (!usi) { warnings.push(`${ply}手目「${moveText.trim()}」が読めないため、その手順はそこまでにしました`); stopped = true; continue; }
        const { id } = T.addMove(note, lastNode, usi);
        posOf.set(id, S.playUsi(pos, usi));
        route.push(id);
        lastNode = id;
    }

    const title = header['表題'] || header['棋戦'] || header['戦型']
        || (header['先手'] && header['後手'] ? `${header['先手']} 対 ${header['後手']}` : null);
    return { note, title, warnings };
}

function parseBod(rows, hands, whiteToMove) {
    const board = rows.map((row) => {
        const body = row.replace(/^\|/, '').replace(/\|.*$/, '');
        const cells = [];
        for (let k = 0; k + 1 < body.length + 1 && cells.length < 9; k += 2) {
            const side = body[k];
            const ch = body[k + 1];
            if (!ch || ch === '・') { cells.push(null); continue; }
            const key = PIECE_FROM_KIF[ch];
            if (!key) throw new Error(`局面図の駒「${ch}」が読めません`);
            const base = key.replace('+', '');
            const letter = side === 'v' ? base.toLowerCase() : base;
            cells.push(key.startsWith('+') ? '+' + letter : letter);
        }
        return cells;
    });
    const pos = { board, hands: { b: parseHand(hands.b), w: parseHand(hands.w) }, turn: whiteToMove ? S.WHITE : S.BLACK, ply: 1 };
    // 詰将棋の「持駒：残り全部」（盤と相手の持駒に無い駒を全部。玉は持駒にしない。brain #-632）
    for (const [side, other] of [['b', 'w'], ['w', 'b']]) {
        if (!/残り/.test(hands[side] || '')) continue;
        pos.hands[side] = restPieces(board, pos.hands[other]);
    }
    return S.toSfen(pos);
}

const PIECE_TOTAL = { R: 2, B: 2, G: 4, S: 4, N: 4, L: 4, P: 18 };
function restPieces(board, otherHand) {
    const rest = { ...PIECE_TOTAL };
    for (const k of Object.keys(rest)) rest[k] -= otherHand[k] || 0;
    for (const row of board) for (const c of row) {
        if (!c) continue;
        const base = c.replace('+', '').toUpperCase();
        if (base in rest) rest[base]--;
    }
    for (const k of Object.keys(rest)) if (rest[k] < 0) throw new Error(`駒の数が多すぎます（${PIECE_TO_KIF[k]}）`);
    return rest;
}

function parseHand(text) {
    const hand = { R: 0, B: 0, G: 0, S: 0, N: 0, L: 0, P: 0 };
    if (!text || text.startsWith('なし')) return hand;
    for (const part of text.split(/[\s　]+/)) {
        if (!part) continue;
        const key = PIECE_FROM_KIF[part[0]];
        if (!key || key.startsWith('+')) continue;
        hand[key] += kanjiNumber(part.slice(1));
    }
    return hand;
}

// KIFの1手（例「７六歩(77)」「同　歩(23)」「５五角打」「２二角成(88)」）をUSIに。読めなければnull
export function kifMoveToUsi(pos, text, prevUsi) {
    const t = text.trim();
    const m = t.match(/^(?:([１-９1-9])([一二三四五六七八九])|同[\s　]*)(成香|成桂|成銀|[歩香桂銀金角飛玉王と杏圭全馬龍竜])(不成|成|打)?(?:\((\d)(\d)\))?/);
    if (!m) return null;
    let to;
    if (m[1]) to = { file: Number(toHalf(m[1])), rank: KANJI.indexOf(m[2]) };
    else {
        if (!prevUsi) return null;
        to = S.parseUsi(prevUsi).to;
    }
    const pieceKey = PIECE_FROM_KIF[m[3]];
    const suffix = m[4] || '';
    const promote = suffix === '成';
    const legal = S.legalMoves(pos).filter((mv) => mv.to.file === to.file && mv.to.rank === to.rank && mv.promote === promote);
    let candidates;
    if (m[5]) {
        const from = { file: Number(m[5]), rank: Number(m[6]) };
        candidates = legal.filter((mv) => !mv.drop && mv.from.file === from.file && mv.from.rank === from.rank);
    } else if (suffix === '打') {
        candidates = legal.filter((mv) => mv.drop === pieceKey);
    } else {
        // 元の位置が書かれていないとき：駒の種類で探す（打つ手は、動かせる駒が無いときだけ）
        candidates = legal.filter((mv) => !mv.drop && pieceKeyAt(pos, mv.from) === pieceKey);
        if (!candidates.length && !pieceKey.startsWith('+')) candidates = legal.filter((mv) => mv.drop === pieceKey);
    }
    if (candidates.length < 1) return null;
    return S.toUsi(candidates[0]);
}

function pieceKeyAt(pos, sq) {
    const p = S.pieceAt(pos, sq.file, sq.rank);
    return p ? (S.isPromoted(p) ? '+' : '') + S.baseOf(p) : null;
}

// ===== 書き =====
// (2) インプット：ノート  (4) アウトプット：KIFの文字列（Kifu for Windowsの形。変化は深いものから）
export function toKif(note) {
    const out = [];
    out.push('# ---- 将棋検討（shogi）で書き出した棋譜 ----');
    out.push(`表題：${note.name}`);
    if (note.start === 'startpos') out.push('手合割：平手');
    else {
        const handicap = Object.entries(HANDICAP).find(([, sfen]) => sfen === note.start);
        if (handicap) out.push(`手合割：${handicap[0]}`);
        else out.push(...toBod(S.parseSfen(note.start)));
    }
    out.push('手数----指手---------消費時間--');
    const rootComment = note.nodes[note.root].comment;
    if (rootComment) rootComment.split('\n').forEach((c) => out.push('*' + c));

    const startPos = S.parseSfen(note.start);
    const writeLine = (firstId, parentId, parentPos, startPly) => {
        // firstId から本筋をたどって書き、そのあと、この手順の中の変化を深いものから書く
        const ids = [firstId, ...T.mainLineFrom(note, firstId)];
        const branches = [];  // { ply, parentId, parentPos, alts }
        let pos = parentPos;
        let prev = parentId === note.root ? null : note.nodes[parentId].move;
        let parent = parentId;
        ids.forEach((id, k) => {
            const ply = startPly + k;
            const node = note.nodes[id];
            const siblings = note.nodes[parent].children;
            const hasAlt = k === 0 ? false : siblings.length > 1;
            if (k > 0 && siblings.length > 1) branches.push({ ply, parentId: parent, parentPos: pos, alts: siblings.slice(1) });
            out.push(`${String(ply).padStart(4)} ${kifMoveText(pos, node.move, prev)}   ( 0:00/00:00:00)${hasAlt ? '+' : ''}`);
            if (node.comment) node.comment.split('\n').forEach((c) => out.push('*' + c));
            pos = S.playUsi(pos, node.move);
            prev = node.move;
            parent = id;
        });
        for (const b of branches.reverse()) {
            for (const alt of b.alts) {
                out.push('');
                out.push(`変化：${b.ply}手`);
                writeLine(alt, b.parentId, b.parentPos, b.ply);
            }
        }
    };
    const rootChildren = note.nodes[note.root].children;
    if (rootChildren.length) {
        writeLine(rootChildren[0], note.root, startPos, 1);
        for (const alt of rootChildren.slice(1)) {
            out.push('');
            out.push('変化：1手');
            writeLine(alt, note.root, startPos, 1);
        }
    }
    return out.join('\n') + '\n';
}

function kifMoveText(pos, usi, prevUsi) {
    const m = S.parseUsi(usi);
    const prevTo = prevUsi ? S.parseUsi(prevUsi).to : null;
    const dest = prevTo && prevTo.file === m.to.file && prevTo.rank === m.to.rank ? '同　' : ZEN[m.to.file] + KANJI[m.to.rank];
    if (m.drop) return `${dest}${PIECE_TO_KIF[m.drop]}打`;
    const key = pieceKeyAt(pos, m.from);
    const label = S.moveLabel(pos, usi, prevUsi);  // 成・不成の判定は表記に任せる
    const suffix = label.endsWith('不成') ? '不成' : m.promote ? '成' : '';
    return `${dest}${PIECE_TO_KIF[key]}${suffix}(${m.from.file}${m.from.rank})`;
}

function toBod(pos) {
    const handText = (side) => {
        const parts = [];
        for (const k of S.HAND_ORDER) {
            const n = pos.hands[side][k];
            if (!n) continue;
            parts.push(PIECE_TO_KIF[k] + (n > 1 ? numberKanji(n) : ''));
        }
        return parts.length ? parts.join('　') + '　' : 'なし';
    };
    const lines = [`後手の持駒：${handText(S.WHITE)}`, '  ９ ８ ７ ６ ５ ４ ３ ２ １', '+---------------------------+'];
    for (let r = 1; r <= 9; r++) {
        let row = '|';
        for (let f = 9; f >= 1; f--) {
            const p = S.pieceAt(pos, f, r);
            if (!p) { row += ' ・'; continue; }
            const key = (S.isPromoted(p) ? '+' : '') + S.baseOf(p);
            row += (S.ownerOf(p) === S.WHITE ? 'v' : ' ') + BOD_PIECE[key];
        }
        lines.push(`${row}|${KANJI[r]}`);
    }
    lines.push('+---------------------------+');
    lines.push(`先手の持駒：${handText(S.BLACK)}`);
    if (pos.turn === S.WHITE) lines.push('後手番');
    return lines;
}

function numberKanji(n) {
    if (n < 10) return KANJI[n];
    return '十' + (n % 10 ? KANJI[n % 10] : '');
}
