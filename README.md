<p align="center">
  <img src="src/icons/icon.svg" alt="FocusDeck icon" width="96" height="96">
</p>

# FocusDeck: Intentional Feed

See your X feed one post at a time. Choose how many posts you want, read them, and the feed locks again.

[![Install on Firefox](https://img.shields.io/badge/Install%20on-Firefox-FF7139?style=for-the-badge&logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/en-US/firefox/addon/focusdeck-intentional-feed/)
[![Install on Chrome](https://img.shields.io/badge/Install%20on-Chrome-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/focusdeck-intentional-fee/pnfjneofemgjgapbomggpgpkedocpibp?hl=en)

<p align="center">
  <img src="store/screenshots/4-session-start.png" alt="Session prompt asking how many posts to read" width="45%">
  <img src="store/screenshots/2-blocked-posts.png" alt="One focused post with the session counter" width="45%">
</p>
<p align="center">
  <img src="store/screenshots/3-daily-limit.png" alt="Daily limit reached in the feed column" width="45%">
  <img src="store/screenshots/1-settings.png" alt="Settings page" width="45%">
</p>

## How it works

- **Choose a session.** Pick 10, 20, 30 or a custom number of posts. The choices adjust to what’s left today. The feed stays covered while you choose. You can still open Chat, Notifications or the composer.
- **Read one post at a time.** The count below the post tracks how many different posts you’ve seen. Hover over it or use Tab to reveal the controls. Touch devices show the controls all the time.
- **Take a detour.** Open a thread or media and return to the same post if it’s still loaded. Replies and repeat visits within a session don’t count.
- **Finish when you’re ready.** Choose **End** or reach your target. You can scroll back through posts you’ve already seen while X keeps them loaded. New posts stay hidden. **Close tab** is a separate action.
- **Come back later.** Reloading restores your post when it’s available. If the feed has changed or you reopen a closed session, choose **Resume session** or **End session**. Resume goes straight to your last post or the first new one.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `J` / `↓` | Next post |
| `K` / `↑` | Previous post |
| `O` | Open the post in a background tab |
| `S` | Bookmark on X |
| `X` | Mark the post as “Not interested” on X |

Hover over the count or use Tab to reveal **Open** and **Not interested**. Open uses a background tab. Not interested sends feedback immediately. Use X’s **Undo** to reverse it. **More actions** has Bookmark and Settings. Existing bookmarks stay in place. Bookmark and feedback commands share a one-second rate limit.

## Settings

Open Settings from the toolbar icon, the chooser’s gear or **More actions**.

- **Daily limit** starts at 100 posts across all tabs and resets at local midnight. Edit the number and choose **Apply**, or switch the limit off and confirm. **Cancel** discards a draft.
- **Hide distractions** hides Explore, Follow, Premium and the sidebar while keeping Search. Ads are always hidden.
- **Let Following scroll freely** exempts the Following tab from sessions and counting.
- **Appearance** offers System, Light and Dark. These preferences save immediately.
- **Local data** lets you reset today’s count, forget unfinished sessions from closed tabs or restore default preferences. Each action asks for confirmation. Open sessions and posts already counted but waiting to be shown are protected from **Forget**.

Preferences, session IDs and counts stay in your browser. FocusDeck has no analytics or account. Bookmark and feedback actions use X’s own controls.

## What's new

### 1.1.3

- Scroll back through posts you’ve seen after you finish a session or hit your daily limit. The controls follow the post you’re reading. New posts stay hidden and your count stays the same.

### 1.1.2

- The reading controls sit closer to the bottom so you can see more of each post. They stay clear of X’s navigation and your phone’s gesture area.

### 1.1.1

- Resume once to return to your last post or continue with a new one if X refreshed the feed.
- Hover over the count or use Tab to reach Open and Not interested. The X shortcut also sends feedback directly. Use X’s Undo to reverse it.
- One count and a short progress line show how many different posts you’ve seen, even when you go back.

### 1.1.0

- Open Chat, check Notifications or write a post without starting a session, even at the daily limit.
- Only the count stays visible below the post. Hover over it or use Tab to reveal the controls. On touchscreens the buttons stay visible.
- End a session and revisit posts you’ve already seen. Closing the tab is a separate choice.
- Return from photos and threads to the same post. If a post disappears, FocusDeck asks before counting a replacement.
- Settings save preferences immediately. Changes to the daily limit take effect when you choose Apply.

### 1.0.4

- Sessions start again on X feeds that mark posts as articles, including the layout seen in Zen.

### 1.0.3

- FocusDeck works with X's redesigned website again: the feed locks, sessions start, posts count, and Save, Hide, and ad hiding work.
- X moved Bookmarks to its History page, so FocusDeck now manages that page, including its Likes tab.
- FocusDeck's shortcuts no longer also trigger X's own shortcuts for the same keys.

### 1.0.2

- X posts count once as they load. Scrolling inside a post or leaving a tab in the background no longer uses extra views.
- At the daily limit, you can finish the current post and revisit posts from that session. New feed tabs still offer to close.
- Reloading a tab restores its own session. If another tab temporarily holds the last daily slot, FocusDeck retries automatically.

### 1.0.1

- Switching from Following to For You shows the session prompt again when no session is running.

### 1.0.0

- Redesigned session prompt, daily-limit dialog, session counter, and Settings page, with light and dark themes.
- Session and daily-limit dialogs work from the keyboard and are announced to screen readers.
- Posts left behind after a session show a lighter locked state.
- Daily counts stay accurate across tabs, and open tabs pick up midnight resets and limit changes.
- Closed gaps that let unseen posts show without counting: video playback, resuming, recycled posts, and returning from Following.
- Sessions in one tab no longer resume, overwrite, or clear another open tab's session.
- Save no longer removes an existing bookmark.
- After FocusDeck updates, open X tabs go back to normal instead of staying locked until you reload them.

### 0.3.0

- Optional distraction filter for X's sidebar and left menu.
- Optional Following-tab bypass.
- More reliable `Open` for X article posts.

## Development

```bash
npm install
npm run build        # dist/chrome and dist/firefox
npm test
npm run typecheck
```

Load the unpacked build:

- **Chrome:** `chrome://extensions` → Developer mode → Load unpacked → `dist/chrome`
- **Firefox:** `about:debugging#/runtime/this-firefox` → Load Temporary Add-on → `dist/firefox/manifest.json`

`npm run release && npm run pack` writes the Chrome, Firefox, and source ZIPs to `release/`.

FocusDeck runs on `x.com` and `twitter.com`. Chrome MV3 is the primary target; Firefox builds from the same code. Adapter stubs for HN, Reddit, and LinkedIn are in the repo but not active.

Docs: [architecture](docs/architecture.md), [privacy policy](docs/privacy-policy.md).

### Manual test checklist

- Check both X layouts with the unpacked Chrome and Firefox builds. Keep Chat, Notifications and the composer usable before starting and at the daily limit.
- Clear Custom and type `3`. Check the button says **Read 3 posts**. Delay the timeline and verify the draft survives Retry.
- Use the mouse, touch and keyboard to move between posts. Check long posts, zoom, a screen reader, reduced motion and dark mode. During a session only the focused post should be readable.
- Open a thread and go back while X is still repainting. Replies must never count. Resume a closed session with the last post missing. One click should open a new post and count it once.
- Check the bookmark command on an already saved post. Check that both the button and the X shortcut send feedback once and leave X’s Undo accessible.
- End early, reach the target and hit the daily cap. Scroll back through seen posts and use the arrows. Check the count stays fixed, new posts stay hidden and repeated Next leaves the tab open.
- Race two tabs for the last view. Reset the count and check that completed sessions stay finished. Verify midnight and limit edits update open tabs.
- Try a daily limit draft while changing appearance and Following. Cancel it and check the saved limit. Forget closed sessions and verify an open tab is unaffected.
- Check ad hiding, distraction controls and the toolbar shortcut to Settings.

## Firefox reviewer build instructions

For AMO source review.

**Environment:** macOS or Linux, Node.js 22.x, npm 10+ (`node -v`, `npm -v`). Node is available from https://nodejs.org/.

**Build:**

```bash
npm ci
npm run release:firefox
```

`release:firefox` runs `RELEASE=1 npm run build:firefox`, which runs `tsx scripts/build.ts firefox`.

**Outputs:**

- `dist/firefox/manifest.json` and `dist/firefox/content.js`
- `release/focusdeck-firefox-v1.1.3.zip` with `npm run pack:firefox`
- `release/focusdeck-source-v1.1.3.zip` with `npm run pack:source` or `npm run pack`

All source is human-readable (`.ts`, `.html`, `.css`). Minified files are generated only in `dist/` during the build.
