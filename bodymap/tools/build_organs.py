"""[BM-ORGAN] 臓器の名前・基礎知識と図を作る（2026-12-10、brain #-452）。

使い方: python -I build_organs.py <情報部の元データ.json> <homo_sapiens.male.svgと.female.svgのあるフォルダ>
js/modules/ の organs.js（説明）と organ_male.js・organ_female.js（図）を作る。
図はEBI anatomogram（CC BY 4.0）から使う部品だけを取り出し、変形を計算し直して、細かすぎる線を間引く。
元データの「関係するがん」は出さない（病気のレイヤーで、説明と一緒に出すため。2026-12-10、ご本人）。
"""
import json
import math
import os
import re
import sys
import xml.etree.ElementTree as ET

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
MODULES = os.path.join(HERE, "..", "js", "modules")
SCALE = 20        # もとの枠（約106×195）を広げてから整数に丸める
TOLERANCE = 0.6   # 間引きで許すずれ（広げたあとの目盛り。スマホの画面で1ピクセル未満）
TINY = 3          # これより小さいかけらは捨てる（広げたあとの目盛り）

GROUPS = ["頭と首", "胸", "腹", "骨盤", "全身"]
# 塗り分けの色（1〜6）。隣り合う・重なる臓器が同じ色にならないように決めた
TINTS = dict(x.split(":") for x in (
    "brain:1 eye:2 nose:3 mouth:4 salivary_gland:2 pharynx:5 larynx:3 thyroid:4 "
    "trachea:5 lung:1 heart:4 aorta:6 esophagus:3 breast:4 diaphragm:6 "
    "liver:3 gallbladder:5 stomach:4 duodenum:6 pancreas:2 spleen:6 small_intestine:2 large_intestine:1 kidney:5 adrenal:2 "
    "bladder:6 prostate:3 testis:5 uterus:4 cervix:5 ovary:3 fallopian_tube:5 "
    "blood_vessel:4 lymph_node:5 bone_marrow:3 nerve:1 skin:3").split())
# 図で気をつけること（画面に出す短い文）
FIGURE_NOTES = {
    "nose": "図は、鼻の仕切りなど一部だけです。",
    "pharynx": "図は、上の部分（上咽頭）と扁桃だけです。",
    "larynx": "図の場所はおおよそです。",
    "blood_vessel": "図は、太い血管だけです。",
    "lymph_node": "図は代表の場所だけです。実際は全身にあります。",
    "bone_marrow": "図は左の太ももの骨だけです。実際はほかの骨にもあります。",
}
# 元データの補足のうち、病名に触れているものの言い換え
NOTES = {
    "cervix": "長さ2〜3cm",
    "pleura": "",
    "thymus": "思春期のあと、だんだん小さくなる",
    "ureter": "太さは数ミリ、長さは約28cm",
    "peritoneum": "",
}


# ===== 説明 =====

def item(o, **more):
    return {"id": o["id"], "名前": o["名前"], "読み": o["読み"], **more, "場所": o["場所"], "働き": o["働き"],
            "補足": NOTES.get(o["id"], o["補足"]), "出典": o["出典"]}


src = json.load(open(sys.argv[1], encoding="utf-8"))
by_id = {o["id"]: o for o in src["臓器"]}
order, on_select = src["重ねる順（奥から手前）"], src["選んだときだけ塗る"]
if sorted(order + on_select) != sorted(by_id) or set(TINTS) != set(by_id):
    raise SystemExit("重ねる順か色の表と、臓器が一致しません")
if {o["分類"] for o in src["臓器"]} != set(GROUPS):
    raise SystemExit("分類が一致しません")
unsure = {o["id"] for o in src["臓器"] if o["対応の確かさ"] != "高"}
if unsure - set(FIGURE_NOTES):
    raise SystemExit(f"場所の確かさの添え書きがありません: {unsure - set(FIGURE_NOTES)}")
organs = [item(o, 分類=o["分類"], 性=o["性"], 色=int(TINTS[o["id"]]), 図の注意=FIGURE_NOTES.get(o["id"], ""))
          for g in GROUPS for o in src["臓器"] if o["分類"] == g]
details = [item(o, 入れる先=o["入れる先"], 性=o["性"]) for o in src["くわしい部分・図にない臓器"]]
if any(d["入れる先"] not in by_id for d in details):
    raise SystemExit("入れる先の臓器がありません")
words = [(o["名前"], w) for o in organs + details for k in ("場所", "働き", "補足") for w in ("がん", "癌", "腫") if w in o[k]]
if words:
    raise SystemExit(f"病名が混ざっています（NOTESで言い換える）: {words}")


# ===== 図 =====

def multiply(a, b):
    return (a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
            a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5])


