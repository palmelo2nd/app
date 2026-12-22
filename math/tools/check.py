# [MT-CHECK] 数学サイトの検算の台本（毎回同じ物を使う）
# 使い方: python -I math/tools/check.py e1-kuriagari
#   src/<単元>.json（AIが書く元データ）を読み、
#   1) 各問題の答えを「型のひな形＋数字」からSymPyで計算し、AIの答えと突き合わせる
#   2) 型ごとの条件（繰り上がり・繰り下がりがあるか、数の範囲）を確かめる
#   3) 文章題の文に出てくる数が、ひな形の数字と同じ順で並んでいるかを確かめる
#   4) 説明の主張を、当てはまる全部の数で計算して確かめる
#   5) 解説ページの例題の「式＝答え」がページに書かれているか、検算済みの印と前の単元の欄があるかを確かめる
#   6) 答え・数字・難しさの内訳を出す（偏りを見るため）
# 全部通ったときだけ data/problems/<単元>.json を書き出す。1つでも外れたら書き出さずに終わる
import json
import re
import sys
import unicodedata
from collections import Counter
from datetime import date
from pathlib import Path

import sympy as sp

ROOT = Path(__file__).resolve().parent.parent
a, b, c = sp.symbols('a b c', integer=True)

# 型ごとのひな形（SymPyの式）と条件
def template(kind, n):
    if kind == 'comp10':
        return 10 - a
    if kind in ('add', 'word_add'):
        return a + b
    if kind in ('sub', 'word_sub'):
        return a - b
    if kind in ('add3', 'word_3'):
        op = n['op']
        e = a + b if op[0] == '+' else a - b
        return e + c if op[1] == '+' else e - c
    raise ValueError(f'知らない型: {kind}')


def carries(x, y):
    return x <= 9 and y <= 9 and x + y >= 11


def borrows(x, y):
    return 11 <= x <= 18 and 1 <= y <= 9 and (x % 10) < y


def check_conditions(kind, n, errs, qid):
    if kind == 'comp10':
        if not 1 <= n['a'] <= 9:
            errs.append(f'{qid}: 1〜9の数になっていない')
    elif kind in ('add', 'word_add'):
        if not (1 <= n['a'] <= 9 and 1 <= n['b'] <= 9 and carries(n['a'], n['b'])):
            errs.append(f'{qid}: 繰り上がりのある1けた＋1けたになっていない')
    elif kind in ('sub', 'word_sub'):
        if not borrows(n['a'], n['b']):
            errs.append(f'{qid}: 繰り下がりのある十いくつ−1けたになっていない')
    elif kind in ('add3', 'word_3'):
        x, y = n['a'], n['b']
        first = x + y if n['op'][0] == '+' else x - y
        ok1 = carries(x, y) if n['op'][0] == '+' else borrows(x, y)
        if not ok1:
            errs.append(f'{qid}: 1つ目の計算に繰り上がり・繰り下がりがない')
        total = first + n['c'] if n['op'][1] == '+' else first - n['c']
        if not (0 <= first <= 18 and 0 <= total <= 18 and 1 <= n['c'] <= 9):
            errs.append(f'{qid}: 途中か答えが0〜18を出ている')


def common_errors(kind, n, ans):
    # 繰り上がり・繰り下がりで起きやすい誤答と、そのときの一言（2つの数の計算だけ。3つの数は途中の誤りが多様なので付けない）
    x, y = n['a'], n.get('b')
    if kind in ('add', 'word_add'):
        return [{'答え': ans - 10, '一言': '10のまとまりを足し忘れていませんか（一の位だけになっています）'}]
    if kind in ('sub', 'word_sub'):
        # 13−8で、一の位を8−3としてしまい15と答える
        return [{'答え': 10 + (y - x % 10), '一言': '一の位で、ひく数からひかれる数をひいていませんか。10のまとまりから取りましょう'}]
    return []


