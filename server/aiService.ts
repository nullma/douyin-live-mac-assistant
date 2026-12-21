import type {
  AnnouncementPolishRequest,
  AnnouncementPolishResponse,
  AnnouncementPolishVariant,
  FaqItem,
  LiveEvent,
  PersonaConfig,
  ReplySuggestion,
  ScriptGenerateRequest,
  ScriptGenerateResponse,
} from '../shared/types.js';
import type { StoredAiConfig } from './store.js';

export function isAiCallable(config: StoredAiConfig): boolean {
  if (!config.baseUrl.trim() || !config.model.trim()) return false;
  if (config.preset === 'ollama') return true;
  return Boolean(config.apiKey.trim());
}

export function matchFaq(text: string, faqs: FaqItem[]): FaqItem | null {
  const input = (text || '').trim().toLowerCase();
  if (!input || faqs.length === 0) return null;

  let best: FaqItem | null = null;
  let bestScore = 0;

  const inputBigrams = extractBigrams(input);

  for (const faq of faqs) {
    let score = 0;
    for (const kwRaw of faq.keywords) {
      const kw = kwRaw.trim().toLowerCase();
      if (!kw) continue;
      if (input === kw) {
        score += 12;
      } else if (input.includes(kw)) {
        score += Math.min(8, 3 + kw.length);
      }
    }

    const qLower = faq.question.toLowerCase();
    if (qLower && inputBigrams.size > 0) {
      const qBigrams = extractBigrams(qLower);
      let overlap = 0;
      for (const bg of inputBigrams) {
        if (qBigrams.has(bg)) overlap += 1;
      }
      if (overlap >= 2) {
        score += Math.min(5, overlap * 1.1);
      }
    }

    if (score > bestScore && score >= 4) {
      bestScore = score;
      best = faq;
    }
  }

  return best;
}

function extractBigrams(text: string): Set<string> {
  const cleaned = text.replace(/[^\p{L}\p{N}]/gu, '');
  const out = new Set<string>();
  for (let i = 0; i < cleaned.length - 1; i += 1) {
    out.add(cleaned.slice(i, i + 2));
  }
  return out;
}

