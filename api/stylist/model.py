import json
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from core.config import Settings

REQUIRED_FIELDS = ("hair", "makeup", "accessories", "reason")


class ModelCallError(Exception):
    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(reason)


def get_model_advice(
    settings: Settings,
    *,
    product: dict,
    sku: dict,
    craft: dict | None,
    scene: dict | None,
) -> dict[str, str]:
    context = {
        "product": product.get("name"),
        "color": sku.get("color_name"),
        "fabric": product.get("fabric"),
        "craft": craft.get("name") if craft else None,
        "scene_tags": scene.get("tags", []) if scene else [],
    }
    advice = request_json(
        settings,
        (
            "你是羊绒穿搭顾问。依据给定商品信息提供简短建议，只输出 JSON 对象，"
            "且必须包含字符串字段 hair、makeup、accessories、reason。"
        ),
        context,
    )
    if not isinstance(advice, dict) or any(
        not isinstance(advice.get(field), str) or not advice[field].strip()
        for field in REQUIRED_FIELDS
    ):
        raise ModelCallError("missing_fields")
    return {field: advice[field].strip()[:512] for field in REQUIRED_FIELDS}


def request_json(settings: Settings, prompt: str, context: dict) -> object:
    if settings.stylist_mode == "rules":
        raise ModelCallError("disabled")
    if not all((settings.llm_api_base, settings.llm_api_key, settings.llm_model)):
        raise ModelCallError("not_configured")

    endpoint = f"{settings.llm_api_base.rstrip('/')}/chat/completions"
    payload = json.dumps(
        {
            "model": settings.llm_model,
            "temperature": 0.3,
            "response_format": {"type": "json_object"},
            "messages": [
                {
                    "role": "system",
                    "content": prompt,
                },
                {"role": "user", "content": json.dumps(context, ensure_ascii=False)},
            ],
        },
        ensure_ascii=False,
    ).encode("utf-8")
    request = Request(
        endpoint,
        data=payload,
        headers={
            "Authorization": f"Bearer {settings.llm_api_key}",
            "Content-Type": "application/json",
            # 部分模型网关（Cloudflare）拒绝 urllib 默认 UA 并返回 403，显式声明客户端标识。
            "User-Agent": "YUNGLOW-Stylist/0.1",
        },
        method="POST",
    )

    try:
        with urlopen(request, timeout=settings.stylist_timeout_sec) as response:
            envelope = json.loads(response.read())
    except HTTPError as error:
        status = error.code
        reason = "http_401" if status == 401 else "http_5xx" if status >= 500 else "http_error"
        raise ModelCallError(reason) from None
    except TimeoutError as error:
        raise ModelCallError("timeout") from error
    except URLError as error:
        if isinstance(error.reason, TimeoutError):
            raise ModelCallError("timeout") from error
        raise ModelCallError("http_error") from None
    except (UnicodeDecodeError, json.JSONDecodeError, OSError) as error:
        raise ModelCallError("invalid_json") from error

    try:
        content = envelope["choices"][0]["message"]["content"]
        advice = json.loads(content) if isinstance(content, str) else content
    except (KeyError, IndexError, TypeError, json.JSONDecodeError) as error:
        raise ModelCallError("invalid_json") from error

    return advice
