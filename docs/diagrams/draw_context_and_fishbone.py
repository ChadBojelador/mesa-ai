import math, pathlib, subprocess, sys
from PIL import Image, ImageChops

EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
out = pathlib.Path(sys.argv[1]).resolve(); work = pathlib.Path(sys.argv[2]).resolve(); work.mkdir(exist_ok=True)
F = 'font-family="Arial, sans-serif"'
DEFS = '<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#222"/></marker></defs>'

def esc(s): return s.replace("&", "&amp;").replace("<", "&lt;")

def text(x, y, s, size=15, anchor="middle", weight="normal", fill="#111"):
    lines = s.split("\n"); out = []
    y0 = y - (len(lines) - 1) * size * 0.6
    for i, l in enumerate(lines):
        out.append(f'<text x="{x:.1f}" y="{y0 + i*size*1.2:.1f}" {F} font-size="{size}" text-anchor="{anchor}" font-weight="{weight}" fill="{fill}" dominant-baseline="middle">{esc(l)}</text>')
    return "".join(out)

def render(name, w, h, body):
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{DEFS}<rect width="{w}" height="{h}" fill="#fff"/>{body}</svg>'
    (out / f"{name}.svg").write_text(svg, encoding="utf-8")
    page = work / f"{name}.html"
    page.write_text(f'<!doctype html><html><body style="margin:0">{svg}</body></html>', encoding="utf-8")
    png = out / f"{name}.png"
    subprocess.run([EDGE, "--headless", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2",
                    f"--window-size={w},{h}", f"--screenshot={png}", page.as_uri()], capture_output=True, timeout=120)
    im = Image.open(png).convert("RGB")
    box = ImageChops.difference(im, Image.new("RGB", im.size, (255, 255, 255))).getbbox()
    if box:
        im = im.crop((max(box[0]-30, 0), max(box[1]-30, 0), min(box[2]+30, im.width), min(box[3]+30, im.height)))
    im.save(png); print(name, im.size)

# ---------- Context diagram ----------
W, H = 1300, 900
cx, cy, r = W/2, H/2, 110
ents = [  # name, angle(deg), inbound label (entity->system), outbound label (system->entity)
    ("Customer", 180, "table QR scan,\ncart, order", "menu, order QR,\nlive order status"),
    ("Cashier", 240, "order QR or ref,\ncash / GCash details", "amount due,\nchange, receipt"),
    ("Kitchen Staff", 300, "preparation\nstatus updates", "paid order\ntickets"),
    ("Owner /\nAdministrator", 0, "menu, table, staff changes,\nreport filters, questions", "dashboard, reports,\nAI insights, planning advice"),
    ("Google\nGemini API", 90, "plain-language\ninterpretation", "computed metrics,\nowner question"),
]
body = []
R = 430
for name, ang, lin, lout in ents:
    a = math.radians(ang)
    ex, ey = cx + R*math.cos(a), cy - R*math.sin(a) * 0.82
    dx, dy = ex - cx, ey - cy; d = math.hypot(dx, dy); ux, uy = dx/d, dy/d; px, py = -uy, ux
    off = 16
    bw, bh = 170, 70
    # where line meets box (approx)
    t = min((bw/2+6)/abs(ux) if ux else 1e9, (bh/2+6)/abs(uy) if uy else 1e9)
    bx, by = ex - ux*t, ey - uy*t
    sx, sy = cx + ux*(r+6), cy + uy*(r+6)
    # inbound: entity -> system (offset +)
    body.append(f'<line x1="{bx+px*off:.1f}" y1="{by+py*off:.1f}" x2="{sx+px*off:.1f}" y2="{sy+py*off:.1f}" stroke="#222" stroke-width="1.6" marker-end="url(#a)"/>')
    body.append(f'<line x1="{sx-px*off:.1f}" y1="{sy-py*off:.1f}" x2="{bx-px*off:.1f}" y2="{by-py*off:.1f}" stroke="#222" stroke-width="1.6" marker-end="url(#a)"/>')
    mx, my = (bx+sx)/2, (by+sy)/2
    lo = 62 + 55*abs(ux)**0 * (1-abs(ux))
    body.append(text(mx+px*lo, my+py*lo, lin, 14))
    body.append(text(mx-px*lo, my-py*lo, lout, 14))
    body.append(f'<rect x="{ex-bw/2:.1f}" y="{ey-bh/2:.1f}" width="{bw}" height="{bh}" fill="#f4f4f4" stroke="#111" stroke-width="2"/>')
    body.append(text(ex, ey, name, 17, weight="bold"))
