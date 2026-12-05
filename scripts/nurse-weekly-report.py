# Weekly PDF of nurses' surveys from /api/reports/aggregate (+ optional /api/reports/nurse-quality).
# Usage: python3 scripts/nurse-weekly-report.py aggregate.json out.pdf [quality.json] [dd.mm.yyyy]
# Needs reportlab (pip install reportlab). Uses the fonts bundled in fonts/.
import json, sys, re, collections
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
F = str(__import__("pathlib").Path(__file__).resolve().parent.parent / "fonts") + "/"
pdfmetrics.registerFont(TTFont("Sans", F + "DejaVuSans.ttf")); pdfmetrics.registerFont(TTFont("SansB", F + "DejaVuSans-Bold.ttf"))
from reportlab.lib.fonts import addMapping
addMapping("Sans", 0, 0, "Sans"); addMapping("Sans", 1, 0, "SansB"); addMapping("Sans", 0, 1, "Sans"); addMapping("Sans", 1, 1, "SansB")
GREEN = colors.HexColor("#0f6b5c"); ZEBRA = colors.HexColor("#f1f6f5")
d = json.load(open(sys.argv[1])); out = sys.argv[2]
quality = json.load(open(sys.argv[3])) if len(sys.argv) > 3 else None
generated = sys.argv[4] if len(sys.argv) > 4 else ""
body = ParagraphStyle("b", fontName="Sans", fontSize=9, leading=12, spaceAfter=4)
muted = ParagraphStyle("m", parent=body, fontSize=8, textColor=colors.HexColor("#5b6472"))
title = ParagraphStyle("t", fontName="SansB", fontSize=16, leading=20, textColor=GREEN)
h = ParagraphStyle("h", fontName="SansB", fontSize=12, leading=15, spaceBefore=6, spaceAfter=5, textColor=GREEN)
cell = ParagraphStyle("c", fontName="Sans", fontSize=7.6, leading=9.2)
head = ParagraphStyle("hd", fontName="SansB", fontSize=7.8, leading=9.4, textColor=colors.white)
ddmm = lambda s: ".".join(reversed(s.split("-"))) if s else ""
num = lambda v: f"{v:,}".replace(",", " ")
def tbl(header, rows, widths, bold_last=False):
    data = [[Paragraph(x, head) for x in header]] + [[Paragraph(str(c), cell) for c in r] for r in rows]
    t = Table(data, colWidths=[w * mm for w in widths], repeatRows=1)
    st = [("BACKGROUND", (0, 0), (-1, 0), GREEN), ("GRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#c9d6d3")), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
          ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2), ("ALIGN", (2, 1), (-1, -1), "RIGHT")]
    for i in range(2, len(data), 2): st.append(("BACKGROUND", (0, i), (-1, i), ZEBRA))
    if bold_last: st += [("BACKGROUND", (0, len(data) - 1), (-1, len(data) - 1), colors.HexColor("#dcece8"))]
    t.setStyle(TableStyle(st)); return t
key = lambda c: int(re.search(r"\d+", c).group()) if re.search(r"\d+", c) else 999
nurses = d["nurses"]
special = {"ФИО медсестры не указано", "Добавлено врачом"}
by = collections.defaultdict(list)
for n in nurses: by[n["clinic"]].append(n)
days = sorted(x["date"] for x in d["byDay"])
f0, t0 = d["filters"].get("from") or (days[0] if days else ""), d["filters"].get("to") or (days[-1] if days else "")
s = [Paragraph("Сколько анкет сделали медсёстры", title),
     Paragraph(f"E-Clinic · все поликлиники · {ddmm(f0)} — {ddmm(t0)}{' · сформировано ' + generated if generated else ''}", muted), Spacer(1, 6)]
total = sum(n["surveys"] for n in nurses)
real = [n for n in nurses if n["name"] not in special]
s.append(Paragraph(f"<b>Итого:</b> {num(total)} анкет, направлено к врачу — {num(sum(n['needsDoctor'] for n in nurses))}. В списке {num(len(real))} разных ФИО медсестёр: медсёстры пишут своё имя по-разному, поэтому настоящих медсестёр меньше (часть строк — опечатки с 1–2 анкетами).", body))
s.append(Paragraph("1. По поликлиникам", h))
rows = []
for c in sorted(by, key=key):
    lst = by[c]; rl = [n for n in lst if n["name"] not in special]
    rows.append([c, num(sum(n["surveys"] for n in lst)), num(sum(n["needsDoctor"] for n in lst)), num(len([n for n in rl if n["surveys"] >= 10]))])
