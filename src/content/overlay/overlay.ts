import type { PostHandle, AdapterAction } from "@/types/adapter";
import type { DeckViewState } from "@/core/deck-engine";
import type { SessionConfig, ThemeMode } from "@/types/session";
import { OVERLAY_HOST_ID, OVERLAY_Z_INDEX } from "@/shared/constants";
import { X_CARD_SELECTOR } from "@/adapters/x-dom";
import { Chooser, type Recovery } from "./chooser";
import { Reader, type Ending } from "./reader";
import overlayStyles from "./styles.css?inline";

// X lets the reader choose a background independently of the OS and extension themes.
function readingSurface(main: HTMLElement | null): { colorScheme: string; background: string } {
  for (let node = main; node; node = node.parentElement) {
    const background = getComputedStyle(node).backgroundColor;
    const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(background);
    if (rgb) {
      const brightness = 0.213 * Number(rgb[1]) + 0.715 * Number(rgb[2]) + 0.072 * Number(rgb[3]);
      return { colorScheme: brightness > 140 ? "light" : "dark", background };
    }
  }
  return { colorScheme: "", background: "var(--paper)" };
}

export interface OverlayCallbacks {
  onStartSession: (partial: Partial<SessionConfig>) => void;
  onResume: () => void;
  onDiscard: () => void;
  onAction: (action: AdapterAction, target?: PostHandle) => void;
  onOpenPost: () => void;
  isBookmarked: (handle: PostHandle) => boolean;
  onCloseTab: () => void;
  onOpenSettings: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onEnd: () => void;
}

// Measure X's column without inserting a sibling in the virtual timeline or moving a post.
export class OverlayController {
  private readonly host = document.createElement("div");
  private readonly chooser: Chooser;
  private readonly reader: Reader;
  private column: HTMLElement | null = null;
  private focused: HTMLElement | null = null;
  private reviewing = false;
  private readonly resize = new ResizeObserver(() => this.scheduleLayout());
  private frame = 0;
  private prompt = false;
  private locked = false;
  private today: number | null = null;
  private recovery: Recovery | null = null;

  constructor(callbacks: OverlayCallbacks) {
    this.chooser = new Chooser(callbacks);
    this.reader = new Reader(callbacks);
    this.chooser.root.hidden = this.reader.root.hidden = true;
    this.host.id = OVERLAY_HOST_ID;
    this.host.style.zIndex = String(OVERLAY_Z_INDEX);
    const style = document.createElement("style");
    style.textContent = overlayStyles;
    this.host.attachShadow({ mode: "open" }).append(style, this.chooser.root, this.reader.root);
  }

  mount(): void {
    document.documentElement.append(this.host);
    document.addEventListener("pointerdown", this.onPointer, true);
    window.addEventListener("resize", this.scheduleLayout);
    window.addEventListener("scroll", this.scheduleLayout, true);
    window.visualViewport?.addEventListener("resize", this.scheduleLayout);
    window.visualViewport?.addEventListener("scroll", this.scheduleLayout);
    this.scheduleLayout();
  }

  unmount(): void {
    document.removeEventListener("pointerdown", this.onPointer, true);
    window.removeEventListener("resize", this.scheduleLayout);
    window.removeEventListener("scroll", this.scheduleLayout, true);
    window.visualViewport?.removeEventListener("resize", this.scheduleLayout);
    window.visualViewport?.removeEventListener("scroll", this.scheduleLayout);
    this.resize.disconnect();
    if (this.frame) window.cancelAnimationFrame(this.frame);
    this.host.remove();
  }

  private readonly onPointer = (event: Event): void => {
    if (!event.composedPath().includes(this.reader.root)) this.reader.dismissMenu();
  };

  get reviewBounds() {
    // The host starts below X’s sticky tabs. The controls cover the bottom of the feed.
    return { top: this.host.getBoundingClientRect().top, bottom: this.reader.root.getBoundingClientRect().top };
  }

