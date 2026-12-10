"""[BM-MUSCLE] 筋肉の名前・基礎知識の js/modules/muscles.js を作る（2026-12-10、brain #-450）。

使い方: python -I build_muscles.py <情報部の元データ.json>
公開のコードなので、元データの「今のメニュー」「メニューの見直し候補」（個人の記録）は出さない。出す項目だけを選んで書く。
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
MODULES = os.path.join(HERE, "..", "js", "modules")

# 一覧の見出しと並び。かっこの中は図の塗り分けの色（1〜4。隣り合う筋肉が同じ色にならないように決めた）
GROUPS = [
    ("首", "sternocleidomastoid:1 scalenes:2 infrahyoid:3"),
    ("肩と胸", "trapezius:1 deltoid:2 pectoralis_major:3 serratus_anterior:1 infraspinatus:3 teres:4"),
    ("腕", "biceps_brachii:3 triceps_brachii:1 brachioradialis:2 forearm_flexors:1 forearm_extensors:3"),
    ("腹と背中", "rectus_abdominis:2 external_oblique:3 latissimus_dorsi:2 erector_spinae:4"),
    ("お尻と脚", "gluteus_maximus:2 gluteus_medius:1 sartorius:2 adductors:1 rectus_femoris:3 vastus_lateralis:1 vastus_medialis:1 "
                 "biceps_femoris:3 semitendinosus:4 semimembranosus:2 tibialis_anterior:2 fibularis:3 gastrocnemius:1 soleus:3"),
]
# 元データの補足のうち、線の番号・前の版の部位名・メニュー名に触れているものの言い換え
NOTES = {
    "trapezius": "首の後ろの部分も僧帽筋の上部。図のいちばん上の小さな丸は、別の筋肉（頭板状筋など）の可能性がある",
    "serratus_anterior": "わきの下のギザギザの部分。外腹斜筋との境目は推測",
    "forearm_flexors": "後ろの図では、小指側の細い線が屈筋（尺側手根屈筋とみた）",
    "forearm_extensors": "ひじの後ろの小さな線も含む。1本ずつの筋肉の名前は決めきれない",
    "external_oblique": "後ろの図では、腰の横に見える。前鋸筋との境目は推測",
    "sartorius": "体でいちばん長い筋肉。太ももの内側を通るが、内転筋の仲間ではない",
    "adductors": "恥骨筋・長内転筋・短内転筋・大内転筋・薄筋の集まり。図の線がそれぞれどれに当たるかは推測",
    "vastus_lateralis": "大腿四頭筋の中で最も大きい。後ろの図でも、太ももの外側に見える（表面は腸脛靭帯が覆う）",
    "fibularis": "",
    "deep_neck_flexors": "",
    "tensor_fasciae_latae": "ひざへの働きは、伸ばすとする資料と曲げるとする資料がある",
}


def item(m, **more):
    return {"id": m["id"], "名前": m["名前"], "読み": m["読み"], **more, "場所": m["場所"], "働き": m["働き"],
            "補足": NOTES.get(m["id"], m["補足"]), "出典": m["出典"]}


def figure_lines(side):
    text = open(os.path.join(MODULES, "figure.js"), encoding="utf-8").read()
    block = text[text.index(f"  {side}: {{"):].split("\n  ] },", 1)[0]
    rows = [json.loads(l.strip().rstrip(",")) for l in block.split("\n") if l.strip().startswith('{"slug"')]
    return {f"{p['slug']}:{i}" for p in rows for i in range(len(p["d"]))}


src = json.load(open(sys.argv[1], encoding="utf-8"))
by_id = {m["id"]: m for m in src["筋肉"]}
placed = [(g, *x.split(":")) for g, xs in GROUPS for x in xs.split()]
if sorted(i for _, i, _ in placed) != sorted(by_id):
    raise SystemExit("GROUPSと元データの筋肉が一致しません")
muscles = [item(by_id[i], 分類=g, 色=int(c), おおよそ=by_id[i]["対応の確かさ"] != "高") for g, i, c in placed]
hidden = [item(m, 入れる先=m["入れる先"]) for m in src["図に線のない筋肉"]]
if any(h["入れる先"] not in by_id for h in hidden):
    raise SystemExit("入れる先の筋肉がありません")
names = [m["名前"] for m in muscles + hidden]
if len(names) != len(set(names)):
    raise SystemExit("筋肉の名前が重なっています")

lines = {}
for side, key in (("front", "前"), ("back", "後ろ")):
    pairs = [(line, m["id"]) for m in src["筋肉"] for line in m[key + "の線"]]
    lines[side] = dict(pairs)
    other = src["筋肉として扱わない線"][key]
    rest = {l for l in figure_lines(side) if l not in other and l.split(":")[0] + ":*" not in other}
    if len(pairs) != len(lines[side]) or set(lines[side]) != rest:
        raise SystemExit(f"{key}の線に重なりか漏れがあります")

body = json.dumps([muscles, hidden, lines], ensure_ascii=False)
menus = {x["メニュー"] for m in src["筋肉"] + src["図に線のない筋肉"] for x in m["今のメニュー"] + m["メニューの見直し候補"]}
words = {w for m in menus for w in [m, re.split("[（・]", m)[0]]} - {"ふくらはぎ", "もも裏"}   # 体の場所の言葉は説明文に出てよい
leak = [w for w in sorted(words) if len(w) > 2 and w in body]
if leak or "メニュー" in body:
    raise SystemExit(f"メニュー（個人の記録）が混ざっています: {leak}")

dump = lambda rows: "[\n" + "".join("    " + json.dumps(r, ensure_ascii=False) + ",\n" for r in rows) + "]"
with open(os.path.join(MODULES, "muscles.js"), "w", encoding="utf-8", newline="\n") as f:
    f.write("// [BM-MUSCLE] tools/build_muscles.py が作る。手で直さない。\n")
    f.write("// 図に線のある筋肉。色＝塗り分けの番号、おおよそ＝図の線との対応に推測が混ざるもの\n")
    f.write(f"export const MUSCLES = {dump(muscles)};\n")
    f.write("// 表面から見えない筋肉。「入れる先」の筋肉の説明の中に出し、色も入れる先に付ける\n")
    f.write(f"export const HIDDEN = {dump(hidden)};\n")
    f.write("// 図の線（figure.jsの部位名:何番目か）→ 筋肉のid。ここに無い線（頭・手・ひざ・足首・足）は押せない\n")
    f.write("export const LINES = {\n" + "".join(f"  {s}: {json.dumps(v)},\n" for s, v in lines.items()) + "};\n")
print("筋肉", len(muscles), "奥の筋肉", len(hidden), "線", {s: len(v) for s, v in lines.items()})
