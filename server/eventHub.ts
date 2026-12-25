import crypto from 'node:crypto';
import type {
  BridgeStats,
  BridgeStatus,
  LiveEvent,
  LiveEventSource,
  LiveEventType,
  ReplySuggestion,
} from '../shared/types.js';

const MAX_EVENTS = 200;
const DEDUP_WINDOW_MS = 3000;
export const EXTENSION_TTL_MS = 90000;

export interface RawEventInput {
  type?: string;
  user?: string;
  content?: string;
  giftName?: string;
  giftCount?: number;
  timestamp?: number;
  source?: LiveEventSource;
  roomTitle?: string;
}

const VALID_TYPES = new Set<LiveEventType>(['enter', 'chat', 'gift', 'follow', 'like', 'system']);

export class EventHub {
  private readonly events: LiveEvent[] = [];
  private readonly recentFingerprints = new Map<string, number>();
  private extensionLastSeen: number | null = null;
  private roomTitle = '';
  private roomUrl = '';
  private readonly stats: BridgeStats = {
    enter: 0,
    chat: 0,
    gift: 0,
    follow: 0,
    spoken: 0,
  };

  recordHeartbeat(info: { roomTitle?: string; roomUrl?: string }): void {
    this.extensionLastSeen = Date.now();
    if (typeof info.roomTitle === 'string' && info.roomTitle.trim()) {
      this.roomTitle = info.roomTitle.trim().slice(0, 120);
    }
    if (typeof info.roomUrl === 'string' && info.roomUrl.trim()) {
      this.roomUrl = info.roomUrl.trim().slice(0, 300);
    }
  }

  ingest(raw: RawEventInput, fallbackSource: LiveEventSource = 'webhook'): LiveEvent | null {
    const type = normalizeEventType(raw.type);
    const user = (raw.user || '').trim().slice(0, 48) || '匿名观众';
    const content = (raw.content || '').trim().slice(0, 240);
    const giftName = raw.giftName ? String(raw.giftName).trim().slice(0, 64) : undefined;
    const giftCount =
      Number.isFinite(Number(raw.giftCount)) && Number(raw.giftCount) > 0
        ? Math.min(9999, Math.round(Number(raw.giftCount)))
        : undefined;

    if (type === 'chat' && !content) return null;

    const now = Date.now();
    const fp = `${type}|${user}|${content}|${giftName || ''}|${giftCount || ''}`;
    const lastFp = this.recentFingerprints.get(fp);
    if (fallbackSource !== 'simulator' && lastFp && now - lastFp < DEDUP_WINDOW_MS) {
      return null;
    }
    this.recentFingerprints.set(fp, now);
    this.pruneFingerprints(now);

    const event: LiveEvent = {
      id: `evt-${crypto.randomUUID().slice(0, 8)}`,
      type,
      user,
      content: content || defaultContentFor(type, giftName, giftCount),
      ...(giftName ? { giftName } : {}),
      ...(giftCount ? { giftCount } : {}),
      timestamp:
        Number.isFinite(Number(raw.timestamp)) && Number(raw.timestamp) > 0
          ? Number(raw.timestamp)
          : now,
      source: raw.source || fallbackSource,
      ...(raw.roomTitle ? { roomTitle: raw.roomTitle.slice(0, 120) } : {}),
    };

    if (event.source === 'extension') {
      this.extensionLastSeen = now;
      if (event.roomTitle) this.roomTitle = event.roomTitle;
    }

    if (type === 'enter') this.stats.enter += 1;
    if (type === 'chat') this.stats.chat += 1;
    if (type === 'gift') this.stats.gift += 1;
    if (type === 'follow') this.stats.follow += 1;

    this.events.push(event);
    if (this.events.length > MAX_EVENTS) {
      this.events.splice(0, this.events.length - MAX_EVENTS);
    }

    return event;
  }

  attachSuggestions(
    eventId: string,
    suggestions: ReplySuggestion[],
    matchedFaqId?: string,
  ): LiveEvent | null {
    const target = this.events.find((e) => e.id === eventId);
    if (!target) return null;
    target.aiSuggestions = suggestions;
    if (matchedFaqId) target.matchedFaqId = matchedFaqId;
    return target;
  }

  getEvents(limit = 100): LiveEvent[] {
    return this.events.slice(-Math.max(1, Math.min(MAX_EVENTS, limit)));
  }

  buildStatus(extra: {
    macSayAvailable: boolean;
    wsClients: number;
    ttsQueueLength: number;
    activeSpeak: BridgeStatus['activeSpeak'];
    spokenCount: number;
  }): BridgeStatus {
    const now = Date.now();
    const connected =
      this.extensionLastSeen !== null && now - this.extensionLastSeen <= EXTENSION_TTL_MS;
    return {
      platform: process.platform,
      macSayAvailable: extra.macSayAvailable,
      extensionConnected: connected,
      extensionLastSeen: this.extensionLastSeen,
      roomTitle: this.roomTitle,
      roomUrl: this.roomUrl,
      wsClients: extra.wsClients,
      ttsQueueLength: extra.ttsQueueLength,
      activeSpeak: extra.activeSpeak,
      stats: {
        ...this.stats,
        spoken: extra.spokenCount,
      },
    };
  }

  private pruneFingerprints(now: number): void {
    if (this.recentFingerprints.size < 300) return;
    for (const [key, ts] of this.recentFingerprints.entries()) {
      if (now - ts > DEDUP_WINDOW_MS * 2) {
        this.recentFingerprints.delete(key);
      }
    }
  }
}

function normalizeEventType(raw?: string): LiveEventType {
  const lower = (raw || 'chat').trim().toLowerCase() as LiveEventType;
  if (VALID_TYPES.has(lower)) return lower;
  return 'chat';
}

function defaultContentFor(type: LiveEventType, giftName?: string, giftCount?: number): string {
  switch (type) {
    case 'enter':
      return '进入了直播间';
    case 'follow':
      return '关注了主播';
    case 'gift':
      return `送出了 ${giftCount && giftCount > 1 ? `${giftCount} 个 ` : ''}${giftName || '礼物'}`;
    case 'like':
      return '为主播点了赞';
    case 'system':
      return '系统提示';
    default:
      return '';
  }
}
