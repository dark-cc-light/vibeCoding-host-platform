"""
设计令牌的对比度校验。改了 styles.css 或 theme.ts 里的颜色之后运行一次；有该达标的组合不到 4.5:1 就以非零退出。

两处令牌一起查：
- src/renderer/src/styles.css 里的令牌（外壳、指标卡、状态胶囊、串口日志区）：直接解析样式表，所以校验的永远是样式表里的真实值
- 组件库的主题（按钮、表格、标签……）：theme.ts 里只写了一部分，其余是组件库推导出来的。
  design/antd-tokens.mjs 用组件库自己的推导函数把它们算成 design/antd-tokens.json，这里读那个文件

界面上的面都是实心的（2026-12-03 照 Figma 设计稿改版，没有壁纸和半透明面板了）：页面底、卡片的面、浅灰的面三层，
文字就压在这三层和各状态的浅底上。同时把校验结果写成 design-tokens.json，说明文字里引用的对比度都以它为准。

    node design/antd-tokens.mjs && python design/check_tokens.py   # 先推导组件库的令牌，再校验并写出 design-tokens.json
    python design/check_tokens.py --no-write                      # 只校验（在 vibe-hmi/desktop 下运行）

界面里新出现一种"文字压在某底色上"的组合时，在 pairs() 里补一行。只用 Python 标准库。
"""
import argparse
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
DESKTOP = HERE.parent
CSS = DESKTOP / "src/renderer/src/styles.css"
ANTD = HERE / "antd-tokens.json"
OUT = HERE / "design-tokens.json"

AA_NORMAL = 4.5

# 明知不到 4.5:1 但沿用的组合：说明 → 原因。只允许这几对；其余不到 4.5:1 的都算失败。
ACCEPTED: dict[str, str] = {
    # 2026-12-03 照设计稿重做界面：警告色回到设计稿的 #D92127，压在终端的浅灰底上是 4.26:1（白底上 5.00:1 是够的）。
    # 用户要求界面和设计稿逐像素一致，这一处照设计稿；要改回够 4.5:1 的 #C41E24 只动终端里警告的颜色（styles.css 的 --color-warn）
    "终端里的警告": "设计稿的警告色压在浅灰的终端底上，4.26:1；照设计稿（2026-12-03）",
}

# 三档文字色：样式表的变量和组件库的令牌各有一份，两份必须相等（改了一边忘了另一边算失败）
TIERS = (
    ("正文", "--color-fg", "ant:colorText"),
    ("次要文字", "--color-fg-secondary", "ant:colorTextSecondary"),
    ("第三级文字（占位提示、更弱的说明）", "--color-fg-muted", "ant:colorTextTertiary"),
)

# 主色的实心底上的字和标记：样式表的变量（勾选框的对勾、单选按钮的圆点）、主按钮、开关各写了一份，必须相等
ON_PRIMARY = (
    ("勾选框的对勾、单选按钮的圆点（样式表）", "--color-on-primary"),
    ("主按钮的字", "ant:Button.primaryColor"),
    ("开关的把手", "ant:Switch.handleBg"),
)

# 同一个颜色在样式表和组件库主题里各写了一份的：样式表的变量 → 组件库的令牌（名字 → 说明）
MIRRORS = (
    ("--color-primary", "ant:colorPrimary"),
    ("--color-link", "ant:colorLink"),
    ("--color-success", "ant:colorSuccessText"),
    ("--color-warning", "ant:colorWarningText"),
    ("--color-danger", "ant:colorErrorText"),
    ("--color-surface", "ant:colorBgContainer"),
    ("--color-alt", "ant:colorFillAlter"),
    ("--color-primary-soft", "ant:colorPrimaryBg"),
    ("--color-success-soft", "ant:colorSuccessBg"),
    ("--color-warning-soft", "ant:colorWarningBg"),
    ("--color-danger-soft", "ant:colorErrorBg"),
)

# 三层的面：页面底、卡片（导航、顶栏、对话框也是它）、浅灰（表头、次要按钮、日志区、说明框）
SURFACES = ("page", "surface", "alt")


