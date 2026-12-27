// shogi（将棋検討）の画面。2026-12-01、brain #-229。資料：shogi/CLAUDE.md の機能の索引
// キャッシュバスティング：JS・CSSを直したら、下のimportの「?v=N」と index.html の <link>・<script> を同じ新しい値にそろえる
// 現在のバージョン: 5
import * as S from './modules/shogi.js?v=6';
import * as T from './modules/tree.js?v=6';
import { parseKif, toKif } from './modules/kif.js?v=6';
import { createEngine } from './modules/engine.js?v=6';
import { fetchFile, saveFile, deleteFile } from './modules/github.js?v=6';
import * as store from './modules/storage.js?v=6';
import * as C from './modules/crypto.js?v=6';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=6';
import * as P from './modules/problem.js?v=6';
import * as W from './modules/wars.js?v=6';

const VERSION = new URL(import.meta.url).searchParams.get('v');
const OWNER = 'palmelo2nd';
const REPO = 'app_data';
const DIR = 'shogi';
const INDEX_PATH = `${DIR}/index.json`;
// ノートは暗号化して置く（本の原文を平文でGitHubに残さないため。2026-12-02、brain #-261）。一覧は名前と日時だけなので平文
const notePath = (id) => `${DIR}/notes/${id}.enc`;
const KEYCHECK_PATH = `${DIR}/keycheck.json`;
// [SG-PROB] 問題集（本1冊＝1ファイル、暗号化）・一覧・記録（記録は本のidと番号だけなので平文）。brain #-632
const PBOOKS_PATH = `${DIR}/problems/index.json`;
const pbookPath = (id) => `${DIR}/problems/${id}.enc`;
const RECORDS_PATH = `${DIR}/problems/records.json`;
// [SG-WARS] 将棋ウォーズの昇段の記録（life.mdの表の写し。読むだけ）。brain #-633
const WARS_PATH = `${DIR}/wars.json`;
// エンジンのファイルには ?v= を付けない（付けると版を上げるたびに端末から消える）。エンジンを入れ替えるときはファイル名を変える
const ENGINE_SRC = './engine/yaneuraou.k-p.js';
const ENGINE_FILES = [ENGINE_SRC, './engine/yaneuraou.k-p.wasm', './engine/yaneuraou.k-p.worker.js'];

const $ = (id) => document.getElementById(id);

// ===== 状態 =====
const state = {
    index: store.loadIndex(),   // { list, sha, dirty }
    note: null,                 // 開いているノート
    noteSha: null,
    path: [],                   // 根から今の局面までのノードid
    positions: [],              // path と同じ長さの局面
    flipped: false,
    sel: null,                  // 選んだ駒 { file, rank } か { drop: 'P' }
    pendingMoves: null,         // 成り・不成を選ぶ途中の手
    busy: false,
    wantId: null,               // 最後に選んだノート（取り込み中に別のノートを選んだときの見分け）
    mode: 'note',               // 'note'＝研究ノート／'prob'＝問題集（[SG-PROB]）／'wars'＝昇段の記録（[SG-WARS]）
    wars: store.loadWars(),     // { rows, time }
    pbooks: store.loadPbooks(), // 問題集の一覧 { list, sha }
    records: store.loadRecords(), // { data, sha, dirty }
    book: null,                 // 開いている問題集
    prob: null,                 // 解いている問題 { no, phase: 'solve'|'answer', recorded, message }
};
const engineState = { engine: null, loading: false, running: false };

function now() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ===== ノートの開閉・端末への保存 =====
function currentNode() { return state.note.nodes[state.path[state.path.length - 1]]; }
function currentPos() { return state.positions[state.positions.length - 1]; }

function openNote(note, sha, nodeId = null) {
    state.note = note;
    state.noteSha = sha;
    state.wantId = note.id;
    const target = nodeId && note.nodes[nodeId] ? nodeId : note.root;
    setPath(T.pathTo(note, target));
}

// 道（ノードidの列）から局面を作り直す。途中で指せない手があれば、そこで止める
function setPath(path) {
    const positions = [S.parseSfen(state.note.start)];
    const ok = [path[0]];
    for (let i = 1; i < path.length; i++) {
        const next = S.playUsi(positions[i - 1], state.note.nodes[path[i]].move);
        if (!next) break;
        positions.push(next);
        ok.push(path[i]);
    }
    state.path = ok;
    state.positions = positions;
    state.sel = null;
    saveViewState();
    render();
    if (engineState.running) analyzeCurrent();
}

// 別の版のノート（ノードidが変わりうる）に入れ替え、今見ている局面と同じ手順の所を開く
function reopenAtSameMoves(note, sha) {
    const moves = state.path.slice(1).map((id) => state.note.nodes[id].move);
    let at = note.root;
    for (const m of moves) {
        const c = T.childByMove(note, at, m);
        if (!c) break;
        at = c;
    }
    openNote(note, sha, at);
}

function saveViewState() {
    if (!state.note || state.mode === 'prob') return;
    store.saveView({ noteId: state.note.id, nodeId: state.path[state.path.length - 1], flipped: state.flipped });
}

// ノートを変えたら端末に残し、一覧の更新日時も変える
function touchNote() {
    if (state.mode === 'prob') return;  // 問題は直さない
    state.note.updated = now();
    const ok = store.saveNote(state.note.id, { note: state.note, sha: state.noteSha, dirty: true });
    const entry = state.index.list.find((e) => e.id === state.note.id);
    if (entry) { entry.updated = state.note.updated; entry.name = state.note.name; }
    else state.index.list.push({ id: state.note.id, name: state.note.name, updated: state.note.updated });
    state.index.dirty = true;
    store.saveIndex(state.index);
    if (!ok) setStatus('端末に保存できませんでした（容量不足の可能性）。保存ボタンでGitHubへ送ってください', true);
    else updateStatus();
    requestPersistentStorage();
}

function unsentCount() {
    let n = store.loadDeleted().length + (state.records.dirty ? 1 : 0);
    for (const e of state.index.list) { const c = store.loadNote(e.id); if (c?.dirty) n++; }
    return n;
}

// ===== 描画 =====
const KANJI_NUM = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const BOARD_CHAR = { P: '歩', L: '香', N: '桂', S: '銀', G: '金', B: '角', R: '飛', K: '玉',
    '+P': 'と', '+L': '杏', '+N': '圭', '+S': '全', '+B': '馬', '+R': '龍' };
const HAND_CHAR = { R: '飛', B: '角', G: '金', S: '銀', N: '桂', L: '香', P: '歩' };

function render() {
    renderNoteSelect();
    renderMode();
    if (!state.note) return;
    renderBoard();
    renderMoveInfo();
    renderCandidates();
    renderExplain();
    renderProbHead();
    const memo = $('memo');
    if (document.activeElement !== memo) memo.value = currentNode().comment || '';
}

// [SG-NOTE] 解説：【図】はたどってきた手順で一番近いものを出し続け、【注】と目印のない文はその手だけ出す（brain #-233）
function renderExplain() {
    const solving = state.mode === 'prob' && state.prob?.phase === 'solve';
    // 問題を解いている間は、問題図（根）のメモだけ出す（先の手の解説は答えになるため）
    const { figure, back, notes } = T.explanationAt(state.note, solving ? state.path.slice(0, 1) : state.path);
    const notesEl = $('explain-notes');
    notesEl.innerHTML = '';
    for (const n of notes) {
        const d = document.createElement('div');
        d.className = 'one';
        d.textContent = n;
        notesEl.appendChild(d);
    }
    const figEl = $('explain-figure');
    figEl.innerHTML = '';
    if (!figure) {
        if (!notes.length) figEl.innerHTML = `<div class="explain-empty">${solving ? '解いたあと（または「解答を見る」）で解説が出ます' : 'この局面の解説はありません'}</div>`;
        return;
    }
    const [head, ...rest] = figure.split('\n');
    const h = document.createElement('div');
    h.className = 'fig-head';
    h.textContent = head;
    figEl.appendChild(h);
    if (back) {
        const f = document.createElement('div');
        f.className = 'fig-from';
        f.textContent = `（${back}手前の図の解説）`;
        figEl.appendChild(f);
    }
    if (rest.length) figEl.appendChild(document.createTextNode(rest.join('\n')));
}

