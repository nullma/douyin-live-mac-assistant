import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

interface ExtensionCore {
  DEFAULT_CONFIG: Record<string, unknown>;
  mergeConfig: (stored?: unknown) => Record<string, unknown>;
  sanitizeForSpeech: (raw: string) => string;
  parseLiveLine: (
    rawText: string,
    roomTitle?: string,
  ) => {
    type: 'enter' | 'chat' | 'gift' | 'follow' | 'like';
    user: string;
    content: string;
    giftName?: string;
    giftCount?: number;
    roomTitle: string;
  } | null;
  formatSpeechText: (
    evt: {
      type: string;
      user: string;
      content: string;
      giftName?: string;
      giftCount?: number;
    },
    config?: Record<string, unknown>,
  ) => string | null;
  formatBatchEnterText: (users: string[], config?: Record<string, unknown>) => string | null;
  createDeduplicator: (ttlMs?: number) => {
    isDuplicate: (item: unknown, now?: number) => boolean;
    clear: () => void;
  };
  createPriorityQueue: (maxSize?: number) => {
    enqueue: (item: { type: string; text: string; priority?: number }) => boolean;
    dequeue: () => { type: string; text: string; priority: number } | null;
    size: () => number;
  };
  rankBrowserVoices: (voices: Array<{ name: string; lang: string }>) => {
    voices: Array<{
      name: string;
      tier: string;
      score: number;
      isChinese: boolean;
      isRobot: boolean;
      label: string;
    }>;
    hasNaturalVoice: boolean;
    hasEnhancedVoice: boolean;
  };
  pickBestVoice: (
    voices: Array<{ name: string; lang: string }>,
    preferredName?: string,
  ) => { name: string; lang: string } | null;
}

function loadCore(): ExtensionCore {
  const corePath = path.resolve(process.cwd(), 'extension/core.js');
  const code = fs.readFileSync(corePath, 'utf8');
  const context: Record<string, unknown> = {};
  context.globalThis = context;
  vm.runInNewContext(code, context, { filename: corePath });
  return context.DouyinCompanionCore as ExtensionCore;
}

const core = loadCore();

describe('extension/core.js — parseLiveLine', () => {
  it('parses diverse enter-room formats and strips level prefixes', () => {
    const a = core.parseLiveLine('小明 来了', '测试直播间');
    assert.equal(a?.type, 'enter');
    assert.equal(a?.user, '小明');

    const b = core.parseLiveLine('欢迎 小红 进入直播间', '测试直播间');
    assert.equal(b?.type, 'enter');
    assert.equal(b?.user, '小红');

    const c = core.parseLiveLine('LV12 张三 通过推荐来了', '测试直播间');
    assert.equal(c?.type, 'enter');
    assert.equal(c?.user, '张三');
  });

  it('parses chat messages with Chinese/English colons and multiline fan badges', () => {
    const cn = core.parseLiveLine('主播粉丝团\nLV8 李四：今天讲什么呀', '晚间场');
    assert.equal(cn?.type, 'chat');
    assert.equal(cn?.content, '今天讲什么呀');
    assert.ok(cn?.user.includes('李四'));

    const en = core.parseLiveLine('Alice: hello world');
    assert.equal(en?.type, 'chat');
    assert.equal(en?.user, 'Alice');
    assert.equal(en?.content, 'hello world');
  });

  it('keeps chat lines containing keywords like 关注了主播 as chat', () => {
    const msg = core.parseLiveLine('张三：我刚才关注了主播');
    assert.equal(msg?.type, 'chat');
    assert.equal(msg?.user, '张三');
    assert.equal(msg?.content, '我刚才关注了主播');
  });

  it('parses gift messages with single and multiple counts', () => {
    const single = core.parseLiveLine('小红 送出了 小心心');
    assert.equal(single?.type, 'gift');
    assert.equal(single?.user, '小红');
    assert.equal(single?.giftName, '小心心');
    assert.equal(single?.giftCount, 1);

    const multi = core.parseLiveLine('LV5 大明 投喂了 玫瑰花 × 5');
    assert.equal(multi?.type, 'gift');
    assert.equal(multi?.user, '大明');
    assert.equal(multi?.giftName, '玫瑰花');
    assert.equal(multi?.giftCount, 5);
  });

  it('parses follow, fan club, share, and like events', () => {
    const f1 = core.parseLiveLine('小王 关注了主播');
    assert.equal(f1?.type, 'follow');
    assert.equal(f1?.content, '关注了主播');

    const f2 = core.parseLiveLine('小李 加入了粉丝团');
    assert.equal(f2?.type, 'follow');
    assert.equal(f2?.content, '加入了粉丝团');

    const f3 = core.parseLiveLine('小赵 分享了直播间');
    assert.equal(f3?.type, 'follow');
    assert.equal(f3?.content, '分享了直播间');

    const l1 = core.parseLiveLine('阿强 为主播点了赞');
    assert.equal(l1?.type, 'like');
    assert.equal(l1?.user, '阿强');
  });

  it('filters system banners, pure timestamps, numbers, and bare URLs', () => {
    assert.equal(core.parseLiveLine('欢迎来到直播间，禁止低俗内容'), null);
    assert.equal(core.parseLiveLine('抖音严禁未成年人打赏'), null);
    assert.equal(core.parseLiveLine('请文明发言'), null);
    assert.equal(core.parseLiveLine('12:34'), null);
    assert.equal(core.parseLiveLine('12:34:56'), null);
    assert.equal(core.parseLiveLine('12345'), null);
    assert.equal(core.parseLiveLine('https://live.douyin.com/123456'), null);
    assert.equal(core.parseLiveLine('a'), null);
  });
});

