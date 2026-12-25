(() => {
  'use strict';

  const DEFAULT_TEMPLATES = {
    enter: '欢迎 {user} 来到直播间',
    enterBatch: '欢迎 {users} 等 {count} 位朋友来到直播间',
    chat: '{user} 说：{content}',
    gift: '感谢 {user} 送出的 {giftCount} 个 {giftName}',
    follow: '感谢 {user} {content}',
    like: '{user} 点了赞',
  };

  const DEFAULT_CONFIG = {
    enabled: true,
    muted: false,
    keepAlive: true,
    autoMuteVideo: true,
    playChime: true,
    ttsEngine: 'browser', // 'browser' | 'ai'
    voiceName: '',
    rate: 1.08,
    volume: 0.9,
    readEnter: true,
    readChat: true,
    readGift: true,
    readFollow: true,
    readLike: false,
    enterCooldownSec: 60,
    enterBatchWindowMs: 800,
    templates: { ...DEFAULT_TEMPLATES },
    blockedUsers: '',
    blockedKeywords: '',
    customSelector: '',
    aiPreset: 'siliconflow', // 'siliconflow' | 'azure' | 'openai'
    aiApiKey: '',
    aiBaseUrl: 'https://api.siliconflow.cn/v1/audio/speech',
    aiModel: 'FunAudioLLM/CosyVoice2-0.5B',
    aiVoice: 'FunAudioLLM/CosyVoice2-0.5B:claire',
    azureRegion: 'eastasia',
    azureVoice: 'zh-CN-XiaoxiaoNeural',
    syncLocalServer: false,
    serverUrl: 'http://127.0.0.1:18765',
  };

  const AI_TTS_PRESETS = {
    siliconflow: {
      id: 'siliconflow',
      label: '硅基流动 CosyVoice2（推荐 · 国内直连）',
      baseUrl: 'https://api.siliconflow.cn/v1/audio/speech',
      model: 'FunAudioLLM/CosyVoice2-0.5B',
      defaultVoice: 'FunAudioLLM/CosyVoice2-0.5B:claire',
      voices: [
        { id: 'FunAudioLLM/CosyVoice2-0.5B:claire', label: 'claire · 温柔女声' },
        { id: 'FunAudioLLM/CosyVoice2-0.5B:diana', label: 'diana · 活泼女声' },
        { id: 'FunAudioLLM/CosyVoice2-0.5B:anna', label: 'anna · 知性女声' },
        { id: 'FunAudioLLM/CosyVoice2-0.5B:bella', label: 'bella · 甜美女声' },
        { id: 'FunAudioLLM/CosyVoice2-0.5B:alex', label: 'alex · 沉稳男声' },
        { id: 'FunAudioLLM/CosyVoice2-0.5B:benjamin', label: 'benjamin · 温和男声' },
      ],
    },
    azure: {
      id: 'azure',
      label: '微软 Azure 官方语音（每月 50 万字免费）',
      baseUrl: 'https://eastasia.tts.speech.microsoft.com/cognitiveservices/v1',
      model: '',
      defaultVoice: 'zh-CN-XiaoxiaoNeural',
      voices: [
        { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温暖自然女声' },
        { id: 'zh-CN-YunxiNeural', label: '云希 · 阳光清朗男声' },
        { id: 'zh-CN-XiaoyiNeural', label: '晓伊 · 灵动活泼女声' },
        { id: 'zh-CN-YunjianNeural', label: '云健 · 激情解说男声' },
        { id: 'zh-CN-liaoning-XiaobeiNeural', label: '东北晓北 · 幽默方言' },
        { id: 'zh-CN-shaanxi-XiaoniNeural', label: '陕西晓妮 · 特色方言' },
      ],
    },
    openai: {
      id: 'openai',
      label: 'OpenAI / 自定义 /v1/audio/speech 兼容接口',
      baseUrl: 'https://api.openai.com/v1/audio/speech',
      model: 'tts-1',
      defaultVoice: 'nova',
      voices: [
        { id: 'nova', label: 'nova · 温暖自然女声' },
        { id: 'alloy', label: 'alloy · 均衡中性' },
        { id: 'shimmer', label: 'shimmer · 柔和明亮' },
        { id: 'echo', label: 'echo · 清爽男声' },
        { id: 'onyx', label: 'onyx · 磁性低沉男声' },
      ],
    },
  };

  const EVENT_PRIORITY = {
    preview: 100,
    gift: 80,
    chat: 60,
    follow: 40,
    enter: 20,
    like: 10,
  };

  const SYSTEM_BANNER_REGEX =
    /^(?:欢迎来到直播间|抖音严禁|请文明发言|绿色直播|平台倡导|系统提示|说点什么|点击发送)/;

  const PURE_TIME_OR_NUMBER_REGEX =
    /^(?:\d{1,2}:\d{2}(?::\d{2})?|\d+(?:\.\d+)?[万亿kKwW]?)$/;

  const URL_LIKE_REGEX = /^https?:\/\/\S+$/i;

  const CHINESE_VOICE_REGEX =
    /中文|普通话|粤语|国语|Chinese|Mandarin|Cantonese|Xiaoxiao|Yunxi|Xiaoyi|Yunjian|Xiaobei|Xiaoni|Tingting|Meijia|Sinji|Huihui|Yaoyao|Kangkang|Lili/i;

  const ROBOT_VOICE_REGEX =
    /\b(?:Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley|Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox)\b/i;

  const ENHANCED_VOICE_REGEX = /premium|enhanced|优化|增强|高级|siri/i;

  const STANDARD_ZH_VOICE_REGEX =
    /google|tingting|婷婷|meijia|美佳|sinji|善怡|lili|丽丽|huihui|yaoyao|kangkang/i;

  function mergeConfig(stored) {
    const src = stored && typeof stored === 'object' ? stored : {};
    const mergedTemplates = {
      ...DEFAULT_TEMPLATES,
      ...(src.templates && typeof src.templates === 'object' ? src.templates : {}),
    };
    const rateNum = Number(src.rate);
    const volNum = Number(src.volume);
    const cooldownNum = Number(src.enterCooldownSec);
    const batchNum = Number(src.enterBatchWindowMs);

    return {
      ...DEFAULT_CONFIG,
      ...src,
      templates: mergedTemplates,
      rate: Number.isFinite(rateNum) ? clamp(rateNum, 0.7, 1.8) : DEFAULT_CONFIG.rate,
      volume: Number.isFinite(volNum) ? clamp(volNum, 0, 1) : DEFAULT_CONFIG.volume,
      enterCooldownSec: Number.isFinite(cooldownNum)
        ? clamp(Math.round(cooldownNum), 0, 600)
        : DEFAULT_CONFIG.enterCooldownSec,
      enterBatchWindowMs: Number.isFinite(batchNum)
        ? clamp(Math.round(batchNum), 0, 5000)
        : DEFAULT_CONFIG.enterBatchWindowMs,
    };
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function cleanupText(raw) {
    return String(raw || '')
      .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanupUser(raw) {
    const cleaned = cleanupText(raw)
      .replace(/^LV\.?\s*\d+\s*/i, '')
      .replace(/^\d+\s*级\s*/, '')
      .replace(/^[•·|｜]+/, '')
      .replace(/[：:]+$/, '')
      .trim()
      .slice(0, 32);
    return cleaned || '观众';
  }

  function sanitizeForSpeech(raw) {
    let text = cleanupText(raw);
    if (!text) return '';
    // Replace URLs with "链接"
    text = text.replace(/https?:\/\/\S+/gi, '链接');
    // Remove bracket emoji tags like [赞] [玫瑰] [捂脸]
    text = text.replace(/\[[^\]\r\n]{1,8}\]/g, '');
    // Compress 4+ repeated characters (e.g. 哈哈哈哈哈哈 -> 哈哈哈, 6666666 -> 666)
    text = text.replace(/(.)\1{3,}/g, '$1$1$1');
    text = cleanupText(text);
    if (text.length > 90) {
      text = `${text.slice(0, 90)}`;
    }
    return text;
  }

  function parseLiveLine(rawText, roomTitle) {
    const text = cleanupText(rawText);
    if (!text || text.length < 2 || text.length > 260) return null;
    if (PURE_TIME_OR_NUMBER_REGEX.test(text)) return null;
    if (URL_LIKE_REGEX.test(text)) return null;
    if (SYSTEM_BANNER_REGEX.test(text)) return null;

    const title = cleanupText(roomTitle).slice(0, 120);

    // 1. Gift message
    const giftMatch = text.match(
      /^([^：:]{1,48}?)\s*(?:送出了|送出|投喂了|赠送了)\s*(.+?)(?:\s*[x×*]\s*(\d+))?$/,
    );
    if (giftMatch) {
      const giftName = cleanupText(giftMatch[2]);
      if (giftName) {
        return {
          type: 'gift',
          user: cleanupUser(giftMatch[1]),
          giftName,
          giftCount: giftMatch[3] ? Math.max(1, Number(giftMatch[3])) : 1,
          content: `送出了 ${giftName}`,
          roomTitle: title,
        };
      }
    }

    // 2. Follow / Fan club / Share message
    const followMatch = text.match(
      /^([^：:]{1,48}?)\s*(?:关注了主播|关注了你|刚关注了主播|成为你的粉丝)$/,
    );
    if (followMatch) {
      return {
        type: 'follow',
        user: cleanupUser(followMatch[1]),
        content: '关注了主播',
        roomTitle: title,
      };
    }

    const fanClubMatch = text.match(/^([^：:]{1,48}?)\s*(?:加入了粉丝团|点亮了粉丝灯牌)$/);
    if (fanClubMatch) {
      return {
        type: 'follow',
        user: cleanupUser(fanClubMatch[1]),
        content: '加入了粉丝团',
        roomTitle: title,
      };
    }

    const shareMatch = text.match(/^([^：:]{1,48}?)\s*(?:分享了直播间)$/);
    if (shareMatch) {
      return {
        type: 'follow',
        user: cleanupUser(shareMatch[1]),
        content: '分享了直播间',
        roomTitle: title,
      };
    }

    // 3. Enter-room message (including "欢迎 XX 进入直播间" and "LV12 XX 通过推荐来了")
    const welcomeEnterMatch = text.match(
      /^欢迎\s+([^：:]{1,48}?)\s*(?:进入直播间|进入了直播间|来到直播间|来了)$/,
    );
    if (welcomeEnterMatch) {
      return {
        type: 'enter',
        user: cleanupUser(welcomeEnterMatch[1]),
        content: '进入了直播间',
        roomTitle: title,
      };
    }

    const enterMatch = text.match(
      /^([^：:]{1,48}?)\s*(?:来了|进入直播间|进入了直播间|加入了直播间|来到了直播间|走进了直播间|通过.{1,10}?来了)$/,
    );
    if (enterMatch) {
      return {
        type: 'enter',
        user: cleanupUser(enterMatch[1]),
        content: '进入了直播间',
        roomTitle: title,
      };
    }

    // 4. Like message
    const likeMatch = text.match(
      /^([^：:]{1,48}?)\s*(?:为主播点了赞|点赞了|点了个赞|点赞\s*\d*\s*次)$/,
    );
    if (likeMatch) {
      return {
        type: 'like',
        user: cleanupUser(likeMatch[1]),
        content: '为主播点了赞',
        roomTitle: title,
      };
    }

    // 5. Normal chat message (split on first Chinese or English colon)
    const chatMatch = text.match(/^([^：:]{1,48}?)[：:]\s*(.+)$/);
    if (chatMatch) {
      const rawUser = cleanupText(chatMatch[1]);
      const content = cleanupText(chatMatch[2]);
      if (
        rawUser &&
        content &&
        !/^https?$/i.test(rawUser) &&
        !/^\d{1,2}$/.test(rawUser) &&
        !SYSTEM_BANNER_REGEX.test(rawUser)
      ) {
        return {
          type: 'chat',
          user: cleanupUser(rawUser),
          content,
          roomTitle: title,
        };
      }
    }

    return null;
  }

  function splitFilterList(raw) {
    if (!raw) return [];
    const list = Array.isArray(raw) ? raw : String(raw).split(/[,，;\n\r]+/);
    return list.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
  }

  function isBlockedEvent(evt, config) {
    if (!evt) return true;
    const cfg = config || DEFAULT_CONFIG;
    const blockedUsers = splitFilterList(cfg.blockedUsers);
    const blockedKeywords = splitFilterList(cfg.blockedKeywords);

    const userLower = cleanupText(evt.user).toLowerCase();
    if (blockedUsers.length && userLower) {
      if (blockedUsers.some((u) => userLower.includes(u))) return true;
    }

    const haystack = [evt.content, evt.giftName, evt.user]
      .map((part) => cleanupText(part).toLowerCase())
      .join(' ');
    if (blockedKeywords.length && haystack) {
      if (blockedKeywords.some((kw) => haystack.includes(kw))) return true;
    }

    return false;
  }

  function shouldReadEvent(evt, config) {
    if (!evt) return false;
    const cfg = config || DEFAULT_CONFIG;
    if (evt.type === 'enter') return Boolean(cfg.readEnter);
    if (evt.type === 'chat') return Boolean(cfg.readChat);
    if (evt.type === 'gift') return Boolean(cfg.readGift);
    if (evt.type === 'follow') return Boolean(cfg.readFollow);
    if (evt.type === 'like') return Boolean(cfg.readLike);
    if (evt.type === 'preview') return true;
    return false;
  }

  function applyTemplate(template, vars) {
    return String(template || '').replace(/\{(\w+)\}/g, (_m, key) =>
      vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : '',
    );
  }

  function formatSpeechText(evt, config) {
    if (!evt) return null;
    const cfg = mergeConfig(config);
    if (evt.type !== 'preview' && isBlockedEvent(evt, cfg)) return null;

    const user = cleanupText(evt.user) || '观众';
    const content = cleanupText(evt.content);
    const giftName = cleanupText(evt.giftName) || '礼物';
    const giftCount = Math.max(1, Number(evt.giftCount) || 1);

    let raw = '';
    if (evt.type === 'preview') {
      raw = content || '语音播报测试正常';
    } else if (evt.type === 'enter') {
      raw = applyTemplate(cfg.templates.enter || DEFAULT_TEMPLATES.enter, { user });
    } else if (evt.type === 'chat') {
      const safeContent = sanitizeForSpeech(content);
      if (!safeContent) return null;
      raw = applyTemplate(cfg.templates.chat || DEFAULT_TEMPLATES.chat, {
        user,
        content: safeContent,
      });
    } else if (evt.type === 'gift') {
      let tpl = cfg.templates.gift || DEFAULT_TEMPLATES.gift;
      if (giftCount <= 1) {
        tpl = tpl.replace(/\{giftCount\}\s*个\s*/g, '');
      }
      raw = applyTemplate(tpl, { user, giftName, giftCount });
    } else if (evt.type === 'follow') {
      raw = applyTemplate(cfg.templates.follow || DEFAULT_TEMPLATES.follow, {
        user,
        content: content || '关注了主播',
      });
    } else if (evt.type === 'like') {
      raw = applyTemplate(cfg.templates.like || DEFAULT_TEMPLATES.like, { user });
    } else {
      return null;
    }

    const finalText = sanitizeForSpeech(raw);
    return finalText || null;
  }

  function formatBatchEnterText(users, config) {
    const cfg = mergeConfig(config);
    const cleanUsers = (Array.isArray(users) ? users : [])
      .map((u) => cleanupText(u))
      .filter(Boolean);
    if (!cleanUsers.length) return null;
    if (cleanUsers.length === 1) {
      return formatSpeechText(
        { type: 'enter', user: cleanUsers[0], content: '进入了直播间' },
        cfg,
      );
    }
    const previewUsers = cleanUsers.slice(0, 2).join('、');
    const raw = applyTemplate(cfg.templates.enterBatch || DEFAULT_TEMPLATES.enterBatch, {
      users: previewUsers,
      count: cleanUsers.length,
    });
    const finalText = sanitizeForSpeech(raw);
    return finalText || null;
  }

  function createDeduplicator(ttlMs = 4000) {
    const cache = new Map();

    function makeKey(item) {
      if (typeof item === 'string') return cleanupText(item);
      if (item && typeof item === 'object') {
        const parts = [item.type || '', cleanupText(item.user), cleanupText(item.content)];
        if (item.giftCount && item.giftCount > 1) parts.push(String(item.giftCount));
        return parts.join('|');
      }
      return '';
    }

    function prune(now) {
      if (cache.size <= 400) return;
      for (const [k, ts] of cache.entries()) {
        if (now - ts > ttlMs * 2) cache.delete(k);
      }
    }

    return {
      isDuplicate(item, now = Date.now()) {
        const key = makeKey(item);
        if (!key) return true;
        const last = cache.get(key);
        if (last !== undefined && now - last < ttlMs) return true;
        cache.set(key, now);
        prune(now);
        return false;
      },
      clear() {
        cache.clear();
      },
    };
  }

  function createPriorityQueue(maxSize = 14) {
    const items = [];
    let seq = 0;

    function priorityOf(item) {
      if (!item) return 0;
      if (typeof item.priority === 'number') return item.priority;
      return EVENT_PRIORITY[item.type] ?? 10;
    }

    return {
      enqueue(item) {
        const entry = { ...item, priority: priorityOf(item), _seq: seq++ };
        if (items.length >= maxSize) {
          let victimIdx = -1;
          let lowestPrio = Infinity;
          let oldestSeq = Infinity;
          for (let i = 0; i < items.length; i += 1) {
            const cur = items[i];
            if (
              cur.priority < lowestPrio ||
              (cur.priority === lowestPrio && cur._seq < oldestSeq)
            ) {
              lowestPrio = cur.priority;
              oldestSeq = cur._seq;
              victimIdx = i;
            }
          }
          if (victimIdx >= 0 && lowestPrio <= entry.priority) {
            items.splice(victimIdx, 1);
          } else {
            return false;
          }
        }
        items.push(entry);
        return true;
      },
      dequeue() {
        if (!items.length) return null;
        let bestIdx = 0;
        for (let i = 1; i < items.length; i += 1) {
          const cur = items[i];
          const best = items[bestIdx];
          if (
            cur.priority > best.priority ||
            (cur.priority === best.priority && cur._seq < best._seq)
          ) {
            bestIdx = i;
          }
        }
        const [chosen] = items.splice(bestIdx, 1);
        return chosen;
      },
      peek() {
        if (!items.length) return null;
        let best = items[0];
        for (let i = 1; i < items.length; i += 1) {
          const cur = items[i];
          if (
            cur.priority > best.priority ||
            (cur.priority === best.priority && cur._seq < best._seq)
          ) {
            best = cur;
          }
        }
        return best;
      },
      clear() {
        items.length = 0;
      },
      size() {
        return items.length;
      },
      toArray() {
        return items.slice();
      },
    };
  }

  function rankBrowserVoices(voices) {
    const rawList = Array.isArray(voices) ? voices : [];
    const entries = [];
    let hasNaturalVoice = false;
    let hasEnhancedVoice = false;

    for (let i = 0; i < rawList.length; i += 1) {
      const voice = rawList[i];
      if (!voice || !voice.name) continue;
      const name = String(voice.name);
      const lang = String(voice.lang || '');
      const isChinese = /^zh\b|^cmn\b|^yue\b/i.test(lang) || CHINESE_VOICE_REGEX.test(name);
      const isRobot = ROBOT_VOICE_REGEX.test(name);
      const isNatural = /microsoft/i.test(name) && /online\s*\(natural\)|\bnatural\b/i.test(name);
      const isEnhanced = !isNatural && !isRobot && ENHANCED_VOICE_REGEX.test(name);

      let score = 50;
      let tier = 'other';
      let badge = '';

      if (isNatural && isChinese) {
        score = 400;
        tier = 'natural';
        badge = '⭐ 真人自然音';
        hasNaturalVoice = true;
      } else if (isNatural) {
        score = 120;
        tier = 'natural-other';
        badge = '自然音';
      } else if (isEnhanced && isChinese) {
        score = 300;
        tier = 'enhanced';
        badge = '✨ 系统高清';
        hasEnhancedVoice = true;
      } else if (isRobot) {
        score = isChinese ? 10 : 5;
        tier = 'robot';
        badge = '机械/特效';
      } else if (isChinese) {
        score = STANDARD_ZH_VOICE_REGEX.test(name) ? 200 : 180;
        tier = 'standard';
        badge = '标准';
      }

      if (isChinese) {
        if (/zh[-_]CN|cmn[-_]Hans/i.test(lang) || /中国大陆|普通话/.test(name)) {
          score += 15;
        } else if (/zh[-_](?:TW|HK)|yue/i.test(lang)) {
          score += 5;
        }
      }

      const shortName = name
        .replace(/^Microsoft\s+/i, '')
        .replace(/\s*-\s*Chinese\s*\([^)]+\)/i, '')
        .replace(/\s*Online\s*\(Natural\)/i, '')
        .trim();

      const label = badge ? `${shortName || name}（${badge}）` : `${shortName || name} [${lang}]`;

      entries.push({
        voice,
        name,
        lang,
        score,
        tier,
        badge,
        isChinese,
        isRobot,
        label,
      });
    }

    entries.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.name.localeCompare(b.name, 'zh-CN');
    });

    return {
      voices: entries,
      hasNaturalVoice,
      hasEnhancedVoice,
    };
  }

  function pickBestVoice(voices, preferredName) {
    const rawList = Array.isArray(voices) ? voices : [];
    if (!rawList.length) return null;

    if (preferredName) {
      const exact = rawList.find((v) => v && v.name === preferredName);
      if (exact) return exact;
    }

    const { voices: ranked } = rankBrowserVoices(rawList);
    const bestNonRobotZh = ranked.find((entry) => entry.isChinese && !entry.isRobot);
    if (bestNonRobotZh) return bestNonRobotZh.voice;

    const bestNonRobot = ranked.find((entry) => !entry.isRobot);
    if (bestNonRobot) return bestNonRobot.voice;

    return ranked[0]?.voice || null;
  }

  function escapeXml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  globalThis.DouyinCompanionCore = {
    DEFAULT_TEMPLATES,
    DEFAULT_CONFIG,
    AI_TTS_PRESETS,
    EVENT_PRIORITY,
    mergeConfig,
    clamp,
    cleanupText,
    cleanupUser,
    sanitizeForSpeech,
    parseLiveLine,
    isBlockedEvent,
    shouldReadEvent,
    formatSpeechText,
    formatBatchEnterText,
    createDeduplicator,
    createPriorityQueue,
    rankBrowserVoices,
    pickBestVoice,
    escapeXml,
  };
})();
