import type { DailyLimitsConfig, DailyUsage, DailyUsageBucket } from "@/types/session";

function emptyBucket(): DailyUsageBucket {
  return {
    postsViewed: 0
  };
}

export function localDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function millisecondsUntilMidnight(date = new Date()): number {
  const midnight = new Date(date);
  midnight.setHours(24, 0, 0, 0);
  return Math.max(1, midnight.getTime() - date.getTime());
}

function normalizeBucket(value: unknown): DailyUsageBucket {
  const raw = value && typeof value === "object" ? (value as Partial<DailyUsageBucket>).postsViewed : 0;
  const count = Number(raw);
  return { postsViewed: Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0 };
}

export function normalizeUsageForDate(usage: unknown, dateKey: string): DailyUsage {
  const raw = usage && typeof usage === "object" ? usage as Partial<DailyUsage> : null;
  if (!raw || raw.dateKey !== dateKey) {
    return { dateKey, global: emptyBucket(), perSite: {} };
  }

  const perSite = raw.perSite && typeof raw.perSite === "object" ? raw.perSite : {};
  return {
    dateKey,
    global: normalizeBucket(raw.global),
    perSite: Object.fromEntries(Object.entries(perSite).map(([siteId, bucket]) => [siteId, normalizeBucket(bucket)]))
  };
}

export function applyUsageDelta(usage: DailyUsage, siteId: string, delta: { postsViewed?: number }): DailyUsage {
  const postDelta = Math.max(0, Math.floor(delta.postsViewed ?? 0));
  const site = usage.perSite[siteId] ?? emptyBucket();

  return {
    ...usage,
    global: {
      postsViewed: usage.global.postsViewed + postDelta
    },
    perSite: {
      ...usage.perSite,
      [siteId]: {
        postsViewed: site.postsViewed + postDelta
      }
    }
  };
}

export function remainingDailyPosts(limits: DailyLimitsConfig, usage: DailyUsage, siteId: string): number | null {
  const global = limits.global.maxPosts;
  const local = limits.perSite[siteId]?.maxPosts ?? 0;
  const left = Math.min(
    global > 0 ? global - usage.global.postsViewed : Infinity,
    local > 0 ? local - (usage.perSite[siteId]?.postsViewed ?? 0) : Infinity
  );
  return Number.isFinite(left) ? Math.max(0, left) : null;
}

export function isDailyLimitReached(limits: DailyLimitsConfig, usage: DailyUsage, siteId: string): boolean {
  return remainingDailyPosts(limits, usage, siteId) === 0;
}