  readonly scheduleLayout = (): void => {
    if (this.frame) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.host.isConnected || (this.chooser.root.hidden && this.reader.root.hidden)) return;
      const main = document.querySelector<HTMLElement>("[data-testid='primaryColumn'], main [role='main']") ??
        document.querySelector<HTMLElement>("main, [role='main']");
      const header = main?.querySelector<HTMLElement>("[role='tablist'], [data-testid='primaryColumn'] > header, header");
      const focused = this.focused?.isConnected ? this.focused : null;
      const column = focused ?? main?.querySelector<HTMLElement>(X_CARD_SELECTOR) ?? header ?? main;
      if (this.column !== column) {
        this.resize.disconnect();
        this.column = column;
        this.resize.observe(this.reader.root);
        if (column) this.resize.observe(column);
        if (main) this.resize.observe(main);
        if (header) this.resize.observe(header);
      }

      const viewport = window.visualViewport;
      const x = viewport?.offsetLeft ?? 0;
      const y = viewport?.offsetTop ?? 0;
      const right = x + (viewport?.width ?? window.innerWidth);
      const viewportBottom = y + (viewport?.height ?? window.innerHeight);
      let bottom = viewportBottom;
      const rect = column?.getBoundingClientRect();
      const width = Math.min(right - x, rect?.width || 600);
      const left = Math.max(x, rect?.left ?? (right - width) / 2);
      const headerBottom = header?.getBoundingClientRect().bottom ?? 0;
      const top = headerBottom > y && headerBottom < bottom - 120 ? headerBottom : y;
      for (const nav of document.querySelectorAll("nav, [data-testid='BottomBar']")) {
        const bounds = nav.getBoundingClientRect();
        if (bounds.top > top && bounds.bottom >= bottom - 4 && bounds.height <= 100 && bounds.width > width / 2) {
          bottom = bounds.top;
        }
      }
      if (!this.reader.root.hidden) {
        const surface = readingSurface(main);
        this.reader.root.style.setProperty("--bottom-nav-height", `${viewportBottom - bottom}px`);
        // In review a neighboring post can run under the controls even when the selected one ends higher.
        const overlaps = this.reviewing || (rect && rect.bottom > bottom - this.reader.root.offsetHeight);
        this.reader.root.style.colorScheme = surface.colorScheme;
        this.reader.root.style.background = overlaps ? surface.background : "";
        this.reader.root.style.pointerEvents = overlaps ? "auto" : "";
      }
      Object.assign(this.host.style, {
        left: `${left}px`, width: `${Math.max(0, Math.min(width, right - left))}px`,
        top: `${top}px`, height: `${Math.max(0, bottom - top)}px`
      });
    });
  };

  setThemeMode(mode: ThemeMode): void {
    this.host.dataset.theme = mode;
  }

  setView(view: DeckViewState | null, finish?: Ending): void {
    if (view) {
      this.locked = this.prompt = false;
      this.recovery = null;
      this.chooser.root.hidden = true;
    }
    this.focused = view?.focusedHandle?.element ?? null;
    this.reviewing = Boolean(finish);
    this.reader.update(view, finish);
    this.scheduleLayout();
  }

  setPromptVisible(visible: boolean): void {
    this.prompt = visible;
    this.recovery = null;
    this.renderGate();
  }

  setRecovery(recovery: Recovery): void {
    this.recovery = recovery;
    this.prompt = this.locked = false;
    this.renderGate();
  }

  setPromptPostLimitCap(cap: number | null): void {
    this.chooser.setRemaining(cap);
    this.reader.setAllowance(cap);
  }

  setDailyLimitContext({ postsToday }: { postsToday: number | null }): void {
    this.today = postsToday;
  }

  setDailyLimitReached(reached: boolean): void {
    this.locked = reached;
    if (reached) {
      this.prompt = false;
      this.recovery = null;
    }
    this.renderGate();
  }

  isPromptOrDailyLimitVisible(): boolean {
    return !this.chooser.root.hidden;
  }

  get busy(): boolean {
    return this.reader.busy || this.isPromptOrDailyLimitVisible();
  }

  setWaiting(waiting: boolean, failure?: string): void {
    this.chooser.setWaiting(waiting, failure);
  }

  setStatus(message: string | null, retry = false): void {
    if (!this.chooser.root.hidden) this.chooser.setNotice(message ?? "");
    else this.reader.setNotice(message ?? "", retry);
  }

  private renderGate(): void {
    const visible = this.prompt || this.locked || Boolean(this.recovery);
    this.chooser.root.hidden = !visible;
    if (visible) {
      this.focused = null;
      this.reader.update(null);
      this.chooser.show(this.locked, this.today, this.recovery);
      this.scheduleLayout();
    }
  }
}
