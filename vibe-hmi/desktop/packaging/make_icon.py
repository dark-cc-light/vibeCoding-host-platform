"""
生成应用图标 desktop/packaging/icon.ico（多尺寸，PNG 压缩）。

仓库里原来没有应用图标；安装包、任务栏、桌面上总得有一个。图形是按界面的风格用程序画的：
天青蓝的圆角方块（和主按钮是同一档颜色），上面一道深色的折线（趋势线），
和设计规范里"天青蓝的实心底上放深色的字"是一致的。

想换图标：改这个脚本重新生成，或者直接把自己的 icon.ico 放到 desktop/packaging/ 下（256 像素见方，多尺寸）。

    vibe-hmi/.venv/Scripts/python.exe desktop/packaging/make_icon.py
"""
import os
import struct

from PySide6.QtCore import QBuffer, QIODevice, QPointF, Qt
from PySide6.QtGui import QBrush, QColor, QImage, QLinearGradient, QPainter, QPainterPath, QPen

HERE = os.path.dirname(os.path.abspath(__file__))
SIZES = [16, 24, 32, 48, 64, 128, 256]

# 趋势线的拐点（相对图标的比例）
POINTS = [(0.18, 0.63), (0.39, 0.40), (0.58, 0.56), (0.82, 0.31)]


def render(size: int) -> bytes:
    """画一个 size×size 的图标，返回 PNG 的内容"""
    image = QImage(size, size, QImage.Format.Format_ARGB32)
    image.fill(Qt.GlobalColor.transparent)
    painter = QPainter(image)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    radius = size * 0.22
    shape = QPainterPath()
    shape.addRoundedRect(0, 0, size, size, radius, radius)
    gradient = QLinearGradient(0, 0, 0, size)
    gradient.setColorAt(0.0, QColor("#36cefe"))
    gradient.setColorAt(1.0, QColor("#0ea5e9"))
    painter.fillPath(shape, QBrush(gradient))
    # 小尺寸上线条要相对粗一点才看得清
    width = size * (0.13 if size <= 24 else 0.095)
    painter.setPen(QPen(QColor("#141414"), width, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap, Qt.PenJoinStyle.RoundJoin))
    line = QPainterPath()
    line.moveTo(QPointF(POINTS[0][0] * size, POINTS[0][1] * size))
    for x, y in POINTS[1:]:
        line.lineTo(QPointF(x * size, y * size))
    painter.drawPath(line)
    painter.end()
    buffer = QBuffer()
    buffer.open(QIODevice.OpenModeFlag.WriteOnly)
    image.save(buffer, "PNG")
    return bytes(buffer.data())


def ico(images: list[tuple[int, bytes]]) -> bytes:
    """把几张 PNG 拼成一个 .ico 文件（每个尺寸一幅，PNG 压缩，Windows Vista 起都认）"""
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = b""
    blobs = b""
    for size, png in images:
        entries += struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(png), offset)
        blobs += png
        offset += len(png)
    return header + entries + blobs


if __name__ == "__main__":
    images = [(size, render(size)) for size in SIZES]
    target = os.path.join(HERE, "icon.ico")
    with open(target, "wb") as f:
        f.write(ico(images))
    # 一张大的 PNG，给 README 之类的地方看
    with open(os.path.join(HERE, "icon.png"), "wb") as f:
        f.write(render(512))
    print(f"已写出 {target}（{len(images)} 个尺寸，{os.path.getsize(target)} 字节）")