def parse_css(css: str) -> tuple[dict[str, str], dict[str, str]]:
    """:root（可能有好几个：带 [data-sidebar] 的那个也算，合起来）和 .dark 两个规则块里的自定义属性。深色主题只重定义一部分，其余沿用 :root 里的"""
    light = "\n".join(match.group(1) for match in re.finditer(r":root(?:\[[^\]]*\])?\s*\{([^}]*)\}", css))
    dark = re.search(r"\.dark\s*\{([^}]*)\}", css).group(1)
    to_dict = lambda body: dict(re.findall(r"(--[\w-]+):\s*([^;]+);", body))  # noqa: E731
    light_vars = to_dict(light)
    return light_vars, {**light_vars, **to_dict(dark)}


def to_rgba(value: str) -> tuple[float, float, float, float]:
    """'#rgb'、'#rrggbb'、'rgb(r g b / a)' 或 'rgba(r, g, b, a)' → (r, g, b, a)，分量都是 0 到 255（透明度 0 到 1）"""
    value = value.strip()
    if match := re.fullmatch(r"#([0-9a-f]{3,6})", value, re.IGNORECASE):
        digits = "".join(char * 2 for char in match.group(1)) if len(match.group(1)) == 3 else match.group(1)
        return tuple(int(digits[i : i + 2], 16) for i in (0, 2, 4)) + (1.0,)  # type: ignore[return-value]
    if match := re.fullmatch(
        r"rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)", value
    ):
        return float(match.group(1)), float(match.group(2)), float(match.group(3)), float(match.group(4) or 1)
    raise ValueError(f"认不出的颜色写法：{value}")


class Palette:
    """一个主题里能取到的全部颜色，以及把它们叠在一起、算对比度的办法"""

    def __init__(self, css: dict[str, str], antd: dict) -> None:
        self.css = css
        self.antd = antd

    def get(self, ref: str) -> tuple[float, float, float, float]:
        """'--color-x' 是样式表里的变量；'ant:name' 是组件库的全局令牌；'ant:组件.令牌' 是某个组件自己的令牌；'#rrggbb' 是字面值"""
        if ref.startswith("ant:"):
            parts = ref[4:].split(".")
            # 组件自己的令牌（首字母大写的名字）放在 components 下面，全局令牌放在最外层
            value = self.antd["components"] if parts[0][0].isupper() else self.antd
            for part in parts:
                value = value[part]
            return to_rgba(value)
        if ref.startswith("--"):
            return to_rgba(self.css[ref])
        return to_rgba(ref)

    def background(self, ref: str) -> tuple[float, float, float, float]:
        """文字底下的实际颜色：半透明的底叠在卡片上"""
        color = self.get(ref)
        while color[3] < 1:
            color = over(color, self.get("ant:colorBgContainer"))
        return color


def over(top: tuple, bottom: tuple) -> tuple:
    """把 top 叠在 bottom 上"""
    alpha = top[3]
    return tuple(top[i] * alpha + bottom[i] * (1 - alpha) for i in range(3)) + (1.0,)


def luminance(rgb: tuple) -> float:
    def linear(channel: float) -> float:
        channel /= 255.0
        return channel / 12.92 if channel <= 0.03928 else ((channel + 0.055) / 1.055) ** 2.4

    red, green, blue = (linear(channel) for channel in rgb[:3])
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue


def contrast(first: tuple, second: tuple) -> float:
    high, low = sorted((luminance(first), luminance(second)), reverse=True)
    return (high + 0.05) / (low + 0.05)


def hex_of(rgb: tuple) -> str:
    return "#%02x%02x%02x" % tuple(round(channel) for channel in rgb[:3])


