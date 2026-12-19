import { isDailyLimitReached, localDateKey, normalizeUsageForDate } from "@/core/daily-counter";
import { transitionSessionPhase } from "@/core/session-state";
import { acknowledgeDailyView, clearOwnedSessionSnapshot, commitDailyView, releaseDailyView, reserveDailyView, saveOwnedSessionSnapshot, type ViewRequest } from "@/shared/runtime-state";
import type { ActionResult, Adapter, AdapterAction, PostHandle, PostMeta } from "@/types/adapter";
import type {
  DailyLimitsConfig,
  DailyUsage,
  PauseReason,
  SessionConfig,
  SessionSnapshot,
  SessionStats,
  SessionSummary
} from "@/types/session";
import { ActionDispatcher } from "./action-dispatcher";

export interface DeckViewState {
  snapshot: SessionSnapshot;
  focusedHandle: PostHandle | null;
  focusedMeta: PostMeta | null;
  feedCount: number;
  feedItems: PostHandle[];
  navigation: { canPrevious: boolean; canNext: boolean };
}

interface RuntimeState {
  snapshot: SessionSnapshot;
  viewedIdSet: Set<string>;
}

interface EngineCallbacks {
  observeFeed?: boolean;
  reconcileOwnership?: (snapshot: SessionSnapshot) => Promise<SessionSnapshot | null>;
  onComplete?: (summary: SessionSummary) => void;
  onDailyLimitReached?: () => void;
  onWaitingForDailySlot?: () => void;
  onDailyUsageUpdated?: (usage: DailyUsage) => void;
  canCountProgress?: () => boolean;
  reviewBounds?: () => { top: number; bottom: number };
  onError?: (message: string) => void;
}

type ViewportSelection = "first" | "nearest";

type StateListener = (state: DeckViewState) => void;

const EMPTY_STATS: SessionStats = {
  viewedCount: 0,
  viewedPostIds: [],
  actions: {
    notInterested: 0,
    bookmarked: 0,
    openedDetails: 0
  }
};

export class DeckEngine {
  private state: RuntimeState | null = null;
  private dailyUsage: DailyUsage;
  private dailyLimits: DailyLimitsConfig;
  private focusedHandle: PostHandle | null = null;
  private readonly listeners = new Set<StateListener>();
  private observerCleanup: (() => void) | null = null;
  private scrollRafId = 0;
  private feedScrollOffsets: number[] = [];
  private reviewFollowsScroll = false;
  private persistTimerId: number | null = null;
  private firstViewRetryId: number | null = null;
  private routePauseReason: PauseReason = null;
  private generation = 0;
  private pendingFocus: Promise<boolean> | null = null;
  private readonly unsettledViews = new Map<string, ViewRequest>();
  private dailyContextRevision = 0;
  private ownershipReconciliation: Promise<boolean> | null = null;

  constructor(
    private readonly adapter: Adapter,
    private readonly dispatcher: ActionDispatcher,
    dailyLimits: DailyLimitsConfig,
    dailyUsage: DailyUsage,
    private readonly callbacks: EngineCallbacks = {}
  ) {
    this.dailyLimits = dailyLimits;
    this.dailyUsage = dailyUsage;
  }

  setDailyContext(limits: DailyLimitsConfig, usage: DailyUsage): void {
    this.dailyContextRevision += 1;
    this.dailyLimits = limits;
    this.dailyUsage = normalizeUsageForDate(usage, localDateKey());
    if (!this.pendingFocus) {
      this.checkDailyLimits();
      this.emit();
    }
  }

  async reconcileOwnership(): Promise<boolean> {
    const reconcile = this.callbacks.reconcileOwnership;
    if (!this.state || this.getPhase() === "completed" || !reconcile) return true;
    if (this.ownershipReconciliation) return this.ownershipReconciliation;
    const state = this.state;
    this.ownershipReconciliation = (async () => {
      const snapshot = await reconcile(this.cloneSnapshot(state.snapshot)).catch(() => null);
      if (this.state !== state) return false;
      if (!snapshot || snapshot.sessionId !== state.snapshot.sessionId) {
        await this.pause("manual");
        this.callbacks.onError?.("Session ownership is unavailable. Stop this session or reload to start again.");
        return false;
      }
      state.viewedIdSet = new Set(snapshot.stats.viewedPostIds);
      state.snapshot.stats.viewedPostIds = [...state.viewedIdSet];
      state.snapshot.stats.viewedCount = state.viewedIdSet.size;
      state.snapshot.pendingPresentations = snapshot.pendingPresentations;
      return true;
    })();
    try {
      return await this.ownershipReconciliation;
    } finally {
      this.ownershipReconciliation = null;
    }
  }

