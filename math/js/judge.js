// [MT-JUDGE] 答えの判定。答えの種類ごとに足せる形にしている（今は「整数」だけ）
// 戻り値: { status: 'ok' | 'ng' | 'invalid', message }

function normalize(input, unit) {
  let s = String(input ?? '').normalize('NFKC').trim();
  if (unit && s.endsWith(unit)) s = s.slice(0, -unit.length).trim();  // 「12本」「12 本」
  return s;
}

const JUDGES = {
  整数(input, q) {
    const s = normalize(input, q.単位);
    if (s === '') return { status: 'invalid', message: '答えを入れてください' };
    if (!/^-?\d+$/.test(s)) return { status: 'invalid', message: '数字で入れてください（例：13）' };
    const value = Number(s);
    return value === q.答え ? { status: 'ok', value } : { status: 'ng', value };
  },
};

export function judge(input, q) {
  const f = JUDGES[q.答えの種類];
  if (!f) return { status: 'invalid', message: `この答えの種類（${q.答えの種類}）はまだ判定できません` };
  return f(input, q);
}