function stripForbiddenWords(text: string, forbiddenWords: string[]): string {
  let out = text;
  for (const word of forbiddenWords) {
    const trimmed = word.trim();
    if (!trimmed) continue;
    out = out.split(trimmed).join('');
  }
  return out
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseJsonBlock<T>(raw: string): T | null {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const startObj = candidate.indexOf('{');
    const endObj = candidate.lastIndexOf('}');
    if (startObj !== -1 && endObj > startObj) {
      try {
        return JSON.parse(candidate.slice(startObj, endObj + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callOpenAiCompatible(
  config: StoredAiConfig,
  messages: Array<{ role: 'system' | 'user'; content: string }>,
  maxTokens = 600,
): Promise<string> {
  const base = config.baseUrl.replace(/\/+$/, '');
  const url = `${base}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: config.model,
      messages,
      temperature: config.temperature ?? 0.7,
      max_tokens: maxTokens,
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`AI 接口返回 ${res.status}: ${body.slice(0, 160)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('AI 接口未返回文本内容');
  return content;
}

export async function testAiConnection(
  config: StoredAiConfig,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  if (!isAiCallable(config)) {
    return {
      ok: false,
      latencyMs: 0,
      message:
        config.preset === 'ollama'
          ? '请填写 Ollama 服务地址与模型名称'
          : '请先填写 API Key、接口地址和模型名称',
    };
  }
  const start = Date.now();
  try {
    const content = await callOpenAiCompatible(
      config,
      [{ role: 'user', content: '请只回复：连接正常' }],
      16,
    );
    return {
      ok: true,
      latencyMs: Date.now() - start,
      message: `连接成功：${content.trim().slice(0, 40)}`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      message: err instanceof Error ? err.message : '连接失败',
    };
  }
}

export async function suggestReplies(
  input: { content: string; user?: string },
  recentEvents: LiveEvent[],
  persona: PersonaConfig,
  faqs: FaqItem[],
  aiConfig: StoredAiConfig,
): Promise<{ suggestions: ReplySuggestion[]; matchedFaq: FaqItem | null }> {
  const matchedFaq = matchFaq(input.content, faqs);
  const suggestions: ReplySuggestion[] = [];

  if (matchedFaq) {
    suggestions.push({
      style: 'FAQ 精准回答',
      text: matchedFaq.answer,
      source: 'faq',
      faqId: matchedFaq.id,
    });
  }

  if (isAiCallable(aiConfig)) {
    try {
      const recentChat = recentEvents
        .filter((e) => e.type === 'chat')
        .slice(-5)
        .map((e) => `${e.user}: ${e.content}`)
        .join('\n');

      const faqSummary = faqs
        .slice(0, 6)
        .map((f) => `Q: ${f.question} / A: ${f.answer}`)
        .join('\n');

      const systemPrompt = [
        `你是抖音直播主播「${persona.streamerName}」的实时提词助手。`,
        `直播主题：${persona.roomTopic}。目标观众：${persona.targetAudience}。`,
        `表达风格：${persona.speakingStyle}。`,
        `核心亮点：${persona.highlightPoints}。`,
        persona.forbiddenWords.length > 0
          ? `严禁出现以下词汇：${persona.forbiddenWords.join('、')}。`
          : '',
        '请针对观众弹幕给出 2 到 3 条可以直接照着念出来的中文口语回复，每条 20-55 字，自然真实不油腻。',
        '严格返回 JSON 对象：{"suggestions":[{"style":"风格标签","text":"回复话术"}]}',
      ]
        .filter(Boolean)
        .join('\n');

      const userPrompt = [
        `观众「${input.user || '朋友'}」发弹幕：${input.content}`,
        recentChat ? `最近公屏上下文：\n${recentChat}` : '',
        faqSummary ? `参考 FAQ：\n${faqSummary}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const raw = await callOpenAiCompatible(
        aiConfig,
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        450,
      );
      const parsed = parseJsonBlock<{ suggestions?: Array<{ style?: string; text?: string }> }>(raw);
      if (parsed?.suggestions?.length) {
        for (const item of parsed.suggestions.slice(0, matchedFaq ? 2 : 3)) {
          if (!item.text) continue;
          suggestions.push({
            style: item.style?.trim() || 'AI 口语建议',
            text: stripForbiddenWords(item.text, persona.forbiddenWords),
            source: 'ai',
          });
        }
        return { suggestions, matchedFaq };
      }
    } catch {
      // Gracefully fall back to rule-based suggestions
    }
  }

  const ruleSuggestions = buildRuleSuggestions(input.content, input.user || '这位朋友', persona);
  for (const item of ruleSuggestions) {
    if (suggestions.length >= 3) break;
    suggestions.push(item);
  }
  return { suggestions, matchedFaq };
}

function buildRuleSuggestions(
  content: string,
  user: string,
  persona: PersonaConfig,
): ReplySuggestion[] {
  const lower = content.toLowerCase();
  const topic = persona.roomTopic || '今天的主题';

  if (/(你好|哈喽|hello|晚上好|早上好|刚来|报道)/.test(lower)) {
    return [
      {
        style: '亲切打招呼',
        text: `欢迎 ${user}！你来得正好，我们正在聊 ${topic}，有想问的随时打公屏上。`,
        source: 'rule',
      },
      {
        style: '顺势拉互动',
        text: `${user} 晚上好呀，顺便问一句你是平时用什么设备看直播的？我后面讲的时候好照顾到大家。`,
        source: 'rule',
      },
    ];
  }

  if (/(多少钱|价格|贵不贵|怎么买|链接|小黄车|收费|免费)/.test(lower)) {
    return [
      {
        style: '透明直答',
        text: `${user}，今天聊的内容主要以实用分享为主，免费开源的方法我会优先讲清楚，涉及付费的也会说明白各自适合谁。`,
        source: 'rule',
      },
      {
        style: '引导补充需求',
        text: `可以先跟我说下你的使用场景和预算，${user}，我帮你判断到底有没有必要花钱。`,
        source: 'rule',
      },
    ];
  }

  if (/(卡|听不到|没声音|声音小|延迟|糊|模糊)/.test(lower)) {
    return [
      {
        style: '立即确认',
        text: `收到 ${user} 的反馈！我马上看一眼麦克风电平，其他朋友现在听起来清楚吗？清楚打个 1。`,
        source: 'rule',
      },
      {
        style: '轻松过渡',
        text: `谢谢 ${user} 提醒，我调一下音量，稍等两秒钟，咱们把体验先调顺再继续聊。`,
        source: 'rule',
      },
    ];
  }

  if (/(厉害|赞|有用|感谢|谢谢|不错|学到了|牛)/.test(lower)) {
    return [
      {
        style: '真诚致谢',
        text: `谢谢 ${user} 的肯定，能帮上一点忙就值了，后面还有两个实用细节马上讲到。`,
        source: 'rule',
      },
      {
        style: '轻量留人',
        text: `感谢 ${user}！如果今天这块刚好戳中你的需求，可以点个关注，后续我会继续拆解。`,
        source: 'rule',
      },
    ];
  }

  if (/[？?]|怎么|如何|推荐|哪个|为什么|可以吗/.test(lower)) {
    return [
      {
        style: '接住问题',
        text: `${user} 问到点子上了！关于「${content.slice(0, 18)}」，我先说结论再给你讲具体操作步骤。`,
        source: 'rule',
      },
      {
        style: '追问细节',
        text: `这个问题很典型，${user}，你方便补一句自己目前是卡在哪一步吗？我按你的情况直接给解法。`,
        source: 'rule',
      },
    ];
  }

  return [
    {
      style: '自然回应',
      text: `看到 ${user} 说的了，谢谢在公屏接话。围绕 ${topic} 这块，大家有同感的也可以扣个 1。`,
      source: 'rule',
    },
    {
      style: '延展话题',
      text: `${user} 提的这个角度挺有意思，我刚好结合今天的案例顺带聊聊怎么避坑。`,
      source: 'rule',
    },
  ];
}

export async function generateScript(
  req: ScriptGenerateRequest,
  persona: PersonaConfig,
  aiConfig: StoredAiConfig,
): Promise<ScriptGenerateResponse> {
  const duration = Math.min(300, Math.max(15, Number(req.durationSec) || 60));

  if (isAiCallable(aiConfig)) {
    try {
      const systemPrompt = [
        `你是资深抖音口播与直播话术策划，正在帮主播「${persona.streamerName}」写可直接照读的口播稿。`,
        `直播主题：${persona.roomTopic}。目标受众：${persona.targetAudience}。`,
        `主播风格：${persona.speakingStyle}。`,
        persona.forbiddenWords.length > 0
          ? `禁用词：${persona.forbiddenWords.join('、')}。`
          : '',
        '要求：包含适当的语气与节奏提示（如 [微笑]、[停顿一秒]），语言自然口语化，避免播音腔与夸张违禁词。',
        '严格返回 JSON 对象：{"title":"简短标题","content":"完整口播脚本"}',
      ]
        .filter(Boolean)
        .join('\n');

      const userPrompt = `场景：${req.scenario}\n具体主题/卖点：${req.topic}\n语气风格：${req.tone}\n预计时长：约 ${duration} 秒`;
      const raw = await callOpenAiCompatible(
        aiConfig,
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        800,
      );
      const parsed = parseJsonBlock<{ title?: string; content?: string }>(raw);
      if (parsed?.content) {
        return {
          title: parsed.title?.trim() || `${req.scenario} · ${req.topic.slice(0, 12)}`,
          content: stripForbiddenWords(parsed.content, persona.forbiddenWords),
          source: 'ai',
          estimatedDurationSec: duration,
        };
      }
    } catch {
      // Fallback to rule template
    }
  }

  const topicClean = req.topic.trim() || persona.roomTopic;
  const content = buildRuleScript(req.scenario, topicClean, req.tone, duration, persona);
  return {
    title: `${req.scenario} · ${topicClean.slice(0, 14)}`,
    content: stripForbiddenWords(content, persona.forbiddenWords),
    source: 'rule',
    estimatedDurationSec: duration,
  };
}

function buildRuleScript(
  scenario: string,
  topic: string,
  tone: string,
  durationSec: number,
  persona: PersonaConfig,
): string {
  const opener =
    scenario === '冷场救场'
      ? `[放慢语速，看一眼镜头]\n直播间安静了一小会儿，正好我给大家抛个小问题——大家平时接触「${topic}」的时候，最容易卡在哪一步？`
      : scenario === '下播预告'
        ? `[温和收尾，语气放松]\n时间差不多了，今天关于「${topic}」先聊到这里。`
        : scenario === '引导关注'
          ? `[讲完要点后停顿两秒]\n刚才讲完「${topic}」这个思路，如果对你正好省了时间，顺手点个关注就行。`
          : scenario === '新人欢迎'
            ? `[听到耳机进房提示音后自然抬头]\n欢迎刚进直播间的朋友，不用着急划走，我们正在聊「${topic}」。`
            : `[微笑，${tone}语气]\n大家好，我是 ${persona.streamerName}，欢迎来到直播间。今天重点聊聊「${topic}」。`;

  const middle =
    durationSec >= 60
      ? `\n\n[进入干货，节奏清晰]\n先给大家说一个最实用的结论：针对 ${persona.targetAudience} 来说，处理「${topic}」最重要的不是堆一堆复杂配置，而是先把核心流程跑通。${persona.highlightPoints ? `我们直播间一直是按「${persona.highlightPoints}」这个原则来的。` : ''}\n\n[看一眼公屏互动]\n如果你刚好有具体卡点，把关键词敲在公屏里，我这边开着语音播报，看到就给你拆开讲。`
      : `\n\n[抓住重点]\n核心就一句话：先把「${topic}」最常用的这一步用顺，别一上来就折腾复杂设置。有问题直接发公屏。`;

  const closing =
    scenario === '下播预告'
      ? `\n\n[挥手道别]\n没听完的朋友可以点个关注，下次开播我们继续把剩下的问题接上。祝大家今晚顺利，晚安！`
      : `\n\n[轻量互动收尾]\n觉得这个方向有用的朋友在公屏打个 1，我根据大家的需求决定下一段讲深一点还是讲实操演示。`;

  return `${opener}${middle}${closing}`;
}

export async function polishAnnouncement(
  req: AnnouncementPolishRequest,
  persona: PersonaConfig,
  aiConfig: StoredAiConfig,
): Promise<AnnouncementPolishResponse> {
  const draft = req.draft.trim();
  if (!draft) {
    return { variants: [], source: 'rule' };
  }

  if (isAiCallable(aiConfig)) {
    try {
      const systemPrompt = [
        `你是擅长抖音直播间文案润色的助手，服务于主播「${persona.streamerName}」。`,
        `主题定位：${persona.roomTopic}。目标观众：${persona.targetAudience}。`,
        persona.forbiddenWords.length > 0
          ? `严禁出现以下词汇：${persona.forbiddenWords.join('、')}。`
          : '',
        `请将用户草稿润色成 3 个不同侧重点的「${req.usage}」版本，语气要求：${req.tone}。`,
        req.usage === '直播标题'
          ? '标题尽量控制在 20 字以内，清晰有停留感，不做标题党。'
          : '文案简洁好读，适合手机端一眼扫完。',
        '严格返回 JSON 对象：{"variants":[{"title":"版本标签","text":"润色后的文本","highlight":"改动亮点说明"}]}',
      ]
        .filter(Boolean)
        .join('\n');

      const raw = await callOpenAiCompatible(
        aiConfig,
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `原始草稿：${draft}` },
        ],
        700,
      );
      const parsed = parseJsonBlock<{
        variants?: Array<{ title?: string; text?: string; highlight?: string }>;
      }>(raw);
      if (parsed?.variants?.length) {
        const variants: AnnouncementPolishVariant[] = parsed.variants
          .filter((v) => v.text)
          .slice(0, 3)
          .map((v, idx) => {
            const cleanText = stripForbiddenWords(v.text || '', persona.forbiddenWords);
            return {
              title: v.title?.trim() || `润色方案 ${idx + 1}`,
              text: cleanText,
              charCount: cleanText.length,
              highlight: v.highlight?.trim() || '优化口语表达与阅读节奏',
            };
          });
        if (variants.length > 0) {
          return { variants, source: 'ai' };
        }
      }
    } catch {
      // Fallback to rule polisher
    }
  }

  const baseClean = stripForbiddenWords(draft, persona.forbiddenWords).replace(/[。！!]+$/, '');
  const variants = buildRuleAnnouncementVariants(baseClean, req.usage, persona);
  return { variants, source: 'rule' };
}

function buildRuleAnnouncementVariants(
  baseClean: string,
  usage: AnnouncementPolishRequest['usage'],
  persona: PersonaConfig,
): AnnouncementPolishVariant[] {
  if (usage === '直播标题') {
    const shortTopic = baseClean.slice(0, 14);
    const items = [
      {
        title: '直击痛点版',
        text: `${shortTopic}｜实操演示+实时答疑`,
        highlight: '突出“实操 + 答疑”，降低新观众决策成本',
      },
      {
        title: '温和真诚版',
        text: `今晚聊${shortTopic}，有问题公屏问`,
        highlight: '口语化更像朋友开播，适合 Mac/知识类直播间',
      },
      {
        title: '聚焦人群版',
        text: `${shortTopic}：给 ${persona.targetAudience.split('、')[0] || '你'} 的避坑指南`,
        highlight: '明确目标受众，提升垂直停留率',
      },
    ];
    return items.map((i) => ({ ...i, charCount: i.text.length }));
  }

  if (usage === '粉丝群开播通知') {
    const items = [
      {
        title: '简洁通知版',
        text: `开播啦！今晚主题：${baseClean}。有问题直接进直播间公屏敲，耳机开着实时回。`,
        highlight: '短平快，群消息第一屏就能看全重点',
      },
      {
        title: '价值预告版',
        text: `【开播提醒】${persona.streamerName}上线了，今晚重点聊「${baseClean}」，顺带现场答疑，欢迎来坐坐。`,
        highlight: '用标签提高辨识度，同时保持克制不打扰',
      },
      {
        title: '互动征集版',
        text: `刚开播，今天聊「${baseClean}」。你们现在最想先听哪个细节？直接进播间发弹幕，我按顺序聊。`,
        highlight: '提前制造提问理由，提高开播前 10 分钟互动率',
      },
    ];
    return items.map((i) => ({ ...i, charCount: i.text.length }));
  }

  const items = [
    {
      title: '清晰易读版',
      text: `本场主题：${baseClean}。弹幕提问会通过语音实时提醒，欢迎随时互动。`,
      highlight: '缩短句式，手机端竖屏置顶一眼看清',
    },
    {
      title: '干货承诺版',
      text: `欢迎来到 ${persona.streamerName} 的直播间｜${baseClean}｜不卖关子，直接聊能落地的做法。`,
      highlight: '用竖线分隔信息层级，强化“实操不水”印象',
    },
    {
      title: '新人友好版',
      text: `刚进来的朋友先听两分钟：${baseClean}。遇到卡点直接打在公屏，看到就回。`,
      highlight: '给刚进房的新观众明确行动指引',
    },
  ];
  return items.map((i) => ({ ...i, charCount: i.text.length }));
}
