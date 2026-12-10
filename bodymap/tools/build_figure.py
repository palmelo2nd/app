"""[BM-FIG] 人体図の線を取り出して js/modules/figure.js を作る（2026-12-10、brain #-446）。

もとは react-native-body-highlighter（MIT、LICENSE-figure.txt）の assets/bodyFront.ts・bodyBack.ts。
使い方: python -I build_figure.py <bodyFront.tsとbodyBack.tsのあるフォルダ>
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "js", "modules", "figure.js")
PATH = re.compile(r'"([Mm][0-9eE ,.\-+a-zA-Z]*)"')


def parts(path):
    text = open(path, encoding="utf-8").read()
    out = []
    for block in text.split('slug: "')[1:]:
        slug, rest = block.split('"', 1)
        if not re.fullmatch(r"[a-z-]+", slug):
            raise SystemExit(f"部位の名前が読めません: {slug!r}")
        paths = PATH.findall(rest)
        if not paths:
            raise SystemExit(f"線がありません: {slug}")
        out.append({"slug": slug, "d": paths})
    quoted = len(re.findall(r'"[Mm]\s*-?\d', text))
    if quoted != sum(len(p["d"]) for p in out):
        raise SystemExit("取り出せていない線があります")
    return out


src = sys.argv[1]
# もとの枠は 0 0 724 1448 と 724 0 724 1448。まわりの余白を削って図を大きく見せる
sides = [("front", "41 85 646 1268", "bodyFront.ts"), ("back", "760 85 646 1268", "bodyBack.ts")]
with open(OUT, "w", encoding="utf-8", newline="\n") as f:
    f.write("// [BM-FIG] tools/build_figure.py が作る。手で直さない。\n")
    f.write("// 図: react-native-body-highlighter, Copyright (c) 2022 ELABBASSI Hicham, MIT License（全文は LICENSE-figure.txt）\n")
    f.write("export const FIGURE = {\n")
    for side, box, name in sides:
        ps = parts(os.path.join(src, name))
        f.write(f"  {side}: {{ viewBox: '{box}', parts: [\n")
        for p in ps:
            f.write("    " + json.dumps(p, ensure_ascii=False) + ",\n")
        f.write("  ] },\n")
        print(side, len(ps), "部位", sum(len(p["d"]) for p in ps), "本")
    f.write("};\n")
