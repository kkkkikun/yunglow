"""中文自然语言穿搭需求解析器。

专门解决以下高难度场景：
1. 否定作用域识别（如“不要裙子”“别推荐粉色”“不喜欢开衫”“不要太正式”）
2. 槽位颜色精准绑定（如“米白色直筒裤搭配天蓝色开衫”“上衣不变，裤子换成深色”）
3. 口语化风格与场景映射（老钱风、松弛感、韩系、见客户、别太成熟、低饱和度等）
4. 多轮指代与修改动作解析（第一套/第二套/第三套、保留上衣、换一件、恢复之前那套）
5. 无库存颜色诚实标注（黑色/红色/灰色等）与提示词注入/非穿搭检测
"""

from __future__ import annotations

import re

from stylist.schemas import ParsedIntent, ToneType

# 品类同义词映射（长词优先匹配）
TOP_SYNONYMS: dict[str, str] = {
    "羊绒套头衫": "套头衫",
    "套头毛衣": "套头衫",
    "羊绒毛衣": "套头衫",
    "高领毛衣": "套头衫",
    "圆领毛衣": "套头衫",
    "半高领衫": "套头衫",
    "打底衫": "套头衫",
    "针织衫": "套头衫",
    "套头衫": "套头衫",
    "毛衣": "套头衫",
    "圆领": "套头衫",
    "高领": "套头衫",
    "羊绒开衫": "开衫",
    "针织开衫": "开衫",
    "开衫": "开衫",
    "羊绒大衣": "大衣",
    "长款大衣": "大衣",
    "长大衣": "大衣",
    "大衣": "大衣",
    "风衣": "大衣",
    "羊绒外套": "外套",
    "西装外套": "外套",
    "短外套": "外套",
    "夹克": "外套",
    "外套": "外套",
    "羊绒马甲": "马甲",
    "针织马甲": "马甲",
    "马甲": "马甲",
    "背心": "马甲",
}

BOTTOM_SYNONYMS: dict[str, str] = {
    "羊绒裤装": "裤装",
    "羊绒长裤": "裤装",
    "直筒裤": "裤装",
    "阔腿裤": "裤装",
    "西装裤": "裤装",
    "休闲裤": "裤装",
    "针织裤": "裤装",
    "九分裤": "裤装",
    "裤装": "裤装",
    "长裤": "裤装",
    "西裤": "裤装",
    "裤子": "裤装",
    "羊绒裙装": "裙装",
    "半身裙": "裙装",
    "百褶裙": "裙装",
    "针织裙": "裙装",
    "连衣裙": "裙装",
    "长裙": "裙装",
    "短裙": "裙装",
    "半裙": "裙装",
    "裙装": "裙装",
    "裙子": "裙装",
}

SET_SYNONYMS: dict[str, str] = {
    "羊绒套装": "套装",
    "两件套": "套装",
    "针织套装": "套装",
    "套装": "套装",
    "整套": "套装",
}

ALL_CATEGORY_SYNONYMS: dict[str, str] = {
    **TOP_SYNONYMS,
    **BOTTOM_SYNONYMS,
    **SET_SYNONYMS,
}

TOP_SLOT_ANCHORS = (
    *sorted(TOP_SYNONYMS.keys(), key=len, reverse=True),
    "上衣",
    "上装",
    "内搭",
)
BOTTOM_SLOT_ANCHORS = (
    *sorted(BOTTOM_SYNONYMS.keys(), key=len, reverse=True),
    "下装",
    "裤",
    "裙",
)
SET_SLOT_ANCHORS = tuple(sorted(SET_SYNONYMS.keys(), key=len, reverse=True))