def matrix(text):
    m = (1, 0, 0, 1, 0, 0)
    for name, args in re.findall(r"(\w+)\(([^)]*)\)", text or ""):
        v = [float(x) for x in re.split(r"[\s,]+", args.strip())]
        if name == "matrix":
            t = tuple(v)
        elif name == "translate":
            t = (1, 0, 0, 1, v[0], v[1] if len(v) > 1 else 0)
        elif name == "scale":
            t = (v[0], 0, 0, v[-1], 0, 0)
        elif name == "rotate":
            c, s = math.cos(math.radians(v[0])), math.sin(math.radians(v[0]))
            t = (c, s, -s, c, 0, 0)
            if len(v) == 3:
                t = multiply(multiply((1, 0, 0, 1, v[1], v[2]), t), (1, 0, 0, 1, -v[1], -v[2]))
        else:
            raise SystemExit(f"知らない変形です: {name}")
        m = multiply(m, t)
    return m


def arc(p, rx, ry, turn, large, sweep, q):
    """SVGの楕円の弧を点の列にする（SVG仕様 付録B.2.4）"""
    if p == q or not rx or not ry:
        return [q]
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    dx, dy = (p[0] - q[0]) / 2, (p[1] - q[1]) / 2
    x, y = c * dx + s * dy, -s * dx + c * dy
    rx, ry = abs(rx), abs(ry)
    grow = math.sqrt(max(1, (x / rx) ** 2 + (y / ry) ** 2))
    rx, ry = rx * grow, ry * grow
    k = math.sqrt(max(0, (rx * ry) ** 2 - (rx * y) ** 2 - (ry * x) ** 2) / ((rx * y) ** 2 + (ry * x) ** 2)) * (-1 if large == sweep else 1)
    cx, cy = k * rx * y / ry, -k * ry * x / rx
    a = math.atan2((y - cy) / ry, (x - cx) / rx)
    d = math.atan2((-y - cy) / ry, (-x - cx) / rx) - a
    d += 2 * math.pi if sweep and d < 0 else -2 * math.pi if not sweep and d > 0 else 0
    mx, my = (p[0] + q[0]) / 2, (p[1] + q[1]) / 2
    out = []
    for i in range(1, 25):
        u, v = rx * math.cos(a + d * i / 24) + cx, ry * math.sin(a + d * i / 24) + cy
        out.append((c * u - s * v + mx, s * u + c * v + my))
    return out


def contours(d):
    """線の文字列 → 閉じた点の列。素材で使われているのは M・L・C・A・Z だけ（ほかが出たら止める）"""
    tokens = re.findall(r"[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?", d)
    out, at, command = [], 0, None

    def take(n):
        nonlocal at
        at += n
        return [float(x) for x in tokens[at - n:at]]
    while at < len(tokens):
        if tokens[at].isalpha():
            command = tokens[at]
            at += 1
        if command == "M":
            out.append([tuple(take(2))])
            command = "L"
        elif command == "L":
            out[-1].append(tuple(take(2)))
        elif command == "C":
            p, v = out[-1][-1], take(6)
            for i in range(1, 13):
                t = i / 12
                a, b, c, e = (1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3
                out[-1].append((a * p[0] + b * v[0] + c * v[2] + e * v[4], a * p[1] + b * v[1] + c * v[3] + e * v[5]))
        elif command == "A":
            v = take(7)
            out[-1].extend(arc(out[-1][-1], v[0], v[1], v[2], v[3] != 0, v[4] != 0, (v[5], v[6])))
        elif command == "Z":
            if at < len(tokens) and tokens[at] != "M":
                out.append([out[-1][0]])
        else:
            raise SystemExit(f"知らない線の命令です: {command}")
    return out


def thin(points):
    """ダグラス・ポイカー法で点を間引く"""
    keep, stack = {0, len(points) - 1}, [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = points[a], points[b]
        dx, dy = bx - ax, by - ay
        length, far, best = dx * dx + dy * dy, None, TOLERANCE ** 2
        for i in range(a + 1, b):
            x, y = points[i]
            t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / length)) if length else 0
            gap = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2
            if gap > best:
                far, best = i, gap
        if far:
            keep.add(far)
            stack += [(a, far), (far, b)]
    return [points[i] for i in sorted(keep)]


