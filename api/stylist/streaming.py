"""智能搭配服务 SSE 流式输出引擎。

协议规范：
- 响应类型：text/event-stream; charset=utf-8
- 事件格式：event: <name>\\ndata: <json>\\n\\n
- 事件序列：meta -> status -> (tool_start / tool_end)* -> reply_delta* -> result -> done
- 任何模型超时、预算超限或硬约束违约均在流内平滑切换规则引擎，确保最终 result 100% 合法。
"""

from __future__ import annotations

import asyncio
import json
import logging
import secrets
import time
from collections.abc import AsyncIterator
from typing import Any

from fastapi import HTTPException
from openai import AsyncOpenAI
from pydantic_ai.exceptions import UnexpectedModelBehavior, UsageLimitExceeded
from pydantic_ai.messages import (
    FinalResultEvent,
    FunctionToolCallEvent,
    FunctionToolResultEvent,
    PartDeltaEvent,
    PartStartEvent,
    ToolCallPart,
    ToolCallPartDelta,
)
from pydantic_ai.models import Model
from pydantic_ai.settings import ModelSettings
from pydantic_ai.usage import UsageLimits
from sqlalchemy.orm import sessionmaker

from core.config import Settings, get_settings
from stylist.agent import (
    AgentRunOutcome,
    StylistAgentError,
    _build_user_turn_prompt,
    build_openai_compatible_model,
    create_stylist_agent,
)
from stylist.catalog_index import CatalogUnavailableError, load_garment_index
from stylist.engine import (
    build_follow_up_suggestions,
    compose_candidates,
    materialize_outfit,
)
from stylist.intent import parse_natural_language
from stylist.memory import (
    active_context_from_state,
    create_conversation,
    default_conversation_state,
    find_idempotent_response,
    get_owned_conversation,
    load_latest_turn_outfits,
    load_recent_messages_summary,
    load_user_preferences,
    save_turn_result,
    utc_iso,
    utc_now,
)
from stylist.schemas import (
    LockedItemInput,
    OutfitRecommendationOut,
    RecommendResponse,
    StylistConstraints,
    UsageStatsOut,
)
from stylist.service import (
    _build_criteria_and_state,
    _build_default_reply,
    _ground_agent_selections,
    _handle_revert,
)
from stylist.tools import StylistToolDeps, ToolLoopError

logger = logging.getLogger(__name__)

TOOL_LABELS: dict[str, str] = {
    "parse_outfit_intent": "解析穿搭需求与约束",
    "search_garments": "检索真实羊绒样衣目录",
    "get_garment_detail": "核对样衣详情与可替换色",
    "find_compatible_items": "查找色彩协调的配对单品",
    "compose_outfits": "组合多套候选羊绒穿搭",
    "score_outfits": "计算穿搭美学与偏好评分",
    "validate_outfits": "校验样衣真实性与排除条件",
    "refine_outfit": "执行单品锁定与局部调整",
    "get_user_preferences": "读取个人穿搭偏好档案",
    "get_conversation_context": "读取多轮会话上下文",
    "find_bound_sku": "核验样衣与授权商品边界",
    "check_tryon_availability": "校验试衣间素材就绪状态",
}

SSE_EVENT_TYPES = (
    "meta",
    "status",
    "tool_start",
    "tool_end",
    "reply_delta",
    "result",
    "done",
)


def format_sse(event: str, data: dict[str, Any]) -> str:
    """编码单帧标准 SSE 事件。"""
    payload = json.dumps(data, ensure_ascii=False)
    return f"event: {event}\ndata: {payload}\n\n"


