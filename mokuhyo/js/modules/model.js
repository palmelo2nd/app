// (1) インポート — なし
// [MH-DATA] 目標（family_data/mokuhyo/）の形と、操作の当て方。2027-01-02、brain #-715
// 目標のファイル：<年>.json ＝ { goals: [目標, …] }。その年の「年の目標」と「各月の目標」を入れる。並び＝配列の順。
//   目標：{ id, who:人のid, period:'2027'（年）|'2027-01'（月）, text, note:ひとこと, grade:''|'o'|'t'|'x'（◯△✖）,
//          review:振り返りのメモ, from:引き継いだ元の目標のid|'', at, by:最後に書いた人のid|'' }
// 人のファイル：people.json ＝ { people: [{ id, name }] }。無いときは DEFAULT_PEOPLE。名前はデータ側だけに置く（コードに家族の名前を書かない）
// 操作は「idで1件だけ」当てる。2人が同時に書いても、送るときに読み直したファイルへ当てるので両方残る（買い物リストと同じ作り）。

export const GRADES = { o: '◯', t: '△', x: '✖' };
export const GRADE_NAMES = { o: 'できた', t: 'まあまあ', x: 'できなかった' };
export const DEFAULT_PEOPLE = [{ id: 'papa', name: 'パパ' }, { id: 'mama', name: 'ママ' }];

// ===== 期間（'2027' ＝ 年、'2027-01' ＝ 月） =====
export const isYear = p => /^\d{4}$/.test(p);
export const yearOf = p => p.slice(0, 4);
export const monthPeriod = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
export function periodLabel(p) { return isYear(p) ? `${p}年` : `${Number(p.slice(0, 4))}年${Number(p.slice(5))}月`; }
export function shortLabel(p) { return isYear(p) ? `${p}年` : `${Number(p.slice(5))}月`; }
export function shiftPeriod(p, n) {
    if (isYear(p)) return String(Number(p) + n);
    const d = new Date(Number(p.slice(0, 4)), Number(p.slice(5)) - 1 + n, 1);
    return monthPeriod(d.getFullYear(), d.getMonth() + 1);
}
export function currentPeriod(kind, date = new Date()) {
    return kind === 'year' ? String(date.getFullYear()) : monthPeriod(date.getFullYear(), date.getMonth() + 1);
}
/** 期間の終わりが近い（月は25日から、年は12月から）か、もう過ぎた */
export function reviewTime(p, date = new Date()) {
    const cur = currentPeriod(isYear(p) ? 'year' : 'month', date);
    if (p < cur) return 'past';
    if (p > cur) return 'future';
    return (isYear(p) ? date.getMonth() === 11 : date.getDate() >= 25) ? 'end' : 'now';
}

// ===== ファイル =====
export function parseGoals(text) {
    try {
        const data = JSON.parse(text || '{}');
        return Array.isArray(data.goals) ? data.goals.filter(g => g && g.id && g.who && g.period) : [];
    } catch (_) { return []; }
}
export function toGoalsJSON(goals) { return JSON.stringify({ goals }, null, 1) + '\n'; }

export function parsePeople(text) {
    try {
        const data = JSON.parse(text || '{}');
        const list = Array.isArray(data.people) ? data.people.filter(p => p && p.id && p.name) : [];
        return list.length ? list : null;
    } catch (_) { return null; }
}
export function toPeopleJSON(people) { return JSON.stringify({ people }, null, 1) + '\n'; }

export function newId(prefix = '') {
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(4)), b => b.toString(16).padStart(2, '0')).join('');
    return `${prefix}${Date.now().toString(36)}${rand}`;
}

/**
 * 目標の操作を当てる。当てる先が無い操作（ほかの端末で消された目標の直しなど）は何もしない。
 * op：{ op:'add', goal } ／ { op:'edit', id, text, note } ／ { op:'grade', id, grade?, review? } … 送った欄だけ当てる（メモだけの直しで、ほかの端末が付けた印を消さないため） ／ { op:'delete', id }
 *     { op:'move', id, dir:-1|1 } … 同じ人・同じ期間の中で1つ上・下へ
 * 引き継ぎ（from）は add のときに付ける。同じ元から同じ人・期間へ二重に引き継がない
 */
export function applyGoalOp(goals, op) {
    const has = id => goals.some(g => g.id === id);
    const stamp = { at: op.at, ...(op.by ? { by: op.by } : {}) };
    switch (op.op) {
        case 'add': {
            const g = op.goal;
            if (has(g.id)) return goals;
            if (g.from && goals.some(x => x.from === g.from && x.who === g.who && x.period === g.period)) return goals;
            return [...goals, g];
        }
        case 'edit':
            return goals.map(g => g.id !== op.id ? g : { ...g, text: op.text, note: op.note ?? g.note ?? '', ...stamp });
        case 'grade':
            return goals.map(g => g.id !== op.id ? g : { ...g, ...(op.grade !== undefined ? { grade: op.grade || '' } : {}), ...(op.review !== undefined ? { review: op.review } : {}), ...stamp });
        case 'delete':
            return goals.filter(g => g.id !== op.id);
        case 'move': {
            const g = goals.find(x => x.id === op.id);
            if (!g) return goals;
            const same = goals.filter(x => x.who === g.who && x.period === g.period);
            const j = same.indexOf(g) + (op.dir < 0 ? -1 : 1);
            if (j < 0 || j >= same.length) return goals;
            const other = same[j];
            return goals.map(x => x === g ? other : x === other ? g : x);
        }
        default:
            return goals;
    }
}

/** 人の操作：{ op:'addPerson', person } ／ { op:'renamePerson', id, name }。people が null（ファイルが無い）なら DEFAULT_PEOPLE から */
export function applyPeopleOp(people, op) {
    const list = people || DEFAULT_PEOPLE;
    if (op.op === 'addPerson') return list.some(p => p.id === op.person.id) ? list : [...list, op.person];
    if (op.op === 'renamePerson') return list.map(p => p.id !== op.id ? p : { ...p, name: op.name });
    return list;
}

/** 数の要約（◯△✖とまだ） */
export function tally(goals) {
    const t = { o: 0, t: 0, x: 0, none: 0 };
    for (const g of goals) t[GRADES[g.grade] ? g.grade : 'none']++;
    return t;
}
