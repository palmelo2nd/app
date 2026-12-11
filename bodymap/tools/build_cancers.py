"""[BM-CANCER] 「病気」のレイヤーのがんの説明と統計を作る（2026-12-11、brain #-454）。

使い方: python -I build_cancers.py <がんの対応表.json> <臓器の元データ.json>（どちらも情報部）
js/modules/cancers.js を作る。元データの作業用の言い回しは、ここで画面用に言い換える。
"""
import json
import os
import sys

sys.stdout.reconfigure(encoding="utf-8")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "js", "modules", "cancers.js")

# 「注意」の言い換え（空は出さない）。元データの注意がここに無い形で変わったら、下の検査で止まる
NOTES = {
    "sinonasal": "",
    "salivary": "",
    "thymoma": "胸腺は図にないので、心臓の場所で示しています。心臓のがんではありません。",
    "peritoneal_meso": "腹膜は図にないので、小腸の場所で示しています。小腸のがんではありません。",
    "vagina": "腟は図にないので、子宮頸部の場所で示しています。子宮頸がんとは別のがんです。",
    "biliary": "胆管は図にないので、胆のうの場所で示しています。肝臓は肝内胆管がん、十二指腸は乳頭部がんができる場所です。",
    "sarcoma": "できる場所が決まっていないので、図では示しません。",
}
# 図では近くの臓器で代わりに示すがんの、本当の場所
PLACES = {"thymoma": "胸腺", "peritoneal_meso": "腹膜", "vagina": "腟"}
UNKNOWN = ("今回は確かめていない", "参照した資料では確かめられていません")
WORK_WORDS = ("今回", "添える", "確かめた", "検索結果", "推測", "一覧だけ")   # 画面に出してはいけない作業用の言葉

src = json.load(open(sys.argv[1], encoding="utf-8"))
organ_src = json.load(open(sys.argv[2], encoding="utf-8"))
organs = {o["id"]: o for o in organ_src["臓器"]}
details = {o["id"]: o for o in organ_src["くわしい部分・図にない臓器"]}


def stop(text):
    raise SystemExit(text)


cancers = []
for c in src["がん"]:
    i = c["id"]
    if set(c["臓器"]) - set(organs) or set(c["くわしい部分"]) - set(details):
        stop(f"臓器のidが元データにありません: {i}")
    if any(organs[o]["性"] not in ("共通", c["性"]) for o in c["臓器"]):
        stop(f"がんと臓器の性別が合いません: {i}")
    if c["統計の区分"] and c["統計の区分"] not in src["統計"]:
        stop(f"統計の区分がありません: {i}")
    if not c["臓器"] and i != "sarcoma":
        stop(f"図で示す臓器がありません: {i}")
    cancers.append({
        "id": i, "名前": c["名前"], "読み": c["読み"], "性": c["性"],
        "分類": organs[c["臓器"][0]]["分類"] if c["臓器"] else "全身",
        "臓器": c["臓器"], "本当の場所": PLACES.get(i, ""), "注意": NOTES.get(i, c["注意"]),
        "説明": c["説明"], "含むもの": c["含むもの"], "くわしい部分": "・".join(details[d]["名前"] for d in c["くわしい部分"]),
        "原因": c["主な原因・リスク"].replace(*UNKNOWN), "きっかけ": c["気づくきっかけ"],
        "受診先": c["受診先の目安"], "受診先は出典で確認": c["受診先の確認"] == "出典",
        "検診": c["国がすすめる検診"], "統計": c["統計の区分"], "統計の注": c["統計の注"], "出典": c["出典"]})

ids = [c["id"] for c in cancers]
if len(set(ids)) != len(ids) or set(NOTES) - set(ids):
    stop("がんのidが重なっているか、言い換えの表に知らないidがあります")
reverse = {o: [c["id"] for c in cancers if o in c["臓器"]] for o in organs}
if {o: set(v) for o, v in reverse.items()} != {o: set(v) for o, v in src["臓器からがん"].items()}:
    stop("「臓器からがん」と食い違います")
none = src["がんのない臓器の文"]
if set(none) != {o for o, v in reverse.items() if not v}:
    stop("がんのない臓器の文と、臓器が一致しません")
left = [(c["id"], k, w) for c in cancers for k, v in c.items() if isinstance(v, str) for w in WORK_WORDS if w in v]
if left:
    stop(f"作業用の言葉が残っています（NOTESで言い換える）: {left}")

stats = {k: {"名前": s["名前"], "診断": s["診断された人（2023年）"], "死亡": s["亡くなった人（2024年）"],
             "生存率": s["5年相対生存率（2018年診断）"], "とどまる": s["限局で見つかった場合"],
             "転移": s["遠隔転移で見つかった場合"], "出典": s["出典"]} for k, s in src["統計"].items()}
line = lambda v: json.dumps(v, ensure_ascii=False)
with open(OUT, "w", encoding="utf-8", newline="\n") as f:
    f.write("// [BM-CANCER] tools/build_cancers.py が作る。手で直さない。\n")
    f.write("// 臓器＝organs.jsのid（先頭が主な場所）、本当の場所＝図にないので近くの臓器で示しているもの、統計＝STATSのキー\n")
    f.write("export const CANCERS = [\n" + "".join(f"    {line(c)},\n" for c in cancers) + "];\n")
    f.write("// 国の統計。診断＝2023年、死亡＝2024年、生存率＝2018年に診断された人の5年相対生存率（%）\n")
    f.write("export const STATS = {\n" + "".join(f"    {k}: {line(v)},\n" for k, v in stats.items()) + "};\n")
    f.write(f"// 当てはまるがんのない臓器を選んだときに出す文\nexport const NO_CANCER = {line(none)};\n")
    f.write(f"export const SCREENING_DATE = {line(src['検診の時点'])};\n")
print("がん", len(cancers), "統計", len(stats), "がんのない臓器", len(none), "大きさ", os.path.getsize(OUT))