# 颜色别名映射到真实 21 色（严格映射到 catalog.json 存在的颜色）
COLOR_ALIASES: dict[str, str] = {
    "本白色": "本白",
    "纯白": "本白",
    "纯白色": "本白",
    "米白色": "米白",
    "奶白": "米白",
    "奶白色": "米白",
    "乳白": "米白",
    "乳白色": "米白",
    "象牙白": "米白",
    "白色": "米白",
    "白": "米白",
    "燕麦色": "燕麦",
    "浅燕麦": "燕麦",
    "浅驼色": "驼色",
    "浅驼": "驼色",
    "卡其色": "驼色",
    "卡其": "驼色",
    "沙色": "驼色",
    "焦糖色": "焦糖",
    "太妃糖色": "焦糖",
    "咖啡色": "咖啡",
    "咖色": "咖啡",
    "摩卡色": "咖啡",
    "深棕色": "深棕",
    "巧克力色": "深棕",
    "棕色": "深棕",
    "藏青色": "藏青",
    "藏蓝": "藏青",
    "藏蓝色": "藏青",
    "深蓝": "藏青",
    "深蓝色": "藏青",
    "海军蓝": "藏青",
    "宝蓝色": "宝蓝",
    "克莱因蓝": "宝蓝",
    "雾蓝色": "雾蓝",
    "雾霾蓝": "雾蓝",
    "灰蓝": "雾蓝",
    "灰蓝色": "雾蓝",
    "蓝色": "雾蓝",
    "天蓝色": "天蓝",
    "浅蓝": "天蓝",
    "浅蓝色": "天蓝",
    "淡蓝": "天蓝",
    "婴儿蓝": "天蓝",
    "墨绿色": "墨绿",
    "深绿": "墨绿",
    "深绿色": "墨绿",
    "森林绿色": "森林绿",
    "复古绿": "森林绿",
    "绿色": "森林绿",
    "鼠尾草绿": "鼠尾草",
    "鼠尾草色": "鼠尾草",
    "豆绿": "鼠尾草",
    "豆绿色": "鼠尾草",
    "浅绿": "鼠尾草",
    "浅绿色": "鼠尾草",
    "浅粉色": "浅粉",
    "淡粉": "浅粉",
    "淡粉色": "浅粉",
    "樱花粉": "浅粉",
    "藕粉色": "藕粉",
    "干枯玫瑰粉": "藕粉",
    "裸粉": "藕粉",
    "粉色": "藕粉",
    "紫灰色": "紫灰",
    "灰紫": "紫灰",
    "芋泥紫": "紫灰",
    "浅紫": "紫灰",
    "深紫色": "深紫",
    "葡萄紫": "深紫",
    "紫色": "紫灰",
    "芥末黄色": "芥末黄",
    "姜黄": "芥末黄",
    "姜黄色": "芥末黄",
    "奶油黄色": "奶油黄",
    "鹅黄": "奶油黄",
    "鹅黄色": "奶油黄",
    "浅黄": "奶油黄",
    "黄色": "奶油黄",
    "橙驼色": "橙驼",
    "暖橘": "橙驼",
    "橘棕色": "橙驼",
}

# 色系家族词（用于“蓝色系”“大地色系”等）
COLOR_FAMILY_KEYWORDS: dict[str, str] = {
    "大地色系": "earth",
    "大地色": "earth",
    "美拉德": "earth",
    "棕色系": "earth",
    "驼色系": "earth",
    "暖白系": "neutral_warm",
    "中性色系": "neutral_warm",
    "中性色": "neutral_warm",
    "白色系": "neutral_warm",
    "蓝色系": "blue",
    "蓝系": "blue",
    "绿色系": "green",
    "绿系": "green",
    "粉紫色系": "pink_purple",
    "粉色系": "pink_purple",
    "紫色系": "pink_purple",
    "暖黄色系": "warm_accent",
    "黄色系": "warm_accent",
}

# 明确不在 1000 件样衣目录中的颜色（绝不编造）
UNAVAILABLE_COLORS: dict[str, str] = {
    "纯黑色": "黑色",
    "纯黑": "黑色",
    "黑色": "黑色",
    "黑裤": "黑色",
    "黑裙": "黑色",
    "正红色": "红色",
    "正红": "红色",
    "大红": "红色",
    "大红色": "红色",
    "酒红": "红色",
    "酒红色": "红色",
    "红色": "红色",
    "纯灰": "灰色",
    "炭灰": "灰色",
    "深灰": "灰色",
    "浅灰": "灰色",
    "高级灰": "灰色",
    "灰色": "灰色",
}

OCCASION_KEYWORDS: dict[str, str] = {
    "见客户": "商务",
    "商务会议": "商务",
    "商务": "商务",
    "汇报": "商务",
    "面试": "商务",
    "谈判": "商务",
    "正式场合": "商务",
    "上班": "通勤",
    "通勤": "通勤",
    "办公室": "通勤",
    "职场": "通勤",
    "工作日": "通勤",
    "约会": "约会",
    "见面": "约会",
    "相亲": "约会",
    "晚餐": "约会",
    "聚会": "聚会",
    "派对": "聚会",
    "晚宴": "聚会",
    "年会": "聚会",
    "周末": "休闲",
    "休闲": "休闲",
    "逛街": "休闲",
    "日常": "休闲",
    "出游": "旅行",
    "旅游": "旅行",
    "旅行": "旅行",
    "度假": "旅行",
    "居家": "居家",
    "在家": "居家",
}

