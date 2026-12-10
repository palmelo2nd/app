// [SD-TALK] 相談のデータの形と、返事の表示（Markdownの一部→HTML）。画面・通信には触らない。2026-12-10、brain #-443
// (1) インポート — なし
// 相談：{ id, 人（無ければ指定なし）, ルーム, 題名, 作成, 発言: [{ id, 誰（本人／Claude）, 本文, 画像: [id], 日時, 返信先, 種別, 状況, モデル, メモの候補 }] }
// 形を変えたら tools/soudan_worker.py も合わせる

export const DEFAULT_SETTINGS = {
    'モデル': 'sonnet', '1日の上限': 30,
    'ルーム': [{
        id: 'device', '名前': 'スマホ・PCの使い方', '話題': 'スマホ・PCなどの使い方', '機器': '',
        'レベル感': '結論を先に。手順は番号付きで短く。専門用語には一言の説明を付ける。機種やOSで違うときは先に聞く',
        '話題外': '軽く断り、ルームの話題を伝える'
    }]
};
export const MODELS = [['sonnet', 'Sonnet（標準）'], ['haiku', 'Haiku（速い・軽い）'], ['opus', 'Opus（じっくり・利用枠を多く使う）']];

const pad = n => String(n).padStart(2, '0');
export function nowText(d = new Date()) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export function newId() {
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(3)), b => b.toString(16).padStart(2, '0')).join('');
    return `${nowText().replace(/[-:]/g, '').replace('T', '-')}-${rand}`;
}

/** 発言を足す（同じidがあれば足さない＝送り直しで二重にならない）。cur が null なら新しい相談 */
export function withMessage(cur, talkId, personId, roomId, message) {
    const talk = cur || { id: talkId, ...(personId ? { '人': personId } : {}), 'ルーム': roomId, '題名': (message['本文'] || '写真の相談').replace(/\s+/g, ' ').slice(0, 30), '作成': message['日時'], '発言': [] };
    if (talk['発言'].some(m => m.id === message.id)) return null;
    return { ...talk, '発言': [...talk['発言'], message] };
}

/** 返事待ちの発言（無ければ undefined）。PC側の pending() と同じ決まり */
export function waiting(talk) {
    const answered = new Set(talk['発言'].filter(m => m['誰'] === 'Claude').map(m => m['返信先']));
    const last = talk['発言'].filter(m => m['誰'] === '本人').at(-1);
    return last && !answered.has(last.id) ? last : undefined;
}
export const updatedAt = talk => talk['発言'].reduce((a, m) => (m['日時'] > a ? m['日時'] : a), '');

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// 行の中：先に全部エスケープし、コード・リンクを取り置いてから太字にする（リンクはhttp(s)だけ）
function inline(text) {
    const kept = [];
    const keep = html => `\u0000${kept.push(html) - 1}\u0000`;
    const back = s => s.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[i]);
    const link = (url, label) => keep(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    const html = esc(text.replace(/\u0000/g, ''))
        .replace(/`([^`]+)`/g, (_, c) => keep(`<code>${c}</code>`))
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => link(url, label))
        .replace(/https?:\/\/[^\s\u0000）」、。]+/g, url => link(url, url))
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    return back(back(html));   // リンクの文字の中にコードがあるときのため2回
}

/** 見出し・番号・箇条書き・コード・段落だけを扱う */
export function toHtml(md) {
    const out = [];
    let code = null, para = [];
    const flush = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
    for (const line of String(md ?? '').split('\n')) {
        if (/^\s*```/.test(line)) {
            if (code) { out.push(`<pre>${esc(code.join('\n'))}</pre>`); code = null; } else { flush(); code = []; }
            continue;
        }
        if (code) { code.push(line); continue; }
        const head = line.match(/^#{1,6}\s+(.*)$/);
        const item = line.match(/^(\s*)(?:(\d+)[.)]|[-*])\s+(.*)$/) || line.match(/^(\s*)()・\s*(.*)$/);
        if (head) { flush(); out.push(`<h4>${inline(head[1])}</h4>`); }
        else if (/^\s*-{3,}\s*$/.test(line) || !line.trim()) flush();
        else if (item) {
            // 番号は書かれたとおりに出す（間に説明が挟まっても1に戻らない）
            flush();
            const depth = Math.min(3, Math.floor(item[1].length / 2));
            out.push(`<div class="li" style="margin-left:${depth * 16}px"><span>${item[2] ? `${item[2]}.` : '・'}</span><div>${inline(item[3])}</div></div>`);
        } else para.push(line);
    }
    if (code) out.push(`<pre>${esc(code.join('\n'))}</pre>`);
    flush();
    return out.join('');
}