function renderNoteSelect() {
    const sel = $('note-select');
    const list = [...state.index.list].sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    sel.innerHTML = '';
    if (!list.length) {
        const o = document.createElement('option');
        o.textContent = '（ノートがありません。「新規」で作ります）';
        o.value = '';
        sel.appendChild(o);
        return;
    }
    for (const e of list) {
        const o = document.createElement('option');
        o.value = e.id;
        o.textContent = e.name + (store.loadNote(e.id)?.dirty ? '（未送信）' : '');
        sel.appendChild(o);
    }
    sel.value = state.note ? state.note.id : (state.wantId || '');
}

function renderBoard() {
    const pos = currentPos();
    const board = $('board');
    board.innerHTML = '';
    const flipped = state.flipped;
    const lastMove = state.path.length > 1 ? S.parseUsi(currentNode().move) : null;
    const targets = selectionTargets();

    const files = flipped ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [9, 8, 7, 6, 5, 4, 3, 2, 1];
    const ranks = flipped ? [9, 8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8, 9];
    $('file-labels').innerHTML = files.map((f) => `<span>${f}</span>`).join('') + '<span></span>';
    $('rank-labels').innerHTML = ranks.map((r) => `<span>${KANJI_NUM[r]}</span>`).join('');

    for (const rank of ranks) {
        for (const file of files) {
            const cell = document.createElement('div');
            cell.className = 'cell';
            cell.dataset.file = file;
            cell.dataset.rank = rank;
            if (lastMove && lastMove.to.file === file && lastMove.to.rank === rank) cell.classList.add('last');
            if (state.sel && !state.sel.drop && state.sel.file === file && state.sel.rank === rank) cell.classList.add('selected');
            if (targets.has(`${file},${rank}`)) cell.classList.add('target');
            const p = S.pieceAt(pos, file, rank);
            if (p) {
                const span = document.createElement('span');
                span.className = 'piece';
                const key = S.isPromoted(p) ? '+' + S.baseOf(p) : S.baseOf(p);
                span.textContent = key === 'K' && S.ownerOf(p) === S.WHITE ? '王' : BOARD_CHAR[key];
                if (S.isPromoted(p)) span.classList.add('promoted');
                const isWhite = S.ownerOf(p) === S.WHITE;
                if (isWhite !== flipped) span.classList.add('rot');
                cell.appendChild(span);
            }
            cell.addEventListener('click', () => onCellClick(file, rank));
            board.appendChild(cell);
        }
    }
    // 持ち駒：下が手前の側
    const bottom = flipped ? S.WHITE : S.BLACK;
    const top = flipped ? S.BLACK : S.WHITE;
    renderHand($('hand-top'), top, true);
    renderHand($('hand-bottom'), bottom, false);
}

function renderHand(el, side, isTop) {
    const pos = currentPos();
    el.innerHTML = '';
    const label = document.createElement('span');
    label.className = 'hand-label';
    label.textContent = side === S.BLACK ? '☗先手' : '☖後手';
    el.appendChild(label);
    let any = false;
    for (const k of S.HAND_ORDER) {
        const n = pos.hands[side][k];
        if (!n) continue;
        any = true;
        const b = document.createElement('button');
        b.className = 'hand-piece' + (isTop ? ' rot' : '');
        if (state.sel?.drop === k && pos.turn === side) b.classList.add('selected');
        b.innerHTML = HAND_CHAR[k] + (n > 1 ? `<span class="count">${n}</span>` : '');
        b.addEventListener('click', () => onHandClick(side, k));
        el.appendChild(b);
    }
    if (!any) {
        const none = document.createElement('span');
        none.className = 'hand-label';
        none.textContent = 'なし';
        el.appendChild(none);
    }
}

function renderMoveInfo() {
    const ply = state.path.length - 1;
    const pos = currentPos();
    const turn = pos.turn === S.BLACK ? '先手番' : '後手番';
    if (!ply) { $('move-info').textContent = `開始局面（${turn}）`; return; }
    $('move-info').textContent = `${ply}手目 ${labelAt(state.path.length - 1)}（次は${turn}）`;
}

// path の i 番目のノードの手の表記
function labelAt(i) {
    const prev = i >= 2 ? state.note.nodes[state.path[i - 1]].move : null;
    return S.moveLabel(state.positions[i - 1], state.note.nodes[state.path[i]].move, prev);
}

function renderCandidates() {
    const el = $('candidates');
    el.innerHTML = '';
    const node = currentNode();
    const pos = currentPos();
    const prevMove = state.path.length > 1 ? node.move : null;
    const inProb = state.mode === 'prob';
    if (inProb && state.prob?.phase === 'solve') {
        el.innerHTML = '<div class="empty">解いている間は隠しています</div>';
        return;
    }
    if (!node.children.length) {
        if (inProb) { el.innerHTML = '<div class="empty">ここで終わりです</div>'; return; }
        el.innerHTML = '<div class="empty">この先の手はまだありません。盤で指すと足せます</div>';
        return;
    }
    node.children.forEach((cid, i) => {
        const child = state.note.nodes[cid];
        const row = document.createElement('div');
        row.className = 'candidate';
        const mark = document.createElement('span');
        mark.className = 'main-mark';
        mark.textContent = inProb && P.isWrong(state.note, cid) ? '誤り' : inProb && child.alt ? '別解' : i === 0 ? '本筋' : `変化${i}`;
        const btn = document.createElement('button');
        btn.className = 'btn-sub btn-small move-btn';
        btn.textContent = S.moveLabel(pos, child.move, prevMove) + (child.comment ? '　＊' : '');
        btn.addEventListener('click', () => setPath([...state.path, cid]));
        row.append(mark, btn);
        if (inProb) { el.appendChild(row); return; }  // 問題の手順は直さない
        if (i > 0) {
            const mainBtn = document.createElement('button');
            mainBtn.className = 'btn-link';
            mainBtn.textContent = '本筋にする';
            mainBtn.addEventListener('click', () => { T.makeMain(state.note, cid); touchNote(); render(); });
            row.appendChild(mainBtn);
        }
        const delBtn = document.createElement('button');
        delBtn.className = 'btn-link';
        delBtn.textContent = '削除';
        delBtn.addEventListener('click', () => {
            const count = countFrom(cid);
            if (!confirm(`${S.moveLabel(pos, child.move, prevMove)} とその先（${count}手）を消します。よろしいですか？`)) return;
            T.deleteFrom(state.note, cid);
            touchNote();
            render();
        });
        row.appendChild(delBtn);
        el.appendChild(row);
    });
}

function countFrom(nodeId) {
    let n = 0;
    const stack = [nodeId];
    while (stack.length) { const id = stack.pop(); n++; stack.push(...state.note.nodes[id].children); }
    return n;
}

