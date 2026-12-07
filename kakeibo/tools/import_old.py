# [KB-IMPORT] 旧家計簿アプリの明細（画面収録から書き起こしたCSV）を、kakeiboの年ごとのファイルにする。1回だけ使う道具。
# 使い方: python import_old.py <旧CSV（日付,区分,カテゴリ,メモ,金額）> <出力先（family_data/kakeibo）>
# 出力: <西暦>.csv（列: id,日付,区分,科目,メモ,金額,種別,登録日時,更新日時）と categories.json
# 2026-12-07、brain #219。経緯は app_data/docs/kakeibo/261207_家計簿アプリ第1段.md
import csv, json, os, sys, hashlib, datetime, collections

COLUMNS = ['id', '日付', '区分', '科目', 'メモ', '金額', '種別', '登録日時', '更新日時']

# 科目の並び（旧アプリの円グラフの一覧の順に近づけた）と色
EXPENSE = ['食費', '外食費', '日用品', '衣服', '赤ちゃん用品', '交通費', '医療費', '家賃', '電気', 'ガス', '水道',
           '通信費', '旅行', '遊び', '交際費', '嗜好品', 'その他']
INCOME = ['給料', 'その他']
PALETTE = ['#5cb85c', '#f0a030', '#2fa4d8', '#3a3f58', '#ef6b5b', '#d9418a', '#2b9b8f', '#8d6e63', '#f4c542',
           '#26a69a', '#4db6e8', '#7e57c2', '#c0392b', '#ab47bc', '#e57373', '#8e44ad', '#9e9e9e']


def make_id(date, n):
    # 日付＋6文字。旧データは行番号から作り、何度実行しても同じidになるようにする
    h = hashlib.sha1(f'old-{n}'.encode()).hexdigest()[:6]
    return date.replace('-', '') + '-' + h


def main(src, out):
    rows = list(csv.DictReader(open(src, encoding='utf-8')))
    now = datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    years = collections.defaultdict(list)
    for n, r in enumerate(rows):
        years[r['日付'][:4]].append({
            'id': make_id(r['日付'], n), '日付': r['日付'], '区分': r['区分'], '科目': r['カテゴリ'],
            'メモ': r['メモ'], '金額': int(r['金額']), '種別': '日常', '登録日時': now, '更新日時': now,
        })
    os.makedirs(out, exist_ok=True)
    for y, items in years.items():
        items.sort(key=lambda x: x['日付'])
        with open(os.path.join(out, f'{y}.csv'), 'w', encoding='utf-8', newline='') as f:
            w = csv.DictWriter(f, fieldnames=COLUMNS, lineterminator='\n')
            w.writeheader()
            w.writerows(items)
        print(y, len(items))
    # 旧データにあって一覧に無い科目は、支出の末尾に足す
    seen = {r['カテゴリ'] for r in rows if r['区分'] == '支出'}
    expense = EXPENSE + sorted(seen - set(EXPENSE))
    cats = {
        '支出': [{'name': c, 'color': PALETTE[i % len(PALETTE)]} for i, c in enumerate(expense)],
        '収入': [{'name': c, 'color': ['#3fa9dd', '#9e9e9e'][i % 2]} for i, c in enumerate(INCOME)],
    }
    with open(os.path.join(out, 'categories.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(cats, f, ensure_ascii=False, indent=2)
        f.write('\n')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