def nums_in_text(s):
    s = unicodedata.normalize('NFKC', s)
    s = re.sub(r'1[^\d、。]{1,3}に1[^\d、。]{0,3}ずつ', '', s)  # 「1人に1こずつ」は数量ではない
    return [int(x) for x in re.findall(r'\d+', s)]


def check_claims(claims, errs):
    pairs = [(x, y) for x in range(1, 10) for y in range(1, 10)]
    add_pairs = [(x, y) for x, y in pairs if carries(x, y)]
    sub_pairs = [(x, y) for x in range(11, 19) for y in range(1, 10) if borrows(x, y)]
    results = []
    for cl in claims:
        k = cl['確かめ']
        if k == 'pairs10':
            got = sorted({tuple(sorted(p)) for p in pairs if sum(p) == 10})
            ok = got == [(1, 9), (2, 8), (3, 7), (4, 6), (5, 5)]
            n = len(pairs)
        elif k == 'tens_ones':
            ok = all(sp.Integer(10) + (x - 10) == x and x // 10 == 1 for x in range(11, 20))
            n = 9
        elif k == 'add_split_b':  # a+b = (a+(10-a)) + (b-(10-a))
            ok = all(sp.simplify((a + (10 - a)) + (b - (10 - a)) - (a + b)).subs({a: x, b: y}) == 0
                     and 0 <= y - (10 - x) <= 9 and x + y == 10 + (x + y - 10) for x, y in add_pairs)
            n = len(add_pairs)
        elif k == 'add_split_a':  # a+b = (a-(10-b)) + (b+(10-b))
            ok = all((x - (10 - y)) + 10 == x + y and 0 <= x - (10 - y) for x, y in add_pairs)
            n = len(add_pairs)
        elif k == 'sub_genka':  # x-y = (10-y) + (x-10)
            ok = all(sp.Integer(10 - y) + (x - 10) == x - y for x, y in sub_pairs)
            n = len(sub_pairs)
        elif k == 'sub_gengen':  # x-y = (x-(x-10)) - (y-(x-10))
            ok = all((x - (x - 10)) - (y - (x - 10)) == x - y and y - (x - 10) > 0 for x, y in sub_pairs)
            n = len(sub_pairs)
        elif k == 'inverse':
            ok = all((x + y) - y == x for x, y in pairs)
            n = len(pairs)
        elif k == 'count_add':
            ok = len(add_pairs) == 36
            n = len(add_pairs)
        elif k == 'assoc_add':  # a+b = (a+(10-a)) + (b-(10-a))
            ok = all(sp.expand(a + ((10 - a) + (b - (10 - a))) - ((a + (10 - a)) + (b - (10 - a)))) == 0
                     and x + ((10 - x) + (y - (10 - x))) == (x + (10 - x)) + (y - (10 - x)) == x + y for x, y in add_pairs)
            n = len(add_pairs)
        elif k == 'assoc_sub':
            ok = all((10 + (x - 10)) - y == (10 - y) + (x - 10) == x - y for x, y in sub_pairs)
            n = len(sub_pairs)
        elif k == 'money':  # 10円玉1枚と1円玉3枚
            ok = 1 * 10 + 3 * 1 == 13
            n = 1
        elif k == 'ex_98':
            ok = 98 + 57 == (98 + 2) + 55 == 155
            n = 1
        elif k == 'count_all':
            ok = len(pairs) == 81
            n = len(pairs)
        elif k == 'decimal':
            ok = sp.Rational(7, 10) + sp.Rational(5, 10) == sp.Rational(12, 10) == 1 + sp.Rational(2, 10)
            n = 1
        elif k == 'ex_gengen':
            ok = (13 - 3) - 5 == 5 == (10 - 8) + 3 == 13 - 8
            n = 1
        else:
            ok, n = False, 0
        if not ok:
            errs.append(f'主張が成り立たない: {cl["文"]}')
        results.append((cl['文'], ok, n))
    return results


def norm_page(s):
    s = unicodedata.normalize('NFKC', re.sub(r'<[^>]+>', '', s))
    return re.sub(r'\s+', '', s).replace('−', '-')


def main(unit):
    sys.stdout.reconfigure(encoding='utf-8')
    src = json.loads((ROOT / 'src' / f'{unit}.json').read_text(encoding='utf-8'))
    errs = []
    out_qs = []
    for q in src['問題']:
        n = q['数字']
        expr = template(q['型'], n)
        ans = expr.subs({a: n['a'], b: n.get('b', 0), c: n.get('c', 0)})
        ans = int(sp.nsimplify(ans))
        if ans != q['AIの答え']:
            errs.append(f'{q["id"]}: 計算の答え{ans}とAIの答え{q["AIの答え"]}が違う')
        check_conditions(q['型'], n, errs, q['id'])
        want = [n['a']] + ([n['b']] if 'b' in n else []) + ([n['c']] if 'c' in n else [])
        if q['型'] == 'comp10':
            want = [n['a'], 10]
        got = nums_in_text(q['文'])
        if got != want:
            errs.append(f'{q["id"]}: 文の中の数{got}がひな形の数字{want}と違う')
        o = {k: v for k, v in q.items() if k != 'AIの答え'}
        o['答え'] = ans
        o['答えの種類'] = '整数'
        # 問題の中の数そのものは、別の理由の誤りなので一言を付けない
        o['よくある誤り'] = [e for e in common_errors(q['型'], n, ans)
                         if e['答え'] != ans and e['答え'] >= 0 and e['答え'] not in n.values()]
        o['学年'] = src['学年']
        o['領域'] = src['領域']
        o['単元'] = src['単元']
        o['前提'] = src['前提']
        out_qs.append(o)

    claims = check_claims(src['主張'], errs)

    page = (ROOT / 'units' / f'{unit}.html').read_text(encoding='utf-8')
    np_ = norm_page(page)
    for ex in src['例題']:
        v = int(sp.sympify(ex['式']))
        if v != ex['答え']:
            errs.append(f'例題{ex["番号"]}: 計算{v}と答え{ex["答え"]}が違う')
        if (ex['式'].replace(' ', '') + '=' + str(v)) not in np_:
            errs.append(f'例題{ex["番号"]}: ページに「{ex["式"]} = {v}」が無い')
    for m in re.findall(r'(\d+)問(?!目)', norm_page(page)):
        if int(m) != len(out_qs):
            errs.append(f'ページの「{m}問」が問題数{len(out_qs)}と違う')
    if 'data-mark="kenzan"' not in page:
        errs.append('ページに検算済みの印が無い')
    if 'data-mark="prev"' not in page:
        errs.append('ページに前の単元の欄が無い')

    # 内訳
    print(f'== {unit} 検算 {date.today()}')
    print('難しさ:', dict(Counter(q['難しさ'] for q in out_qs)))
    print('型:', dict(Counter(q['型'] for q in out_qs)))
    print('範囲:', dict(Counter(q['範囲'] for q in out_qs)))
    answers = [q['答え'] for q in out_qs]
    print('答え:', answers, '重なり:', {k: v for k, v in Counter(answers).items() if v > 1} or 'なし')
    used = Counter(x for q in src['問題'] for k, x in q['数字'].items() if k != 'op')
    print('使った数の回数:', dict(sorted(used.items())))
    for t, ok, cnt in claims:
        print(f'主張 {"OK" if ok else "NG"}（{cnt}通りで確認）: {t}')

    if errs:
        print('\n外れ:')
        for e in errs:
            print(' -', e)
        sys.exit(1)

    data = {
        '単元': unit, '題': src['題'], '学年': src['学年'], '領域': src['領域'], '流れ': src['流れ'],
        '前提': src['前提'],
        '検算': {'日付': str(date.today()), '台本': 'math/tools/check.py', '問題数': len(out_qs), '全問一致': True,
                 '主張': len(claims)},
        '問題': out_qs,
    }
    dst = ROOT / 'data' / 'problems' / f'{unit}.json'
    dst.write_text(json.dumps(data, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f'\n全部一致。書き出し: {dst.relative_to(ROOT)}')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'e1-kuriagari')