  getDailyUsage(): DailyUsage {
    return this.dailyUsage;
  }

  getPhase(): SessionSnapshot["phase"] {
    return this.state?.snapshot.phase ?? "idle";
  }

  getPauseReason(): PauseReason {
    return this.state?.snapshot.pauseReason ?? null;
  }

  getPresentedProgressKeys(): string[] {
    if (!this.state) return [];
    const pending = this.state.snapshot.pendingPresentations ?? [];
    return this.state.snapshot.stats.viewedPostIds.filter((key) => !pending.some((view) => view.progressKey === key));
  }

  getFocusedPostId(): string | null {
    return this.state?.snapshot.focusedPostId ?? null;
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    const state = this.getViewState();
    if (state) {
      listener(state);
    }
    return () => this.listeners.delete(listener);
  }

  async start(config: SessionConfig, snapshot?: SessionSnapshot | null, allowReplacement = false): Promise<boolean> {
    if (this.state) {
      return false;
    }
    const feedItems = this.adapter.getFeedItems();
    const resumed = Boolean(snapshot && snapshot.adapterId === this.adapter.id);
    if (resumed ? !feedItems.some((item) => this.getProgressKey(item)) : !this.selectViewportHandle(feedItems, "first")) {
      return false;
    }

    const stats = resumed && snapshot ? { ...snapshot.stats } : { ...EMPTY_STATS };
    const viewedSet = new Set(stats.viewedPostIds);
    const nextSnapshot: SessionSnapshot = {
      sessionId: resumed && snapshot?.sessionId ? snapshot.sessionId : crypto.randomUUID(),
      ...(resumed && snapshot?.pendingPresentations ? { pendingPresentations: [...snapshot.pendingPresentations] } : {}),
      phase: "active",
      adapterId: this.adapter.id,
      config: { ...config },
      startedAt: resumed && snapshot ? snapshot.startedAt : Date.now(),
      updatedAt: Date.now(),
      focusedPostId: resumed && snapshot ? snapshot.focusedPostId : null,
      pauseReason: null,
      stats: {
        viewedCount: viewedSet.size,
        viewedPostIds: [...viewedSet],
        actions: {
          notInterested: stats.actions.notInterested || 0,
          bookmarked: stats.actions.bookmarked || 0,
          openedDetails: stats.actions.openedDetails || 0
        }
      }
    };

    this.state = {
      snapshot: nextSnapshot,
      viewedIdSet: viewedSet
    };

    const savedSnapshot = await saveOwnedSessionSnapshot(this.cloneSnapshot(nextSnapshot));
    if (this.state?.snapshot !== nextSnapshot) return false;
    nextSnapshot.sessionId = savedSnapshot.sessionId ?? nextSnapshot.sessionId;
    nextSnapshot.stats = savedSnapshot.stats;
    nextSnapshot.pendingPresentations = savedSnapshot.pendingPresentations;
    viewedSet.clear();
    for (const key of nextSnapshot.stats.viewedPostIds) viewedSet.add(key);
    // Present already-charged progress before applying either cap to recovery.
    const items = this.adapter.getFeedItems();
    const pendingHandle = items.find((handle) => nextSnapshot.pendingPresentations?.some((pending) =>
      pending.progressKey === this.getProgressKey(handle) &&
      (!pending.postId || pending.postId === handle.id)));
    if (pendingHandle && await this.applyFocusedHandle(pendingHandle, "navigate")) {
      if (this.state && this.state.snapshot.phase !== "completed") {
        this.attachObserver();
        this.attachWindowTracking();
      }
      return true;
    }
    if (nextSnapshot.pendingPresentations?.length) {
      // An absent charged card must stay recoverable rather than complete unseen or expose a replacement.
      const reached = isDailyLimitReached(this.dailyLimits, normalizeUsageForDate(this.dailyUsage, localDateKey()), this.adapter.id);
      await this.pause(reached ? "limit" : "manual");
      if (reached) this.callbacks.onDailyLimitReached?.();
      return true;
    }
    if (nextSnapshot.config.postLimit > 0 && nextSnapshot.stats.viewedCount >= nextSnapshot.config.postLimit) {
      this.checkDailyLimits();
      this.checkSessionLimit();
      return true;
    }
    this.attachObserver();
    this.attachWindowTracking();

    const original = items.find(item => item.id === nextSnapshot.focusedPostId && viewedSet.has(this.getProgressKey(item) ?? ""));
    if (resumed && allowReplacement) {
      // If X has only reloaded earlier posts, let the reader continue on one of them for free.
      const target = original ?? items.find(item => {
        const key = this.getProgressKey(item);
        return key && !viewedSet.has(key);
      }) ?? items.find(item => this.getProgressKey(item));
      if (target) await this.applyFocusedHandle(target, "navigate");
      if (!this.focusedHandle && this.getPhase() === "active" && !this.waitingForFirstView) {
        // X redrew the target during startup. Look for the original again before counting a new post.
        await this.dispose();
        return false;
      }
    } else if (resumed && nextSnapshot.stats.viewedCount > 0) {
      // Automatic restores must never substitute another post.
      if (!original || !await this.applyFocusedHandle(original, "navigate")) {
        await this.pause("manual");
        return true;
      }
    } else if (resumed || !await this.focusViewport("first", true)) {
      await this.focusNearestToViewportCenter(true);
    }
    this.emit();
    this.persistSoon();
    return true;
  }