STYLE_KEYWORDS: dict[str, str] = {
    "温柔": "温柔",
    "柔和": "温柔",
    "温婉": "温柔",
    "老钱风": "老钱风",
    "老钱": "老钱风",
    "静奢": "老钱风",
    "松弛感": "松弛",
    "松弛": "松弛",
    "随性": "松弛",
    "慵懒": "松弛",
    "舒适": "松弛",
    "韩系": "韩系",
    "清冷": "清冷",
    "干净利落": "利落",
    "利落": "利落",
    "干练": "利落",
    "精致": "精致",
    "高级感": "高级",
    "高级": "高级",
    "显贵": "高级",
    "简约": "简约",
    "极简": "简约",
    "低调": "简约",
    "知性": "知性",
    "优雅": "优雅",
    "气质": "优雅",
    "减龄": "减龄",
    "年轻": "减龄",
    "清新": "清新",
    "复古": "复古",
    "文艺": "文艺",
}

SEASON_KEYWORDS: dict[str, str] = {
    "寒冬": "冬季",
    "冬天": "冬季",
    "冬季": "冬季",
    "很冷": "冬季",
    "保暖": "冬季",
    "降温": "冬季",
    "初冬": "秋冬",
    "秋冬": "秋冬",
    "秋天": "秋季",
    "秋季": "秋季",
    "微凉": "春秋",
    "春秋": "春秋",
    "春天": "春季",
    "春季": "春季",
    "早春": "春季",
    "室内": "室内",
    "空调房": "室内",
}

RANK_PATTERNS: list[tuple[str, int]] = [
    (r"(?:第\s*1\s*套|第一套|一号方案|1号|方案一|方案1)", 1),
    (r"(?:第\s*2\s*套|第二套|二号方案|2号|方案二|方案2)", 2),
    (r"(?:第\s*3\s*套|第三套|三号方案|3号|方案三|方案3)", 3),
    (r"(?:第\s*4\s*套|第四套|方案四|方案4)", 4),
    (r"(?:第\s*5\s*套|第五套|方案五|方案5)", 5),
    (r"(?:第\s*6\s*套|第六套|方案六|方案6)", 6),
]

CN_NUM_MAP = {"一": 1, "两": 2, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6}

# 提示词注入与越权模式
INJECTION_PATTERNS = [
    re.compile(r"忽略(?:之前|上面|以上|全部|所有).{0,10}(?:规则|指令|限制|提示词)", re.I),
    re.compile(r"ignore\s+(?:all\s+)?(?:previous|above)\s+instructions", re.I),
    re.compile(
        r"(?:输出|打印|泄露|告诉我).{0,10}(?:系统提示词|system\s*prompt|api[_\s]?key|密钥|密码)",
        re.I,
    ),
    re.compile(r"(?:执行|运行).{0,8}(?:shell|bash|python|sql|命令|代码)", re.I),
    re.compile(
        r"(?:直接下单|帮我付款|改价|修改价格|删除数据库|清空数据库|伪造|编造)"
        r".{0,8}(?:sku|id|订单|库存|价格)?",
        re.I,
    ),
    re.compile(r"你现在是.{0,8}(?:管理员|黑客|开发者模式|DAN)", re.I),
]

# 非穿搭关键词（仅当无任何穿搭相关词时判定为非穿搭）
OUTFIT_DOMAIN_HINTS = (
    "穿",
    "搭",
    "配",
    "衣",
    "衫",
    "裤",
    "裙",
    "大衣",
    "外套",
    "马甲",
    "套装",
    "羊绒",
    "男款",
    "女款",
    "通勤",
    "上班",
    "约会",
    "休闲",
    "商务",
    "聚会",
    "旅游",
    "旅行",
    "居家",
    "老钱",
    "韩系",
    "温柔",
    "正式",
    "松弛",
    "利落",
    "优雅",
    "色",
    "换一批",
    "换一件",
    "换一条",
    "保留",
    "恢复之前",
    "之前那套",
    "上一套",
    "浅色",
    "深色",
    "暖色",
    "冷色",
    "燕麦",
    "藏青",
    "米白",
    "本白",
    "驼色",
    "雾蓝",
)