function setStatus(text, warn = false) {
    const el = $('status-line');
    el.textContent = text;
    el.classList.toggle('warn', warn);
}
function updateStatus() {
    const n = unsentCount();
    setStatus(n ? `未送信 ${n}件（保存でGitHubへ送ります）` : '');
}
function updateNetwork() {
    const el = $('network-status');
    el.textContent = navigator.onLine ? 'オンライン' : 'オフライン';
    el.className = 'js-network-status ' + (navigator.onLine ? 'online' : 'offline');
}

// ===== 盤の操作 =====
function selectionTargets() {
    const set = new Set();
    if (!state.sel || !state.note) return set;
    for (const m of S.legalMoves(currentPos())) {
        if (state.sel.drop ? m.drop === state.sel.drop
            : (!m.drop && m.from.file === state.sel.file && m.from.rank === state.sel.rank)) set.add(`${m.to.file},${m.to.rank}`);
    }
    return set;
}

function onCellClick(file, rank) {
    if (!state.note) return;
    const pos = currentPos();
    const p = S.pieceAt(pos, file, rank);
    if (state.sel) {
        const moves = S.legalMoves(pos).filter((m) => m.to.file === file && m.to.rank === rank
            && (state.sel.drop ? m.drop === state.sel.drop
                : (!m.drop && m.from.file === state.sel.file && m.from.rank === state.sel.rank)));
        if (moves.length === 1) { playMove(moves[0]); return; }
        if (moves.length === 2) { askPromote(moves); return; }
    }
    // 自分の駒を選ぶ（もう一度押せば外す）
    if (p && S.ownerOf(p) === pos.turn && !(state.sel && state.sel.file === file && state.sel.rank === rank)) {
        state.sel = { file, rank };
    } else {
        state.sel = null;
    }
    renderBoard();
}

function onHandClick(side, kind) {
    if (!state.note) return;
    if (currentPos().turn !== side) return;
    state.sel = state.sel?.drop === kind ? null : { drop: kind };
    renderBoard();
}

function askPromote(moves) {
    state.pendingMoves = moves;
    $('promote-dialog').hidden = false;
}
function resolvePromote(promote) {
    $('promote-dialog').hidden = true;
    const moves = state.pendingMoves;
    state.pendingMoves = null;
    if (!moves) return;
    playMove(moves.find((m) => m.promote === promote));
}

function playMove(move) {
    const usi = S.toUsi(move);
    if (state.mode === 'prob') { onProbMove(usi); return; }
    const { id, added } = T.addMove(state.note, state.path[state.path.length - 1], usi);
    if (added) touchNote();
    setPath([...state.path, id]);
}

function goTo(index) { if (navLocked()) return; setPath(state.path.slice(0, Math.max(1, index + 1))); }
function navLocked() { return state.mode === 'prob' && state.prob?.phase === 'solve'; }
function goNext() {
    if (navLocked()) return;
    const node = currentNode();
    if (node.children.length) setPath([...state.path, node.children[0]]);
}
function goLast() {
    if (navLocked()) return;
    setPath([...state.path, ...T.mainLineFrom(state.note, state.path[state.path.length - 1])]);
}

// ===== ノートの作成・名前・削除 =====
function createNote(name, start = 'startpos') {
    const note = T.newNote(name, start, now());
    state.note = note;
    state.noteSha = null;
    touchNote();
    openNote(note, null);
    return note;
}

function onNewNote() {
    const name = prompt('戦法の名前（例：四間飛車）');
    if (!name || !name.trim()) return;
    createNote(name.trim());
}

function onRename() {
    if (!state.note) return;
    const name = prompt('新しい名前', state.note.name);
    if (!name || !name.trim()) return;
    state.note.name = name.trim();
    touchNote();
    render();
}

function onDelete() {
    if (!state.note) return;
    if (!confirm(`ノート「${state.note.name}」を消します（GitHubからも消えます）。よろしいですか？`)) return;
    const id = state.note.id;
    const cached = store.loadNote(id);
    if (cached?.sha || state.noteSha) {
        const deleted = store.loadDeleted();
        deleted.push({ id, sha: cached?.sha || state.noteSha });
        store.saveDeleted(deleted);
    }
    store.removeNote(id);
    state.index.list = state.index.list.filter((e) => e.id !== id);
    state.index.dirty = true;
    store.saveIndex(state.index);
    state.note = null;
    const first = state.index.list[0];
    if (first) selectNote(first.id);
    else { clearBoardArea(); render(); }
    updateStatus();
}

function clearBoardArea() {
    $('board').innerHTML = '';
    $('hand-top').innerHTML = '';
    $('hand-bottom').innerHTML = '';
    $('candidates').innerHTML = '<div class="empty">「新規」でノートを作るか、KIFを取り込んでください</div>';
    $('move-info').textContent = '';
    $('memo').value = '';
    $('explain-notes').innerHTML = '';
    $('explain-figure').innerHTML = '';
}

// 選んだノートを開く。端末に無いノートはGitHubから取ってから開く（それまでは前のノートを出さず「読み込み中」と出す。brain #-233）
// 取り終える前に別のノートを選んだら、後から選んだほうだけを開く（state.wantId）
async function selectNote(id, nodeId = null) {
    state.wantId = id;
    const name = state.index.list.find((e) => e.id === id)?.name || '';
    const cached = store.loadNote(id);
    if (cached) { openNote(cached.note, cached.sha, nodeId); setStatus(`「${name}」を開きました（${T.moveCount(cached.note)}手）`); }
    const token = getToken();
    if (cached?.dirty || !token || !navigator.onLine) {
        if (!cached) { showNoNote('このノートは端末にありません。電波のある所で読込を押してください'); setStatus('このノートは端末にありません。電波のある所で読込を押してください', true); }
        return;
    }
    if (!cached) { showNoNote(`「${name}」を読み込み中…`); setStatus(`「${name}」を読み込み中…`); }
    try {
        const remote = await fetchNote(token, id);
        if (state.wantId !== id || state.mode === 'prob') return;
        if (!remote) { if (!cached) setStatus('このノートはGitHubにありません', true); return; }
        const { note } = remote;
        store.saveNote(id, { note, sha: remote.sha, dirty: false });
        if (state.note?.id === id) reopenAtSameMoves(note, remote.sha);  // 他の端末の版ではノードidが違いうる
        else openNote(note, remote.sha, nodeId);
        if (!cached) setStatus(`「${note.name}」を開きました（${T.moveCount(note)}手）`);
    } catch (error) {
        if (!cached && state.wantId === id) {
            const message = `ノートを読み込めませんでした：${error.message}`;
            showNoNote(message);
            setStatus(message, true);
        }
    }
}

// 選んだノートがまだ開けないとき、前のノートを残さず盤を空ける
function showNoNote(message) {
    state.note = null;
    clearBoardArea();
    $('candidates').innerHTML = '<div class="empty"></div>';
    $('candidates').firstChild.textContent = message;
    $('note-select').value = state.wantId || '';
}

// ===== GitHubとのやり取り =====
function getToken() {
    const typed = $('token-input').value.trim();
    if (typed) { store.saveToken(typed); return typed; }
    return store.loadToken();
}

// 暗号化の鍵。端末に無ければ、入力欄のパスフレーズとkeycheck.jsonから作って覚える
let cryptoKey = null;
async function getKey(token) {
    if (cryptoKey) return cryptoKey;
    let b64 = store.loadKey();
    if (!b64) {
        const pass = $('pass-input').value;
        if (!pass) throw new Error('パスフレーズ（readingの本と同じもの）を入れてください');
        const kc = await fetchFile(token, OWNER, REPO, KEYCHECK_PATH);
        if (!kc) throw new Error('keycheck.jsonがGitHubにありません');
        b64 = await C.deriveKeyBase64(pass, JSON.parse(kc.content));
        store.saveKey(b64);
        $('pass-input').value = '';
        updateKeyInput();
    }
    cryptoKey = await C.importKey(b64);
    return cryptoKey;
}