describe('extension/core.js — sanitize, templates, filtering & dedup', () => {
  it('sanitizes emoji brackets, repeated characters, and URLs for speech', () => {
    assert.equal(core.sanitizeForSpeech('[赞][玫瑰] 太强了哈哈哈哈哈哈'), '太强了哈哈哈');
    assert.equal(core.sanitizeForSpeech('6666666'), '666');
    assert.equal(core.sanitizeForSpeech('看这个 https://example.com/abc 哦'), '看这个 链接 哦');
  });

  it('applies blocked users and keywords filters', () => {
    const cfg = core.mergeConfig({
      blockedUsers: '广告号, 机器人',
      blockedKeywords: '加微，刷单',
    });

    assert.equal(
      core.formatSpeechText({ type: 'chat', user: '广告号123', content: '你好' }, cfg),
      null,
    );
    assert.equal(
      core.formatSpeechText({ type: 'chat', user: '普通观众', content: '可以加微吗' }, cfg),
      null,
    );
    assert.equal(
      core.formatSpeechText({ type: 'gift', user: '好朋友', content: '送出了 玫瑰', giftName: '玫瑰', giftCount: 1 }, cfg),
      '感谢 好朋友 送出的 玫瑰',
    );
    assert.equal(
      core.formatSpeechText({ type: 'gift', user: '好朋友', content: '送出了 玫瑰', giftName: '玫瑰', giftCount: 3 }, cfg),
      '感谢 好朋友 送出的 3 个 玫瑰',
    );
  });

  it('formats single and batched enter announcements', () => {
    assert.equal(core.formatBatchEnterText(['小明']), '欢迎 小明 来到直播间');
    assert.equal(
      core.formatBatchEnterText(['小明', '小红', '小刚']),
      '欢迎 小明、小红 等 3 位朋友来到直播间',
    );
  });

  it('deduplicates identical events inside TTL and allows them after expiry', () => {
    const dedup = core.createDeduplicator(1000);
    const evt = { type: 'chat', user: '小明', content: '晚上好' };
    assert.equal(dedup.isDuplicate(evt, 100), false);
    assert.equal(dedup.isDuplicate(evt, 500), true);
    assert.equal(dedup.isDuplicate(evt, 1200), false);
  });
});

describe('extension/core.js — priority queue & voice ranking', () => {
  it('evicts oldest lowest-priority items when full so gifts survive', () => {
    const q = core.createPriorityQueue(3);
    assert.equal(q.enqueue({ type: 'enter', text: '进房1' }), true);
    assert.equal(q.enqueue({ type: 'enter', text: '进房2' }), true);
    assert.equal(q.enqueue({ type: 'chat', text: '弹幕1' }), true);
    // Queue is full; gift should evict oldest enter ('进房1')
    assert.equal(q.enqueue({ type: 'gift', text: '礼物1' }), true);
    assert.equal(q.size(), 3);

    assert.equal(q.dequeue()?.text, '礼物1');
    assert.equal(q.dequeue()?.text, '弹幕1');
    assert.equal(q.dequeue()?.text, '进房2');
  });

  it('ranks Edge Natural > macOS Enhanced > Google standard > Apple robot voices', () => {
    const voices = [
      { name: 'Eddy (中文（中国大陆）)', lang: 'zh-CN' },
      { name: 'Grandma (中文（中国大陆）)', lang: 'zh-CN' },
      { name: 'Google 普通话（中国大陆）', lang: 'zh-CN' },
      { name: '婷婷 (优化)', lang: 'zh-CN' },
      { name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)', lang: 'zh-CN' },
      { name: 'Samantha', lang: 'en-US' },
    ];

    const ranked = core.rankBrowserVoices(voices);
    assert.equal(ranked.hasNaturalVoice, true);
    assert.equal(ranked.hasEnhancedVoice, true);
    assert.equal(
      ranked.voices[0].name,
      'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
    );
    assert.equal(ranked.voices[1].name, '婷婷 (优化)');
    assert.equal(ranked.voices[2].name, 'Google 普通话（中国大陆）');

    const eddy = ranked.voices.find((v) => v.name.startsWith('Eddy'));
    assert.equal(eddy?.isRobot, true);
    assert.equal(eddy?.tier, 'robot');

    // Auto-pick skips Eddy/Grandma and chooses highest-scoring voice
    assert.equal(
      core.pickBestVoice(voices)?.name,
      'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
    );
    assert.equal(
      core.pickBestVoice([
        { name: 'Eddy (中文（中国大陆）)', lang: 'zh-CN' },
        { name: 'Google 普通话（中国大陆）', lang: 'zh-CN' },
      ])?.name,
      'Google 普通话（中国大陆）',
    );
    assert.equal(core.pickBestVoice(voices, '婷婷 (优化)')?.name, '婷婷 (优化)');
  });
});