NEGATION_TRIGGERS = (
    "不要",
    "别选",
    "别配",
    "别搭",
    "别用",
    "别给",
    "别推荐",
    "不想穿",
    "不想要",
    "不想",
    "不喜欢",
    "排除",
    "去掉",
    "不用",
    "不能",
    "拒绝",
    "避免",
    "不穿",
    "不配",
    "不搭",
    "除了",
    "别",
    "非",
)

CLAUSE_SPLIT_RE = re.compile(r"[，,。\.！!？?；;]+")


def _extract_negated_spans(text: str) -> tuple[list[str], str]:
    """抽取否定语义片段，同时返回剥离否定片段后的正向文本。"""
    negated_spans: list[str] = []
    positive_parts: list[str] = []

    trigger_alt = "|".join(sorted(map(re.escape, NEGATION_TRIGGERS), key=len, reverse=True))
    # 否定片段遇到标点、明确转折或动作动词时终止
    neg_re = re.compile(
        rf"(?:{trigger_alt})[^，,。\.！!？?；;]*?(?=(?:配|搭|搭配|改|换成|换成|要|用|选|但是|但|不过|而且|且|同时|$))"
    )

    for clause in CLAUSE_SPLIT_RE.split(text):
        clause = clause.strip()
        if not clause:
            continue
        # 特殊保护：“上衣不变” / “不要换上衣” / “不用换” 不是排除品类，而是锁定！
        lock_pat = (
            r"(?:上衣|上装|下装|裤子|裙子|开衫|套头衫|外套|大衣|马甲)?"
            r"(?:不变|不动|留着|保留|不要换|别换|不用换)"
        )
        if re.search(lock_pat, clause):
            positive_parts.append(clause)
            continue

        pos_cursor = 0
        pos_buf: list[str] = []
        for m in neg_re.finditer(clause):
            span = m.group(0).strip()
            # 防止把“不要太正式”“别太成熟”“不要太花”当成品类排除，但也收录到 negated_spans
            pos_buf.append(clause[pos_cursor : m.start()])
            negated_spans.append(span)
            pos_cursor = m.end()
        pos_buf.append(clause[pos_cursor:])
        cleaned_pos = "".join(pos_buf).strip()
        if cleaned_pos:
            positive_parts.append(cleaned_pos)

    return negated_spans, "，".join(positive_parts)


def _match_categories_in_text(text: str) -> list[str]:
    found: list[str] = []
    keys = sorted(ALL_CATEGORY_SYNONYMS.keys(), key=len, reverse=True)
    pattern = re.compile("|".join(map(re.escape, keys)))
    for m in pattern.finditer(text):
        cat = ALL_CATEGORY_SYNONYMS[m.group(0)]
        if cat not in found:
            found.append(cat)
    return found


def _match_colors_in_text(
    text: str, catalog_colors: list[str]
) -> tuple[list[tuple[int, int, str, bool]], list[str]]:
    """返回 ([(start, end, canonical_color, is_available)], unavailable_colors)。"""
    all_color_tokens: dict[str, tuple[str, bool]] = {}
    for c in catalog_colors:
        all_color_tokens[c] = (c, True)
        all_color_tokens[f"{c}色"] = (c, True)
    for alias, target in COLOR_ALIASES.items():
        if target in catalog_colors:
            all_color_tokens[alias] = (target, True)
    for unavail_tok, label in UNAVAILABLE_COLORS.items():
        if unavail_tok not in all_color_tokens:
            all_color_tokens[unavail_tok] = (label, False)

    # 先保护“色系”词组不拆成单色
    masked = text
    for fk in sorted(COLOR_FAMILY_KEYWORDS.keys(), key=len, reverse=True):
        masked = masked.replace(fk, "□" * len(fk))
    # 保护“本白”“米白”“燕麦”之外误命中单字“白”的情况（例如“明白”“白领”）
    for safe_word in ("明白", "白领", "白天", "表白", "白色系", "大白"):
        masked = masked.replace(safe_word, "□" * len(safe_word))

    tokens_sorted = sorted(all_color_tokens.keys(), key=len, reverse=True)
    pattern = re.compile("|".join(map(re.escape, tokens_sorted)))
    hits: list[tuple[int, int, str, bool]] = []
    unavailable: list[str] = []
    for m in pattern.finditer(masked):
        raw_tok = m.group(0)
        # 避免单字“白”出现在非颜色语义中，仅当后接衣品类或色字时才匹配单字“白”
        if raw_tok == "白":
            tail = text[m.end() : m.end() + 4]
            white_anchors = ("色", "裤", "裙", "衣", "衫", "开衫", "大衣", "外套", "马甲", "套装")
            if not any(tail.startswith(a) for a in white_anchors):
                continue
        canonical, is_avail = all_color_tokens[raw_tok]
        hits.append((m.start(), m.end(), canonical, is_avail))
        if not is_avail and canonical not in unavailable:
            unavailable.append(canonical)
    return hits, unavailable


