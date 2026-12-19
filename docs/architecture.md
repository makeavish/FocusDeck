# FocusDeck Architecture (Current)

Last updated December 19, 2026

`/Users/makeavish/FocusDeck/implementation_plan.md` is deprecated. The implementation plan now lives in this document under **Consolidated Implementation Plan**.

## Runtime Component Graph

```mermaid
flowchart LR
    User["User"] --> Toolbar["Extension Icon"]
    Toolbar --> Settings["Options Page"]
    User --> Overlay["Chooser + Reader"]
    Overlay --> CS["Content Script"]
    BG["MV3 Service Worker"] --> Settings
    BG --> CS
    CS --> Engine["Deck Engine"]
    CS --> XAdapter["X Adapter"]
    Engine --> Dispatcher["Action Dispatcher (>=1s)"]
    Engine --> Daily["Daily Counter"]
    Engine --> Snapshot["Session Snapshot"]
    Daily -->|reserve / commit / acknowledge| BG
    Snapshot -->|claim / save-session| BG
    BG --> LocalStore["storage.local"]
    LocalStore -.->|storage.onChanged| CS
```

## Session-Gated Feed Model

On supported routes (`x.com` / `twitter.com`):

- Without an active session, feed posts are locked (`data-focusdeck-locked`) and a session-start prompt is shown.
- During active reading, only the focused post remains visible (`data-focusdeck-focused`). Other posts are hidden (`data-focusdeck-hidden`).
- If the site setting `bypassFollowingFeed` is enabled and X's selected home tab is `Following`, FocusDeck steps aside: feed locking, post-limit blocking, and daily-limit UI are suppressed until the user returns to a managed feed tab.
- Fresh sessions initialize focus to the first visible feed post; later viewport changes can re-select the nearest visible post.
- Promoted/ad units are hidden across supported X/Twitter routes (`data-focusdeck-ad-hidden`), including idle and site-disabled states.
- If `hideDistractingElements` is enabled, FocusDeck hides non-essential X/Twitter chrome across supported routes while preserving the right-rail Search entry point.
- During active/paused feed sessions, sidebar modules are hidden on feed routes (`data-focusdeck-hidden-ui`).
- On detail/thread/media routes, session is paused (`pauseReason=details`) and detail/reply scrolling does not increment feed counters.
- Reaching the target or choosing End closes the saved session. During review, including at the daily cap, all loaded posts already shown in that session are readable. Unseen posts remain hidden and inert.
- Scrolling during review selects a seen post for the toolbar without charging another view or moving the timeline. The arrow buttons and keyboard shortcuts still jump between seen posts.
- The count and progress line below the post track unique views against the session target. They stay put when revisiting a post. Hover, keyboard focus and touch reveal Open, Not interested, navigation and End. More actions contains Bookmark and Settings.
- A shortcut key FocusDeck handles is stopped before the page sees it, because X binds the same keys (`J`/`K` move X's own post focus).

## X Markup

The adapter recognizes two generations of X's web client.

- **Rebuilt client (late 2026).** It has no `data-testid` hooks. A post frame has a `link` or `article` role. Its `data-href` contains the post's permalink and supplies its identity. A quoted post is a nested frame (`data-slot='embedded-tweet-frame'`). An ad is a frame whose own links carry X's ad click ID (`twclid`), or that has an `Ad` label link beside its menu button. Save is a toggle under `data-engagement-action='bookmark'` whose `aria-pressed` says whether the post is saved. The post menu is the frame's only menu button outside the action row.
- **Legacy client.** A post is `article[data-testid='tweet']` inside a `cellInnerDiv` cell, with `promotedIndicator` and `placementTracking` ad markers.

The rebuilt feed is a virtual list that keeps a row's last height when the row measures zero. A hidden ad frame therefore collapses to 1px instead of `display: none`, so the rows below close the gap.

## State Machine

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Prompting: Feed detected
    Prompting --> Active: Start session
    Active --> Paused: Detail route
    Active --> Paused: Leave feed route
    Paused --> Active: Resume
    Active --> Completed: Session limit reached
    Completed --> Idle: Stop/close
```

## Route Handling

Route transitions are detected with:

- `history.pushState` wrapper
- `history.replaceState` wrapper
- `popstate` listener
- interval fallback watcher (220ms) for route changes that bypass history hooks

### Leaving and returning to the feed

- Leaving a feed pauses the session, removes the controls and gives X its full page back. The optional Following exemption does this even when the URL stays the same.
- A thread can remain mounted after X changes the URL back to Home. Remember its card elements and IDs until the timeline replaces them. Restore the previous post if available. Otherwise offer the same Resume or End choice as a reopened session.
- The chooser and the daily limit screen cover the feed column only. They leave X’s navigation and keyboard focus alone. The shadow root sits outside the virtualized list and follows the column on scroll and resize.
- **Close tab** asks the worker to close the sender’s tab. **Open in background** sends `focusdeck:open-background-tab` to create an inactive tab in the same window.

## Counting Rules

- Post views increment only when focus advances to a new progress key during active feed sessions.
- Reply/detail thread scrolling does not contribute.
- Repeated cards with the same canonical status ID count once per session. Different status IDs in a thread count separately; no reliable shared root is derived from feed markup.
- Total daily post limit is enforced with local-midnight reset.
- Session post-limit options are capped by remaining total daily posts when the daily cap is enabled.

## Cross-Tab State

- Daily usage is owned by the service worker. Tabs reserve views, then atomically commit usage and session progress by session ID and progress key before exposure. Cancelled requests release reservations or undo unapplied commits; unacknowledged commits remain presentable on recovery even at the cap, and are acknowledged after showing without another charge. The recovered post remains readable while new progress stays blocked; leaving or stopping ends this presentation exception.
- Tabs watch `storage.onChanged` for usage and limit changes, so Settings edits, usage resets, and other tabs' views apply immediately. Tabs also refresh at local midnight and on activation.
- Durable snapshots live in `focusdeck:session-snapshots`, keyed by session ID. Tab leases and document owner tokens live in `storage.session`, so browser restarts cannot reuse numeric tab ownership. Loading provisionally suspends ownership; surviving documents reclaim only their unadopted session before progressing. Discard or document replacement revokes ownership without deleting progress. Uncommitted reservations expire after 30 seconds; current requests retry once with a fresh reservation. A tab can only save or clear its leased session.
- A reload restores the same tab’s post when available. A tab adopting a closed session asks whether to resume or end it. Resume prefers the saved post, then the first unseen post, then a loaded repeat if nothing new is available. Only the unseen post uses a view. Automatic restoration never authorizes a replacement.
- Settings can forget only the confirmed IDs that remain unowned and have no live reservation or outstanding presentation. After a browser restart, unleased snapshots remain recoverable. Legacy migration writes the destination and marker before removing the old key.

### Known limitations

- If a counted post has yet to load, the reader can retry or end that session. Both choices preserve today’s count. Automatic cleanup keeps the post recoverable.
- If several charged posts are waiting to be shown at the cap, recovery shows only the first.
- An ad with no outbound link is recognized only by its English `Ad` label.

## Action Safety Model

- Opening a post, bookmarking and giving feedback require an explicit user command. “Not interested” uses X’s own menu and leaves confirmation and Undo to X.
- Bookmark and feedback commands share a dispatcher with a one-second minimum interval. The adapter verifies the post identity and checks X’s bookmark state before reporting success.
- No background automation or bulk actions.
- Fallback assist mode is used when native selectors drift.

## Consolidated Implementation Plan

This section replaces the standalone `implementation_plan.md`.

### Product Contract

- Keep native X post UI; do not re-render cards.
- Gate feed access behind explicit session start.
- Keep only one focused post visible during active/paused feed sessions.
- Require explicit user gestures for native actions.
- Keep telemetry local-only.
- Keep only the count visible at rest when a pointer can hover.

### Source Layout

- `src/content/index.ts`: runtime orchestration, route handling, feed lock/focus layer application
- `src/core/deck-engine.ts`: session state, focus progression, counting, limit checks
- `src/adapters/x-adapter.ts`: X-specific selectors and native action execution
- `src/adapters/x-dom.ts`: shared X card selectors for both clients, ad detection, and feed-mutation filtering
- `src/content/overlay/*`: feed chooser, reader controls, recovery and daily limit screens
- `src/settings/*`: options UI (theme, distraction filter, total daily limit, Following bypass)
- `src/content/following-bypass.ts`: Following-tab detection and bypass policy helpers
- `src/background/service-worker.ts`: storage/message API, daily-usage writes, toolbar -> options routing, background-tab open/close actions
- `src/background/session-store.ts`: per-tab session snapshot ownership and closed-tab recovery
- `src/shared/runtime-state.ts`: content-script client for worker-owned daily usage and session snapshots

### Build and Compatibility

- TypeScript + Vite multi-build
- Chrome target: `dist/chrome`
- Firefox target: `dist/firefox`
- `npm run pack` produces Chrome, Firefox, and source release ZIPs in `release/`
- Promise-based `browser.*` via `webextension-polyfill`

### Cleanup Status

- Toolbar click opens settings page directly.
- Docs are aligned with shipped behavior and deprecated-option removals.
- Codebase should stay free of unused constants/modules.
- Session-start reliability on slow-loading feed routes is maintained by retry/lazy-load handling.

### Next Steps

1. Add integration smoke tests around route transitions and counting guards.
2. Add settings E2E checks for theme and total daily limit persistence.
3. When enabling non-X adapters, expand manifest host permissions and add per-site QA.