  end(): void {
    if (this.state?.snapshot.phase !== "active" || !this.focusedHandle) return;
    this.complete("manual");
  }

  async stop(reason: SessionSummary["reason"] = "manual"): Promise<void> {
    if (!this.state) {
      return;
    }

    if (this.state.snapshot.phase === "active" || this.state.snapshot.phase === "paused") {
      const summary: SessionSummary = {
        reason,
        viewedCount: this.state.snapshot.stats.viewedCount,
        durationMs: Math.max(0, Date.now() - this.state.snapshot.startedAt)
      };
      this.callbacks.onComplete?.(summary);
    }

    await this.dispose();
    await clearOwnedSessionSnapshot();
  }

  async clearCompletedSession(): Promise<void> {
    // End may be clicked while the next post is being charged. Release that request first.
    await this.pendingFocus;
    if (this.getPhase() === "completed") await clearOwnedSessionSnapshot();
  }

  async dispose(): Promise<void> {
    this.generation += 1;
    this.teardown();
    this.clearFocusMarkers();
    this.state = null;
    this.focusedHandle = null;
    this.reviewFollowsScroll = false;
    await this.pendingFocus;
    for (const view of this.unsettledViews.values()) await this.releaseView(view);
  }

  private async releaseView(view: ViewRequest) {
    const result = await releaseDailyView(view);
    this.unsettledViews.delete(view.requestId);
    return result;
  }

  async pause(reason: Exclude<PauseReason, null>): Promise<void> {
    if (!this.state || this.state.snapshot.phase !== "active") {
      return;
    }

    this.generation += 1;
    this.routePauseReason = reason;
    this.state.snapshot.phase = transitionSessionPhase(this.state.snapshot.phase, { type: "pause", reason });
    this.state.snapshot.pauseReason = reason;
    this.state.snapshot.updatedAt = Date.now();
    this.persistSoon();
    this.emit();
  }

  async resume(): Promise<void> {
    if (!this.state || this.state.snapshot.phase !== "paused") {
      return;
    }

    if (isDailyLimitReached(this.dailyLimits, normalizeUsageForDate(this.dailyUsage, localDateKey()), this.adapter.id)) {
      this.callbacks.onDailyLimitReached?.();
      return;
    }
    this.generation += 1;
    this.routePauseReason = null;
    const restoreId = this.reviewFollowsScroll && !this.focusedHandle ? this.state.snapshot.focusedPostId : null;
    if (restoreId) this.focusedHandle = this.findHandleById(restoreId);
    this.reviewFollowsScroll = false;
    this.state.snapshot.phase = transitionSessionPhase(this.state.snapshot.phase, { type: "resume" });
    this.state.snapshot.pauseReason = null;
    this.state.snapshot.updatedAt = Date.now();
    this.persistSoon();
    this.emit();
    if (restoreId && this.focusedHandle) this.scrollToPost(this.focusedHandle);
  }