function updateKeyInput() { $('pass-input').hidden = !!store.loadKey(); }

// (4) アウトプット: { note, sha }。GitHubに無ければ null
async function fetchNote(token, id) {
    const remote = await fetchFile(token, OWNER, REPO, notePath(id));
    if (!remote) return null;
    const text = await C.decryptToText(await getKey(token), remote.content, notePath(id));
    return { note: JSON.parse(text), sha: remote.sha };
}

async function saveNoteFile(token, note, sha, message) {
    const content = await C.encryptText(await getKey(token), JSON.stringify(note, null, 1), notePath(note.id));
    return saveFile(token, OWNER, REPO, notePath(note.id), content, sha, message);
}

// fn が文字列を返したら、それを状態の行に出す。返さなければ未送信の件数を出す
async function runBusy(fn) {
    if (state.busy) return;
    state.busy = true;
    let message = '';
    try { message = await fn(); } finally {
        state.busy = false;
        renderNoteSelect();
        if (message) setStatus(message, /できません|送れません/.test(message));
        else updateStatus();
    }
}

// 一覧（index.json）を読み、端末の一覧とまとめる。端末で消したもの・端末だけにあるものを反映する。
// keepIds：GitHubの一覧に無くても残すノート（今送ったばかりのもの）。dropIds：GitHubの一覧にあっても外すノート（今消したもの）
function mergeIndex(remoteList, keepIds = new Set(), dropIds = new Set()) {
    const deletedIds = new Set([...store.loadDeleted().map((d) => d.id), ...dropIds]);
    const local = new Map(state.index.list.map((e) => [e.id, e]));
    const merged = new Map();
    for (const e of remoteList) {
        if (deletedIds.has(e.id)) continue;
        const mine = local.get(e.id);
        const dirty = store.loadNote(e.id)?.dirty;
        merged.set(e.id, dirty && mine ? mine : e);
    }
    for (const [id, e] of local) {
        if (merged.has(id)) continue;
        if (store.loadNote(id)?.dirty || keepIds.has(id)) merged.set(id, e);  // 端末で作って、まだ一覧に載っていないノート
    }
    return [...merged.values()];
}

async function onLoad(silent = false) {
    const token = getToken();
    if (!token) { if (!silent) alert('トークンを入力してください'); return; }
    await runBusy(async () => {
        setStatus('読み込み中…');
        let remote;
        try {
            remote = await fetchFile(token, OWNER, REPO, INDEX_PATH);
        } catch (error) {
            return error.offline ? '圏外のため、端末の内容を出しています' : `読み込めませんでした：${error.message}`;
        }
        const remoteList = remote ? JSON.parse(remote.content).notes || [] : [];
        state.index.list = mergeIndex(remoteList);
        state.index.sha = remote ? remote.sha : null;
        store.saveIndex(state.index);
        try { await loadProblemData(token); } catch (error) { console.warn('問題集の一覧を読めませんでした', error); }
        try { await loadWarsData(token); } catch (error) { console.warn('昇段の記録を読めませんでした', error); }
        if (state.mode === 'wars') { renderMode(); return state.wars.rows.length ? '' : '昇段の記録がまだありません'; }
        if (state.mode === 'prob') {
            // 解いている問題は開き直さない（一覧と記録だけ新しくする）。問題集が新しくなっていれば取り直す
            const entry = state.book && state.pbooks.list.find((b) => b.id === state.book.id);
            if (!state.book || !entry || entry.updated !== state.book.updated) {
                const id = state.book?.id && entry ? state.book.id : state.pbooks.list[0]?.id;
                if (id) await selectBook(id, state.prob?.no);
            }
            render();
            return '';
        }
        const view = store.loadView();
        const id = (state.note?.id) || state.wantId || view.noteId;
        const target = state.index.list.find((e) => e.id === id) || state.index.list[0];
        if (target) {
            await selectNote(target.id, state.note?.id === target.id ? state.path[state.path.length - 1] : view.nodeId);
        } else { state.note = null; clearBoardArea(); }
        return '';
    });
}

async function onSave() {
    const token = getToken();
    if (!token) { alert('トークンを入力してください（端末には保存されています）'); return; }
    if (!navigator.onLine) { setStatus('圏外のため送れません。端末には保存されています。電波が戻ったら保存を押してください', true); return; }
    await runBusy(async () => {
        setStatus('保存中…');
        try {
            // 1. 消したノート
            const deleted = store.loadDeleted();
            const removed = new Set();
            for (const d of [...deleted]) {
                try {
                    await deleteFile(token, OWNER, REPO, notePath(d.id), d.sha, `shogi: ノートを削除（${d.id}）`);
                } catch (error) {
                    if (error.status !== 409 && error.status !== 422) throw error;
                    // 他の端末で先に変わっていた：今の版を取り直して消す（消すと決めたため）
                    const remote = await fetchFile(token, OWNER, REPO, notePath(d.id));
                    if (remote) await deleteFile(token, OWNER, REPO, notePath(d.id), remote.sha, `shogi: ノートを削除（${d.id}）`);
                }
                removed.add(d.id);
                deleted.splice(deleted.indexOf(d), 1);
                store.saveDeleted(deleted);
            }
            // 2. 変えたノート
            const sent = new Set();
            const mergedNames = [];
            for (const e of state.index.list) {
                const c = store.loadNote(e.id);
                if (!c?.dirty) continue;
                let sha = c.sha;
                try {
                    ({ newSha: sha } = await saveNoteFile(token, c.note, c.sha, `shogi: ノート「${c.note.name}」を更新`));
                } catch (error) {
                    if (error.status !== 409 && error.status !== 422) throw error;
                    // 他の端末で先に変わっていた：両方の手をまとめて送る
                    const remote = await fetchNote(token, e.id);
                    const merged = remote ? T.mergeNotes(remote.note, c.note) : c.note;
                    if (!merged) throw new Error(`ノート「${c.note.name}」は他の端末で開始局面が変わっていて、まとめられません`);
                    merged.updated = now();
                    c.note = merged;
                    ({ newSha: sha } = await saveNoteFile(token, merged, remote?.sha || null, `shogi: ノート「${merged.name}」を更新（他の端末の変更とまとめた）`));
                    mergedNames.push(merged.name);
                    if (state.note?.id === e.id) reopenAtSameMoves(merged, sha);
                }
                store.saveNote(e.id, { note: c.note, sha, dirty: false });
                sent.add(e.id);
                if (state.note?.id === e.id) state.noteSha = sha;
            }
            // 3. 一覧（GitHubの今の一覧とまとめてから送る）
            const remote = await fetchFile(token, OWNER, REPO, INDEX_PATH);
            state.index.list = mergeIndex(remote ? JSON.parse(remote.content).notes || [] : [], sent, removed);
            const content = JSON.stringify({ notes: state.index.list }, null, 1);
            if (!remote || remote.content !== content) {
                const { newSha } = await saveFile(token, OWNER, REPO, INDEX_PATH, content, remote?.sha || null, 'shogi: ノートの一覧を更新');
                state.index.sha = newSha;
            } else state.index.sha = remote.sha;
            state.index.dirty = false;
            store.saveIndex(state.index);
            // 4. 問題の記録（[SG-PROB]）
            await saveRecordsFile(token);
            return mergedNames.length ? `保存しました（${mergedNames.join('・')}は、他の端末の変更とまとめました）` : '保存しました';
        } catch (error) {
            return error.offline ? '圏外のため送れませんでした。端末には保存されています' : `保存できませんでした：${error.message}`;
        }
    });
}