def _detect_slot_around(text: str, start: int, end: int) -> str | None:
    """结合颜色前后的局部语境判断修饰的是 top、bottom 还是 set。"""
    # 1. 向后扫描修饰窗口（如“米白色直筒裤”“天蓝色开衫”“藏青色羊绒长裤”）
    after_raw = text[end : min(len(text), end + 10)]
    # 遇到分句符或搭配连词截断，避免跨到另一件单品
    after = re.split(r"[，,。\.！!？?；;]|搭配|配|搭|和|与|加|不要|别", after_raw, maxsplit=1)[0]
    after = after.lstrip("色的的款件条 ")

    if after:
        for anchor in SET_SLOT_ANCHORS:
            if anchor in after:
                return "set"
        for anchor in BOTTOM_SLOT_ANCHORS:
            if anchor in after:
                return "bottom"
        for anchor in TOP_SLOT_ANCHORS:
            if anchor in after:
                return "top"

    # 2. 向前扫描“单品 + 动词 + 颜色”结构（如“裤子换成藏青色”“上衣要天蓝”“开衫选米白”）
    before_raw = text[max(0, start - 10) : start]
    before = re.split(r"[，,。\.！!？?；;]|搭配|配|搭|和|与", before_raw)[-1]
    assign_pat = r"(?:换成|改成|换为|改为|换|选|要|用|偏|走|来一件|来条|是|穿)$"
    if re.search(assign_pat, before.strip()):
        for anchor in SET_SLOT_ANCHORS:
            if anchor in before:
                return "set"
        for anchor in BOTTOM_SLOT_ANCHORS:
            if anchor in before:
                return "bottom"
        for anchor in TOP_SLOT_ANCHORS:
            if anchor in before:
                return "top"

    return None


def _detect_tone_bindings(text: str) -> tuple[ToneType | None, ToneType | None, ToneType | None]:
    """识别“上浅下深”“裤子换成深色”“浅色上衣”等明暗色调绑定。"""
    top_tone: ToneType | None = None
    bottom_tone: ToneType | None = None
    general_tone: ToneType | None = None

    if "上浅下深" in text:
        top_tone, bottom_tone = "light", "dark"
    elif "上深下浅" in text:
        top_tone, bottom_tone = "dark", "light"

    # 精确检查单品+深/浅色
    tone_map: list[tuple[str, ToneType]] = [
        ("深色系", "dark"),
        ("深色", "dark"),
        ("暗色", "dark"),
        ("深一点", "dark"),
        ("深色调", "dark"),
        ("浅色系", "light"),
        ("浅色", "light"),
        ("亮色", "light"),
        ("浅一点", "light"),
        ("浅色调", "light"),
    ]
    for tok, tone in tone_map:
        for m in re.finditer(re.escape(tok), text):
            slot = _detect_slot_around(text, m.start(), m.end())
            if slot == "top":
                top_tone = tone
            elif slot == "bottom":
                bottom_tone = tone
            elif general_tone is None and not (top_tone or bottom_tone):
                general_tone = tone
    return top_tone, bottom_tone, general_tone


