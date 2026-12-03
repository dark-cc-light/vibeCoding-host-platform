# 把截图计划(figma-bridge/tools/gen-plan.js --shots 生成的 build_shots.json)存下的单帧截图,
# 按 design/shots.json 的清单整理成两种东西:
#   out/shots/frames/<light|dark>/<画板名>.png   每一帧单独一份(模拟器比对、做新页面时对照用)
#   out/shots/sheet_NN.png                      2x2 拼图,一次能看四帧;只有一帧的清单(流程图分区)不拼
# 用法: python figma-bridge/tools/sheet.py
# 注意:单帧截图(sNN_K.png)拼完会删掉;没截到的清单会报“缺截图”,这时把整个截图计划重跑一遍。
# 单帧目录(frames/)只增不删,补截一部分不会影响已有的单帧。
import json
import os
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SHOTS = os.path.join(ROOT, 'out', 'shots')
FRAMES = os.path.join(SHOTS, 'frames')
GAP = 8
THEME_DIR = {'浅色': 'light', '深色': 'dark'}


def safe_name(name):
    # 画板名里有空格和点,没有路径分隔符;保险起见还是过滤一遍
    return ''.join(c if c not in '\\/:*?"<>|' else '_' for c in name)


def main():
    sheets = json.load(open(os.path.join(ROOT, 'design', 'shots.json'), encoding='utf-8'))['sheets']
    # 单帧目录只增不删:只补截了一部分的时候,已有的单帧不会被清掉
    for theme in ('light', 'dark'):
        os.makedirs(os.path.join(FRAMES, theme), exist_ok=True)
    for si, sheet in enumerate(sheets, 1):
        tag = 's%02d_' % si
        files = sorted(f for f in os.listdir(SHOTS) if f.startswith(tag) and f.endswith('.png'))
        if not files:
            print('缺截图: ' + sheet['name'])
            continue
        # 先把每一帧单独存好
        for k, (theme, name) in enumerate(sheet['frames'], 1):
            single = os.path.join(SHOTS, '%s%d.png' % (tag, k))
            if theme in THEME_DIR and os.path.exists(single):
                Image.open(single).convert('RGB').save(os.path.join(FRAMES, THEME_DIR[theme], safe_name(name) + '.png'))
        if len(files) == 1:
            os.replace(os.path.join(SHOTS, files[0]), os.path.join(SHOTS, 'sheet_%02d.png' % si))
            print('sheet_%02d.png  %s  (1 帧)' % (si, sheet['name']))
            continue
        imgs = [Image.open(os.path.join(SHOTS, f)).convert('RGB') for f in files]
        w = max(i.width for i in imgs)
        h = max(i.height for i in imgs)
        cols = 2 if len(imgs) > 1 else 1
        rows = (len(imgs) + cols - 1) // cols
        canvas = Image.new('RGB', (cols * w + (cols - 1) * GAP, rows * h + (rows - 1) * GAP), (128, 128, 128))
        for k, img in enumerate(imgs):
            canvas.paste(img, ((k % cols) * (w + GAP), (k // cols) * (h + GAP)))
        canvas.save(os.path.join(SHOTS, 'sheet_%02d.png' % si), optimize=True)
        print('sheet_%02d.png  %s  (%d 帧)' % (si, sheet['name'], len(imgs)))
        for f in files:
            os.remove(os.path.join(SHOTS, f))
    total = sum(len(os.listdir(os.path.join(FRAMES, t))) for t in ('light', 'dark'))
    print('单帧: ' + FRAMES + ' (' + str(total) + ' 张)')


if __name__ == '__main__':
    sys.exit(main())