// ===== 評価値 =====
function loadScript(src) {
    return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('エンジンを読み込めませんでした'));
        document.head.appendChild(s);
    });
}

function positionCommand() {
    const start = state.note.start === 'startpos' ? 'startpos' : `sfen ${state.note.start}`;
    const moves = state.path.slice(1).map((id) => state.note.nodes[id].move);
    return moves.length ? `${start} moves ${moves.join(' ')}` : start;
}

async function toggleAnalyze() {
    if (engineState.running) {
        engineState.running = false;
        $('analyze-btn').textContent = '解析';
        await engineState.engine?.stop();
        return;
    }
    if (!window.crossOriginIsolated) {
        $('eval-score').textContent = '—';
        $('eval-detail').textContent = 'この端末・ブラウザではエンジンを動かせません（ページを読み直すと動くことがあります）';
        return;
    }
    engineState.running = true;
    $('analyze-btn').textContent = '止める';
    if (!engineState.engine) {
        $('eval-score').textContent = '読み込み中…';
        try {
            if (!window.YaneuraOu_K_P) await loadScript(ENGINE_SRC);
            const threads = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
            engineState.engine = await createEngine(window.YaneuraOu_K_P, { threads, hashMb: 64 });
        } catch (error) {
            engineState.running = false;
            $('analyze-btn').textContent = '解析';
            $('eval-score').textContent = '—';
            $('eval-detail').textContent = `エンジンを起動できませんでした：${error.message || error}`;
            return;
        }
        if (!engineState.running) return;
    }
    analyzeCurrent();
}

function analyzeCurrent() {
    if (!engineState.engine || !state.note) return;
    const pos = currentPos();
    const sign = pos.turn === S.BLACK ? 1 : -1;  // エンジンの値は手番の側から。先手から見た値にそろえる
    $('eval-score').textContent = '解析中…';
    $('eval-detail').textContent = '';
    if (!S.legalMoves(pos).length) { $('eval-score').textContent = '詰み（指せる手がありません）'; return; }
    engineState.engine.analyze(positionCommand(), (info) => {
        if (info.scoreCp === null && info.mate === null) return;
        if (info.mate !== null) {
            const m = info.mate;
            const winning = (m.startsWith('-') ? -1 : 1) * sign > 0 ? '先手' : '後手';
            const n = m.replace(/[+-]/, '');
            $('eval-score').textContent = `${winning}の勝ち（${n ? n + '手で' : ''}詰み）`;
        } else {
            const v = info.scoreCp * sign;
            $('eval-score').textContent = `${v > 0 ? '+' : ''}${v}（${Math.abs(v) < 200 ? '互角' : v > 0 ? '先手有利' : '後手有利'}）`;
        }
        $('eval-detail').textContent = `深さ ${info.depth ?? '-'}　読み筋：${pvLabels(pos, info.pv).join(' ')}`;
    });
}

function pvLabels(pos, pv) {
    const labels = [];
    let p = pos;
    let prev = state.path.length > 1 ? currentNode().move : null;
    for (const usi of pv.slice(0, 10)) {
        const next = S.playUsi(p, usi);
        if (!next) break;
        labels.push(S.moveLabel(p, usi, prev));
        prev = usi; p = next;
    }
    return labels;
}

// ===== KIF =====
function kifMessage(text) { $('kif-message').textContent = text; }

function onKifNew() {
    const text = $('kif-input').value;
    if (!text.trim()) { kifMessage('KIFを貼り付けてください'); return; }
    try {
        const { note, title, warnings } = parseKif(text);
        const name = prompt('ノートの名前', title || '取り込んだ棋譜');
        if (!name || !name.trim()) return;
        note.name = name.trim();
        note.created = note.updated = now();
        state.note = note;
        state.noteSha = null;
        touchNote();
        openNote(note, null);
        kifMessage(`取り込みました（${T.moveCount(note)}手）` + (warnings.length ? `\n注意：${warnings.join('／')}` : ''));
        $('kif-input').value = '';
    } catch (error) {
        kifMessage(`取り込めませんでした：${error.message}`);
    }
}

function onKifGraft() {
    if (!state.note) { kifMessage('先にノートを開いてください'); return; }
    const text = $('kif-input').value;
    if (!text.trim()) { kifMessage('KIFを貼り付けてください'); return; }
    try {
        const { note: src, warnings } = parseKif(text);
        // KIFの開始局面が今の局面と同じときは今の局面から、平手の初手からのときは平手の開始局面からつなぐ
        const here = S.toSfen(currentPos()).split(' ').slice(0, 3).join(' ');
        const srcStart = S.toSfen(S.parseSfen(src.start)).split(' ').slice(0, 3).join(' ');
        let at = state.path[state.path.length - 1];
        if (srcStart !== here) {
            const rootStart = S.toSfen(S.parseSfen(state.note.start)).split(' ').slice(0, 3).join(' ');
            if (srcStart !== rootStart) { kifMessage('KIFの開始局面が、今の局面ともノートの開始局面とも違うため足せません'); return; }
            at = state.note.root;
        }
        const before = T.moveCount(state.note);
        T.graft(state.note, at, src);
        touchNote();
        render();
        kifMessage(`足しました（新しい手 ${T.moveCount(state.note) - before}手）` + (warnings.length ? `\n注意：${warnings.join('／')}` : ''));
        $('kif-input').value = '';
    } catch (error) {
        kifMessage(`取り込めませんでした：${error.message}`);
    }
}

async function onKifExport() {
    if (!state.note) { kifMessage('先にノートを開いてください'); return; }
    const kif = toKif(state.note);
    $('kif-input').value = kif;
    try {
        await navigator.clipboard.writeText(kif);
        kifMessage('書き出して、クリップボードに写しました');
    } catch {
        kifMessage('書き出しました（上の欄から写してください）');
    }
}

// ===== [SG-PROB] 問題集（brain #-632。資料：docs/problem.md） =====
function renderMode() {
    const prob = state.mode === 'prob';
    const wars = state.mode === 'wars';
    $('mode-note-btn').classList.toggle('active', state.mode === 'note');
    $('mode-prob-btn').classList.toggle('active', prob);
    $('mode-wars-btn').classList.toggle('active', wars);
    $('wars-panel').hidden = !wars;
    for (const id of ['board-panel', 'explain-panel', 'cand-panel', 'eval-panel']) $(id).hidden = wars;
    if (wars) {
        for (const id of ['note-bar', 'prob-bar', 'kif-panel']) $(id).hidden = true;
        renderWars();
        return;
    }
    $('note-bar').hidden = prob;
    $('prob-bar').hidden = !prob;
    $('prob-head').hidden = !prob || !state.prob;
    $('kif-panel').hidden = prob;
    $('memo-box').hidden = prob;
    if (prob) renderBookSelect();
}

function renderBookSelect() {
    const sel = $('book-select');
    const list = state.pbooks.list;
    sel.innerHTML = '';
    if (!list.length) {
        const o = document.createElement('option');
        o.value = '';
        o.textContent = '（問題集がありません。読込を押してください）';
        sel.appendChild(o);
    }
    for (const b of list) {
        const o = document.createElement('option');
        o.value = b.id;
        o.textContent = `${b.name}（${P.KIND_LABEL[b.kind] || ''}${b.count ? '・' + b.count + '問' : ''}）`;
        sel.appendChild(o);
    }
    sel.value = state.book?.id || '';
    renderProbList();
}

function bookRecords() { return (state.book && state.records.data[state.book.id]) || {}; }