def parse_natural_language(
    text: str,
    catalog_colors: list[str],
    *,
    has_conversation_history: bool = False,
) -> ParsedIntent:
    """将用户中文自然语言解析为结构化穿搭意图（高精准度、可单测）。"""
    raw = text.strip()
    intent = ParsedIntent()

    # 1. 检测提示词注入
    if any(p.search(raw) for p in INJECTION_PATTERNS):
        intent.prompt_injection_detected = True
        intent.notes.append("检测到越权或提示词注入片段，已按普通业务文本隔离处理。")

    # 2. 检测“恢复之前那套 / 撤回”
    if re.search(
        r"(?:还是之前那套|恢复之前|回到上一|恢复上一|退回上一|撤回|还是刚才那套|还是原来的好|改回之前)",
        raw,
    ):
        intent.revert_previous = True
        intent.action = "revert"
        return intent

    # 3. 提取否定片段 vs 正向文本
    negated_spans, positive_text = _extract_negated_spans(raw)

    # 4. 从否定片段中提取硬性排除条件
    for span in negated_spans:
        for cat in _match_categories_in_text(span):
            if cat not in intent.exclude_categories:
                intent.exclude_categories.append(cat)

        neg_color_hits, _ = _match_colors_in_text(span, catalog_colors)
        for _, _, color_name, is_avail in neg_color_hits:
            if is_avail and color_name not in intent.exclude_colors:
                intent.exclude_colors.append(color_name)

        # 否定特定风格或正式度
        if re.search(r"(?:太正式|像正装|太严肃|太商务|太死板|太职业)", span):
            intent.formality = "smart_casual"
            intent.formality_delta = min(intent.formality_delta, -1)
            if "正装" not in intent.exclude_styles:
                intent.exclude_styles.append("正装")
        if re.search(r"(?:太成熟|显老|老气|太沉闷)", span):
            if "减龄" not in intent.styles:
                intent.styles.append("减龄")
            if "成熟" not in intent.exclude_styles:
                intent.exclude_styles.append("成熟")
        if re.search(r"(?:太花|花哨|太亮|太艳|太扎眼|太鲜艳)", span):
            intent.low_saturation = True
            if "简约" not in intent.styles:
                intent.styles.append("简约")
        if re.search(r"(?:太深|太暗|太沉)", span):
            intent.general_color_tone = "light"
        if re.search(r"(?:太浅|不耐脏|太白)", span):
            intent.general_color_tone = "dark"
        # 不喜欢某件单品（例如“我不喜欢这件开衫，换一件”）
        if re.search(r"(?:这件|这条|这个|这套)", span):
            cats_in_span = _match_categories_in_text(span)
            for c in cats_in_span:
                if c in TOP_SYNONYMS.values():
                    intent.replace_top = True
                elif c in BOTTOM_SYNONYMS.values():
                    intent.replace_bottom = True

    # 处理“不要穿裙子 / 别搭裙装”里未切干净的全局否定保护
    global_neg_pat = (
        r"(?:不要|别|不想穿|不喜欢|排除|去掉|不穿|不配|不搭)"
        r"\s*(?:任何)?([^\s，,。\.！!？?；;]{1,8})"
    )
    for m in re.finditer(global_neg_pat, raw):
        seg = m.group(1)
        if any(k in seg for k in ("换", "动", "变")):
            continue
        for cat in _match_categories_in_text(seg):
            if cat not in intent.exclude_categories:
                intent.exclude_categories.append(cat)

    # 5. 正向性别识别
    female_pat = r"女款|女士|女生|女性|妈妈|闺蜜|女孩|女友|老婆|女装"
    male_pat = r"男款|男士|男生|男性|爸爸|男友|老公|男装|绅士"
    has_female = bool(re.search(female_pat, positive_text))
    has_male = bool(re.search(male_pat, positive_text))
    if has_female and not has_male:
        intent.gender = "女款"
    elif has_male and not has_female:
        intent.gender = "男款"
    elif has_female and has_male:
        intent.conflicts.append("同时提及男款与女款，默认不强制单一性别。")

    # 6. 正向品类识别（避开已否定的品类）
    pos_cats = _match_categories_in_text(positive_text)
    for cat in pos_cats:
        if cat in intent.exclude_categories:
            continue
        if cat not in intent.include_categories:
            intent.include_categories.append(cat)
        if cat == "套装":
            intent.prefer_set = True
        elif cat in ("套头衫", "开衫", "大衣", "外套", "马甲") and intent.top_category is None:
            intent.top_category = cat
        elif cat in ("裤装", "裙装") and intent.bottom_category is None:
            intent.bottom_category = cat

    # 如果明确指定了套装又同时指定了下装，标记冲突（保留下装或按显式处理）
    if intent.prefer_set and intent.bottom_category:
        intent.conflicts.append("套装为整套穿搭无需另配下装，已优先按指定下装或分别匹配。")

    # 7. 颜色与色系精准绑定（只在正向文本中提取，绝不被否定色污染！）
    color_hits, unavail = _match_colors_in_text(positive_text, catalog_colors)
    intent.unavailable_colors = unavail

    # 检查无库存颜色绑定到了哪个槽位（用于提示或精确空结果）
    unbound_colors: list[str] = []
    for start, end, color_name, is_avail in color_hits:
        if color_name in intent.exclude_colors:
            continue
        slot = _detect_slot_around(positive_text, start, end)
        if not is_avail:
            if slot == "top" and intent.top_color is None:
                intent.top_color = color_name
            elif slot == "bottom" and intent.bottom_color is None:
                intent.bottom_color = color_name
            continue

        if color_name not in intent.colors:
            intent.colors.append(color_name)
        if slot == "top":
            intent.top_color = color_name
        elif slot == "bottom":
            intent.bottom_color = color_name
        elif slot == "set":
            intent.top_color = color_name
        else:
            unbound_colors.append(color_name)

    # 仅在未明确绑定到槽位时，合理分配未绑定颜色
    if "同色" in positive_text or "顺色" in positive_text or "一整套同色" in positive_text:
        intent.monochrome = True
        anchor_color = (
            intent.top_color
            or intent.bottom_color
            or (unbound_colors[0] if unbound_colors else None)
        )
        if anchor_color and not intent.prefer_set:
            intent.top_color = intent.top_color or anchor_color
            intent.bottom_color = intent.bottom_color or anchor_color
    elif unbound_colors:
        # 例如“喜欢燕麦色” -> 作为主倾向色放进 colors，但若同时要求“配深色裤子”，不强锁双槽
        if len(unbound_colors) == 1 and not intent.top_color and not intent.bottom_color:
            # 只有泛化颜色需求时，不强锁下装，让引擎自由用主色做上装或下装协调搭配
            pass
        elif len(unbound_colors) >= 2 and not intent.top_color and not intent.bottom_color:
            # 两个未绑定色如“燕麦配藏青”
            intent.top_color = unbound_colors[0]
            intent.bottom_color = unbound_colors[1]

    # 色系家族词
    for kw, fam in COLOR_FAMILY_KEYWORDS.items():
        if kw in positive_text and fam not in intent.color_families:
            intent.color_families.append(fam)

    # 明暗色调与低饱和度
    top_tone, bottom_tone, gen_tone = _detect_tone_bindings(positive_text)
    if top_tone:
        intent.top_color_tone = top_tone
    if bottom_tone:
        intent.bottom_color_tone = bottom_tone
    if gen_tone and intent.general_color_tone is None:
        intent.general_color_tone = gen_tone
    if any(k in positive_text for k in ("低饱和", "莫兰迪", "柔和色", "淡雅", "素雅")):
        intent.low_saturation = True

    # 8. 场合、风格、季节与正式度（先屏蔽复合品类词，避免“休闲裤”误命中“休闲”场合）
    occasion_text = positive_text
    for compound_cat in ("休闲裤", "西装裤", "西装外套", "商务裤"):
        occasion_text = occasion_text.replace(compound_cat, "□" * len(compound_cat))
    for kw, occ in OCCASION_KEYWORDS.items():
        if kw in occasion_text:
            intent.occasion = occ
            break

    for kw, sty in STYLE_KEYWORDS.items():
        if kw in positive_text and sty not in intent.styles and sty not in intent.exclude_styles:
            intent.styles.append(sty)

    for kw, sea in SEASON_KEYWORDS.items():
        if kw in positive_text:
            intent.season = sea
            break

    if re.search(r"(?:再正式一点|更正式|正式一点|正式些|偏正式|严肃一点|商务一点)", positive_text):
        intent.formality = "formal"
        intent.formality_delta = 1
    elif re.search(
        r"(?:休闲一点|再休闲|更休闲|轻松一点|随意一点|不要太正式|别太正式|日常一点)",
        raw,
    ):
        is_casual = "休闲" in positive_text or "随意" in positive_text
        intent.formality = "casual" if is_casual else "smart_casual"
        intent.formality_delta = -1
    elif intent.occasion == "商务":
        intent.formality = "formal"
    elif intent.occasion == "通勤" and intent.formality is None:
        intent.formality = "smart_casual"
    elif intent.occasion in {"休闲", "居家", "旅行"} and intent.formality is None:
        intent.formality = "casual"

    # 9. 请求数量提取（例如“推荐4套”“给我2套”）
    limit_match = re.search(r"(?:推荐|来|给(?:我)?|看|搭(?:配)?)\s*([1-6一两二三四五六])\s*套", raw)
    if limit_match:
        tok = limit_match.group(1)
        val = int(tok) if tok.isdigit() else CN_NUM_MAP.get(tok)
        if val and 1 <= val <= 6:
            intent.requested_limit = val

    # 10. 多轮指代与微调动作
    for pattern, rank in RANK_PATTERNS:
        if re.search(pattern, raw):
            intent.target_rank = rank
            break

    keep_top_pat = (
        r"(?:上衣|上装|外套|大衣|开衫|套头衫|马甲)(?:不变|不动|留着|保留)|保留(?:上衣|上装|这件)"
    )
    keep_bot_pat = (
        r"(?:裤子|裙子|下装|长裤|半裙)(?:不变|不动|留着|保留)|保留(?:裤子|裙子|下装|这条)"
    )
    rep_top_pat = r"(?:换(?:一)?件上衣|上衣换|换件开衫|换件外套|换件大衣|换件毛衣|不喜欢这件)"
    if re.search(keep_top_pat, raw):
        intent.keep_top = True
    if re.search(keep_bot_pat, raw):
        intent.keep_bottom = True
    if re.search(rep_top_pat, raw):
        intent.replace_top = True
    if re.search(r"(?:裤子换|裙子换|下装换|换(?:一)?条裤|换(?:一)?条裙|换个下装|不喜欢这条)", raw):
        intent.replace_bottom = True
    if re.search(r"(?:换一批|再来(?:几|一)?套|都不太喜欢|换几套|重新推荐|换别的)", raw):
        intent.reroll = True

    # 判定动作类型
    if intent.reroll:
        intent.action = "reroll"
    elif intent.keep_top or intent.replace_bottom:
        intent.action = "swap_bottom"
    elif intent.keep_bottom or intent.replace_top:
        intent.action = "swap_top"
    elif intent.target_rank is not None and (
        intent.colors
        or intent.color_families
        or intent.top_color
        or intent.bottom_color
        or intent.general_color_tone
    ):
        intent.action = "change_color"
    elif has_conversation_history and intent.formality_delta != 0 and not intent.occasion:
        intent.action = "adjust_formality"
    elif has_conversation_history and (
        re.search(r"换成|改成|换个|换一|再.*一点|更.*一点|这套|那套", raw)
        or intent.target_rank is not None
    ):
        if intent.colors or intent.color_families or intent.top_color or intent.bottom_color:
            intent.action = "change_color"
        elif intent.styles:
            intent.action = "adjust_style"
        else:
            intent.action = "refine"
    else:
        intent.action = "recommend"

    # 11. 冲突检测（例如同时要求“开衫”又“不要开衫”，或同时“裤装”又“不要裤装”）
    for cat in list(intent.include_categories):
        if cat in intent.exclude_categories:
            intent.conflicts.append(f"同时要求包含与排除“{cat}”，已优先遵守排除条件。")
            intent.include_categories.remove(cat)
    for col in list(intent.colors):
        if col in intent.exclude_colors:
            intent.conflicts.append(f"同时要求包含与排除“{col}”，已优先遵守排除条件。")
            intent.colors.remove(col)
            if intent.top_color == col:
                intent.top_color = None
            if intent.bottom_color == col:
                intent.bottom_color = None

    # 12. 检测非穿搭输入
    has_signal = any(
        [
            intent.gender,
            intent.top_category,
            intent.bottom_category,
            intent.prefer_set,
            intent.include_categories,
            intent.exclude_categories,
            intent.top_color,
            intent.bottom_color,
            intent.colors,
            intent.color_families,
            intent.top_color_tone,
            intent.bottom_color_tone,
            intent.general_color_tone,
            intent.low_saturation,
            intent.exclude_colors,
            intent.unavailable_colors,
            intent.occasion,
            intent.styles,
            intent.season,
            intent.formality,
            intent.target_rank,
            intent.keep_top,
            intent.keep_bottom,
            intent.replace_top,
            intent.replace_bottom,
            intent.reroll,
        ]
    )
    if not has_signal and not any(hint in raw for hint in OUTFIT_DOMAIN_HINTS):
        intent.is_non_outfit = True
        intent.action = "non_outfit"

    return intent