rows.append(["Итого", num(total), num(sum(n["needsDoctor"] for n in nurses)), num(len([n for n in real if n["surveys"] >= 10]))])
s.append(tbl(["Поликлиника", "Анкет", "К врачу", "Медсестёр с 10+ анкетами"], rows, [60, 35, 35, 55], bold_last=True))
s.append(Paragraph("2. Самые активные медсёстры (топ-20)", h))
top = sorted(real, key=lambda n: -n["surveys"])[:20]
s.append(tbl(["№", "Медсестра", "ГЦЗ", "Анкет", "К врачу", "Дней", "В день", "Первая — последняя"],
    [[i, n["name"], n["clinic"].replace("Поликлиника ", ""), num(n["surveys"]), n["needsDoctor"], n["activeDays"], round(n["surveys"] / max(1, n["activeDays"])), f"{ddmm(n['firstDate'])} — {ddmm(n['lastDate'])}"] for i, n in enumerate(top, 1)],
    [9, 50, 17, 16, 16, 15, 15, 48]))
s.append(Spacer(1, 4))
if quality:
    flagged = [n for n in quality["nurses"] if n["flags"] and (n["topBpPct"] >= 80 or (0 < n["systolicSd"] < 5) or n["sameBodyPct"] >= 50 or n["placeholderPhones"] >= 10)]
    flagged.sort(key=lambda n: -n["surveys"])
    s.append(Paragraph("Признаки неверных данных (последние 2000 анкет)", h))
    s.append(tbl(["Медсестра", "ГЦЗ", "Анкет", "Признаки"], [[n["name"], n["clinic"].replace("Поликлиника ", ""), n["surveys"], "; ".join(n["flags"])] for n in flagged[:15]] or [["—", "", "", "Сильных признаков нет"]], [45, 14, 14, 113]))
    s.append(Spacer(1, 4))
s.append(Paragraph("«В день» — в среднем за рабочий день. Больше 50 анкет в день с измерением давления, роста и веса — повод проверить анкеты (см. отчёт «Проверка анкет медсестёр»).", muted))
for c in sorted(by, key=key):
    s.append(PageBreak())
    lst = sorted(by[c], key=lambda n: (n["name"] in special, -n["surveys"]))
    s.append(Paragraph(f"3. {c}: все медсёстры", h))
    rl = [n for n in lst if n["name"] not in special]
    s.append(Paragraph(f"Анкет: {num(sum(n['surveys'] for n in lst))} · к врачу: {num(sum(n['needsDoctor'] for n in lst))} · строк в списке: {len(lst)}", muted))
    s.append(tbl(["№", "Медсестра", "Анкет", "К врачу", "Дней работы", "Первая — последняя"],
        [[i, n["name"], num(n["surveys"]), n["needsDoctor"], n["activeDays"], f"{ddmm(n['firstDate'])} — {ddmm(n['lastDate'])}"] for i, n in enumerate(lst, 1)], [10, 72, 18, 17, 22, 47]))
s.append(Spacer(1, 6))
s.append(Paragraph("Разные написания одной фамилии и имени (х/ҳ, с отчеством и без) объединены автоматически; явные опечатки остаются отдельными строками, поэтому у одной медсестры может быть несколько строк с 1–2 анкетами. «ФИО медсестры не указано» — старые записи; «Добавлено врачом» — пациенты, которых внёс врач. Архивные анкеты не учитываются. Поликлиники №3, 5, 6, 8, 13 исключены из системы.", muted))
def footer(c, doc):
    c.saveState(); c.setFont("Sans", 7.5); c.setFillColor(colors.grey); c.drawRightString(A4[0] - 14 * mm, 9 * mm, f"E-Clinic · анкеты медсестёр · стр. {doc.page}"); c.restoreState()
SimpleDocTemplate(out, pagesize=A4, leftMargin=12 * mm, rightMargin=12 * mm, topMargin=12 * mm, bottomMargin=14 * mm, title="Анкеты медсестёр").build(s, onFirstPage=footer, onLaterPages=footer)
print(total, len(real))