function renderProbList() {
    const grid = $('prob-grid');
    grid.innerHTML = '';
    if (!state.book) { $('prob-summary').textContent = ''; return; }
    const recs = bookRecords();
    let ok = 0, ng = 0;
    for (const p of state.book.problems) {
        const r = recs[p.no];
        if (r?.r === 'ok') ok++; else if (r?.r === 'ng') ng++;
        const b = document.createElement('button');
        b.className = 'prob-cell' + (r ? ' ' + r.r : '') + (state.prob?.no === p.no ? ' current' : '');
        b.textContent = p.no;
        b.title = (p.title || `第${p.no}問`) + (r ? `（${r.r === 'ok' ? '正解' : '不正解'}・${r.n}回）` : '');
        b.addEventListener('click', () => openProblem(p.no));
        grid.appendChild(b);
    }
    const all = state.book.problems.length;
    $('prob-summary').textContent = `全${all}問　正解 ${ok}・不正解 ${ng}・まだ ${all - ok - ng}`;
}

function renderProbHead() {
    if (state.mode !== 'prob' || !state.prob) return;
    const p = problemByNo(state.prob.no);
    const len = P.lengthOf(p);
    const kind = state.book.kind === 'tsume' ? `${len}手詰` : '次の一手';
    const side = P.attackerOf(p) === S.BLACK ? '先手番' : '後手番';
    $('prob-title').textContent = `第${p.no}問${p.title ? '　' + p.title : ''}（${kind}・${side}）`;
    const r = $('prob-result');
    r.textContent = state.prob.message || (state.prob.phase === 'solve' ? '攻め方の手を盤で指してください' : '');
    r.className = 'prob-result' + (state.prob.tone ? ' ' + state.prob.tone : '');
    $('prob-answer-btn').hidden = state.prob.phase !== 'solve';
}

function problemByNo(no) { return state.book.problems.find((p) => p.no === no); }

function setMode(mode) {
    if (state.mode === mode) return;
    state.mode = mode;
    store.savePview({ ...store.loadPview(), mode });
    if (mode === 'wars') {
        state.prob = null;
        if (engineState.running) toggleAnalyze();
        renderMode();
        setStatus(state.wars.rows.length ? '' : '記録がありません。読込を押してください');
        return;
    }
    if (mode === 'note') {
        state.prob = null;
        const view = store.loadView();
        state.flipped = !!view.flipped;
        const id = view.noteId && state.index.list.find((e) => e.id === view.noteId) ? view.noteId : state.index.list[0]?.id;
        state.note = null;
        if (id) selectNote(id, view.nodeId); else { clearBoardArea(); render(); }
        return;
    }
    state.note = null;
    clearBoardArea();
    const pv = store.loadPview();
    const id = pv.bookId && state.pbooks.list.some((b) => b.id === pv.bookId) ? pv.bookId : state.pbooks.list[0]?.id;
    if (id) selectBook(id, pv.bookId === id ? pv.no : null);
    else { render(); setStatus('問題集がありません。読込を押してください'); }
}

// 問題集を開く。端末の版が一覧の更新日時と同じならそれを、違えばGitHubから取る
async function selectBook(id, no = null) {
    const entry = state.pbooks.list.find((b) => b.id === id);
    let cached = store.loadPbook(id);
    if (!cached || (entry && cached.book.updated !== entry.updated)) {
        const token = getToken();
        if (token && navigator.onLine) {
            setStatus(`「${entry?.name || id}」を読み込み中…`);
            try {
                const remote = await fetchFile(token, OWNER, REPO, pbookPath(id));
                if (remote) {
                    const book = JSON.parse(await C.decryptToText(await getKey(token), remote.content, pbookPath(id)));
                    cached = { book, sha: remote.sha };
                    if (!store.savePbook(id, cached)) setStatus('端末に残せませんでした（容量不足の可能性）。電波のある所で解いてください', true);
                    else setStatus('');
                }
            } catch (error) {
                setStatus(`問題集を読み込めませんでした：${error.message}`, true);
            }
        }
    }
    if (state.mode !== 'prob') return;
    if (!cached) { state.book = null; render(); setStatus('この問題集は端末にありません。電波のある所で読込を押してください', true); return; }
    state.book = cached.book;
    const recs = bookRecords();
    const first = state.book.problems.find((p) => !recs[p.no]) || state.book.problems[0];
    openProblem(no && problemByNo(no) ? no : first?.no);
}

function openProblem(no) {
    if (!state.book || no == null) { render(); return; }
    const p = problemByNo(no);
    state.prob = { no, phase: 'solve', recorded: false, message: '', tone: '' };
    store.savePview({ mode: 'prob', bookId: state.book.id, no });
    state.flipped = P.attackerOf(p) === S.WHITE;  // 攻め方を手前に
    // 木は写しを使う（別解の手を足しても本の中身を変えないため）
    const note = { id: `p:${state.book.id}:${no}`, name: state.book.name, start: p.start, root: p.root, next: p.next, nodes: structuredClone(p.nodes) };
    openNote(note, null);
    renderProbList();
}

function record(ok) {
    if (state.prob.recorded) return;
    state.prob.recorded = true;
    P.addRecord(state.records.data, state.book.id, state.prob.no, ok, now());
    state.records.dirty = true;
    store.saveRecords(state.records);
    renderProbList();
    updateStatus();
}

function finish(message, tone) {
    state.prob.phase = 'answer';
    state.prob.message = message;
    state.prob.tone = tone;
    render();
}

// 攻め方が指した手を判定し、合っていれば玉方が応じる
function onProbMove(usi) {
    const pr = state.prob;
    if (!pr) return;
    const at = state.path[state.path.length - 1];
    if (pr.phase !== 'solve') {
        // 解答を見ている間は、木にある手だけ進める
        const c = T.childByMove(state.note, at, usi);
        if (c) setPath([...state.path, c]);
        else { state.sel = null; renderBoard(); }
        return;
    }
    if (pr.busy || currentPos().turn !== P.attackerOf(state.note)) return;
    const label = S.moveLabel(currentPos(), usi, state.path.length > 1 ? currentNode().move : null);
    const res = P.attempt(state.note, at, usi, state.book.kind);
    if (res.result === 'miss' && state.book.kind === 'tsume') { onAltMove(at, usi, label); return; }
    if (res.result === 'miss' || res.result === 'wrong') {
        record(false);
        const why = res.result === 'wrong' ? state.note.nodes[res.id].comment.replace(/^【誤】/, '') : '本の手順にない手です';
        pr.message = `${label}は不正解です。${why}`;
        pr.tone = 'ng';
        state.sel = null;
        render();
        return;
    }
    if (res.result === 'solved') { solved([...state.path, res.id, ...(res.reply ? [res.reply] : [])], ''); return; }
    // 合っている：攻め方の手を見せてから、玉方が応じる
    pr.message = `${label}、正しい手です`;
    pr.tone = '';
    setPath([...state.path, res.id]);
    setTimeout(() => {
        if (state.prob !== pr || pr.phase !== 'solve') return;
        pr.message = `${label}、正しい手です。続けてください`;
        setPath([...state.path, res.reply]);
    }, 450);
}

function solved(path, note) {
    const pr = state.prob;
    const ok = !pr.recorded;
    record(true);
    pr.phase = 'answer';
    pr.message = (ok ? '正解です。' : '正解です（一度間違えたので、記録は不正解のまま）。') + note + '下の解説を確かめてください';
    pr.tone = 'ok';
    setPath(path);
}

