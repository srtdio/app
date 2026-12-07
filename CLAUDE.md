# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Sorted: a social media operations platform for agencies. A social-media approval tool: the Approver writes a brief, the Creator drafts a post, the post moves through review to approved, rejected, or parked. Also shipped: Plan, chat scheduled send, voice note transcription, and Inbox. No post publishing or insights in the MVP.

## Commands

Node 22 (`.nvmrc`), pnpm. Run `pnpm install` first.

- `pnpm dev` - Vite dev server (needs `.env.local` with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, see `.env.example`)
- `pnpm build` - typecheck + production build to `dist/`
- `pnpm typecheck` - `tsc --noEmit` on app + node configs
- `pnpm lint` - ESLint 9 flat config
- `pnpm test` - unit tests only (root vitest config; never touches a database)
- `pnpm format` / `pnpm format:check` - Prettier
- `pnpm types:supabase` - regenerate `packages/schemas/src/supabase.generated.ts` (needs `SUPABASE_PROJECT_ID`); never edit that file by hand

- `pnpm prepush` - the fast CI checks on the files changed vs origin/main (prettier, eslint, tsc, vitest related, design ratchet, layout checks on at most 12 affected screens; WebKit e2e locally only for spec files you edited (max 3); the full e2e suite is CI's job); see `scripts/prepush.ts`

Single unit test: `pnpm exec vitest run src/lib/foo.test.ts`.

Design ratchet (CI: design-ratchet-ci.yml): `node --experimental-strip-types scripts/design-ratchet.ts [--verbose|--update]`.

iPhone/WebKit visual checks: `pnpm test:e2e` (e2e/harness)

Domain/DB suites live in `tests/<domain>/` and are NOT run by `pnpm test`. Each has its own config and CI workflow:

- `pnpm exec vitest run --config tests/<domain>/vitest.config.ts` (domains: rls, auth, posts, briefs, comments, inbox, rpc, workspace, flags, catch-up)
- Type-check a suite: `pnpm exec tsc -p tests/<domain>/tsconfig.json --noEmit`
- DB-backed specs are gated with `describe.runIf(process.env.<DOMAIN>_SUITE === '1')`; the suite config sets that env var. Under the root config they auto-skip, so the default run stays DB-free.
- The RLS suite's globalSetup boots a local ephemeral Supabase container (Supabase CLI) and applies `supabase/migrations/`; it never touches the live database.

## Architecture

pnpm workspace monorepo. Frontend is a Vite 5 + React 18 + Tailwind 3 SPA; backend is Supabase (Postgres + RLS + edge functions) plus Cloudflare Workers.

- `src/` - the SPA. `src/components/pages/` route pages (Pipeline, PCS, Briefs, Chat, Assets, Activity, Settings, Cockpit), `src/components/ui|shell|...` shared UI, `src/lib/` client logic (contexts, chat store, inbox, hooks). Deployed to Cloudflare Pages (`srtdio-app`) via `.github/workflows/deploy.yml` on push to main.
- `src/server/` - server-side code shared by Workers: `workers/` one module per Worker (chat-token, chat-agora-sync, chat-scheduled-send, chat-transcribe, asset-upload/read, avatar-upload, link-preview, og-preview), plus `assets/` upload pipeline (MIME allowlist, EXIF strip, SVG sanitize, virus scan), `cron/` scheduled handlers (catchup-send, storage-purge Workers), `middleware/` (idempotency), `logger.ts`, `trace.ts`.
- `workers/<name>/` - one `wrangler.toml` per Worker whose `main` points at `src/server/workers/<name>.ts`; secrets are Worker secrets, only binding names appear in the toml. Each Worker has its own `*-deploy.yml` workflow.
- `packages/` - domain packages imported as `@srtdio/*`, all exporting raw TS from `src/index.ts` (no build step). `schemas` is the base: Zod schemas + generated Supabase types. `rpc` wraps Supabase RPC (`callRpc`). `posts`, `briefs`, `comments`, `inbox`, `workspace`, `storage` are domain logic shared by frontend and Workers. `test-utils` holds RLS test helpers.
- `supabase/functions/ops-cockpit` - the platform operator's Cockpit API (GET mode=status|full; 404 for anyone without an active platform_operators row); the UI is `src/components/cockpit/`, lazy-loaded only when the operator flag is true.
- `supabase/` - `migrations/` (implementation truth for schema), `functions/` Deno edge functions (invite-send/accept, brand-request-send, book-call-send, demo-request-send, catchup-unsubscribe, resend-webhook), `config.toml`.

### Supabase project

Supabase project ID: movnexawfhsyuluspxoc. Pass it explicitly to every Supabase MCP call.

### Trace propagation

Every user action generates a uuid_v7 `trace_id` (`src/lib/trace.ts`) that flows FE -> Supabase -> DB RPC -> Worker -> Sentry tag. ESLint enforces the plumbing: raw `fetch` is banned (use `fetchWithTrace()` from `src/lib/fetch.ts`, which adds `X-Trace-Id`), `.rpc()` without `_trace_id` is banned (use `callRpc()` from `src/lib/rpc.ts`), and `console.*` is banned in `src/**` outside the logger files (use `logger` from `src/lib/logger.ts` or `src/server/logger.ts`; single-line JSON output).

## Invariants

- One workspace = one approver side (role key client) = one platform.
- TypeScript strict mode everywhere; no loosening of compiler flags.
- Multi-tenant isolation is enforced by Postgres RLS.
- `post.stage` is the single workflow state: draft, review, approved, parked, rejected. There is no `publish_status` field in MVP.
- Auth: JWT 60 minutes with silent refresh; no device fingerprinting.
- `trace_id` is always passed as an explicit RPC parameter, never inferred.
- Every Supabase `.rpc()` call MUST pass `_trace_id` via the `callRpc()` helper. ESLint enforces. Never `SET LOCAL`.
- Comments are stored in Postgres; Chat runs on Agora (Postgres holds a mirror in `chat_messages`).
- Inbox is a permanent surface; it is never cleared or archived away.
- Assets are versioned; old versions are retained. R2 buckets are per-workspace (`assets-{workspace_id}`), created at runtime.
- Briefs are read-only once created.
- Approval is per-post; there is no bulk approve.
- No connection-state UI anywhere (no Reconnecting/Connecting/Offline). Failures show per message only: clock while pending, 'Not sent' + retry on failure.
- AI: voice note transcription only.
- Idea bank: a concept with plan_id null, team-only unless show_to_client. Bank ideas go through the bank procs only (bank_idea_create, bank_idea_edit, bank_idea_set, plan_item_to_bank, plan_item_from_bank, plan_item_buckets_set), never plan_concept_edit or plan_item_move. Every open Bank re-reads on the bank:<workspace_id> broadcast; an own write patches the kept page through PLAN_CHANGED_EVENT, never a count read.
- Bank row tile: a picture, else the first link's picture (previewClient, asked when the row is in view), else the file glyph, else none (bankThumbOf).

## Rules for Claude Code

- pnpm prepush before every push: fast checks + layout checks for affected screens only, target under 5 min. Never render all screens or update screenshots locally. Visual CI on a PR renders only the screens its change reaches, per screen (e2e/visual/screen-files.json), at most 20 (one shard; past that, selected first then one smoke screen per area); the full set runs nightly on main (Visual nightly, 02:30 IST), which refreshes baselines and the map via one bot PR (bot/visual-baselines, "Visual baselines refresh"); never edit screen-files.json by hand. WebKit e2e locally only for spec files you edited (max 3); the full e2e suite is CI's job. Run it on the exact tree. One push per finished step. [update-visual-baselines] only on a PR's last push. A red CI run means prepush missed something: fix prepush too.
- When CI is red, read every failing job's full log and fix ALL failures in one push.
- CI budget (10 Nov 2026, after a 13-hour PR): a PR gets at most 2 CI cycles (first push + one fix push). Before a third push, stop and tell Shubham what failed and why prepush missed it. Never push while a CI run on the same head is still running; wait until every workflow on it has finished, then fix everything in one push.
- Scope freeze: a new ask that arrives while a PR is open goes in a new PR after that one merges, never onto the open PR, unless Shubham says "same PR".
- Before changing a size, gap or count, grep `e2e/visual/layout-checks*.ts`, `e2e/tests` and `src/__tests__` for the old value and update every check that asserts it in the same commit.
- A unit test with big data (hundreds of rows) must finish under 1s locally; CI is about 3x slower and times out at 5s.
- Screenshot-only commits (`e2e/visual/__screenshots__/` only, plus `e2e/visual/screen-files.json`) skip code CI when the push before was green (scripts/ci/screenshot-only.sh); without the CI App the Visual CI bot commit carries [skip ci] and gets the tested head's checks copied, so nothing runs again. Keep baseline commits screenshot-only: never mix code into them.
- Shared check files (`e2e/visual/layout-checks*.ts`, `e2e/visual/screens.spec.ts`, `src/__tests__/visual-coverage.test.ts`, playwright configs, `.github/workflows`) change in their own small PR first, merged before feature PRs that rely on them.
- One PR per prompt. Aim under 400 changed lines per PR, excluding generated files and screenshots. One feature per PR.
- Never auto-merge a PR.
- Schema changes execute via the Supabase MCP only after Shubham approves them.
- posts_list returns posts columns by name: any new posts column must be added to posts_list in the same migration, plus types regen.
- Never use `.js` or `.jsx` for application code; `.ts` and `.tsx` only.
- Never commit secrets.
- Never push to `main` directly.
- A PR that turns an e2e test red fixes it in the same PR; never merge with E2E WebKit red.
- Browser CI jobs (WebKit e2e, Visual CI, Visual nightly) run on a pinned `ubuntu-24.04`, never `ubuntu-latest`: the cached browser build and its system packages belong to one Ubuntu version (18 Nov 2026: the move to 26.04 turned every browser job red on main).
- Light and dark mode parity is required on every UI PR.
- No em-dashes in user-facing strings.
- Never put SUPABASE_SECRET_KEY or DB connection strings in frontend code or committed .env files. Server secrets live in GitHub Actions Secrets and Cloudflare Pages env only.
- All deploys go through CI to Cloudflare Pages on push to main. Never deploy locally except for emergency rollback via `wrangler pages deploy`.
- Errors flow to Sentry srtdio org: frontend project for React errors, backend project for Cloudflare Workers. Source maps uploaded in CI only.
- New API endpoints, RPC functions, and Workers must accept and propagate trace_id. Read it from the `X-Trace-Id` header on inbound, attach it to all outbound calls.
- Use logger from `src/lib/logger.ts`. No `console.*` in `src/**` outside logger files.
- Blast radius: before changing a shared function, gate, constant or wait, list every caller and screen that uses it in the PR body with what changes for each. A new wait, hold, cap or gate on a paint path states its ceiling and reason and may not stack on an existing one without stating the total.
- Speed ratchet: no PR may make a paint or tap path slower. Do not add an await, hold, gate or network read on a paint or tap path without Shubham's approval. The PR body lists the paths touched, their before/after ?paintlog marks, and what this PR made faster.
- Activity and chat arrive live by push; polling is only a safety net. No PR may make either wait for a poll.

## Design and layout (locked 6 Nov 2026; guards in `src/__tests__`, eslint designRules, `scripts/design-ratchet.ts`)

- Use a part or add a slot to it; never hand-build its frame or fork it. If no part fits, stop and ask.
- No type or alignment of your own (18 Nov 2026, after the post pictures PR): text size, weight, colour and where a line sits come only from the part (ui/ActionRow for a sheet row, ui/Text roles elsewhere). Never add font-\*, text-<size>, text-center / text-right, or a new place for a hint, count or label because it looks right; never override a role's weight or size. If a prototype's type or alignment differs from the parts, the parts win; list every difference to Shubham before building.
- Roles in visible text (9 Nov 2026): Creator (role key agency), Approver (role key client). Never 'agency' or 'client' in UI copy; role keys unchanged. A screen's create '+' always shows; without the capability it is blocked (aria-disabled, toast says who creates). Guard: `src/__tests__/role-words-guard.test.ts`.
- Parts (src/components/ui): Text, layout.ts, Card, Row, Tile, ChatCard, Composer, WritingBox (+ EmojiSheet, AddLinkSheet), HeaderBar, Toolbar, StatusDot, Sheet + SheetActions, ActionMenu + ActionMenuTrigger, Button / IconButton / PressableRow (44 tall), LoadMore, Chip (visible 32, hit 44), Tag, CountBadge, Avatar, PersonTrigger, NoResults, ErrorNote, SidePanel, PostPlaceholder.
- Lock: rawTypeSize, negativeMargin and pagePadding are ratcheted outside ui/; PENDING only shrinks; exceptions live in docs/design-exceptions.md (max 20).
- Gallery: every ui part has a page at /gallery/<Part> (e2e/gallery) listing its states and awkward cases in e2e/gallery/register.ts; a new part or state goes into the register and gallery first; guard gallery-register.test.ts.
- Type roles (ui/Text only): display (post title only), title (bar titles), heading, body, secondary, label, meta (mono, tabular), section. Max 3 roles per part. leading-_, tracking-_, text-[..] live only in ui/Text (lint error).
- Values: tailwind.config.ts holds only the allowed scale (type xs..3xl + input; 4px spacing grid, 0.5/1.5/5/7 only on sizes; radius roles; border 1/2 + named cut-out/rail; named z layers base..top; named panel widths). New exception = named token + one-line comment. No [Npx], no z-[N].
- Edges (L2): page 16 phone / 24 laptop (GUTTER), sheets 16. Inside <= outside spacing.
- Trailing rule: a trailing ⋮, chevron or X is a 44 box pulled out 12 (TRAILING_PULL) so its glyph sits on the content edge; leading back/close mirrors it (LEADING_PULL). Parts apply it, never call sites. On phone the pull also slides the glyph by its ink inset (ui/icons --ink-l / --ink-r), so the visible ink is on 16; the 44 hit box never shrinks.
- Lanes (ui/layout LANE\_\*): unread pill top centre, jump-to-latest bottom trailing above the composer, tip strip in flow above the composer; they never cover a title, a time or each other (jump-to-latest: 16 from the edge on phone, 12 on md+).
- Exit: "<" for anything opening over the app; X (IconX) only where docs/design-exceptions.md lists it. Bin to delete; "Clear" to clear or dismiss. One exit per panel. Guard: `src/__tests__/no-cross.test.ts`.
- Top bar: one bar on every tab (10 Nov 2026): full workspace name | search | sort | + | avatar via useTopbarActions; a tab without sort or + keeps their slots as empty boxes, so search and the avatar never move (Activity included). Below md: keys 36 apart on 36x44 strips (gap 0); the + is an outlined 22 square (1.75 line, radius 7, 14 glyph, no fill). md+: 44 slots gap-1; the + is a 112 x 32 Main '+ <label>'. Laptop Activity lives in the Sidebar after Chat. No search field on any screen (one exception: search inside a chat, ChatSearch.tsx); pickers search through CommandPalette pick mode. Guard: `src/__tests__/topbar-keys.test.ts`.
- Select: no Select key (10 Nov 2026); select mode starts by long-press (phone) or right-click / Shift / Cmd-click (laptop) on a row; the chip row holds only chips; ui/SelectCheck is the only select circle. Guard: `src/__tests__/one-search-select-upload.test.ts`.
- Catch up per tab (13 Nov 2026): Activity has no catch-up rows, Threads list or card stack (chips unchanged). Each tab's rows sit ABOVE its chips (ListScreen catchUp, catch-up/TabCatchUp), only while count > 0, nothing reserved at 0: "Post catch up" (Pipeline), "Brief catch up" (Briefs), "Plan catch up" then "Concept catch up" (Plan, every chip; IconBank), "Chat catch up" (unread chats, replies included); icon = the tab's nav icon. ui/ListCard solid + count, "N unread"; 12 under the bar, 16 to the chips. Tap = CatchUpScreen with only that kind at <tab>?catchup=<kind>; old Activity links redirect. "Mark N as read": phone swipe left, laptop hover/focus Tool key; no toast/Undo. One read state (lib/catch-up/tab-store): opening an item anywhere reads all its entries; a catch-up read clears Activity. Nav numbers: Activity + Chat only. Guard: `src/components/shell/topbar-activity.test.tsx`.
- Pop-ups (12 Nov 2026): one ui/toast card at a time, newest replaces; a live error card is never replaced by a non-error (it waits); the card sits 12 under the 56 top bar (safe area added), never over the bar. Guard: ToastProvider.test.tsx, e2e/tests/toast-one-under-bar.spec.ts.
- Upload: ui/UploadRing on the item and ui/PendingChip for attached files; no bars, no % text.
- States keep their footprint: Button busy keeps width; Sheet busy is on its button; Composer, upload, pending, Not sent and select mode keep row height and slots.
- Switched-off: one look, in the part: fg-3 text and icon, grey edge instead of the ink line, existing disabled fill on filled buttons. Parts keep one line and cut with an ellipsis; nothing is wider than its container.
- Lighting (flat, 7 Nov 2026): in-content surfaces flat, a --border hairline separates them; only floating layers (lit-float, lit-overlay) keep a soft shadow; all values live in the FLAT LOOK block of src/index.css; outlines lit-selected/lit-focus/lit-bad/lit-drop/lit-today only, a crisp ink line. No shadow-\*, drop-shadow, backdrop-blur, dark: at call sites. In-content surfaces flat; frames only on floating layers (8 Nov 2026): no lit-card/lit-card-muted card frame, bg-panel-2 box or dashed add box in content; rows split by hairlines (guard: `src/__tests__/flat-surfaces.test.ts` KEEP list).
- Colour: token classes only; greys + amber Review, green Approved, red errors/Reject; no violet/blue, no hex, no text-white. Contrast 4.5:1 text, 3:1 edges.
- Motion: src/lib/motion only; never fade; instant under Reduce Motion.
- Icons: ui/icons.tsx only; ICON_SIZE; stroke follows size (strokeFor). One icon per concept.
- Icon meanings: Copy = two squares (IconCopy, Square2Stack); Reply privately = bubble with arrow (IconReplyPrivately); the person icon (IconUser) = a person only.
- Words: Activity, file/Assets, Due (never Target), Review, Retry, Alerts. Zero states "{Things} show up here." Errors "Couldn't {action}. {reason}". No em-dashes. Dates via src/lib/time.ts, font-mono tabular-nums.
- Alignment (9 Nov 2026, ±1px): one text column per card/row family (every text line starts at its title/name x); photos hang left of it (a row's photo right edge = its parent picture's right edge, 12 to the text); one right edge for times, tags, unread dots and trailing keys; 44 tap height from a hit area (pseudo-element, overlay or the row itself), never visible padding on text rows, so no row looks taller than its content + its spacing step.
- Spacing (8 Nov 2026): padding/margin/gap/space steps 4 / 8 / 12 / 16 / 24 only (+ 32 and up, field-y). Same relationship = same gap everywhere; text never touches a divider (>=12 between a text block and a hairline); no empty half-rows (a second line with nothing on the left moves up). 4 stacked lines in one item; 8 tight group (chips, meta, buttons); 12 row padding; 16 heading to content, under top bar, sheet padding; 24 between sections. Tailwind has no p/m/gap/space 0.5, 1.5, 5, 7 (eslint OFF_STEP_CLASS, ratchet offGrid).
- Sizes: named constants in ui/layout.ts, guard named-sizes.test.ts.
- Phone scale and alignment (12 Nov 2026): under 768 the md / base / lg type tokens are the thread sizes (15/20, 17/20, 17/20; variables in src/index.css); the two phone columns are 16 and 64 (a bar title beside a back key starts at 64); every phone screen passes rules R1 to R13 at 390, 360 and 320 (e2e/visual/layout-checks-phone.ts, one exemption list PHONE_RULE_EXEMPTIONS).
- List tabs render through shell/ListScreen (chip row, 16 to content, gutter 16 / 24); a tab never sets those itself. All six are on it: Pipeline, Briefs, Assets, Plan, Activity whole, Chat list via listScreenChipRow + LIST*SCREEN*\* (its two panes). Guard list-screen-guard.test.ts; assertListScreenAxis asserts all six.
- List row (ui/ListCard, every list): flat, 72 tall (phone, under 768: 60 tall, 36 picture top-aligned with the title, text at x64), rows touching, no divider, no border; bleeds -mx-4 so selected/pressed fill runs edge to edge; 48 picture left (people rounded square like groups, else rounded-picture 10); line 1 title (bold unread, regular read) + time right; line 2 preview, one grey Tag, unread dot last; no preview: tag right under the time. No line 3, no ⋮.
- Chips and single-choice picks: outline pill, 36 visible / 44 tap; rest border-strong + fg-2; picked = ink line + fg, no fill; counts fg-3.
- Chips: every chip-like control (tabs, quick links, day tiles, post refs) uses Chip or the CHIP\_\* exports; no grey-filled pills. Guard: `src/__tests__/chips-flat-guard.test.ts`.
- Buttons (9 Nov 2026): every button is one level, by its job, never by its look on one screen. MAIN (variant primary; success only to approve, danger only to destroy) = the single action a screen, sheet or dialog exists to complete (Save, Send for review, Done, OK, Plan it, composer Send); one per surface, a decision pair may both be Main; solid fill, rounded-lg rectangle, right-aligned auto width in a sheet; round only for icon-only Main. BUTTON (secondary) = any other standalone action (Load more, Add files, Copy link): soft grey bg-fg/10, no border. TOOL (ghost / link) = 3+ actions in one row, an action inline beside content (Edit, Copy, Change), or dismiss/recover words (Cancel, Back, Retry, Clear, Close): no fill, no border.
- No lighting on buttons (no lit-btn-\*), no pill text buttons (shape="pill" is gone), ClearButton is a Tool (the word, no outline). Chips are filters and toggles only: never Chip for an action, never Button for a filter. Guard: `src/__tests__/button-system-guard.test.tsx`.
- Format keys: on = glyph ink only, never a tile or ring. Phone format row: X close and send are matching filled circles; mic hides while it is open. Guard: `src/__tests__/format-keys.test.ts`.
- Phone nav: centred; only the open tab shows its name (panel-3 fill, icon + name); other tabs are 44 icon slots; Chat is its own circle, open = ink pill with icon + name; always 52; it never reacts to scroll, only to a tab change. Guard: `src/components/shell/BottomTabs.test.tsx`.
- First page fills the screen: every list's first page (the server page too) is getFillCount() rows (screen height / 72 row + 1, x laptop columns, 6..40; tile grids getTileFillCount), read once per app load; each Load more adds the same count in one request (hasMore = last page came back full). Load more is ui/LoadMore only: "Load more", left aligned, no count.
- Load more: shows only when there is more under the current filter (src/lib/load-more-rule.ts), Bank and Plan included; short lists fill silently; Activity counts rows, one per notification (17 Nov 2026). Activity reads row heights by row id and keeps a row's height while it is cut off at the depth (never by position: the last row blinked on and off, 22 Nov 2026); every count read lands only if it is the newest one started (no flick back).
- Activity previews: up to 2 lines, cut at a whole word with '… Show more' (semibold fg; unfolds in place), 'Show less' after two no-break spaces folds (never glued to the text: 'less' read as 'helpless'); every Activity count comes from the inbox store, never from loaded rows.
- Card dates are words only (time.ts): due "Today", "Tomorrow", "Fri", "12 Nov"; late "2d late" in the bad token; plans "Mon" ahead, "Live", then the end day. Never "Due", "Overdue", "Starts" on a list card (the catch-up strip keeps "Due Today", see Catch-up card open).
- No ⋮ on a list card: long-press (phone) or right-click / Shift / Cmd-click (laptop) selects; actions live on the list's SelectBar (ui/SelectBar). Guard: `src/__tests__/list-card-guard.test.tsx`.
- Text: fields are ui/Input or ui/Textarea; every multi-line writing box is ui/WritingBox (modes chat / comment / field / caption: Aa format row, emoji sheet, @, Reddit-style expand); no floating format strip. Saved free text renders through parseFormat; one-line previews use stripFormat; post captions never format.
- Composer rows: row keys are a 36 circle on a 44 tall hit, 36 apart (ui/WritingBox RowKey/RowSend, ComposerTray compact +). Guard: `src/__tests__/composer-row-keys.test.ts`.
- Swipe: right = Reply, left = Delete on every message, comment and task row; one core (src/lib/chat/swipe-reply.ts); own and others' rows swipe the same. The whole row slides (photo, name, text and its Seen / Read by line; paintRowSwipe), the icon sits on the row's edge in the gap. In chat, Reply quotes the message above the box (WhatsApp, 7 Dec 2026).
- Square photos (8 Nov 2026): people, groups and workspaces are one rounded-square shape at every size (ui/Avatar avatarShapeClass, one rule). Guard: `src/__tests__/square-avatars.test.ts`.
- Work chat (8 Nov 2026, Slack way): everyone on the left, no bubbles; a group head = square photo + name + clock time, same sender within 5 min groups; own rows look the same (send states kept). Message family (11 Nov 2026, chat-type MESSAGE\_\*): photo 36 phone and tablet / 32 laptop, 12 / 8 to the text (phone text column 64), name 17 bold and text 17 / 20 (token msg) on phone, laptop sizes unchanged; the composer types in the message text's token; loading placeholders use the row's photo box and gap, so a row lands where its placeholder was. Date line (chat's DateLine, every message surface, all widths): bold fg words (17 phone, 15 laptop) on the photo's x over a 1px border hairline across the list, 16 above (0 first), 8 to the hairline, 12 under; never a pill. Chat replies (7 Dec 2026, WhatsApp): no threads in chat. Every message, replies included, sits in the chat in time order; a reply carries a grey quote of the message it answers (tap = jump to it); old thread replies show the same way (reply_to_message_id). A tap or long-press on a message opens the sheet (laptop: click or right-click the menu); Reply, or a swipe right, puts the quote strip above the box. A reply alerts everyone in the chat like any message; the chat list line has no "in thread:"; no Threads sheet, no "N threads" strip item, no replies row. Reply tip: "Tap or swipe a message to reply." / laptop "Click a message to reply."; every tip goes after 3 Got its or 3 days from sign-up (lib/chat/thread-tip.ts). Long-press sheet (order locked 11 Nov 2026, one page, every surface): six round reactions 👍 ✅ ❤️ 😂 🙏 👏 + smiley key (seven 44 circles edge to edge); tiles Reply / Forward / Add to Tasks; rows Mark unread / Edit; divider; Copy link / Copy text / Select text / Save to notes / Reply privately / Transcribe; divider; Remove file, then Delete last. No More actions row or page; a divider only between two groups that show; a long list scrolls inside the sheet under the emoji row; laptop menu: same entries as rows, kept inside the window. A thread's main message always carries the add-reaction key (replies only once they have reactions). Guards: `src/__tests__/chat-threads-guards.test.ts`, `message-family-guard.test.ts`.
- Thread view (comment threads only: post, brief, Plan, Bank): no reply gesture or Reply action inside a thread. Swipe right does nothing, the sheet has no Reply, swipe left Delete stays; the "N replies" divider carries Add to Tasks, Forward, More for the root. Open at top (13 Nov 2026, Slack, every thread: post, brief, Plan, Bank, Catch up): a thread opens at its first message, spare room below; the first photo sits 12 under the top bar (chat's gap; the root row has no top step of its own); one top bar (chat/ThreadView ThreadViewHeader: plain "<", title over the item name), Catch up's thread window included; the root is the Slack stack (photo 36 phone / 40 laptop, top-aligned head of name + time, text full width on 16 phone); title says the place (REPLY_TITLE: Chat reply / Post comment reply / Brief comment reply / Plan comment reply / Bank idea comment reply); solid reply box; the round down arrow (LatestButton, LANE_BOTTOM, 16 on phone) shows only while rows are below; keyboard down on touch except an explicit Reply; laptop focuses the box. Guards: `src/__tests__/thread-view-no-reply.test.ts`, `thread-open-guard.test.ts`.
- Search inside a chat (13 Nov 2026, WhatsApp): the chat bar's trailing search key (components/chat/ChatSearch.tsx) swaps the bar for ChatSearchField ("Search in <chat name>", Cancel, Esc) and the composer for ChatSearchSteps ("N of M", up = older, down = newer; Enter / Shift+Enter on laptop); hits are chat_message_search with p_channel_id (whole history, text + file names, keyset pages via the shared search runner), walked with the chat's own jump (quiet); hit words coloured via SearchWordsContext, the current hit ringed by SearchCurrentContext -> data-search-current (index.css). No read until a 2+ character query settles. Every comment thread (post, brief, Plan, Bank; chat/ThreadView ThreadViewFrame) has the same key, field ("Search in this thread") and step bar in the reply box's place, over its own rows on screen (useLocalSearch, localHits: word starts, text + file names; no read). Post, brief, Plan and Bank comments (13 Nov 2026, comments/CommentsSearch.tsx, used by Comments.tsx and PlanItemThread): a "Comments" row (SECTION_LABEL) with the key; the field takes the row, "N of M" the comment box's place (phone: fixed in the bottom bar's place; the post's decision bar and Plan's comment box hide); every comment and reply (searchRowsOf); every reply hit shows under its comment's replies row (peekReplies on search.hitIds, data-search-peek, SEARCH_PEEK_INDENT: photo on the comment's text column), the current one ringed, the thread stays shut, a tap opens it at that reply. Chat: every reply is in the chat, so a hit is walked to in place. Guard: `src/__tests__/chat-search-guard.test.ts`.
- Catch up: one card per item; card swipe = X axis + rotate only. Max 6deg, the stack below never moves. Item = post, brief, plan item, bank idea, chat (one card per chat, replies in order with their quotes; a tap opens the long-press sheet, Reply quotes above the box); Mark as read / Undo cover every entry of the item in one call; own actions never make a card; gone or hidden items skip silently. The queue is fixed on open. Guard: `src/__tests__/catch-up-guards.test.ts`.
- Catch-up cards live only in a tab's catch up; notifications and Activity rows open the real place (9 Nov 2026).
- Activity Mark all as read (7 Dec 2026): the words on the first day heading only, right (link Tool, absolute over the line so the heading keeps its height, words on the times' edge), only while unread; one inbox_mark_all_read for every chip; no toast/Undo; never in the top bar.
- Activity rows are ui/ListCard rows in PlanTabList's section frame, one row per notification (17 Nov 2026, no 'N new' chip); laptop is one LIST_CARD_STACK column, max-w-activity (720), on the chips' left edge, never the list-card grid; no Activity-only spacing.
- Mentions (13 Nov 2026, Slack way): every @name bold, never a box (mentionClass; mine in ink, `mention-me`); a message or comment that mentions me gets the row tint + 4px left bar (MENTION_ME_ROW, `mention-me-row`, tokens --mention-row-bg/-bar: light ink 9% + ink bar, dark warm amber + gold bar), on chat, threads, post/brief/Plan/Bank comments and Catch up rows (CatchUpRows mentionRuns from catchUpText labels; a reply sent from Catch up shows "@name" at once). Guards: `work-chat-threads.test.tsx` L8, `catch-up-mentions.test.tsx`.
- Reactions: ui/ReactionChips everywhere text lives, never in Activity; drawer = EmojiSheet titled 'Add reaction'; reactions never notify.
- Card name row + ⌄ menu (Open <kind>, Copy link); no Mute, no Star. Read-only cards: no edit, no resolve.
- Catch-up card open (13 Nov 2026; 16 Nov Slack fill): a card reads from its first unread row (body.ts unreadSinceOf, up to CATCH_UP_UNREAD_MAX, plus one page before), so the New line always exists; too long: New line at the top; all fits: from the top, spare room below; else the new part ends in view (snapToRowTop moves down, never cuts the newest row). Comment, Plan/Bank and chat photos and files show under the row text (CatchUpRows RowFiles, chat's MessageAttachments; tap = the card lightbox). Context strip: "<Kind>" label, then "Due Today" (the one card that keeps "Due", in the preview's secondary role, not mono), "·", preview; gaps 8. Guard: screen catch-up-brief-new-line measures both.
- Long text >6 lines: a quiet "more" opens a bordered window that scrolls itself. Links shortened (host/…/last part). Names ≤25 (users_display_name_max25; inputs count from 20).
- Behaviour: hide what a person can't do; Delete = UndoStrip; ⋯ menus = ActionMenu (Open, Copy link, others, Delete last); decisions only via PostDecisionBar; phone vs laptop via useIsLaptop; svh/dvh only.
- Speed: first paint from what the device holds; no new await, hold, gate or read on a paint or tap path; parts are pure render.
- Scrollers: a box with overflow-y-auto that holds bleeding rows (-mx-4) also sets overflow-x-hidden, or a trackpad swipe slides it sideways (post page comments column, 17 Nov 2026).
- Pinned exit bar: every HeaderBar with a back "<" on a screen that opens over the app stays pinned while the page scrolls (phone page mode: sticky at --shell-sticky-top, safe area kept).
- Annotations: caption highlight only, ink never gold: selecting caption text drops the quote into the comment box; the highlight is an fg underline, the comment's quote chip an fg rail; no numbers; a tap on either jumps to the other. No photo pins.
- Post pictures (18 Nov 2026): a strip (pictures side by side, each whole at its own shape, free slide; no dots, counter or scroll bar; laptop arrow keys on its edges). Tools: Add, Arrange, v{n}. Arrange (pcs/ArrangeSheet: hold, right-click or the tool) reorders and removes, saved once on Done (one gallery_set, one version). A tap opens the picture full screen over the post (PostLightbox fullScreen: solid dark page on z-dock so sheets and Undo show above it; top bar "<", "2 of 6", Download; laptop arrows; tap beside the picture, swipe down or Esc closes); the creator's keys under it are the words Replace and Remove, never icons. Briefs and chat's post sheet keep the in-flow viewer. Add and Replace open pcs/AddSourceSheet (Photo or video, Document, Assets); new files land last. The New post sheet keeps its own carousel. Guards: `PostGallery.b26.test.tsx`, `PostLightbox.test.tsx`.
- Comment and slot composers = chat composer: leading "+" tray with Photos, File, Assets only; no paper clip.
- Comments (11 Nov 2026): post and brief comments are a chat with threads, drawn only by chat's parts (ThreadCommentRow, MessageActionMenu, RepliesRow, ThreadViewFrame, Composer); tap, swipe right or "N replies" opens the thread; no action bar, no Reply word, no checkpoints or ticks; every comment and reply notifies every active member. A thread opens at its first message (Open at top, 13 Nov 2026, see Thread view); laptop: the thread takes the comments' place and fills beside the post (post right + 24 to the window edge, min 380, post never moves); the post's bar ends at the panel's left edge, so the thread's "<" and title are never covered. Replies bar: Add to Tasks, Forward, three dots; Forward (bar and sheet tile) opens chat's picker and sends one chat message with the comment's text and its files as stored (forwardComment, shared with catch up). Guards: `src/__tests__/comments-as-chat-guards.test.ts`, `comments-chat-parity.test.tsx`.
- New lines on comments (13 Nov 2026): posts, briefs, Plan and Bank comments draw chat's UnreadDivider: "New" above the first unread top-level comment by someone else, "New reply" above each older top-level comment with an unread reply (lib/inbox/new-lines.ts newLinePlaces); marks from inbox_unread_comment_marks via the shell's unread read, held for the open screen (useEntityNewMarks), never a read on open; the screen opens on the first line (useLandOnNewLine, no tint; a comment link wins). Guard: `src/__tests__/new-lines-guard.test.ts`.
- Plan item, concept, bank idea and Plan notes threads draw with chat's parts (MessageBubble, swipe core, MessageActionMenu, Not sent + Retry); never hand-build a plan comment row. Add to Tasks works as on post comments (13 Nov 2026): creators only, menu row and replies-bar key, CommentTaskSheet source 'plan' (plan_item_comment_task_create), Task tag under the comment.
- Homepage and /demo type (13 Nov 2026): Montserrat only (self-hosted, home.css; 800 headlines, 600 sub-headlines/labels/buttons, 400 body); black and white text, no grey; every heading and paragraph's copy goes through keepLastWords (home/no-orphan.ts) so no word sits alone on a last line, the hero h1 excepted. Guards: `src/components/home/home-type.test.tsx`, home-pages.spec.ts type tests.
- Every UI change: light + dark parity, visual baselines + layout checks (e2e/visual/layout-checks.ts) updated in the same PR; each UI PR adds or extends a check that MEASURES text column, right edge and text-to-hairline on its screens (assertAlignment, phone + laptop, light + dark) and fails CI on a breach; a screenshot alone is not proof. data-induction targets keep the tour working.

## Canonical living docs

- Canonical docs live in `docs/`: `pr-list.md` (PR list, referenced by full title only, no numbers, no slugs), `prd.md` (PRD, decisions only), `schema.md` (live DB snapshot from Supabase project movnexawfhsyuluspxoc). Read these before planning any work; they outrank memory and prior chat context.
- Schema changes: after executing SQL via Supabase MCP and verifying via `information_schema`, regenerate `docs/schema.md` in the same migration PR so the snapshot stays current. The PR prompt will say `Schema already applied. Do NOT execute.`

## Test site (dev server)

- https://test.srtdio-app.pages.dev is the permanent test site. Cloudflare hosts it (Pages alias `test`, plus Worker preview versions `test-<worker>` for avatar-upload, asset-upload, asset-read, chat-token, chat-transcribe). It uses the Supabase project above; the production deploy is untouched.
- Every push to an open PR updates it automatically via `.github/workflows/preview-deploy.yml` (about 3 minutes). The latest push to any PR wins.
- After pushing, give the PR URL. The test site updates on its own in about 3 minutes; do not wait for it or confirm it.
- Never ask Shubham to merge a PR he has not checked on the test site and approved.

## How to handoff

After pushing, reply with the exact PR URL: `https://github.com/srtdio/app/pull/[N]`.

## Decision test before adding to this file

"Does this prevent a real mistake that has happened or is likely?" If no, do not add it.
