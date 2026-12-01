// [SG-ENGINE] 機能の記号（資料はshogi/docs/engine.md）
// (1) インポート — なし
// やねうら王のブラウザ版（engine/yaneuraou.k-p.js が作るモジュール）とUSIでやり取りする。
// DOMは触らない。エンジンの読み込み（scriptタグ）はapp.jsが行い、作る関数（factory）を渡す。
// 2026-12-01、brain #-229

// (2) インプット：factory（window.YaneuraOu_K_P）、options { threads, hashMb }
// (3) メイン：起動→usi→setoption→isready、局面の解析（go infinite）と停止
// (4) アウトプット：{ analyze, stop, quit }
export async function createEngine(factory, { threads = 1, hashMb = 64 } = {}) {
    const module = await factory();
    const waiters = [];        // { prefix, resolve }
    let infoListener = null;

    module.addMessageListener((line) => {
        if (line.startsWith('info') && infoListener) infoListener(parseInfo(line));
        for (let i = waiters.length - 1; i >= 0; i--) {
            if (line.startsWith(waiters[i].prefix)) { waiters[i].resolve(line); waiters.splice(i, 1); }
        }
    });
    const send = (command) => module.postMessage(command);
    const waitFor = (prefix) => new Promise((resolve) => waiters.push({ prefix, resolve }));

    // エンジンは忙しい間に届いた命令を、待つ間隔を倍々に延ばしながら送り直す（上限なし）。
    // 続けて送ると数秒〜十数秒待たされることがあるので、isready→readyokで区切りながら1つずつ送る
    const sendAndSync = async (command) => { send(command); send('isready'); await waitFor('readyok'); };
    send('usi');
    await waitFor('usiok');
    await sendAndSync(`setoption name USI_Hash value ${hashMb}`);
    await sendAndSync(`setoption name Threads value ${threads}`);
    await sendAndSync('setoption name USI_OwnBook value false');  // 定跡の本は入っていない
    send('usinewgame');

    let running = null;  // 解析中なら bestmove を待つ Promise

    async function stop() {
        if (!running) return;
        const done = running;
        send('stop');
        await done;
    }

    // position：USIの position 以降（例 'startpos moves 7g7f'、'sfen <sfen> moves ...'）
    // onInfo：{ depth, scoreCp, mate, pv: [USIの指し手] } を、手番の側から見た値で受け取る
    async function analyze(position, onInfo) {
        await stop();
        infoListener = onInfo;
        send(`position ${position}`);
        running = waitFor('bestmove').then((line) => { running = null; infoListener = null; return line.split(' ')[1]; });
        send('go infinite');
    }

    function quit() { send('quit'); }

    return { analyze, stop, quit };
}

// info の1行を読む。score cp／mate、depth、pv だけ使う
export function parseInfo(line) {
    const tokens = line.split(' ');
    const result = { depth: null, scoreCp: null, mate: null, pv: [] };
    for (let i = 1; i < tokens.length; i++) {
        const t = tokens[i];
        if (t === 'depth') result.depth = Number(tokens[++i]);
        else if (t === 'score') {
            const kind = tokens[++i];
            const value = tokens[++i];
            if (kind === 'cp') result.scoreCp = Number(value);
            else if (kind === 'mate') result.mate = value;  // '+3'・'-5'・'+'・'-' などの文字のまま
            if (tokens[i + 1] === 'lowerbound' || tokens[i + 1] === 'upperbound') i++;
        } else if (t === 'pv') { result.pv = tokens.slice(i + 1); break; }
    }
    return result;
}
