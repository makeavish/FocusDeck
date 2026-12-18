# FocusDeck — Store Listing Reference

> Use this file when filling out the Chrome Web Store and Firefox AMO submission forms.

---

## Extension Name

FocusDeck: Intentional Feed

## Short Description (≤132 characters)

See your X feed one post at a time. Pick how many posts to read, and the feed locks when you're done. Optional daily limit.

## Detailed Description

FocusDeck turns your X feed into a deliberate, one-post-at-a-time read. No infinite scroll.

**How it works**

• Pick 10, 20, 30 or a custom number in the feed. Chat, Notifications and the composer stay available.
• Read one post at a time in X’s own interface. Hover over the count or use Tab to reveal controls. Move with J/K or the arrow keys.
• End early or reach your target. Revisit loaded posts you’ve seen or choose Close tab.
• An optional daily limit caps posts across all sessions and resets at local midnight.
• Opening a post, thread, or media pauses the session, and coming back resumes it. Reading replies doesn't count.
• Ads are always hidden. You can also hide X's right sidebar (Search stays) and Explore, Follow, and Premium.
• Optionally, let the Following tab scroll freely without counting toward your limits.

**What FocusDeck doesn't do**

• Replace X's post UI. Posts look exactly as they do on X.
• Act on its own. Bookmark and “Not interested” use X’s own controls when you click a button or press a shortcut. They share a one-second rate limit.
• Load remote code or send data anywhere. Settings and counts stay in your browser's local storage.

**Settings**

Click the toolbar icon to open Settings. Set the daily limit and see today's count, hide distractions, let Following scroll freely, pick a theme (System, Light, or Dark), reset today’s count, and forget unfinished sessions from closed tabs.

**Keyboard shortcuts**

• J or ↓ for the next post
• K or ↑ for the previous post
• O to open the post in a background tab
• S to bookmark on X
• X to mark a post as “Not interested” on X

---

## Category

**Chrome Web Store:** Productivity
**Firefox AMO:** Privacy & Security (or Productivity if available)

## Tags

focus, productivity, digital wellbeing, screen time, feed control, intentional browsing

---

## Single Purpose Description

> Required by Chrome Web Store. This justifies the extension's access patterns.

FocusDeck has a single purpose: to gate X / Twitter feed access behind explicit focus sessions so users view posts intentionally rather than through infinite scrolling.

The extension does not use a browser-action popup because clicking the toolbar icon opens the full Settings page — the same experience Chrome provides via the context-menu "Options" entry. This avoids duplicating UI and gives users a richer settings surface (theme control, daily limit configuration, session data management) that would not fit in a small popup frame.

---

## Permission Justifications

### `storage`
Stores session configuration, theme preference, daily limits and usage counters, and session snapshots locally. No data leaves the browser.

### `tabs`
Used for four purposes only:
1. When the user clicks the toolbar icon, FocusDeck queries open tabs to check if the Settings page is already open (to re-focus it rather than opening a duplicate).
2. The "Close tab" action in the daily-limit modal removes the current tab via `tabs.remove`.
3. The `Open` action opens the focused post in an inactive background tab via `tabs.create` (same window when available).
4. To resume an unfinished session only after its original tab has closed, FocusDeck checks which tab IDs are still open via `tabs.query`. Only numeric tab IDs are compared.

No browsing history, tab URLs, or other tab metadata is collected or stored.

### Host permissions (`*://*.x.com/*`, `*://*.twitter.com/*`)
Content scripts run only on X / Twitter pages to apply the focus layer, manage session state, and support user-initiated feed actions (Open in background, Bookmark on X, Not interested) using native page context.

---

## Privacy Practices

### Data Use Disclosures (Chrome Web Store)

| Question | Answer |
|----------|--------|
| Does the extension collect personally identifiable information? | No |
| Does the extension collect health information? | No |
| Does the extension collect financial and payment information? | No |
| Does the extension collect authentication information? | No |
| Does the extension collect personal communications? | No |
| Does the extension collect location data? | No |
| Does the extension collect web history? | No |
| Does the extension collect user activity? | No* |
| Does the extension collect website content? | No |

\* FocusDeck counts posts viewed locally to enforce session and daily limits. These counters never leave the browser.

### Firefox Data Collection Permissions
`data_collection_permissions.required: ["none"]`

---

## Privacy Policy URL

`https://github.com/makeavish/FocusDeck/blob/main/docs/privacy-policy.md`

---

## Screenshots

Located in `store/screenshots/`:

| # | File | Shows |
|---|------|-------|
| 1 | `1-settings.png` | Settings with today’s count, feed preferences, appearance and local data |
| 2 | `2-blocked-posts.png` | One post with the session count below it |
| 3 | `3-daily-limit.png` | Daily limit with today’s count, Close tab and Open settings |
| 4 | `4-session-start.png` | Feed chooser with 10, 20, 30 and Custom |

Screenshots show the unpacked extension on a local example feed with fictional posts and profiles.

### Uploaded resolution
All screenshots in `store/screenshots/` are 1280×800.

---

## Support URL

GitHub Issues: `https://github.com/makeavish/FocusDeck/issues`

## Homepage URL

`https://github.com/makeavish/FocusDeck`