// 詰将棋で本の手順に無い攻め方の手：詰みを探して別解か確かめる（2026-12-27、報告書の返信#1）。
// 別解なら、その手と玉方のいちばん長く逃れる応手を木に足して続ける（足した手は本には残らない）
async function onAltMove(at, usi, label) {
    const pr = state.prob;
    const pos = currentPos();
    const budget = P.lengthOf(state.note) - (state.path.length - 1);
    pr.busy = true;
    pr.message = `${label}は本の手順にない手です。詰むか確かめています…`;
    pr.tone = '';
    state.sel = null;
    render();
    const r = await mateCall('check', pos, usi, budget);
    pr.busy = false;
    if (state.prob !== pr || pr.phase !== 'solve') return;
    if (!r.ok) {
        record(false);
        pr.message = `${label}は不正解です。${r.reason}`;
        pr.tone = 'ng';
        render();
        return;
    }
    const { id } = T.addMove(state.note, at, usi);
    state.note.nodes[id].alt = true;
    if (r.mate) { solved([...state.path, id], '本とは違う詰め方（別解）です。'); return; }
    pr.message = `${label}、別解です（本の手順とは違いますが詰みます）`;
    setPath([...state.path, id]);
    pr.busy = true;
    const reply = await mateCall('defend', S.playUsi(pos, usi), null, budget - 1);
    pr.busy = false;
    if (state.prob !== pr || pr.phase !== 'solve' || !reply) return;
    const { id: rid } = T.addMove(state.note, id, reply);
    state.note.nodes[rid].alt = true;
    pr.message = `${label}、別解です。続けてください`;
    setPath([...state.path, rid]);
}

// 詰みの探索は重いので、別の働き手（js/mate_worker.js）で行う。作れないときはこの画面で行う（時間の上限は短い）
let mateWorker = null;
let mateSeq = 0;
const mateWaiters = new Map();  // id → { resolve, args }
function mateLocal({ type, pos, usi, budget }) {
    return type === 'check' ? P.checkAltMove(pos, usi, budget) : P.longestDefense(pos, budget);
}
function mateFallback() {
    mateWorker = false;
    for (const [id, w] of mateWaiters) { mateWaiters.delete(id); w.resolve(mateLocal(w.args)); }
}
function mateCall(type, pos, usi, budget) {
    const args = { type, pos, usi, budget };
    if (mateWorker === null) {
        try {
            mateWorker = new Worker(new URL('./mate_worker.js?v=6', import.meta.url), { type: 'module' });
            mateWorker.onmessage = (event) => {
                const w = mateWaiters.get(event.data.id);
                mateWaiters.delete(event.data.id);
                w?.resolve(event.data.result);
            };
            mateWorker.onerror = (event) => { console.warn('詰みの探索の働き手を使えません', event.message); event.preventDefault?.(); mateFallback(); };
        } catch (error) {
            console.warn('詰みの探索の働き手を作れません', error);
            mateWorker = false;
        }
    }
    if (!mateWorker) return new Promise((resolve) => setTimeout(() => resolve(mateLocal(args)), 30));
    return new Promise((resolve) => {
        const id = ++mateSeq;
        mateWaiters.set(id, { resolve, args });
        mateWorker.postMessage({ id, type, sfen: S.toSfen(pos), usi, budget });
    });
}

function onShowAnswer() {
    if (!state.prob) return;
    record(false);
    state.prob.phase = 'answer';
    state.prob.message = '解答です。「次の手」で本筋と変化をたどれます';
    state.prob.tone = '';
    setPath([state.note.root]);
}

function onNextProblem() {
    if (!state.book || !state.prob) return;
    const list = state.book.problems;
    const i = list.findIndex((p) => p.no === state.prob.no);
    if (i + 1 >= list.length) { setStatus('この問題集の最後の問題です'); return; }
    openProblem(list[i + 1].no);
}

// 読込：問題集の一覧と記録を取る（一覧が変わっていれば、開いている問題集も取り直す）
async function loadProblemData(token) {
    const remote = await fetchFile(token, OWNER, REPO, PBOOKS_PATH);
    state.pbooks = { list: remote ? JSON.parse(remote.content).books || [] : [], sha: remote?.sha || null };
    store.savePbooks(state.pbooks);
    const rec = await fetchFile(token, OWNER, REPO, RECORDS_PATH);
    if (rec) {
        const remoteData = JSON.parse(rec.content);
        state.records.data = state.records.dirty ? P.mergeRecords(remoteData, state.records.data) : remoteData;
        state.records.sha = rec.sha;
        store.saveRecords(state.records);
    }
}

// 保存：記録をGitHubの記録とまとめて送る
async function saveRecordsFile(token) {
    if (!state.records.dirty) return;
    for (let k = 0; k < 2; k++) {
        const remote = await fetchFile(token, OWNER, REPO, RECORDS_PATH);
        const merged = P.mergeRecords(remote ? JSON.parse(remote.content) : {}, state.records.data);
        try {
            const { newSha } = await saveFile(token, OWNER, REPO, RECORDS_PATH, JSON.stringify(merged, null, 1), remote?.sha || null, 'shogi: 問題の記録を更新');
            state.records = { data: merged, sha: newSha, dirty: false };
            store.saveRecords(state.records);
            return;
        } catch (error) {
            if (k || (error.status !== 409 && error.status !== 422)) throw error;
        }
    }
}

// ===== [SG-WARS] 将棋ウォーズの昇段までの進捗（brain #-633。資料：docs/wars.md） =====
async function loadWarsData(token) {
    const remote = await fetchFile(token, OWNER, REPO, WARS_PATH);
    if (!remote) return;
    state.wars.rows = JSON.parse(remote.content).rows || [];
    store.saveWars(state.wars);
}

const WARS_SIZE = { w: 360, h: 200, left: 34, right: 8, top: 14, bottom: 24 };  // スマホの幅（約330px）でほぼ等倍になる大きさ
let warsPoints = [];

function warsRows() {
    const times = W.timesOf(state.wars.rows);
    const time = times.includes(state.wars.time) ? state.wars.time : times[0];
    return { times, time, rows: time ? W.rowsOf(state.wars.rows, time) : [] };
}

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mdOf = (date) => `${+date.slice(5, 7)}/${+date.slice(8, 10)}`;