  hasRoutePause(): boolean {
    return this.routePauseReason === "details" || this.routePauseReason === "navigation";
  }

  getViewState(): DeckViewState | null {
    if (!this.state) {
      return null;
    }

    const feedItems = this.adapter.getFeedItems();
    const focusedHandle = this.focusedHandle
      ? feedItems.find((handle) => handle.element === this.focusedHandle?.element && handle.id === this.focusedHandle.id) ??
        feedItems.find((handle) => handle.id === this.focusedHandle?.id) ?? null
      : null;
    const { items, index, reviewing } = this.navigationItems(feedItems);
    return {
      navigation: {
        canPrevious: index > 0,
        canNext: !reviewing || index < items.length - 1
      },
      snapshot: this.cloneSnapshot(this.state.snapshot),
      focusedHandle,
      focusedMeta: focusedHandle ? this.adapter.getPostMeta(focusedHandle) : null,
      feedCount: feedItems.length,
      feedItems
    };
  }

  next(): Promise<boolean> {
    return this.move(1);
  }

  previous(): Promise<boolean> {
    return this.move(-1);
  }

  private canReview(): boolean {
    return this.getPhase() === "completed" || this.getPauseReason() === "limit";
  }

  private navigationItems(feed: PostHandle[]) {
    const reviewing = this.canReview();
    const seen = reviewing ? new Set(this.getPresentedProgressKeys()) : null;
    const items = feed.filter(item => {
      const key = this.getProgressKey(item);
      return key && (!seen || seen.has(key) || seen.has(item.id));
    });
    const currentId = reviewing ? this.focusedHandle?.id : this.getFocusedPostId();
    let index = items.findIndex(item => item.id === currentId && item.element === this.focusedHandle?.element);
    if (index < 0) index = items.findIndex(item => item.id === currentId);
    // Past the seen posts, Previous returns to the last one and Next stays disabled.
    if (reviewing && index < 0) index = items.length;
    return { items, index, reviewing };
  }

  private async move(direction: 1 | -1): Promise<boolean> {
    if (!this.state || this.callbacks.canCountProgress?.() === false) return false;
    const { items, index, reviewing } = this.navigationItems(this.adapter.getFeedItems());
    if (!items.length || (!reviewing && this.getPhase() !== "active")) return false;
    const target = items[index + direction];
    if (!target) {
      if (!reviewing && direction === 1) this.adapter.triggerLazyLoad?.(items[items.length - 1]);
      return false;
    }
    if (!reviewing) return this.applyFocusedHandle(target, "navigate");
    // Apply the target's scroll margins before asking X to position it.
    this.reviewFollowsScroll = false;
    this.focusReviewedPost(target);
    this.scrollToPost(target);
    return true;
  }

  private scrollToPost(target: PostHandle): void {
    this.adapter.focusItem(target);
    // Ignore the scroll event produced by centering this explicit selection.
    this.feedScrollOffsets = this.getFeedScrollOffsets();
  }

  reconcileReviewFocus(feed?: PostHandle[]): void {
    // X may mount the rows under the viewport after the scroll event has already fired.
    if (!this.reviewFollowsScroll || !this.canReview() || this.callbacks.canCountProgress?.() === false) return;
    // X menus hide the reader. Its collapsed bounds cannot identify the post in view.
    const bounds = this.callbacks.reviewBounds?.();
    if (bounds && bounds.bottom <= bounds.top) return;
    const { items } = this.navigationItems(feed ?? this.adapter.getFeedItems());
    const target = this.selectViewportHandle(items, "nearest", bounds);
    if (target?.id !== this.focusedHandle?.id || target?.element !== this.focusedHandle?.element) {
      this.focusReviewedPost(target);
    }
  }

  private focusReviewedPost(target: PostHandle | null): void {
    if (!this.state) return;
    // Offscreen posts can't receive actions. Keep the last real ID for a daily-limit reset.
    this.focusedHandle = target;
    if (target) this.state.snapshot.focusedPostId = target.id;
    this.emit();
  }

  private getProgressKey(handle: PostHandle): string | null {
    return this.adapter.getProgressKey ? this.adapter.getProgressKey(handle) : handle.id;
  }