body.append(f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="#111"/>')
body.append(text(cx, cy, "0\nMESA-AI\nSystem", 22, weight="bold", fill="#fff"))
render("01-context-diagram", W, H, "".join(body))

# ---------- Fishbone ----------
W, H = 1500, 760
spineY = 380; x0, x1 = 40, 1180
body = [f'<line x1="{x0}" y1="{spineY}" x2="{x1}" y2="{spineY}" stroke="#111" stroke-width="4" marker-end="url(#a)"/>']
body.append(f'<rect x="{x1+10}" y="{spineY-80}" width="290" height="160" fill="#111"/>')
body.append(text(x1+155, spineY, "Slow, error-prone\nrestaurant operations\nand unused sales data", 19, weight="bold", fill="#fff"))
cats = [
    ("PEOPLE", ["Cashiers re-key every order", "Miscommunication with kitchen", "Owner lacks analytics skills"]),
    ("PROCESS", ["Manual order-taking and tickets", "Long counter queues", "Unclear payment status"]),
    ("TECHNOLOGY", ["Separate tools for POS, kitchen, reports", "No real-time order status", "No digital menu for customers"]),
    ("DATA", ["Sales records scattered or on paper", "Reports compiled by hand", "No view of peak hours or top items"]),
    ("PAYMENT", ["Cash change computed by hand", "GCash references not recorded", "Unpaid orders reach the kitchen"]),
    ("MANAGEMENT", ["Decisions based on guesswork", "No stock or demand planning", "Prep times and cancellations unmeasured"]),
]
xs = [380, 700, 1020]
for i, (cat, causes) in enumerate(cats):
    top = i < 3; bx = xs[i % 3]
    ty = 70 if top else H - 70
    body.append(f'<line x1="{bx-170}" y1="{ty + (25 if top else -25)}" x2="{bx}" y2="{spineY}" stroke="#111" stroke-width="2.5"/>')
    body.append(f'<rect x="{bx-250}" y="{ty-22 if top else ty-18}" width="160" height="40" fill="#f4f4f4" stroke="#111" stroke-width="2"/>')
    body.append(text(bx-170, ty-2 if top else ty+2, cat, 16, weight="bold"))
    for j, c in enumerate(causes):
        f = (j+1) / 4.2
        lx = bx-170 + 170*f
        ly = (ty+25) + (spineY-(ty+25))*f if top else (ty-25) + (spineY-(ty-25))*f
        body.append(f'<line x1="{lx-270}" y1="{ly:.1f}" x2="{lx}" y2="{ly:.1f}" stroke="#555" stroke-width="1.3" marker-end="url(#a)"/>')
        body.append(text(lx-14, ly-11, c, 13, anchor="end"))
render("07-fishbone", W, H, "".join(body))

# ---------- Architecture (three tiers) ----------
W, H = 1400, 980
body = []
def box(x, y, w, h, label, fill="#f4f4f4", size=15, weight="normal", color="#111", stroke="#111"):
    body.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{fill}" stroke="{stroke}" stroke-width="1.8"/>')
    body.append(text(x+w/2, y+h/2, label, size, weight=weight, fill=color))
def tier(y, h, title):
    body.append(f'<rect x="40" y="{y}" width="{W-80}" height="{h}" fill="#fafafa" stroke="#999" stroke-dasharray="6 4"/>')
    body.append(text(60, y+18, title, 15, anchor="start", weight="bold"))
def arrow(x1, y1, x2, y2, label="", dash=False, lx=0):
    d = ' stroke-dasharray="6 5"' if dash else ""
    body.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="#222" stroke-width="1.6"{d} marker-end="url(#a)"/>')
    if label: body.append(text((x1+x2)/2 + lx, (y1+y2)/2, label, 13, anchor="start"))
tier(30, 150, "PRESENTATION TIER  ·  React 19 + Vite web client (phones, tablets, desktops)")
cols = [110, 420, 730, 1040]
for x, l in zip(cols, ["Customer page\n/t/:tableCode\n(no login)", "Cashier POS\n/cashier", "Kitchen Display\n/kitchen", "Owner workspace\n/owner"]):
    box(x, 70, 250, 90, l)
tier(260, 300, "APPLICATION TIER  ·  Node.js + Express 5 REST API")
box(110, 300, 1180, 60, "Auth middleware: Supabase token check, active staff profile, role guards (admin, cashier, kitchen), rate limits", "#fff")
box(110, 390, 860, 80, "Modules: orders · payments · kitchen · menu · tables · staff\nanalytics · ai · inventory · advisor (routes → controller → service)", "#fff")
box(1000, 390, 290, 80, "Job: every minute calls\nexpire_unpaid_orders()", "#fff")
tier(650, 200, "DATA AND SERVICES TIER")
box(80, 700, 330, 110, "Supabase PostgreSQL\ntables + RPC functions\n(create_order, confirm_order_payment,\ntransition_order_status ...)", "#111", 13, "bold", "#fff")
box(440, 700, 200, 110, "Supabase Auth\nstaff sign-in,\ntoken refresh")
box(670, 700, 200, 110, "Supabase Storage\nmenu and\nstaff photos")
box(900, 700, 180, 110, "Supabase\nRealtime\nlive order events")
box(1110, 700, 210, 110, "Google Gemini API\n(external)\nexplains metrics")
for x in cols[1:]:
    arrow(x+125, 160, x+125, 300)
body.append(text(cols[1]+135, 230, "HTTPS + Bearer token", 13, anchor="start"))
arrow(cols[0]+125, 160, cols[0]+125, 390)
body.append(text(cols[0]+135, 230, "HTTPS, public\norder API", 13, anchor="start"))
arrow(300, 470, 245, 700, "queries, rpc()", lx=-110)
arrow(540, 470, 540, 700, "sign-in, verify token", lx=8)
arrow(770, 470, 770, 700, "uploads", lx=8)
arrow(940, 470, 1215, 700, "verified metrics only", lx=40)
arrow(410, 838, 900, 838)
body.append(text(600, 848, "change events", 13, anchor="start"))
body.append(f'<path d="M990,700 C990,620 1340,620 1340,400 L1340,200 L1340,185" fill="none" stroke="#222" stroke-width="1.6" stroke-dasharray="6 5" marker-end="url(#a)"/>')
body.append(text(1180, 222, "Realtime: live order updates\nto POS, kitchen, customer", 12, anchor="start"))
render("05-architecture", W, H, "".join(body))