function renderWars() {
    const { times, time, rows } = warsRows();
    const sel = $('wars-time');
    sel.hidden = times.length < 2;
    sel.innerHTML = times.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
    sel.value = time || '';
    const chart = $('wars-chart');
    const table = $('wars-table');
    if (!rows.length) {
        $('wars-hero').innerHTML = '';
        $('wars-tip').textContent = '記録がありません。読込を押してください';
        chart.innerHTML = '';
        table.innerHTML = '';
        warsPoints = [];
        return;
    }
    const sum = W.summary(rows);
    const diff = sum.diff === null ? (sum.rankUp ? '昇段・降段しました' : '')
        : `前回より ${sum.diff > 0 ? '+' : sum.diff < 0 ? '−' : '±'}${Math.abs(sum.diff).toFixed(1)}`;
    $('wars-hero').innerHTML = `<span class="wars-rank">${esc(sum.last.rank)}</span><span class="wars-pct">${sum.last.pct.toFixed(1)}%</span>`
        + `<span class="wars-sub">${esc(mdOf(sum.last.date))}時点${diff ? '・' + diff : ''}${times.length > 1 ? '' : '・' + esc(time)}</span>`;
    $('wars-tip').textContent = 'グラフをなぞると、その日の値を出します';

    const L = W.layout(rows, WARS_SIZE);
    warsPoints = L.points;
    const { w, h, left, right, top, bottom } = WARS_SIZE;
    const parts = [];
    for (const t of L.yTicks) {
        parts.push(`<line class="grid" x1="${left}" x2="${w - right}" y1="${t.y}" y2="${t.y}"/>`);
        parts.push(`<text class="axis" x="${left - 6}" y="${t.y + 4}" text-anchor="end">${t.label}</text>`);
    }
    for (const t of L.xTicks) parts.push(`<text class="axis" x="${t.x}" y="${h - 8}" text-anchor="${t.anchor || 'middle'}">${esc(t.label)}</text>`);
    for (const m of L.rankMarks) {
        parts.push(`<line class="rank-mark" x1="${m.x}" x2="${m.x}" y1="${top}" y2="${h - bottom}"/>`);
        parts.push(`<text class="rank-label" x="${m.x + 4}" y="${top + 10}">${esc(m.label)}</text>`);
    }
    for (const seg of L.segments) {
        parts.push(`<polyline class="line" points="${seg.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}"/>`);
    }
    const last = L.points[L.points.length - 1];
    parts.push(`<circle class="dot-last" cx="${last.x}" cy="${last.y}" r="4.5"/>`);
    parts.push(`<line id="wars-cross" class="cross" x1="0" x2="0" y1="${top}" y2="${h - bottom}" visibility="hidden"/>`);
    parts.push(`<circle id="wars-hover" class="dot-hover" r="5" visibility="hidden"/>`);
    parts.push(`<rect id="wars-hit" x="${left}" y="0" width="${w - left - right}" height="${h}" fill="transparent"/>`);
    chart.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(time)}の昇段までの進捗の推移（最新 ${sum.last.pct.toFixed(1)}%）">${parts.join('')}</svg>`;

    table.innerHTML = '<thead><tr><th>日付</th><th>段位</th><th>進捗</th><th>メモ</th></tr></thead><tbody>'
        + rows.slice().reverse().map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.rank)}</td><td class="num">${r.pct.toFixed(1)}%</td><td>${esc(r.memo || '')}</td></tr>`).join('')
        + '</tbody>';
}

// なぞる（マウス・指）と、いちばん近い日の値を上の行に出す
function bindWarsHover() {
    const chart = $('wars-chart');
    const show = (e) => {
        const svg = chart.querySelector('svg');
        if (!svg || !warsPoints.length) return;
        const rect = svg.getBoundingClientRect();
        const x = ((e.clientX - rect.left) / rect.width) * WARS_SIZE.w;
        const p = W.nearest(warsPoints, x);
        const cross = $('wars-cross');
        const dot = $('wars-hover');
        cross.setAttribute('x1', p.x); cross.setAttribute('x2', p.x); cross.setAttribute('visibility', 'visible');
        dot.setAttribute('cx', p.x); dot.setAttribute('cy', p.y); dot.setAttribute('visibility', 'visible');
        $('wars-tip').textContent = `${mdOf(p.row.date)}　${p.row.rank}　${p.row.pct.toFixed(1)}%${p.row.memo ? '　' + p.row.memo : ''}`;
    };
    const hide = () => {
        if (!chart.querySelector('svg')) return;
        $('wars-cross')?.setAttribute('visibility', 'hidden');
        $('wars-hover')?.setAttribute('visibility', 'hidden');
        $('wars-tip').textContent = 'グラフをなぞると、その日の値を出します';
    };
    chart.addEventListener('pointermove', show);
    chart.addEventListener('pointerdown', show);
    chart.addEventListener('pointerleave', hide);
}

// ===== イベント =====
function bind() {
    $('first-btn').addEventListener('click', () => state.note && goTo(0));
    $('prev-btn').addEventListener('click', () => state.note && goTo(state.path.length - 2));
    $('next-btn').addEventListener('click', () => state.note && goNext());
    $('last-btn').addEventListener('click', () => state.note && goLast());
    $('flip-btn').addEventListener('click', () => { state.flipped = !state.flipped; saveViewState(); if (state.note) renderBoard(); });
    $('promote-yes').addEventListener('click', () => resolvePromote(true));
    $('promote-no').addEventListener('click', () => resolvePromote(false));
    $('new-note-btn').addEventListener('click', onNewNote);
    $('rename-note-btn').addEventListener('click', onRename);
    $('delete-note-btn').addEventListener('click', onDelete);
    $('note-select').addEventListener('change', (e) => e.target.value && selectNote(e.target.value));
    $('memo').addEventListener('input', (e) => {
        if (!state.note) return;
        currentNode().comment = e.target.value;
        touchNote();
        renderExplain();
    });
    $('memo').addEventListener('blur', () => state.note && renderCandidates());
    $('analyze-btn').addEventListener('click', toggleAnalyze);
    $('load-btn').addEventListener('click', () => onLoad(false));
    $('save-btn').addEventListener('click', onSave);
    $('kif-new-btn').addEventListener('click', onKifNew);
    $('kif-graft-btn').addEventListener('click', onKifGraft);
    $('kif-export-btn').addEventListener('click', onKifExport);
    $('mode-note-btn').addEventListener('click', () => setMode('note'));
    $('mode-prob-btn').addEventListener('click', () => setMode('prob'));
    $('mode-wars-btn').addEventListener('click', () => setMode('wars'));
    $('wars-time').addEventListener('change', (e) => { state.wars.time = e.target.value; store.saveWars(state.wars); renderWars(); });
    bindWarsHover();
    $('book-select').addEventListener('change', (e) => e.target.value && selectBook(e.target.value));
    $('prob-retry-btn').addEventListener('click', () => state.prob && openProblem(state.prob.no));
    $('prob-answer-btn').addEventListener('click', onShowAnswer);
    $('prob-next-btn').addEventListener('click', onNextProblem);
    $('cache-reset-btn').addEventListener('click', async () => {
        if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？（ノートと未送信の変更は消えません）')) return;
        try {
            if ('caches' in window) await caches.delete('shogi-shell');  // 自分のアプリ本体の分だけ消す
            if ('serviceWorker' in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.filter((r) => r.scope.startsWith(new URL('./', location.href).href)).map((r) => r.unregister()));
            }
        } catch (error) { console.error(error); }
        location.href = location.pathname + '?nocache=' + Date.now();
    });
    window.addEventListener('online', updateNetwork);
    window.addEventListener('offline', updateNetwork);
    // 盤の横で左右キー（PC）
    document.addEventListener('keydown', (e) => {
        if (!state.note || state.mode === 'wars' || ['TEXTAREA', 'INPUT', 'SELECT'].includes(document.activeElement?.tagName)) return;
        if (e.key === 'ArrowLeft') goTo(state.path.length - 2);
        else if (e.key === 'ArrowRight') goNext();
    });
}

// ===== 起動 =====
function boot() {
    if (VERSION) $('app-version-badge').textContent = `v${VERSION}`;
    bind();
    updateNetwork();
    const token = store.loadToken();
    if (token) $('token-input').value = token;
    updateKeyInput();
    const view = store.loadView();
    state.flipped = !!view.flipped;
    const cached = view.noteId && store.loadNote(view.noteId);
    if (cached) openNote(cached.note, cached.sha, view.nodeId);
    else if (state.index.list[0] && store.loadNote(state.index.list[0].id)) {
        const c = store.loadNote(state.index.list[0].id);
        openNote(c.note, c.sha);
    } else { clearBoardArea(); render(); }
    const startMode = store.loadPview().mode;
    if (startMode === 'prob' || startMode === 'wars') { state.mode = 'note'; setMode(startMode); }
    updateStatus();
    registerShellWorker(ENGINE_FILES);
    if (token && navigator.onLine) onLoad(true);
}

boot();