  private selectViewportHandle(
    handles: PostHandle[], selection: ViewportSelection, { top, bottom } = { top: 0, bottom: window.innerHeight }
  ): PostHandle | null {
    const fromTop = selection === "first" || this.getFeedScrollOffsets().every((offset) => offset <= 2);
    const center = (top + bottom) / 2;
    let best: { handle: PostHandle; score: number; left: number } | null = null;
    for (const handle of handles) {
      const rect = handle.element.getBoundingClientRect();
      if (rect.bottom <= top || rect.top >= bottom || rect.height <= 20 || !this.getProgressKey(handle)) continue;
      // While reading a tall post its midpoint can be far offscreen even though it fills the viewport.
      if (!fromTop && rect.top <= center && rect.bottom > center) return handle;
      const score = fromTop ? rect.top : Math.abs(rect.top + rect.height / 2 - center);
      if (!best || score < best.score || (fromTop && score === best.score && rect.left < best.left)) {
        best = { handle, score, left: rect.left };
      }
    }
    return best?.handle ?? null;
  }

  focusNearestToViewportCenter(force = false, _countView = true): Promise<boolean> {
    return this.focusViewport("nearest", force);
  }

  private async focusViewport(selection: ViewportSelection, force: boolean): Promise<boolean> {
    if (this.state?.snapshot.phase !== "active" || (!this.focusedHandle && this.firstViewRetryId !== null)) return false;
    const target = this.selectViewportHandle(this.adapter.getFeedItems(), selection);
    if (!target) return false;
    if (!force && target.id === this.focusedHandle?.id && target.element === this.focusedHandle.element) return true;

    return this.applyFocusedHandle(target, selection);
  }

  get waitingForFirstView(): boolean {
    return this.firstViewRetryId !== null && !this.focusedHandle;
  }

  private retryFirstView(selection: ViewportSelection): void {
    if (this.firstViewRetryId !== null) return;
    this.callbacks.onWaitingForDailySlot?.();
    this.firstViewRetryId = window.setTimeout(() => {
      this.firstViewRetryId = null;
      if (!this.focusedHandle) void this.focusViewport(selection, true);
    }, 2000);
  }

  async restoreFocus(postId: string | null, _countView = false): Promise<boolean> {
    if (!postId || !this.state) return false;
    const handle = this.findHandleById(postId);
    return handle ? this.applyFocusedHandle(handle, "navigate") : false;
  }

