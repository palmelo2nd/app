// [SG-NOTE] 機能の記号（資料はshogi/docs/note.md）
// (1) インポート — なし
// 研究ノート（1冊＝1本の分岐つき手順の木）の操作。DOMは触らない。
// ノートの形：{ id, name, created, updated, start, root, next, nodes: { <id>: { move, children, comment, eval } } }
//   move：USIの指し手（根はnull）／children：先頭が本筋、2番目以降が変化／eval：第3段でPCの解析結果を書く欄
// 2026-12-01、brain #-229

// (2) インプット：name、start（SFENか 'startpos'）、now（'yyyy/mm/dd hh:mm:ss'）
// (4) アウトプット：新しいノート
export function newNote(name, start = 'startpos', now = '') {
    const id = 'n' + Date.now().toString(36);
    return {
        id, name, created: now, updated: now, start,
        root: 'n0', next: 1,
        nodes: { n0: { move: null, children: [], comment: '', eval: null } },
    };
}

// nodeIdの子のうち、指し手がusiのもの（無ければnull）
export function childByMove(note, nodeId, usi) {
    return note.nodes[nodeId].children.find((c) => note.nodes[c].move === usi) || null;
}

// nodeIdから指し手usiへ進む。既にあればその子、無ければ新しい分岐を末尾に足す
// (4) アウトプット：{ id, added }
export function addMove(note, nodeId, usi) {
    const existing = childByMove(note, nodeId, usi);
    if (existing) return { id: existing, added: false };
    const id = 'n' + note.next++;
    note.nodes[id] = { move: usi, children: [], comment: '', eval: null };
    note.nodes[nodeId].children.push(id);
    return { id, added: true };
}

// 親を探す（ノートは親を持たないので、根から探す）
export function parentOf(note, nodeId) {
    for (const [id, node] of Object.entries(note.nodes)) if (node.children.includes(nodeId)) return id;
    return null;
}

// 根からnodeIdまでの道（根を含む）
export function pathTo(note, nodeId) {
    const path = [nodeId];
    let p = parentOf(note, nodeId);
    while (p) { path.unshift(p); p = parentOf(note, p); }
    return path;
}

// nodeIdから本筋（先頭の子）をたどった道（nodeIdは含まない）
export function mainLineFrom(note, nodeId) {
    const line = [];
    let node = note.nodes[nodeId];
    while (node.children.length) { const c = node.children[0]; line.push(c); node = note.nodes[c]; }
    return line;
}

// nodeIdを兄弟の先頭（本筋）にする
export function makeMain(note, nodeId) {
    const parent = parentOf(note, nodeId);
    if (!parent) return;
    const siblings = note.nodes[parent].children;
    siblings.splice(siblings.indexOf(nodeId), 1);
    siblings.unshift(nodeId);
}

// nodeIdとその先をすべて消す（根は消さない）。(4) アウトプット：親のid
export function deleteFrom(note, nodeId) {
    const parent = parentOf(note, nodeId);
    if (!parent) return null;
    const stack = [nodeId];
    while (stack.length) {
        const id = stack.pop();
        stack.push(...note.nodes[id].children);
        delete note.nodes[id];
    }
    const siblings = note.nodes[parent].children;
    siblings.splice(siblings.indexOf(nodeId), 1);
    return parent;
}

// 木を別のノードの下へまとめて足す（KIFの取り込み「今の局面から足す」用）。
// srcの根の子以下を、dstのnodeIdの下へ。同じ指し手はまとめ、メモは空なら写し、両方あれば改行でつなぐ
export function graft(dst, nodeId, src) {
    const walk = (srcId, dstId) => {
        for (const c of src.nodes[srcId].children) {
            const s = src.nodes[c];
            const { id } = addMove(dst, dstId, s.move);
            const d = dst.nodes[id];
            if (s.comment && !d.comment.includes(s.comment)) d.comment = d.comment ? `${d.comment}\n${s.comment}` : s.comment;
            walk(c, id);
        }
    };
    const rootComment = src.nodes[src.root].comment;
    if (rootComment) {
        const d = dst.nodes[nodeId];
        if (!d.comment.includes(rootComment)) d.comment = d.comment ? `${d.comment}\n${rootComment}` : rootComment;
    }
    walk(src.root, nodeId);
}

// ノード数（根を除く手の数）
export function moveCount(note) { return Object.keys(note.nodes).length - 1; }

// 2台で同じノートを直してぶつかったときに、両方の手をまとめる（GitHubの版に、この端末の版の手とメモを足す）。
// メモは、この端末の版が空でなければこの端末の版、空ならGitHubの版。名前はこの端末の版。
// 片方で消した手は、もう片方に残っていれば戻る（消した手が復活することがある）。開始局面が違えばnull
// (2) インプット：remote（GitHubの版）、local（この端末の版）  (4) アウトプット：まとめたノート
export function mergeNotes(remote, local) {
    if (remote.start !== local.start) return null;
    const merged = JSON.parse(JSON.stringify(remote));
    merged.name = local.name;
    merged.next = Math.max(remote.next, local.next);
    const walk = (srcId, dstId) => {
        const s = local.nodes[srcId];
        if (s.comment) merged.nodes[dstId].comment = s.comment;
        for (const c of s.children) {
            const { id } = addMove(merged, dstId, local.nodes[c].move);
            walk(c, id);
        }
    };
    walk(local.root, merged.root);
    return merged;
}