class IncrementalReplyExtractor:
    """从流式 JSON 参数片段中实时提取顶层 "reply" 字符串字段的新增文本。"""

    def __init__(self) -> None:
        self._buf = ""
        self._emitted = ""
        self._done = False

    def feed(self, chunk: str) -> str:
        if self._done or not chunk:
            return ""
        self._buf += chunk
        extracted = self._extract_reply_prefix(self._buf)
        if extracted is None or len(extracted) <= len(self._emitted):
            return ""
        delta = extracted[len(self._emitted) :]
        self._emitted = extracted
        return delta

    @property
    def accumulated(self) -> str:
        return self._emitted

    def _extract_reply_prefix(self, raw: str) -> str | None:
        key_idx = raw.find('"reply"')
        if key_idx < 0:
            return None
        colon_idx = raw.find(":", key_idx + 7)
        if colon_idx < 0:
            return None
        idx = colon_idx + 1
        while idx < len(raw) and raw[idx] in " \t\r\n":
            idx += 1
        if idx >= len(raw) or raw[idx] != '"':
            return None
        idx += 1

        chars: list[str] = []
        n = len(raw)
        while idx < n:
            ch = raw[idx]
            if ch == '"':
                self._done = True
                break
            if ch == "\\":
                if idx + 1 >= n:
                    # 转义序列尚未传完，等待下一片增量
                    break
                nxt = raw[idx + 1]
                if nxt == "u":
                    if idx + 6 > n:
                        break
                    hex_str = raw[idx + 2 : idx + 6]
                    try:
                        chars.append(chr(int(hex_str, 16)))
                    except ValueError:
                        chars.append(nxt)
                    idx += 6
                    continue
                esc_map = {
                    '"': '"',
                    "\\": "\\",
                    "/": "/",
                    "n": "\n",
                    "r": "\r",
                    "t": "\t",
                    "b": "\b",
                    "f": "\f",
                }
                chars.append(esc_map.get(nxt, nxt))
                idx += 2
                continue
            chars.append(ch)
            idx += 1
        return "".join(chars)


def _chunk_text(text: str, size: int = 12) -> list[str]:
    if not text:
        return []
    return [text[i : i + size] for i in range(0, len(text), size)]