  async runAction(action: AdapterAction, userGesture = false): Promise<ActionResult> {
    if (!this.state || (this.getPhase() !== "active" && !this.canReview())) {
      return { ok: false, message: "Start or resume a session first." };
    }

    if ((action === "notInterested" || action === "bookmark") && !userGesture) {
      return { ok: false, message: "Action requires an explicit user gesture." };
    }

    const focused = this.getViewState()?.focusedHandle ?? null;
    if (!focused) {
      return { ok: false, message: "No focused post found." };
    }

    const actionState = this.state;
    const generation = this.generation;
    const permalink = this.adapter.getPermalink?.(focused);
    const isCurrent = () => this.state === actionState && this.generation === generation &&
      (actionState.snapshot.phase === "active" || this.canReview()) && focused.element.isConnected &&
      this.focusedHandle?.id === focused.id && this.callbacks.canCountProgress?.() !== false &&
      this.getViewState()?.focusedHandle?.element === focused.element &&
      this.adapter.getPermalink?.(focused) === permalink;

    try {
      const result = await this.dispatcher.dispatch(() => isCurrent()
        ? this.executeAction(action, focused, isCurrent)
        : { ok: false, message: "Post or session changed. Try again." });
      if (!result.ok || !isCurrent()) {
        this.emit();
        return result;
      }

      if (action === "notInterested") {
        this.state.snapshot.stats.actions.notInterested += 1;
      } else if (action === "bookmark") {
        this.state.snapshot.stats.actions.bookmarked += 1;
      }

      this.state.snapshot.updatedAt = Date.now();
      this.persistSoon();
      this.emit();
      return result;
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : "Action failed."
      };
    }
  }

  private async executeAction(action: AdapterAction, handle: PostHandle, isCurrent: () => boolean): Promise<ActionResult> {
    if (action === "notInterested") {
      return this.adapter.notInterested(handle, isCurrent);
    }

    if (action === "bookmark") {
      return this.adapter.bookmark(handle, isCurrent);
    }

    return { ok: false, message: "Unsupported action." };
  }

  private async applyFocusedHandle(handle: PostHandle, selection: ViewportSelection | "navigate"): Promise<boolean> {
    if (!this.state || this.state.snapshot.phase !== "active" || this.pendingFocus || this.callbacks.canCountProgress?.() === false) {
      return false;
    }

    const state = this.state;
    const generation = this.generation;
    // Restoration only skips progress that this session has already viewed.
    const progressKey = this.getProgressKey(handle);
    if (!progressKey) return false;
    let isNew = false;
    let pendingPresentation = false;
    const revision = this.dailyContextRevision;
    let view = { sessionId: state.snapshot.sessionId!, requestId: crypto.randomUUID(), progressKey, postId: handle.id };
    const isCurrent = () => {
      if (this.state !== state || this.generation !== generation || state.snapshot.phase !== "active" ||
        this.callbacks.canCountProgress?.() === false) return false;
      const items = this.adapter.getFeedItems();
      // A scroll or re-render can move an automatic target away while its charge is in flight.
      const current = selection === "navigate"
        ? items.find((item) => item.element === handle.element && item.id === handle.id)
        : this.selectViewportHandle(items, selection);
      return current?.element === handle.element && current.id === handle.id && this.getProgressKey(current) === progressKey;
    };
    const updateContext = (result: { limits: DailyLimitsConfig; usage: DailyUsage }) => {
      if (revision === this.dailyContextRevision) {
        this.dailyLimits = result.limits;
        this.dailyUsage = result.usage;
      }
    };
    const task = async (): Promise<boolean> => {
      if (this.callbacks.reconcileOwnership && !await this.reconcileOwnership()) return false;
      if (!isCurrent()) return false;
      isNew = !state.viewedIdSet.has(progressKey);
      pendingPresentation = state.snapshot.pendingPresentations?.some((pending) => pending.progressKey === progressKey) ?? false;
      if (state.snapshot.pendingPresentations?.length && !pendingPresentation) return false;
      if (isNew && state.snapshot.config.postLimit > 0 && state.snapshot.stats.viewedCount >= state.snapshot.config.postLimit) {
        this.checkSessionLimit();
        return false;
      }
      if (isNew) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          this.unsettledViews.set(view.requestId, view);
          try {
            const reservation = await reserveDailyView(view);
            updateContext(reservation);
            if (!reservation.allowed || !isCurrent()) {
              if (reservation.allowed) updateContext(await this.releaseView(view));
              else this.unsettledViews.delete(view.requestId);
              this.checkDailyLimits();
              // Releasing another tab's hold doesn't change daily usage or wake this tab.
              if (!reservation.allowed && !this.focusedHandle && isCurrent()) {
                this.retryFirstView(selection === "first" ? "first" : "nearest");
              }
              this.emit();
              return false;
            }
            const result = await commitDailyView(view);
            updateContext(result);
            if (!result.allowed || !isCurrent()) {
              updateContext(await this.releaseView(view));
              if (!result.allowed && result.denialReason === "expired" && isCurrent() && attempt === 0) {
                view = { ...view, requestId: crypto.randomUUID() };
                continue;
              }
              this.checkDailyLimits();
              if (!result.allowed && isCurrent()) {
                await this.pause("manual");
                this.callbacks.onError?.("Unable to record this post. Start the session again to retry.");
              }
              this.emit();
              return false;
            }
            // The charge and key are durable before exposure.
            break;
          } catch (error) {
            await this.releaseView(view).catch(() => undefined);
            throw error;
          }
        }
      } else if (!isCurrent()) {
        return false;
      }

      this.focusedHandle = handle;
      state.snapshot.focusedPostId = handle.id;
      state.snapshot.updatedAt = Date.now();
      if (isNew) {
        state.viewedIdSet.add(progressKey);
        state.snapshot.stats.viewedPostIds = [...state.viewedIdSet];
        state.snapshot.stats.viewedCount = state.viewedIdSet.size;
        this.callbacks.onDailyUsageUpdated?.(this.dailyUsage);
      }
      // Browsers restore scroll positions, sometimes leaving just a sliver of the first card visible.
      if (selection === "navigate" || selection === "first") {
        this.scrollToPost(handle);
      }
      if (isNew || pendingPresentation) {
        this.emit();
        void acknowledgeDailyView(view).catch(() => undefined);
        this.unsettledViews.delete(view.requestId);
        state.snapshot.pendingPresentations = state.snapshot.pendingPresentations?.filter((pending) => pending.progressKey !== progressKey);
      }
      this.checkDailyLimits();
      this.checkSessionLimit();
      this.persistSoon();
      this.emit();
      return true;
    };
    this.pendingFocus = task().catch(async (error: unknown) => {
      if (error instanceof Error && error.message === "Session ownership changed." && this.callbacks.reconcileOwnership) {
        if (!isCurrent() || !await this.reconcileOwnership()) {
          this.unsettledViews.delete(view.requestId);
          return false;
        }
        if (!state.viewedIdSet.has(view.progressKey)) await this.releaseView(view).catch(() => undefined);
        this.unsettledViews.delete(view.requestId);
        view = { ...view, requestId: crypto.randomUUID() };
        try {
          return await task();
        } catch (retryError) {
          if (retryError instanceof Error && retryError.message === "Session ownership changed.") this.unsettledViews.delete(view.requestId);
          await this.pause("manual");
          this.callbacks.onError?.("Session recovery was interrupted. Start the session again to retry.");
          return false;
        }
      }
      await this.pause("manual");
      this.callbacks.onError?.(error instanceof Error ? error.message : "Failed to record the post view.");
      return false;
    });
    try {
      return await this.pendingFocus;
    } finally {
      this.pendingFocus = null;
    }
  }

  private checkSessionLimit(): void {
    if (!this.state || (this.state.snapshot.phase !== "active" && this.state.snapshot.phase !== "paused")) {
      return;
    }

    const { config, stats } = this.state.snapshot;
    if (config.postLimit > 0 && stats.viewedCount >= config.postLimit) {
      this.complete("posts-limit");
    }
  }

  private checkDailyLimits(): void {
    if (!this.state) {
      return;
    }
    this.dailyUsage = normalizeUsageForDate(this.dailyUsage, localDateKey());
    const reached = isDailyLimitReached(this.dailyLimits, this.dailyUsage, this.adapter.id);
    if (!reached) {
      if (this.state.snapshot.phase === "paused" && this.state.snapshot.pauseReason === "limit" && this.callbacks.canCountProgress?.() !== false) {
        void this.resume();
      }
      return;
    }
    if (this.state.snapshot.phase === "active") {
      this.generation += 1;
      this.state.snapshot.phase = transitionSessionPhase(this.state.snapshot.phase, { type: "pause", reason: "limit" });
      this.state.snapshot.pauseReason = "limit";
      this.state.snapshot.updatedAt = Date.now();
      this.persistSoon();
    }
    this.callbacks.onDailyLimitReached?.();
  }

  private complete(reason: SessionSummary["reason"]): void {
    if (!this.state) {
      return;
    }

    this.generation += 1;
    this.teardown();
    this.state.snapshot.phase = transitionSessionPhase(this.state.snapshot.phase, { type: "complete" });
    this.state.snapshot.pauseReason = "limit";
    this.state.snapshot.updatedAt = Date.now();
    this.attachWindowTracking();

    const summary: SessionSummary = {
      reason,
      viewedCount: this.state.snapshot.stats.viewedCount,
      durationMs: Math.max(0, Date.now() - this.state.snapshot.startedAt)
    };
    this.callbacks.onComplete?.(summary);
    this.emit();
  }

  private attachObserver(): void {
    this.observerCleanup?.();
    if (this.callbacks.observeFeed === false) return;
    this.observerCleanup = this.adapter.observeFeedChanges?.(() => {
      const currentFocusedId = this.state?.snapshot.focusedPostId ?? null;
      const currentFocusedHandle = currentFocusedId ? this.findHandleById(currentFocusedId) : null;
      const isFocusedHandleVisible = this.isHandleVisible(currentFocusedHandle);
      if (currentFocusedHandle && isFocusedHandleVisible) {
        this.emit();
        return;
      }

      void this.focusNearestToViewportCenter(false, true).then(() => this.emit());
    }) ?? null;
  }

  private attachWindowTracking(): void {
    this.feedScrollOffsets = this.getFeedScrollOffsets();
    let resized = false;
    const onViewportChange = (event: Event) => {
      resized ||= event.type === "resize";
      if (this.scrollRafId) return;
      const generation = this.generation;
      const frame = window.requestAnimationFrame(async () => {
        // Coalesce movement during a charge, then pick from the latest viewport.
        if (this.pendingFocus) await this.pendingFocus;
        if (this.scrollRafId !== frame) return;
        this.scrollRafId = 0;
        const offsets = this.getFeedScrollOffsets();
        const moved = offsets.some((offset, index) => offset !== this.feedScrollOffsets[index]);
        this.feedScrollOffsets = offsets;
        const lostFocus = resized && !this.isHandleVisible(this.focusedHandle);
        resized = false;
        if ((!moved && !lostFocus) || generation !== this.generation) return;
        if (this.canReview()) {
          this.reviewFollowsScroll = true;
          this.reconcileReviewFocus();
        } else await this.focusNearestToViewportCenter();
      });
      this.scrollRafId = frame;
    };

    // Capture covers nested timeline scrollers, including ones replaced by X.
    const options: AddEventListenerOptions = { passive: true, capture: true };
    document.addEventListener("scroll", onViewportChange, options);
    window.addEventListener("scroll", onViewportChange, options);
    window.addEventListener("resize", onViewportChange, options);
    const cleanup = this.observerCleanup;
    this.observerCleanup = () => {
      cleanup?.();
      document.removeEventListener("scroll", onViewportChange, options);
      window.removeEventListener("scroll", onViewportChange, options);
      window.removeEventListener("resize", onViewportChange, options);
      if (this.scrollRafId) {
        window.cancelAnimationFrame(this.scrollRafId);
        this.scrollRafId = 0;
      }
    };
  }

  private findHandleById(id: string): PostHandle | null {
    if (this.adapter.findHandleById) {
      const handle = this.adapter.findHandleById(id);
      if (handle) {
        return handle;
      }
    }

    return this.adapter.getFeedItems().find((handle) => handle.id === id) ?? null;
  }

  private cloneSnapshot(snapshot: SessionSnapshot): SessionSnapshot {
    return {
      ...snapshot,
      config: {
        ...snapshot.config
      },
      stats: {
        ...snapshot.stats,
        viewedPostIds: [...snapshot.stats.viewedPostIds],
        actions: {
          ...snapshot.stats.actions
        }
      }
    };
  }

  private isHandleVisible(handle: PostHandle | null): boolean {
    if (!handle) {
      return false;
    }

    const rect = handle.element.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight && rect.height > 20;
  }

  private getFeedScrollOffsets(): number[] {
    return [
      window.scrollY ?? window.pageYOffset ?? 0,
      document.scrollingElement?.scrollTop ?? 0,
      document.querySelector("main")?.scrollTop ?? 0,
      document.querySelector("[data-testid='primaryColumn']")?.scrollTop ?? 0
    ];
  }

  private persistSoon(): void {
    if (!this.state || this.getPhase() === "completed") {
      return;
    }

    if (this.persistTimerId !== null) {
      return;
    }

    this.persistTimerId = window.setTimeout(() => {
      this.persistTimerId = null;
      void this.persistNow().catch(() => undefined);
    }, 250);
  }

  private async persistNow(): Promise<void> {
    if (!this.state) {
      return;
    }

    await saveOwnedSessionSnapshot(this.cloneSnapshot(this.state.snapshot));
  }

  private clearFocusMarkers(): void {
    document.querySelectorAll<HTMLElement>("[data-focusdeck-focused='true']").forEach((node) => {
      node.removeAttribute("data-focusdeck-focused");
    });
    document.querySelectorAll<HTMLElement>("[data-focusdeck-dimmed='true']").forEach((node) => {
      node.removeAttribute("data-focusdeck-dimmed");
    });
    document.querySelectorAll<HTMLElement>("[data-focusdeck-sidebar='true']").forEach((node) => {
      node.removeAttribute("data-focusdeck-sidebar");
    });
  }

  private teardown(): void {
    this.observerCleanup?.();
    this.observerCleanup = null;

    if (this.firstViewRetryId !== null) {
      window.clearTimeout(this.firstViewRetryId);
      this.firstViewRetryId = null;
    }

    if (this.persistTimerId !== null) {
      window.clearTimeout(this.persistTimerId);
      this.persistTimerId = null;
    }
  }

  private emit(): void {
    const view = this.getViewState();
    if (!view) {
      return;
    }

    for (const listener of this.listeners) {
      listener(view);
    }
  }
}