def shape(element, m):
    """1つの図形 → 整数の線。かけらしか残らなければ空"""
    tag = element.tag.split("}")[1]
    if tag == "path":
        rings = contours(element.get("d"))
    elif tag in ("ellipse", "circle"):
        g = lambda k: float(element.get(k) or 0)
        rx, ry = g("rx") or g("r"), g("ry") or g("r")
        rings = [[(g("cx") + rx * math.cos(i * math.pi / 24), g("cy") + ry * math.sin(i * math.pi / 24)) for i in range(48)]]
    elif tag == "rect":
        x, y, w, h = (float(element.get(k) or 0) for k in ("x", "y", "width", "height"))
        rings = [[(x, y), (x + w, y), (x + w, y + h), (x, y + h)]]
    else:
        raise SystemExit(f"知らない図形です: {tag}")
    out = ""
    for ring in rings:
        pts = [((m[0] * x + m[2] * y + m[4]) * SCALE, (m[1] * x + m[3] * y + m[5]) * SCALE) for x, y in ring]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        if max(max(xs) - min(xs), max(ys) - min(ys)) < TINY:
            continue
        pts = [(round(x), round(y)) for x, y in thin(pts + pts[:1])][:-1]
        pts = [p for i, p in enumerate(pts) if i == 0 or p != pts[i - 1]]
        if len(pts) < 3:
            continue
        steps = [f"{b[0] - a[0]} {b[1] - a[1]}" for a, b in zip(pts, pts[1:])]
        out += f"M{pts[0][0]} {pts[0][1]}l" + " ".join(steps).replace(" -", "-") + "z"
    return out


def figure(path, key):
    root = ET.parse(path).getroot()
    parent = {c: p for p in root.iter() for c in p}
    found = {e.get("id"): e for e in root.iter() if e.get("id")}

    def lines(i):
        if i not in found:
            raise SystemExit(f"図に部品がありません: {i}")
        top, up = found[i], (1, 0, 0, 1, 0, 0)
        while top in parent:
            top = parent[top]
            up = multiply(matrix(top.get("transform")), up)
        out = []

        def walk(e, m):
            tag = e.tag.split("}")[1] if "}" in e.tag else e.tag
            if tag in ("title", "a"):   # a は素材の配布元へのリンクの印
                return
            m = multiply(m, matrix(e.get("transform")))
            if tag == "g":
                for c in e:
                    walk(c, m)
            else:
                out.append(shape(e, m))
        walk(found[i], up)
        return [x for x in out if x]
    parts = {o["id"]: [x for i in o[key] for x in lines(i)] for o in src["臓器"] if o[key]}
    # 皮膚は輪郭の輪（外側と内側の線）なので、外側だけを残して体の形全体を塗れるようにする
    rings = "".join(parts["skin"]).split("M")[1:]
    if len(rings) != 2:
        raise SystemExit("皮膚の線の形が変わっています")
    parts["skin"] = ["M" + rings[0]]
    empty = [i for i, x in parts.items() if not x]
    if empty:
        raise SystemExit(f"線が残らなかった臓器があります: {empty}")
    width, height = (round(float(root.get(k)) * SCALE) for k in ("width", "height"))
    return {"width": width, "height": height, "outline": lines("LAYER_OUTLINE"), "parts": parts}


dump = lambda rows: "[\n" + "".join("    " + json.dumps(r, ensure_ascii=False) + ",\n" for r in rows) + "]"
with open(os.path.join(MODULES, "organs.js"), "w", encoding="utf-8", newline="\n") as f:
    f.write("// [BM-ORGAN] tools/build_organs.py が作る。手で直さない。\n")
    f.write("// 図で選べる臓器。性＝共通・男・女（その図にだけある）、色＝塗り分けの番号\n")
    f.write(f"export const ORGANS = {dump(organs)};\n")
    f.write("// くわしい部分・図にない臓器。「入れる先」の臓器の説明の中に出す\n")
    f.write(f"export const DETAILS = {dump(details)};\n")
    f.write("// 重ねる順（奥から手前）。ここに無い臓器は、選んだときだけ塗る\n")
    f.write(f"export const ORDER = {json.dumps(order)};\n")
for sex, key in (("male", "男の部品"), ("female", "女の部品")):
    fig = figure(os.path.join(sys.argv[2], f"homo_sapiens.{sex}.svg"), key)
    text = ("// [BM-ORGAN] tools/build_organs.py が作る。手で直さない。\n"
            "// 図: EBI anatomogram (https://github.com/ebi-gene-expression-group/anatomogram), CC BY 4.0。使う部品を取り出し、線を間引いた\n"
            f"export const FIGURE = {{ width: {fig['width']}, height: {fig['height']},\n  outline: {json.dumps(fig['outline'])},\n  parts: {{\n"
            + "".join(f"    {i}: {json.dumps(x)},\n" for i, x in fig["parts"].items()) + "  } };\n")
    with open(os.path.join(MODULES, f"organ_{sex}.js"), "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    big = sorted(((len("".join(x)), i) for i, x in fig["parts"].items()), reverse=True)[:5]
    print(sex, "臓器", len(fig["parts"]), "枠", fig["width"], fig["height"], "大きさ", len(text), big)
print("臓器", len(organs), "くわしい部分", len(details))