async def _run_agent_stream(
    *,
    settings: Settings,
    deps: StylistToolDeps,
    message: str,
    limit: int,
    mode: str,
    model_override: Model | None = None,
) -> AsyncIterator[tuple[str, Any]]:
    """执行 Pydantic AI 流式事件循环，逐帧产出 SSE 帧并最终产出 AgentRunOutcome。"""
    if model_override is None:
        if settings.stylist_mode == "rules" or settings.agent_runtime == "rules":
            raise StylistAgentError("disabled", "当前运行在规则模式")
        if not settings.agent_model_configured:
            raise StylistAgentError("not_configured", "模型未配置")

    agent = create_stylist_agent(mode=mode, retries=settings.agent_max_retries)
    client: AsyncOpenAI | None = None
    if model_override is not None:
        model: Model = model_override
    else:
        model, client = build_openai_compatible_model(settings)

    user_prompt = _build_user_turn_prompt(message=message, limit=limit, deps=deps, mode=mode)
    limits = UsageLimits(
        request_limit=settings.agent_max_steps,
        tool_calls_limit=settings.agent_max_tool_calls,
        total_tokens_limit=settings.agent_max_tokens,
    )

    started = time.perf_counter()
    reply_extractor = IncrementalReplyExtractor()
    in_final_result = False
    tool_start_times: dict[str, float] = {}
    final_run_result = None

    try:
        async with asyncio.timeout(settings.agent_timeout):
            async with agent.run_stream_events(
                user_prompt,
                deps=deps,
                model=model,
                usage_limits=limits,
                model_settings=ModelSettings(temperature=settings.agent_temperature),
            ) as events:
                async for ev in events:
                    if isinstance(ev, FunctionToolCallEvent):
                        tool_name = ev.part.tool_name
                        if tool_name != "final_result":
                            tool_start_times[ev.part.tool_call_id] = time.perf_counter()
                            yield (
                                "sse",
                                format_sse(
                                    "tool_start",
                                    {
                                        "tool": tool_name,
                                        "label": TOOL_LABELS.get(tool_name, tool_name),
                                    },
                                ),
                            )
                    elif isinstance(ev, FunctionToolResultEvent):
                        tool_name = ev.part.tool_name
                        if tool_name != "final_result":
                            t0 = tool_start_times.pop(ev.part.tool_call_id, time.perf_counter())
                            yield (
                                "sse",
                                format_sse(
                                    "tool_end",
                                    {
                                        "tool": tool_name,
                                        "label": TOOL_LABELS.get(tool_name, tool_name),
                                        "duration_ms": int((time.perf_counter() - t0) * 1000),
                                        "ok": True,
                                    },
                                ),
                            )
                    elif isinstance(ev, PartStartEvent) and isinstance(ev.part, ToolCallPart):
                        if ev.part.tool_name == "final_result":
                            in_final_result = True
                            reply_extractor = IncrementalReplyExtractor()
                            yield (
                                "sse",
                                format_sse(
                                    "status",
                                    {
                                        "stage": "composing",
                                        "message": "正在生成推荐理由与造型建议…",
                                    },
                                ),
                            )
                            if isinstance(ev.part.args, str) and ev.part.args:
                                delta = reply_extractor.feed(ev.part.args)
                                if delta:
                                    yield (
                                        "sse",
                                        format_sse(
                                            "reply_delta",
                                            {
                                                "delta": delta,
                                                "accumulated": reply_extractor.accumulated,
                                            },
                                        ),
                                    )
                        else:
                            in_final_result = False
                    elif isinstance(ev, FinalResultEvent):
                        in_final_result = True
                    elif (
                        isinstance(ev, PartDeltaEvent)
                        and isinstance(ev.delta, ToolCallPartDelta)
                        and in_final_result
                    ):
                        args_delta = ev.delta.args_delta
                        if isinstance(args_delta, str) and args_delta:
                            delta = reply_extractor.feed(args_delta)
                            if delta:
                                yield (
                                    "sse",
                                    format_sse(
                                        "reply_delta",
                                        {
                                            "delta": delta,
                                            "accumulated": reply_extractor.accumulated,
                                        },
                                    ),
                                )
                    elif hasattr(ev, "result"):
                        final_run_result = ev.result

                if final_run_result is None and hasattr(events, "result"):
                    final_run_result = events.result
    except TimeoutError as exc:
        raise StylistAgentError("timeout", "Agent 流式执行超时") from exc
    except UsageLimitExceeded as exc:
        raise StylistAgentError("budget_exceeded", str(exc)) from exc
    except ToolLoopError as exc:
        raise StylistAgentError("loop_detected", str(exc)) from exc
    except UnexpectedModelBehavior as exc:
        raise StylistAgentError("invalid", str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        msg = str(exc).lower()
        if "timeout" in msg or "timed out" in msg:
            raise StylistAgentError("timeout", str(exc)) from exc
        logger.warning("Stylist Agent 流式上游异常，将回退规则引擎: %s", type(exc).__name__)
        raise StylistAgentError("upstream", type(exc).__name__) from exc
    finally:
        if client is not None:
            await client.close()

    if final_run_result is None:
        raise StylistAgentError("invalid", "模型流式结束但未产出结构化结果")

    latency_ms = int((time.perf_counter() - started) * 1000)
    raw_usage = final_run_result.usage
    usage_out = UsageStatsOut(
        runtime="pydantic_ai",
        provider=settings.agent_provider if model_override is None else "test_override",
        model=settings.resolved_agent_model if model_override is None else "function_model",
        steps=int(getattr(raw_usage, "requests", 0) or 0),
        tool_calls=len(deps.audit_log),
        input_tokens=int(getattr(raw_usage, "input_tokens", 0) or 0),
        output_tokens=int(getattr(raw_usage, "output_tokens", 0) or 0),
        total_tokens=int(getattr(raw_usage, "total_tokens", 0) or 0),
        latency_ms=latency_ms,
        tools_invoked=deps.tools_invoked,
    )
    yield (
        "outcome",
        (
            AgentRunOutcome(output=final_run_result.output, usage=usage_out),
            reply_extractor.accumulated,
        ),
    )


def prepare_stream_session(
    *,
    session_factory: sessionmaker,
    user_id: str,
    message: str,
    conversation_id: str | None,
    request_key: str | None,
    is_refine_endpoint: bool,
    settings: Settings,
) -> tuple[str, int, RecommendResponse | None]:
    """在打开 SSE 前完成目录、会话归属（404）与幂等查重，保证错误以标准 HTTP 状态码返回。"""
    try:
        load_garment_index()
    except CatalogUnavailableError as exc:
        raise HTTPException(status_code=503, detail="CATALOG_UNAVAILABLE") from exc

    with session_factory() as db:
        replayed = find_idempotent_response(
            db,
            user_id=user_id,
            conversation_id=conversation_id,
            request_key=request_key,
        )
        if replayed is not None:
            return replayed.conversation_id, replayed.turn_index, replayed

        if conversation_id:
            conv = get_owned_conversation(db, conversation_id=conversation_id, user_id=user_id)
            if conv is None:
                raise HTTPException(status_code=404, detail="NOT_FOUND")
            return conv.conversation_id, conv.turn_count + 1, None

        if is_refine_endpoint:
            raise HTTPException(status_code=422, detail="INVALID_INPUT")

        conv = create_conversation(
            db,
            user_id=user_id,
            title=message[:40],
            ttl_hours=settings.stylist_conversation_ttl_hours,
        )
        db.commit()
        return conv.conversation_id, 1, None


async def stream_stylist_turn(
    *,
    session_factory: sessionmaker,
    user_id: str,
    message: str,
    conversation_id: str,
    turn_index: int,
    replayed: RecommendResponse | None,
    limit: int,
    constraints: StylistConstraints | None = None,
    extra_locked: list[str | LockedItemInput] | None = None,
    target_outfit_id: str | None = None,
    target_rank: int | None = None,
    action_override: str = "auto",
    request_key: str | None = None,
    is_refine_endpoint: bool = False,
    settings: Settings | None = None,
    model_override: Model | None = None,
) -> AsyncIterator[str]:
    """生成完整 SSE 事件流，并负责持久化最终结果与异常平滑降级。"""
    started_at = time.perf_counter()
    active_settings = settings or get_settings()
    mode = "refine" if is_refine_endpoint else "recommend"
    should_try_agent = model_override is not None or (
        active_settings.stylist_mode == "auto" and active_settings.agent_runtime == "pydantic_ai"
    )

    yield format_sse(
        "meta",
        {
            "conversation_id": conversation_id,
            "turn_index": turn_index,
            "mode": mode,
            "runtime": "pydantic_ai" if should_try_agent else "rules_engine",
        },
    )

    # 幂等重放直接快速输出 reply_delta + result + done
    if replayed is not None:
        acc = ""
        for chunk in _chunk_text(replayed.reply):
            acc += chunk
            yield format_sse("reply_delta", {"delta": chunk, "accumulated": acc})
        yield format_sse("result", replayed.model_dump())
        yield format_sse(
            "done",
            {
                "ok": True,
                "message_id": replayed.message_id,
                "source": replayed.source,
                "fallback": replayed.fallback,
                "replayed": True,
            },
        )
        return

    yield format_sse("status", {"stage": "parsing", "message": "正在理解您的穿搭需求与约束…"})

    index = load_garment_index()
    with session_factory() as db:
        conversation = get_owned_conversation(db, conversation_id=conversation_id, user_id=user_id)
        if conversation is None:
            yield format_sse("done", {"ok": False, "code": "NOT_FOUND"})
            return
        previous_outfits = load_latest_turn_outfits(
            db, conversation_id=conversation_id, user_id=user_id
        )
        recent_messages = load_recent_messages_summary(
            db,
            conversation_id=conversation_id,
            user_id=user_id,
            max_turns=active_settings.stylist_max_history_turns,
        )
        user_prefs = load_user_preferences(db, user_id)
        prev_state = conversation.state_json or default_conversation_state()

    intent = parse_natural_language(
        message,
        index.color_names,
        has_conversation_history=bool(previous_outfits),
    )
    if action_override == "revert":
        intent.revert_previous = True
        intent.action = "revert"
    elif action_override == "reroll":
        intent.reroll = True
        intent.action = "reroll"

    # 版本回滚快速路径
    if intent.revert_previous:
        yield format_sse("status", {"stage": "reverted", "message": "正在恢复上一版穿搭方案…"})
        with session_factory() as db:
            conv = get_owned_conversation(db, conversation_id=conversation_id, user_id=user_id)
            response = _handle_revert(
                db=db,
                conversation=conv,
                user_id=user_id,
                user_message=message,
                intent=intent,
                request_key=request_key,
                settings=active_settings,
                started_at=started_at,
            )
        acc = ""
        for chunk in _chunk_text(response.reply):
            acc += chunk
            yield format_sse("reply_delta", {"delta": chunk, "accumulated": acc})
        yield format_sse("result", response.model_dump())
        yield format_sse(
            "done",
            {
                "ok": True,
                "message_id": response.message_id,
                "source": response.source,
                "fallback": response.fallback,
            },
        )
        return

    effective_limit = limit
    if intent.requested_limit is not None and limit == 3:
        effective_limit = intent.requested_limit

    criteria, new_state, warnings = _build_criteria_and_state(
        intent=intent,
        constraints=constraints,
        extra_locked=list(extra_locked or []),
        prev_state=prev_state,
        previous_outfits=previous_outfits,
        user_prefs=user_prefs,
        index=index,
        target_outfit_id=target_outfit_id,
        target_rank_override=target_rank,
        is_refine_endpoint=is_refine_endpoint,
    )

    # 非穿搭守卫快速路径
    if intent.is_non_outfit:
        reply_text = _build_default_reply(outfits=[], intent=intent, criteria=criteria)
        response = RecommendResponse(
            conversation_id=conversation_id,
            message_id=f"msg_{secrets.token_urlsafe(10)}",
            turn_index=turn_index,
            source="rules",
            fallback="disabled" if active_settings.stylist_mode == "rules" else None,
            reply=reply_text,
            intent=intent,
            active_context=active_context_from_state(new_state),
            outfits=[],
            suggestions=build_follow_up_suggestions([], criteria, intent),
            warnings=warnings,
            sample_only=True,
            usage=UsageStatsOut(
                runtime="guard",
                latency_ms=int((time.perf_counter() - started_at) * 1000),
            ),
            created_at=utc_iso(utc_now()),
        )
        with session_factory() as db:
            conv = get_owned_conversation(db, conversation_id=conversation_id, user_id=user_id)
            save_turn_result(
                db,
                conversation=conv,
                user_id=user_id,
                user_message=message,
                intent=intent,
                new_state=new_state,
                response=response,
                request_key=request_key,
                ttl_hours=active_settings.stylist_conversation_ttl_hours,
            )
        acc = ""
        for chunk in _chunk_text(reply_text):
            acc += chunk
            yield format_sse("reply_delta", {"delta": chunk, "accumulated": acc})
        yield format_sse("result", response.model_dump())
        yield format_sse(
            "done",
            {
                "ok": True,
                "message_id": response.message_id,
                "source": response.source,
                "fallback": response.fallback,
            },
        )
        return

    source: str = "rules"
    fallback: str | None = None
    reply = ""
    suggestions: list[str] = []
    outfits: list[OutfitRecommendationOut] = []
    usage = UsageStatsOut(runtime="rules_engine")
    streamed_reply = ""

    if should_try_agent:
        yield format_sse(
            "status", {"stage": "thinking", "message": "智能穿搭顾问正在分析并检索千件样衣库…"}
        )
        compact_previous = [
            {
                "rank": o.rank,
                "outfit_id": o.outfit_id,
                "title": o.title,
                "top_sample_id": o.tryon.top_id,
                "bottom_sample_id": o.tryon.bottom_id,
                "items": [
                    {
                        "slot": it.slot,
                        "sample_id": it.sample_id,
                        "gender": it.gender,
                        "category": it.category,
                        "color": it.color,
                    }
                    for it in o.items
                ],
            }
            for o in previous_outfits[:6]
        ]
        deps = StylistToolDeps(
            user_id=user_id,
            catalog_index=index,
            criteria=criteria,
            user_preferences=user_prefs,
            conversation_summary=recent_messages,
            previous_outfits=compact_previous,
            active_state=new_state,
            max_tool_calls=active_settings.agent_max_tool_calls,
        )
        try:
            outcome: AgentRunOutcome | None = None
            async for kind, payload in _run_agent_stream(
                settings=active_settings,
                deps=deps,
                message=message,
                limit=effective_limit,
                mode="refine" if (is_refine_endpoint or previous_outfits) else "recommend",
                model_override=model_override,
            ):
                if kind == "sse":
                    yield payload
                elif kind == "outcome":
                    outcome, streamed_reply = payload

            if outcome is not None:
                yield format_sse(
                    "status", {"stage": "validating", "message": "正在核验样衣真实性与硬性约束…"}
                )
                grounded = _ground_agent_selections(
                    outcome.output.outfits,
                    criteria=criteria,
                    index=index,
                    limit=effective_limit,
                )
                if outcome.output.outfits and not grounded:
                    fallback = "invalid"
                    warnings.append(
                        "模型返回的推荐未通过样衣真实性或硬性约束校验，已自动回退至规则引擎。"
                    )
                    yield format_sse(
                        "status",
                        {
                            "stage": "fallback",
                            "reason": "invalid",
                            "message": "模型输出未通过硬性约束校验，已切换规则引擎兜底…",
                        },
                    )
                else:
                    source = "model"
                    fallback = None
                    usage = outcome.usage
                    reply = outcome.output.reply.strip()
                    suggestions = [s.strip() for s in outcome.output.suggestions if s.strip()][:3]
                    for w in outcome.output.warnings:
                        if w.strip() and w.strip() not in warnings:
                            warnings.append(w.strip())
                    for rank_idx, (cand, copy_override) in enumerate(grounded, start=1):
                        outfits.append(
                            materialize_outfit(
                                cand,
                                rank=rank_idx,
                                index=index,
                                occasion=criteria.occasion,
                                styles=criteria.styles,
                                exclude_colors=criteria.exclude_colors,
                                custom_copy=copy_override,
                            )
                        )
        except StylistAgentError as err:
            fallback = err.reason
            yield format_sse(
                "status",
                {
                    "stage": "fallback",
                    "reason": err.reason,
                    "message": "外部模型暂时不可用或已触达安全阈值，已自动切换规则引擎…",
                },
            )
    else:
        fallback = "disabled"

    # 规则引擎兜底 / 规则模式执行
    if source == "rules":
        yield format_sse(
            "status", {"stage": "composing", "message": "正在按色彩与场合适配规则组合样衣…"}
        )
        candidates = compose_candidates(index, criteria, limit=effective_limit)
        outfits = [
            materialize_outfit(
                cand,
                rank=rank_idx,
                index=index,
                occasion=criteria.occasion,
                styles=criteria.styles,
                exclude_colors=criteria.exclude_colors,
            )
            for rank_idx, cand in enumerate(candidates, start=1)
        ]
        reply = _build_default_reply(outfits=outfits, intent=intent, criteria=criteria)
        suggestions = build_follow_up_suggestions(outfits, criteria, intent)
        usage = UsageStatsOut(
            runtime="rules_engine",
            provider="local_rules",
            model=None,
            latency_ms=int((time.perf_counter() - started_at) * 1000),
        )
        acc = ""
        for chunk in _chunk_text(reply):
            acc += chunk
            yield format_sse("reply_delta", {"delta": chunk, "accumulated": acc})
    else:
        if not suggestions:
            suggestions = build_follow_up_suggestions(outfits, criteria, intent)
        if not reply:
            reply = _build_default_reply(outfits=outfits, intent=intent, criteria=criteria)
        # 补发尚未流出的回复尾部，确保前端展示文本与 result.reply 100% 一致
        if len(reply) > len(streamed_reply) and reply.startswith(streamed_reply):
            tail = reply[len(streamed_reply) :]
            yield format_sse("reply_delta", {"delta": tail, "accumulated": reply})
        elif not streamed_reply:
            acc = ""
            for chunk in _chunk_text(reply):
                acc += chunk
                yield format_sse("reply_delta", {"delta": chunk, "accumulated": acc})

    seen_list = list(new_state.get("seen_combos") or [])
    for o in outfits:
        pair = [o.tryon.top_id, o.tryon.bottom_id]
        if o.tryon.top_id and pair not in seen_list:
            seen_list.append(pair)
    new_state["seen_combos"] = seen_list
    if outfits and not new_state.get("selected_outfit_id"):
        new_state["selected_outfit_id"] = outfits[0].outfit_id

    response = RecommendResponse(
        conversation_id=conversation_id,
        message_id=f"msg_{secrets.token_urlsafe(10)}",
        turn_index=turn_index,
        source=source,  # type: ignore[arg-type]
        fallback=fallback,
        reply=reply,
        intent=intent,
        active_context=active_context_from_state(new_state),
        outfits=outfits,
        suggestions=suggestions,
        warnings=warnings,
        sample_only=True,
        usage=usage,
        created_at=utc_iso(utc_now()),
    )

    with session_factory() as db:
        conv = get_owned_conversation(db, conversation_id=conversation_id, user_id=user_id)
        if conv is not None:
            save_turn_result(
                db,
                conversation=conv,
                user_id=user_id,
                user_message=message,
                intent=intent,
                new_state=new_state,
                response=response,
                request_key=request_key,
                ttl_hours=active_settings.stylist_conversation_ttl_hours,
            )

    yield format_sse("result", response.model_dump())
    yield format_sse(
        "done",
        {
            "ok": True,
            "message_id": response.message_id,
            "source": response.source,
            "fallback": response.fallback,
        },
    )
