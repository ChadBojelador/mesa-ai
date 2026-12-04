import html, pathlib, re, subprocess, sys, tempfile
from PIL import Image, ImageChops

EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
src_dir = pathlib.Path(sys.argv[1])
work = pathlib.Path(sys.argv[2]); work.mkdir(exist_ok=True)

PAGE = """<!doctype html><html><head><meta charset="utf-8">
<style>body{margin:0;background:#fff;font-family:Arial,sans-serif}</style></head><body>
<pre class="mermaid">%s</pre>
<script type="module">
import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';
mermaid.initialize({startOnLoad:false, theme:'neutral', fontFamily:'Arial', flowchart:{htmlLabels:true, curve:'basis'}, er:{useMaxWidth:false}, flowchart_useMaxWidth:false});
await mermaid.run();
document.body.setAttribute('data-done','1');
</script></body></html>"""

def edge(*args):
    return subprocess.run([EDGE, "--headless", "--disable-gpu", "--hide-scrollbars", *args],
                          capture_output=True, text=True, encoding="utf-8", timeout=120)

def trim(png):
    im = Image.open(png).convert("RGB")
    bg = Image.new("RGB", im.size, (255, 255, 255))
    box = ImageChops.difference(im, bg).getbbox()
    if box:
        pad = 30
        box = (max(box[0]-pad, 0), max(box[1]-pad, 0), min(box[2]+pad, im.width), min(box[3]+pad, im.height))
        im = im.crop(box)
    im.save(png)
    return im.size

for mmd in sorted(src_dir.glob("*.mmd")):
    page = work / (mmd.stem + ".html")
    page.write_text(PAGE % html.escape(mmd.read_text(encoding="utf-8")), encoding="utf-8")
    dom = edge("--virtual-time-budget=15000", "--dump-dom", page.as_uri()).stdout
    m = re.search(r"<svg.*?</svg>", dom, re.S)
    if not m:
        print("NO SVG", mmd.name); continue
    svg = m.group(0)
    vb = re.search(r'viewBox="([\d.\-]+) ([\d.\-]+) ([\d.]+) ([\d.]+)"', svg)
    w, h = float(vb.group(3)), float(vb.group(4))
    svg = re.sub(r'style="max-width:[^"]*"', "", svg, count=1)
    svg = svg.replace("<svg", f'<svg width="{w:.0f}" height="{h:.0f}"', 1) if 'width="100%"' not in svg else svg.replace('width="100%"', f'width="{w:.0f}" height="{h:.0f}"', 1)
    out_svg = src_dir / (mmd.stem + ".svg")
    out_svg.write_text(svg, encoding="utf-8")
    holder = work / (mmd.stem + "-shot.html")
    holder.write_text(f'<!doctype html><html><body style="margin:0;background:#fff">{svg}</body></html>', encoding="utf-8")
    png = src_dir / (mmd.stem + ".png")
    edge("--force-device-scale-factor=2", f"--window-size={int(w)+40},{int(h)+40}", f"--screenshot={png}", holder.as_uri())
    print(mmd.name, "->", trim(png))
