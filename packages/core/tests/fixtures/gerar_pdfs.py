"""
Gera os PDFs usados nos testes automáticos (conteúdo FICTÍCIO, apenas para testes).
Uso: python3 gerar_pdfs.py   (requer reportlab, Pillow e qpdf)
"""
import os, random, subprocess
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
out = lambda name: os.path.join(HERE, name)
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

LOREM = ("O presente seguro garante ao Segurado, até o Limite Máximo de Indenização fixado na apólice, "
         "o pagamento de indenização por prejuízos decorrentes dos riscos cobertos, observadas as "
         "condições, franquias e participações obrigatórias previstas neste documento. ")

PAGES = [
    ["CONDIÇÕES GERAIS – SEGURO EMPRESARIAL",
     "SEGURADORA EXEMPLO S.A. – DOCUMENTO FICTÍCIO PARA TESTES",
     "",
     "CLÁUSULA 1 – OBJETO DO SEGURO",
     LOREM * 3,
     "",
     "CLÁUSULA 2 – COBERTURA BÁSICA",
     "Estão cobertos os danos materiais causados por incêndio, queda de raio e explosão. " * 4],
    ["CLÁUSULA 3 – COBERTURAS ADICIONAIS",
     "3.1 Danos elétricos: cobre danos a máquinas e equipamentos elétricos causados por variações "
     "anormais de tensão, curto-circuito ou descarga atmosférica, mediante contratação adicional. " * 2,
     "3.2 Alagamento e inundação: cobre danos causados por água proveniente de chuva, transbordamento "
     "de rios ou rompimento de tubulação, desde que expressamente contratada. " * 2,
     "",
     "CLÁUSULA 5 – RISCOS EXCLUÍDOS",
     "Não estão cobertos os prejuízos decorrentes de desgaste natural, falta de manutenção, atos de "
     "guerra, contaminação radioativa e infiltração lenta de água. " * 3],
    ["TABELA DE FRANQUIAS",
     "Cobertura                  Franquia            Limite",
     "Incêndio                   R$ 1.000,00         100%",
     "Danos elétricos            10% dos prejuízos   R$ 50.000,00",
     "Alagamento                 R$ 5.000,00         R$ 200.000,00",
     "Equipamentos portáteis     15%                 R$ 30.000,00",
     "",
     "CLÁUSULA 9 – ÂMBITO GEOGRÁFICO",
     "As coberturas deste seguro aplicam-se exclusivamente a sinistros ocorridos no território nacional. " * 2],
]

def wrap(text, width=95):
    words, lines, cur = text.split(), [], ""
    for w in words:
        if len(cur) + len(w) + 1 > width:
            lines.append(cur); cur = w
        else:
            cur = f"{cur} {w}".strip()
    if cur: lines.append(cur)
    return lines or [""]

def digital_pdf(path, pages, printed_offset=2):
    c = canvas.Canvas(path, pagesize=A4)
    for i, paras in enumerate(pages):
        y = 800
        for p in paras:
            for line in (wrap(p) if not p.startswith(("Cobertura ", "Incêndio ", "Danos el", "Alagamento ", "Equipamentos ")) else [p]):
                c.setFont("Courier" if "  " in line else "Helvetica", 10)
                c.drawString(50, y, line); y -= 14
            y -= 6
        c.setFont("Helvetica", 9); c.drawString(290, 30, f"Página {i + 1 + printed_offset}")
        c.showPage()
    c.save()

def scanned_page(paras, angle=0.6, noise=True, blank=False):
    img = Image.new("L", (2480, 3508), 255)  # A4 a 300 DPI
    d = ImageDraw.Draw(img); font = ImageFont.truetype(FONT, 38)
    y = 200
    if not blank:
        for p in paras:
            for line in wrap(p, 80):
                d.text((180, y), line, fill=20, font=font); y += 58
            y += 30
    if noise:
        rnd = random.Random(7)
        for _ in range(4000 if not blank else 60000):
            x, yy = rnd.randrange(2480), rnd.randrange(3508)
            d.point((x, yy), fill=rnd.randrange(0, 200))
    return img.rotate(angle, fillcolor=255, expand=False)

def scanned_pdf(path, imgs):
    imgs[0].save(path, "PDF", resolution=300.0, save_all=True, append_images=imgs[1:])

digital_pdf(out("digital.pdf"), PAGES)
scanned_pdf(out("digitalizado.pdf"), [scanned_page(PAGES[0]), scanned_page(PAGES[1])])
scanned_pdf(out("ilegivel.pdf"), [scanned_page([], blank=True).resize((1240, 1754))])

# Corrompido: metade do arquivo digital.
data = open(out("digital.pdf"), "rb").read()
open(out("corrompido.pdf"), "wb").write(data[: len(data) // 2])

# Com senha de abertura.
subprocess.run(["qpdf", "--encrypt", "senha123", "senha123", "256", "--", out("digital.pdf"), out("com-senha.pdf")], check=True)

# Com JavaScript (abre um alerta): montado à mão e reparado pelo qpdf.
js = b"""%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R /OpenAction 4 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >> endobj
4 0 obj << /S /JavaScript /JS (app.alert('teste');) >> endobj
trailer << /Root 1 0 R >>
%%EOF
"""
open(out("_js_bruto.pdf"), "wb").write(js)
subprocess.run(["qpdf", out("_js_bruto.pdf"), out("com-javascript.pdf")], check=False)
os.remove(out("_js_bruto.pdf"))

# Não é PDF (texto renomeado).
open(out("nao-e-pdf.pdf"), "wb").write(b"Isto nao e um PDF.\n")
print("PDFs de teste gerados em", HERE)
