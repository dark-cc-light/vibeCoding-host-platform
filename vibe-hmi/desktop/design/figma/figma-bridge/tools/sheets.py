# 把 out/shots/frames/<主题>/ 里的截图拼成对照图:每行一个画板,左边浅色、右边深色(各缩到一半),每张拼图三行。
# 画板不都是 1280×800(样式表、组件样张更高),按各自的宽高比缩放,不拉伸。
# 用法: python figma-bridge/tools/sheets.py      → out/shots/sheet_NN.png
import glob
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FRAMES = os.path.join(ROOT, 'out', 'shots', 'frames')
SCALE = 0.5
GAP = 12
PER_SHEET = 3
FONT = 'C:/Windows/Fonts/msyh.ttc'


def load(theme, name):
    file = os.path.join(FRAMES, theme, name + '.png')
    return Image.open(file).convert('RGB') if os.path.exists(file) else None


def half(image):
    return image.resize((int(image.width * SCALE), int(image.height * SCALE)), Image.LANCZOS)


def main():
    names = sorted({os.path.splitext(os.path.basename(f))[0] for f in glob.glob(os.path.join(FRAMES, 'light', '*.png'))})
    font = ImageFont.truetype(FONT, 18)
    for old in glob.glob(os.path.join(ROOT, 'out', 'shots', 'sheet_*.png')):
        os.remove(old)
    for index in range(0, len(names), PER_SHEET):
        group = names[index:index + PER_SHEET]
        rows = []
        for name in group:
            images = [half(im) if im is not None else None for im in (load('light', name), load('dark', name))]
            w = max(im.width for im in images if im is not None)
            h = max(im.height for im in images if im is not None)
            row = Image.new('RGB', (w * 2 + GAP * 3, h + 36), (60, 60, 60))
            draw = ImageDraw.Draw(row)
            draw.text((GAP, 6), name + '    （左：浅色    右：深色）', fill=(255, 255, 255), font=font)
            for column, image in enumerate(images):
                if image is not None:
                    row.paste(image, (GAP + column * (w + GAP), 32))
                else:
                    draw.text((GAP + column * (w + GAP), 40), '缺截图', fill=(255, 120, 120), font=font)
            rows.append(row)
        width = max(r.width for r in rows)
        sheet = Image.new('RGB', (width, sum(r.height for r in rows) + GAP * (len(rows) - 1)), (60, 60, 60))
        y = 0
        for row in rows:
            sheet.paste(row, (0, y))
            y += row.height + GAP
        out = os.path.join(ROOT, 'out', 'shots', 'sheet_%02d.png' % (index // PER_SHEET + 1))
        sheet.save(out)
        print(out + '  ' + ' / '.join(group))


main()