def pairs() -> list[tuple[str, str, str]]:
    """界面里真实会出现的"文字压在什么底色上"：(说明, 文字, 底色)"""
    result = []
    # 正文、次要文字压在三层的面上；第三级文字只压在卡片上（浅灰底上不到 4.5:1，界面上也没这么用）。
    # 样式表的变量写在外壳和各页自己的元素上，组件库的令牌写在组件库的文字组件上：两边的值应当一样，但各自查一遍
    for name, own, library in TIERS:
        muted = "第三级" in name
        for surface in (("surface",) if muted else SURFACES):
            result.append((f"{name}（样式表的变量）在 {surface} 上", own, f"--color-{surface}"))
            library_surface = {"page": "ant:colorBgLayout", "surface": "ant:colorBgContainer", "alt": "ant:colorFillAlter"}[surface]
            result.append((f"{name}（组件库的令牌）在 {surface} 上", library, library_surface))
    # 外壳：导航栏（品牌名、时钟）、顶栏的串口参数说明都是卡片的面
    result += [
        ("导航栏底部的日期、品牌名下面的一行", "--color-fg-secondary", "--color-surface"),
        ("顶栏里「串口参数」的说明", "--color-fg-secondary", "--color-surface"),
        ("读数的名字、单位、状态行", "--color-fg-secondary", "--color-surface"),
        ("读数读取失败的原因", "--color-danger", "--color-surface"),
        ("指标卡的说明行", "--color-fg-secondary", "--color-surface"),
        ("已连接的状态胶囊", "--color-success", "--color-success-soft"),
        ("未连接的状态胶囊", "--color-warning", "--color-warning-soft"),
    ]
    # 浅灰的面：串口终端（跟主题走的浅灰底）、说明框、国网结果里的报文流水
    result += [
        ("终端里的时间戳、诊断信息", "--color-fg-secondary", "--color-alt"),
        ("终端里的提示行", "--color-fg", "--color-alt"),
        ("接收的报文", "--color-rx", "--color-alt"),
        ("发出的报文", "--color-tx", "--color-alt"),
        ("终端里的警告", "ant:colorErrorText", "--color-alt"),
        ("说明框里的正文", "--color-fg", "--color-alt"),
        ("报文流水里的十六进制", "--color-fg", "--color-alt"),
    ]
    # 组件库画出来的文字
    result += [
        ("占位提示 在 输入框上", "ant:colorTextPlaceholder", "ant:colorBgContainer"),
        ("表头的字", "ant:Table.headerColor", "ant:Table.headerBg"),
        ("次要按钮的字", "ant:Button.defaultColor", "ant:Button.defaultBg"),
        ("次要按钮悬停时的字", "ant:Button.defaultColor", "ant:Button.defaultHoverBg"),
        ("次要按钮按下时的字", "ant:Button.defaultColor", "ant:Button.defaultActiveBg"),
        ("主按钮的字", "ant:Button.primaryColor", "ant:colorPrimary"),
        ("主按钮悬停时的字", "ant:Button.primaryColor", "ant:colorPrimaryHover"),
        ("主按钮按下时的字", "ant:Button.primaryColor", "ant:colorPrimaryActive"),
        # 主色的实心底上的标记
        ("勾选框的对勾、单选按钮的圆点", "--color-on-primary", "ant:colorPrimary"),
        ("开关打开后的把手", "ant:Switch.handleBg", "ant:colorPrimary"),
        ("按钮样式的单选选中后的字", "ant:Radio.buttonSolidCheckedColor", "ant:colorPrimary"),
        # 导航栏的菜单项是自己排的（components/SideMenu.tsx），不走组件库的 Menu：当前项是主色的浅底配主色的字
        ("选中的菜单项文字", "--color-primary", "--color-primary-soft"),
        ("菜单项的文字、分组名", "--color-fg-secondary", "--color-surface"),
        ("菜单项悬停时的文字", "--color-fg-secondary", "--color-page"),
        ("页签选中时的文字", "ant:Tabs.itemSelectedColor", "--color-surface"),
        ("页签没选中时的文字", "ant:colorText", "ant:colorFillAlter"),
        ("页签悬停时的文字", "ant:Tabs.itemHoverColor", "ant:colorFillAlter"),
        ("分段控件没选中时的文字", "ant:colorText", "ant:Segmented.trackBg"),
        ("信息表的名称", "ant:Descriptions.titleColor", "ant:colorBgContainer"),
        ("信息表的值", "ant:Descriptions.contentColor", "ant:colorBgContainer"),
        ("普通标签的字", "ant:Tag.defaultColor", "ant:Tag.defaultBg"),
        # 组件库 6 里 Button.dangerColor 是红色实心按钮上的字（和主按钮的 primaryColor 一对）；文字样式的危险按钮用的是错误的文字色
        ("文字样式的危险按钮的字", "ant:colorErrorText", "ant:colorBgContainer"),
        ("成功的状态标签的字", "ant:colorSuccessText", "ant:colorSuccessBg"),
        ("警告的状态标签的字", "ant:colorWarningText", "ant:colorWarningBg"),
        ("错误的状态标签的字", "ant:colorErrorText", "ant:colorErrorBg"),
        ("主色的标签的字（「请求」、当前页的标记）", "ant:colorPrimary", "ant:colorPrimaryBg"),
        ("链接、可点的文字", "ant:colorLink", "ant:colorBgContainer"),
        ("提示条的字", "ant:colorText", "ant:colorInfoBg"),
        ("警告提示条的字", "ant:colorText", "ant:colorWarningBg"),
        ("错误提示条的字", "ant:colorErrorText", "ant:colorErrorBg"),
        ("对话框里的字", "ant:colorText", "ant:Modal.contentBg"),
        ("下拉列表、弹出层、提示消息的字", "ant:colorText", "ant:colorBgElevated"),
    ]
    return result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-write", action="store_true")
    args = parser.parse_args()

    css_light, css_dark = parse_css(CSS.read_text(encoding="utf-8"))
    if not ANTD.exists():
        print(f"找不到 {ANTD}：先运行 node design/antd-tokens.mjs")
        return 2
    antd = json.loads(ANTD.read_text(encoding="utf-8"))

    failed = 0
    report = {}
    for theme, css in (("light", css_light), ("dark", css_dark)):
        palette = Palette(css, antd[theme])
        print(f"\n=== {theme}")
        rows = []
        for note, text, background in pairs():
            bottom = palette.background(background)
            ratio = contrast(palette.get(text), bottom)
            accepted = note in ACCEPTED
            ok = ratio >= AA_NORMAL
            failed += 0 if ok or accepted else 1
            rows.append(
                {
                    "note": note,
                    "text": text,
                    "background": background,
                    "text_hex": hex_of(palette.get(text)),
                    "background_hex": hex_of(bottom),
                    "ratio": round(ratio, 2),
                    "ok": ok,
                    **({"accepted": ACCEPTED[note]} if not ok and accepted else {}),
                }
            )
            mark = "  通过" if ok else ("已知例外" if accepted else "  失败")
            print(f"  {mark}  {ratio:5.2f}:1  {note}  {hex_of(palette.get(text))} 在 {hex_of(bottom)} 上")
        # 同一个颜色在两处各写了一份的，是不是真的相等
        for own, library in [(own, library) for _, own, library in TIERS] + [(own, library) for own, library in MIRRORS]:
            same = palette.get(own)[:3] == palette.get(library)[:3]
            failed += 0 if same else 1
            mark = "  通过" if same else "  失败"
            print(f"  {mark}  {own} {hex_of(palette.get(own))} ＝ {library} {hex_of(palette.get(library))}")
        # 主色的底上的字和标记是不是同一个颜色
        marks = {name: hex_of(palette.get(ref)) for name, ref in ON_PRIMARY}
        same = len(set(marks.values())) == 1
        failed += 0 if same else 1
        print(f"  {'  通过' if same else '  失败'}  主色的底上的字和标记：{marks}")
        report[theme] = rows

    if not args.no_write:
        OUT.write_text(
            json.dumps(
                {
                    "$meta": {
                        "name": "vibe-hmi 桌面界面的对比度校验结果",
                        "source": "由 design/check_tokens.py 生成，不要手改；每对的文字和底色都是生成时的真实值",
                        "standard": "WCAG 2.1 AA，普通文字不低于 4.5:1",
                        "antd": antd["$meta"]["antd"],
                    },
                    "pairs": report,
                },
                ensure_ascii=False,
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
        print(f"\n已写出 {OUT}")
    print("\n全部通过" if not failed else f"\n{failed} 对不达标")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
