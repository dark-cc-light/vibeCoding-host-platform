"""
AI 助手的一轮对话（AI 助手页用）。

一轮是：用户的话 → 模型。模型要么直接回答，要么要求调用工具（读传感器、查报警、查趋势……见 ai/ai_tools.py），
工具执行完，把结果交给模型总结。调用模型要联网，所以整轮放在工作线程里做（api.py 用 server.start_job 起任务），
中间的进展（调用了哪个工具、结果怎样）通过回调报给界面。

对话历史在 store.ai_messages 里，只记用户和助手的文字；工具调用的过程不进历史（和旧界面一致）。
这段逻辑原来写在 PySide6 的 ai/llm_worker.py 和 AI 助手页里，页面迁到 Electron 之后搬到这里；llm_worker.py 仍然只给旧界面用。

这里不自己去找全局的 store：用哪个模型配置、历史是什么，由 api.py 传进来（测试里才不会碰到用户真实的配置）。
"""
import json
from datetime import datetime

from ..ai import ai_tools

# 发给模型时带上最近的这么多条历史（用户和助手的消息各算一条）。再早的不发：对话越长越慢，最后会超出模型能接收的长度
HISTORY_LIMIT = 40

# 一轮里最多连续调用几轮工具。正常一到两轮就完了；模型反复要求调用工具时不能一直转下去
MAX_TOOL_ROUNDS = 3

SUMMARIZE_SYSTEM = (
    "你是工业设备运维助手，擅长数据分析。"
    "下面会提供工具返回的数据，包括【统计量】和【趋势序列】。\n"
    "重要：所有统计量（均值、方差、标准差、极值）已由系统基于全部数据点精确计算，"
    "你只需直接引用这些数字作答，严禁自行重新计算（你的数值计算不准确）。\n"
    "用户问方差/标准差/均值等时，直接报工具给的统计值即可；"
    "用户问趋势时，结合统计量和序列走势描述。用简洁中文回复。"
    "\n\n输出格式要求：禁止使用 LaTeX 公式语法（不要出现 $、$$、\\sigma、\\mu、\\frac、\\sqrt 等），"
    "界面不支持渲染。数学公式用纯文本 + Unicode 符号书写，"
    "例如：σ² = 0.00044、σ = 0.021 ℃、均值 μ = 29.60 等。"
)


def system_prompt(config: dict) -> str:
    """发给模型的第一条消息：它是谁、现在几点、设备数据怎么理解、能做什么、怎么排版"""
    now = datetime.now().strftime("%Y年%m月%d日 %H:%M")
    provider = config.get("provider", "")
    model_name = config.get("model", "")
    return (
        f"你是{provider} {model_name}，运行在工业设备上位机中。"
        f"当前时间：{now}。可以读取传感器/查报警/看趋势/查设备状态/查询历史数据库，也可以回答通用问题。"
        f"\n\n设备数据说明："
        f"\n- 密度单位是 MPa，在表压工况下出现负值是正常现象（负表压），不要将其视为异常。"
        f"\n- 各传感器的单位和量程以参数配置为准，不要对单位是否合理做主观判断。"
        f"\n- 读取数据后直接如实报告数值和单位即可。"
        f"\n\n能力说明："
        f"\n- 查历史数据总数、时间范围、按时间段统计 → 用 query_history 工具"
        f"\n- 取最近趋势做分析（均值/方差/标准差等）→ 用 get_trend 或 query_history"
        f"\n- 不要告诉用户'无法查询数据库'，你有 query_history 工具可以直接查。"
        f"\n- 当用户提到时间范围（如'一天/最近24小时/一周/近1小时'），"
        f"请换算成具体的 start_time（基于当前时间 {now} 往前推算），"
        f"格式 YYYY-MM-DD HH:MM:SS，传给 query_history 的 start_time 参数。"
        f"工具会等间隔抽样覆盖整个范围，分析的是该时段的整体趋势，而非最近几个点。"
        f"\n\n输出格式要求："
        f"\n- 禁止使用 LaTeX 公式语法（不要出现 $、$$、\\sigma、\\mu、\\frac、\\sqrt 等），"
        f"界面不支持渲染。"
        f"\n- 数学公式用纯文本 + Unicode 符号书写，例如：σ² = 0.00044、√0.00044 ≈ 0.021、"
        f"均值 μ ≈ 29.60、(29.62 - 29.60)² 等。"
    )


def summarize_prompt(question: str, results: list[tuple[str, dict, dict]]) -> str:
    """把用户的问题和各个工具返回的数据交给模型，让它针对问题作答（而不是泛泛复述数据）"""
    blocks = "".join(f"\n\n工具 {name} 返回的数据：\n{result.get('summary', '')}" for name, _args, result in results)
    return f"用户的问题：{question}{blocks}\n\n请针对用户的问题，基于以上数据进行分析和计算后回复。"


def converse(text: str, config: dict, history: list[dict], on_tool=None, chat=None) -> dict:
    """处理用户的一句话，返回助手最终说的话 {"content": ...}；出错抛异常，消息可以直接给用户看。

    config 是启用的那个模型配置（带 api_key）；history 是对话历史，用户这句话已经在里面，这里不再追加。
    on_tool(name, args, status, summary)：每个工具开始执行时报一次 "running"，执行完报 "done" 或 "error"。
    chat 可以换成替身（测试用）：chat(messages, tools=None) 返回模型的应答；不给就用 config 建一个真的客户端。
    """
    if not config:
        raise RuntimeError("尚未配置 AI 模型")
    if chat is None:
        from ..ai.llm_client import LLMClient  # 用到时才导入：它依赖 requests，不拖慢后台启动

        chat = LLMClient(config["base_url"], config["api_key"], config["model"]).chat

    messages = [{"role": "system", "content": system_prompt(config)}] + list(history[-HISTORY_LIMIT:])
    tools = ai_tools.TOOLS
    for _ in range(MAX_TOOL_ROUNDS):
        message = chat(messages, tools)["choices"][0]["message"]
        calls = message.get("tool_calls") or []
        if not calls:
            return {"content": message.get("content", "")}
        results = []
        for call in calls:
            function = call.get("function", {})
            name = function.get("name", "")
            try:
                args = json.loads(function.get("arguments") or "{}")
            except ValueError:
                args = {}  # 模型把参数写坏了：按没有参数执行，工具自己会报缺什么
            args = args if isinstance(args, dict) else {}
            if on_tool:
                on_tool(name, args, "running")
            result = ai_tools.call(name, args)
            if on_tool:
                on_tool(name, args, "done" if result.get("ok") else "error", result.get("summary", ""))
            results.append((name, args, result))
        # 总结这一步不带工具定义，也不带完整历史：只给系统提示和"问题 + 工具数据"。
        # （旧界面也是这样；有些模型对"工具结果"的消息格式各不相同，这样最稳）
        messages = [{"role": "system", "content": SUMMARIZE_SYSTEM},
                    {"role": "user", "content": summarize_prompt(text, results)}]
        tools = None
    # 没给工具定义、模型还是一轮接一轮地要求调用工具（很少见）：最后再让它总结一次，然后把话交给用户
    message = chat(messages)["choices"][0]["message"]
    return {"content": message.get("content", "")}
