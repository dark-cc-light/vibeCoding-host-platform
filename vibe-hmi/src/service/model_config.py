"""
模型配置页要的几样：给界面看的配置（密钥打码）、保存前的校验、测试连接。

密钥不离开后台：界面拿到的永远是打码后的（"••••" 加最后四位），修改配置时密钥留空就是不改。
这样密钥不会出现在界面的内存、截图和调试工具里。
"""

MASK = "••••"


def mask_key(api_key: str) -> str:
    """"••••" 加最后四位；密钥不足四位就只剩"••••" """
    return MASK + api_key[-4:] if len(api_key) > 4 else MASK


def public(config: dict) -> dict:
    """去掉密钥，只留打码后的那一位"""
    item = {key: value for key, value in config.items() if key != "api_key"}
    item["api_key_masked"] = mask_key(config.get("api_key") or "")
    item["has_key"] = bool(config.get("api_key"))
    return item


def check(base_url: str, model: str, has_key: bool) -> None:
    """保存前的校验。不合法抛 ValueError，消息可以直接给用户看"""
    if not base_url.lower().startswith(("http://", "https://")):
        raise ValueError("Base URL 必须以 http:// 或 https:// 开头")
    if not has_key:
        raise ValueError("请填写服务商提供的 API Key")
    if not model.strip():
        raise ValueError("请填写要使用的模型名称")


def test_connection(base_url: str, api_key: str, model: str, chat=None) -> dict:
    """发一句"你好"，看模型答不答。返回 {"ok": True, "reply"} 或 {"ok": False, "error"}，不抛异常。

    chat 可以换成一个替身（测试用），默认是真的 LLMClient.chat。
    """
    from ..ai.llm_client import LLMClient  # 用到时才导入：它依赖 requests，不拖慢后台启动

    client = LLMClient(base_url, api_key, model)
    client._enable_web_search = False  # 测试连接不联网搜索，免得消耗搜索额度
    try:
        data = (chat or client.chat)([{"role": "user", "content": "你好"}])
        reply = data["choices"][0]["message"].get("content", "")
    except Exception as e:  # 联网的种种异常、接口返回的种种形状：都变成给用户看的文字
        return {"ok": False, "error": _error_text(e)}
    return {"ok": True, "reply": reply}


def _error_text(error: Exception) -> str:
    """有 HTTP 状态码的带上状态码和返回的内容（服务商把原因写在里面）"""
    response = getattr(error, "response", None)
    if response is not None:
        return f"HTTP {response.status_code}\n{response.text[:500]}"
    return str(error)[:500]
