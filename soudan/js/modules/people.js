// [SD-PEOPLE] 人ごとのメモ（1人1つの.md）の形。画面・通信には触らない。2026-12-10、brain #-445（docs/people.md）
// (1) インポート — なし
// メモ：1行目が「# 呼び名」、続きが「- 項目：中身」、相談から足した分は「## 分かったこと」の下

export const MEMO_MAX = 3000;   // tools/soudan_worker.pyのMEMO_MAXと同じ（これより長い分は渡らない）
const LEARNED = '## 分かったこと';

export const LEVELS = ['苦手', '普通', '得意'];
export const STYLES = ['1つずつ丁寧に', '要点だけ'];

/** (4) アウトプット: { 呼び名, 中身 } */
export function parseMemo(text) {
    const m = String(text ?? '').replace(/\r\n/g, '\n').trim().match(/^#\s+(.*)(?:\n([\s\S]*))?$/);
    return m ? { name: m[1].trim(), body: (m[2] || '').trim() } : { name: '名前なし', body: String(text ?? '').trim() };
}
export const buildMemo = (name, body) => `# ${oneLine(name)}\n${body.trim() ? `${body.trim()}\n` : ''}`;
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();

/** 最初の質問の答え→中身。答えていない項目は書かない */
export function bodyFromAnswers(a) {
    const skill = [a.phoneLevel && `スマホは${a.phoneLevel}`, a.pcLevel && `パソコンは${a.pcLevel}`].filter(Boolean).join('、');
    return [['スマホ', a.phone], ['パソコン', a.pc], ['慣れ具合', skill], ['説明の好み', a.style], ['よく使うもの・困りがちなこと', a.notes]]
        .filter(([, v]) => oneLine(v)).map(([k, v]) => `- ${k}：${oneLine(v)}`).join('\n');
}

export const hasLearned = (text, item) => String(text ?? '').includes(`- ${oneLine(item)}（`);

/** 「分かったこと」の末尾に1行足す（同じものがあれば null） */
export function addLearned(text, item, date) {
    if (hasLearned(text, item)) return null;
    const line = `- ${oneLine(item)}（${date}）`;
    const lines = String(text).replace(/\r\n/g, '\n').trimEnd().split('\n');
    const head = lines.findIndex(l => l.trim() === LEARNED);
    if (head < 0) return `${lines.join('\n')}\n\n${LEARNED}\n${line}\n`;
    let at = lines.findIndex((l, i) => i > head && /^#{1,2}\s/.test(l));
    if (at < 0) at = lines.length;
    while (at > head + 1 && !lines[at - 1].trim()) at--;
    lines.splice(at, 0, line);
    return `${lines.join('\n')}\n`;
}
