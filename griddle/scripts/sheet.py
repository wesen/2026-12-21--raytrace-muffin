# sheet.py: put the preset thumbnails on contact sheets: python3 scripts/sheet.py <out-prefix> <regex> [per sheet]
import re, sys, glob, os
from PIL import Image, ImageDraw
out, pat, per = sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 16
fs = [f for f in sorted(glob.glob('presets/thumbs/*.jpg')) if re.search(pat, os.path.basename(f))]
W, H, C = 400, 250, 4
for n in range(0, len(fs), per):
    part = fs[n:n + per]; rows = -(-len(part) // C); im = Image.new('RGB', (W * C, (H + 18) * rows), '#111'); d = ImageDraw.Draw(im)
    for i, f in enumerate(part):
        x, y = i % C * W, i // C * (H + 18); im.paste(Image.open(f).resize((W, H)), (x, y + 18)); d.text((x + 6, y + 3), os.path.basename(f)[:-4], fill='#eee')
    im.save(f'{out}{n // per + 1}.png'); print(f'{out}{n // per + 1}.png', len(part))
