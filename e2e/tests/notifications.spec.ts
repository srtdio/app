import { expect, test, type Page } from '@playwright/test';
import { expectMinTouchTarget } from '../helpers/touch-target';
import { expectButtonsMeetSystem } from '../helpers/button-system';
import { installHarnessNetwork, type HarnessNetwork } from '../fixtures/harness-routes';
import {
  DM_CHANNEL,
  ME,
  MENTION_PREVIEW,
  PEER,
  PEER_NAME,
  WORKSPACE_ID,
  type ChatWorld,
} from '../fixtures/chat-data';

// Notifications (the bell merged into Activity): the top bar's Notifications
// button and its merged badge, the page and its chips (Mentions takes the chat
// mention, Plans the plan alerts). The real app tree runs against fixture data
// in both colour schemes; Linux WebKit approximates iOS WebKit, it is not iOS.

const PLAN_ALERT_ID = '0190f200-0000-7000-8000-0000000000a1';
const PLAN_ALERT_PLAN = '0190f200-0000-7000-8000-0000000000a2';
const PLAN_ALERT_TITLE = 'Diwali week';
const BRIEF_ENTRY_ID = '0190f200-0000-7000-8000-0000000000d1';
const BRIEF_ID = '0190f200-0000-7000-8000-0000000000d2';
const BRIEF_TITLE = 'Festive drop launch brief';
const FILES_ENTRY_ID = '0190f200-0000-7000-8000-0000000000e1';
const FILES_FIRST = 'launch-deck.pdf';

function expectClean(network: HarnessNetwork): void {
  expect(network.blocked, 'blocked non-fixture requests').toEqual([]);
  expect([...new Set(network.unmatched)], 'unrecognised fixture requests').toEqual([]);
}

/** One unread inbox row for the viewer (ME), created `agoMs` ago. */
function inboxRow(
  id: string,
  eventType: string,
  over: Record<string, unknown>,
  agoMs: number,
): Record<string, unknown> {
  return {
    id,
    user_id: ME,
    actor_user_id: null,
    workspace_id: WORKSPACE_ID,
    event_type: eventType,
    entity_type: 'chat_channel',
    entity_id: DM_CHANNEL,
    scope: 'people',
    scope_key: DM_CHANNEL,
    tier: 'active',
    payload: {},
    read_at: null,
    snoozed_until: null,
    email_sent_at: null,
    deleted_at: null,
    created_at: new Date(Date.now() - agoMs).toISOString(),
    ...over,
  };
}

/** A plan alert (plan_opened by the DM peer). */
function seedAlerts(world: ChatWorld): void {
  (world.tables.inbox_entries ??= []).push(
    inboxRow(
      PLAN_ALERT_ID,
      'plan_opened',
      {
        actor_user_id: PEER,
        entity_type: 'plan',
        entity_id: PLAN_ALERT_PLAN,
        scope: 'posts',
        scope_key: PLAN_ALERT_PLAN,
        payload: { plan_id: PLAN_ALERT_PLAN, plan_title: PLAN_ALERT_TITLE },
      },
      120_000,
    ),
  );
}

/** The Notifications card of one event type. */
const card = (page: Page, eventType: string) =>
  page.locator(`[data-activity-event="${eventType}"]`);

test(
  'the phone tab bar Activity tab and merged badge open Notifications; the chips; light and dark',
  { tag: '@theme' },
  async ({ page }, testInfo) => {
    const network = await installHarnessNetwork(page);
    seedAlerts(network.world);

    // On phone Activity is the last tab in the floating pill (the top bar's
    // button is laptop only); its badge counts every unread row: the seeded
    // chat mention and the plan alert.
    await page.goto('/chat');
    const button = page.locator('nav [data-activity-tab]');
    await button.waitFor({ state: 'visible', timeout: 15_000 });
    await expect(button).toHaveCount(1);
    await expect(page.locator('header [data-notifications-button]')).toBeHidden();
    expectMinTouchTarget(await button.boundingBox());
    await expect(button).toHaveText('2');
    await expect(button).toHaveAttribute('aria-label', 'Activity, 2 unread');
    await expect(page.locator('[data-bell-button]')).toHaveCount(0);

    await button.click();
    await expect(page).toHaveURL(/\/notifications$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Activity' })).toBeAttached();
    await expect(button).toHaveAttribute('aria-current', 'page');

    // All: the chat mention and the plan alert, as cards.
    await expect(card(page, 'mention')).toContainText(`${PEER_NAME} mentioned you`);
    await expect(card(page, 'mention')).toContainText(MENTION_PREVIEW);
    await expect(card(page, 'plan_opened')).toBeVisible();

    // The chips (their order is a unit check): All, Unread, Mentions, the
    // counted ones carrying their counts. Briefs and Plans are gone.
    const chipRow = page.locator('[data-activity-chips]');
    for (const name of ['All', 'Unread 2', 'Mentions 1']) {
      await expect(chipRow.getByRole('button', { name, exact: true })).toBeVisible();
    }
    for (const name of ['Briefs', 'Plans']) {
      await expect(chipRow.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    // Catch up per tab (13 Nov 2026): Activity has no catch-up rows (no Catch
    // up, no Threads), even with unread; the rows live on each tab.
    await expect(page.locator('[data-list-card-solid]')).toHaveCount(0);
    await expect(page.locator('[data-shell="lead"], [data-shell="catch-up"]')).toHaveCount(0);
    await expect(
      page.locator(
        '[data-activity-lead-row], [data-topbar-count], [data-topbar-pulse], [data-topbar-catch-up], [data-topbar-threads]',
      ),
    ).toHaveCount(0);
    // Mark all as read (7 Dec 2026): the words on the first day heading, once.
    await expect(page.locator('[data-activity-mark-all]')).toHaveCount(1);
    // Measured: the words end on the times' right edge (+-1), the hit is 44
    // tall, and the heading keeps its own height (the first row does not move).
    const markAll = await page.locator('[data-activity-mark-all]').boundingBox();
    const time = await page.locator('[data-list-card-time]').first().boundingBox();
    const heading = await page.locator('[data-activity-heading]').first().boundingBox();
    const head = await page.locator('[data-activity-head]').boundingBox();
    const ink = await page.locator('[data-activity-mark-all]').evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().right;
    });
    expect(markAll?.height).toBe(44);
    expect(Math.abs(ink - ((time?.x ?? 0) + (time?.width ?? 0)))).toBeLessThanOrEqual(1);
    expect(Math.abs((head?.height ?? 0) - (heading?.height ?? 0))).toBeLessThanOrEqual(1);
    // Snooze is gone: no Snoozed chip.
    await expect(page.getByRole('button', { name: /^Snoozed/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Upcoming', exact: true })).toHaveCount(0);

    // Mentions: the chat mention, nothing else.
    await page.getByRole('button', { name: 'Mentions 1', exact: true }).click();
    await expect(card(page, 'mention')).toContainText(`${PEER_NAME} mentioned you`);
    await expect(card(page, 'plan_opened')).toHaveCount(0);

    // All: the plan alert, in the bell's words.
    await page.getByRole('button', { name: 'All', exact: true }).click();
    // The plan's row names the plan; the alert is its preview line.
    await expect(card(page, 'plan_opened').locator('[data-activity-preview]')).toContainText(
      new RegExp(`${PEER_NAME}\\s*Opened ${PLAN_ALERT_TITLE} for approvers`, 'i'),
    );
    const scheme = testInfo.project.use.colorScheme ?? 'dark';
    await page.screenshot({ path: testInfo.outputPath(`notifications-${scheme}.png`) });
    expectClean(network);
  },
);

/** A brief_created row (its brief seeded) and an assets_deleted row naming three files. */
function seedTiles(world: ChatWorld): void {
  const now = new Date().toISOString();
  (world.tables.briefs ??= []).push({
    id: BRIEF_ID,
    workspace_id: WORKSPACE_ID,
    number: 4,
    title: BRIEF_TITLE,
    status: 'open',
    created_by: PEER,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  });
  (world.tables.inbox_entries ??= []).push(
    inboxRow(
      BRIEF_ENTRY_ID,
      'brief_created',
      {
        actor_user_id: PEER,
        entity_type: 'brief',
        entity_id: BRIEF_ID,
        scope: 'briefs',
        scope_key: BRIEF_ID,
        payload: { title: BRIEF_TITLE },
      },
      90_000,
    ),
    inboxRow(
      FILES_ENTRY_ID,
      'assets_deleted',
      {
        actor_user_id: PEER,
        entity_type: 'workspace',
        entity_id: WORKSPACE_ID,
        scope: 'everything',
        scope_key: WORKSPACE_ID,
        payload: {
          count: 3,
          actor_role: 'agency',
          // The first file has no version left to preview: its tile is the text tile.
          files: [
            { asset_version_id: null, filename: FILES_FIRST, mime_type: 'application/pdf' },
            { asset_version_id: null, filename: 'hero.png', mime_type: 'image/png' },
            { asset_version_id: null, filename: 'teaser.mov', mime_type: 'video/quicktime' },
          ],
        },
      },
      30_000,
    ),
  );
}

test('fix 3: at 390px the chip row ends with a full gutter after Mentions and no fade', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const network = await installHarnessNetwork(page);
  await page.goto('/notifications');
  const row = page.locator('[data-activity-chips]');
  await row.waitFor({ state: 'visible', timeout: 15_000 });
  const maskOf = () =>
    row.evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-mask-image'));

  // While chips remain past the right edge the row fades there.
  const overflows = await row.evaluate((el) => el.scrollWidth - el.clientWidth > 2);
  if (overflows) await expect.poll(maskOf).not.toBe('none');

  // Scroll to the end inside the poll: the chip counts can land after the
  // first scroll and widen the row, so each try scrolls to the new end.
  await expect
    .poll(async () => {
      await row.evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
      });
      return maskOf();
    })
    .toBe('none');

  // Mentions is the last chip (Snoozed, Briefs and Plans are gone).
  const last = row.getByRole('button', { name: /^Mentions\b/ });
  await expect(last).toBeVisible();
  const box = await last.boundingBox();
  if (box === null) throw new Error('Mentions chip has no box');
  // The trailing spacer plus the chip gap: a 16px right gutter, like the left one.
  expect(Math.floor(box.x + box.width)).toBeLessThanOrEqual(390 - 16);
  expectClean(network);
});

test('fix 6 and 30 on ui/ListCard: a brief row shows the brief icon picture; deleted files name the files', async ({
  page,
}) => {
  const network = await installHarnessNetwork(page);
  seedTiles(network.world);
  await page.goto('/notifications');

  const brief = card(page, 'brief_created');
  await expect(brief).toBeVisible({ timeout: 15_000 });
  await expect(brief).toContainText(BRIEF_TITLE);
  const briefPicture = brief.locator('[data-list-card-picture="icon"]');
  await expect(briefPicture).toBeVisible();
  const briefBox = await briefPicture.boundingBox();
  if (briefBox === null) throw new Error('brief picture has no box');
  // The row picture is 48 from 768 (ROW_PICTURE), 36 under it (ROW_PICTURE_PHONE).
  const rowPicture = (page.viewportSize()?.width ?? 0) < 768 ? 36 : 48;
  expect(Math.round(briefBox.width)).toBe(rowPicture);
  expect(Math.round(briefBox.height)).toBe(rowPicture);
  await expect(brief.locator('[data-activity-scope-tag]')).toHaveText('Brief');

  const files = card(page, 'assets_deleted');
  await expect(files).toContainText(`${PEER_NAME} deleted 3 files`);
  await expect(files).toContainText(FILES_FIRST);
  await expect(files).toContainText('Also hero.png and teaser.mov');
  await expect(files.locator('[data-list-card-picture]')).toBeVisible();
  expectClean(network);
});

test('Notifications: every button is 44 tall with an 8px radius or round', async ({ page }) => {
  const network = await installHarnessNetwork(page);
  seedAlerts(network.world);
  await page.goto('/notifications');
  await expect(page.getByRole('heading', { level: 1, name: 'Activity' })).toBeAttached({
    timeout: 15_000,
  });
  await expect(card(page, 'plan_opened')).toBeVisible();
  await expectButtonsMeetSystem(page);
  expectClean(network);
});

// Type roles on Notifications (design rules, locked 24 Oct 2026): no visible
// title bar (the h1 is sr-only, as Pipeline, Briefs, Assets and Plan show none), a day bucket
// label is a section label (12px/600, uppercase), a card's preview line is
// the secondary role at 13px (ui/ListCard) and its time is meta at 12px.
test(
  'Notifications type roles: no visible title, section label 12px uppercase, preview 13px, meta 12px',
  { tag: '@theme' },
  async ({ page }) => {
    const network = await installHarnessNetwork(page);
    seedAlerts(network.world);
    await page.goto('/notifications');
    const typeOf = (locator: ReturnType<Page['locator']>) =>
      locator.evaluate((el) => {
        const s = getComputedStyle(el);
        return { size: s.fontSize, weight: s.fontWeight, transform: s.textTransform };
      });

    const header = page.getByRole('heading', { level: 1, name: 'Activity' });
    await expect(header).toBeAttached({ timeout: 15_000 });
    const headerBox = await header.boundingBox();
    expect(headerBox === null || headerBox.height <= 1).toBe(true);

    const mention = card(page, 'mention');
    await expect(mention).toContainText(MENTION_PREVIEW);
    const label = page.locator('section', { has: mention }).locator('h2').first();
    const labelType = await typeOf(label);
    expect(labelType.size).toBe('12px');
    expect(labelType.weight).toBe('600');
    expect(labelType.transform).toBe('uppercase');

    // ui/ListCard: the preview is the secondary role (15/20 under 768, 13/18 from 768).
    const body = mention.locator('[data-list-card-preview]').first();
    await expect(body).toContainText(MENTION_PREVIEW);
    expect((await typeOf(body)).size).toBe(
      (page.viewportSize()?.width ?? 0) < 768 ? '15px' : '13px',
    );

    const meta = mention.locator('[data-activity-time]').first();
    expect((await typeOf(meta)).size).toBe('12px');
    expectClean(network);
  },
);

test(
  'Activity: floating tab bar on phone, Sidebar on laptop @desktop',
  { tag: '@theme' },
  async ({ page }) => {
    const network = await installHarnessNetwork(page);
    seedAlerts(network.world);
    await page.goto('/pipeline');
    const viewport = page.viewportSize();
    if (viewport === null) throw new Error('no viewport');
    const header = page.locator('header [data-notifications-button]');
    const tab = page.locator('nav [data-activity-tab]');
    if (viewport.width >= 768) {
      // Laptop: Activity is the Sidebar's last item (10 Nov 2026), not in the top bar.
      await expect(page.locator('aside [data-sidebar-activity]')).toBeVisible({ timeout: 15_000 });
      await expect(header).toHaveCount(0);
      await expect(tab).toBeHidden();
      await expect(page.locator('[data-tab-pill]')).toBeHidden();
      expectClean(network);
      return;
    }
    await expect(tab).toBeVisible({ timeout: 15_000 });
    await expect(header).toBeHidden();
    // Search | sort | "+" | avatar, packed once Activity is out of the top bar.
    const search = await page
      .locator('header')
      .getByRole('button', { name: 'Search' })
      .boundingBox();
    const sort = await page.locator('[data-topbar-slot="sort"]').boundingBox();
    const primary = await page.locator('[data-topbar-slot="primary"]').boundingBox();
    const avatar = await page.getByRole('button', { name: 'Account menu' }).boundingBox();
    if (search === null || sort === null || primary === null || avatar === null) {
      throw new Error('top bar not laid out');
    }
    expect(sort.x - (search.x + search.width)).toBeLessThanOrEqual(8);
    expect(avatar.x - (primary.x + primary.width)).toBeLessThanOrEqual(8);

    // Flat look (7 Nov 2026): the dock is centred, only as wide as its tabs
    // (never edge to edge), 16px above the bottom (no home indicator inset
    // here), always 52.
    const nav = page.locator('nav[data-undo-anchor]');
    const row = await nav.boundingBox();
    const pill = await page.locator('[data-tab-pill]').boundingBox();
    const chat = await page.locator('[data-chat-tab]').boundingBox();
    if (row === null || pill === null || chat === null) throw new Error('tab bar not laid out');
    const leftGap = row.x;
    const rightGap = viewport.width - (row.x + row.width);
    expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(1);
    expect(leftGap).toBeGreaterThan(12);
    expect(viewport.height - (row.y + row.height)).toBeCloseTo(16, 0);
    expect(pill.height).toBeCloseTo(52, 0);
    expect(chat.width).toBeCloseTo(52, 0);
    expect(chat.height).toBeCloseTo(52, 0);
    expect(chat.x - (pill.x + pill.width)).toBeCloseTo(8, 0);
    for (const link of await page.locator('[data-tab-pill] a').all()) {
      expectMinTouchTarget(await link.boundingBox());
    }
    // Only the open tab shows its name (11 Nov 2026): Pipeline is wider than
    // 44 and carries the word; every other tab is a 44 icon slot.
    const active = page.locator('[data-tab-pill] a[aria-current="page"]');
    await expect(active).toContainText('Pipeline');
    await expect(active).toHaveAttribute('aria-label', 'Pipeline');
    const activeBox = await active.boundingBox();
    expect(activeBox?.height).toBeCloseTo(44, 0);
    expect(activeBox?.width).toBeGreaterThan(44);
    await expect(page.locator('nav [data-tab-name]')).toHaveCount(1);
    expect((await tab.boundingBox())?.width).toBeCloseTo(44, 0);

    // Scroll down and back up: the nav never reacts (12 Nov 2026). The nav,
    // the pill, Chat and the open tab's name stay put (within 0.5px). A small
    // scroller of its own scrolls, so the page's length never matters.
    const scrollProbe = async (top: number): Promise<void> => {
      await page.evaluate(async (to) => {
        let el = document.querySelector<HTMLElement>('[data-dock-probe]');
        if (el === null) {
          el = document.createElement('div');
          el.setAttribute('data-dock-probe', '');
          el.style.cssText =
            'position:fixed;top:0;left:0;width:1px;height:40px;overflow:auto;pointer-events:none';
          const tall = document.createElement('div');
          tall.style.height = '2000px';
          el.appendChild(tall);
          document.body.appendChild(el);
        }
        el.scrollTop = to;
        await new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        );
      }, top);
    };
    const name = page.locator('nav [data-tab-name]');
    const dockBoxes = async () =>
      Promise.all([
        nav.boundingBox(),
        page.locator('[data-tab-pill]').boundingBox(),
        page.locator('[data-chat-tab]').boundingBox(),
        name.boundingBox(),
      ]);
    const expectSameBoxes = async (
      before: Awaited<ReturnType<typeof dockBoxes>>,
    ): Promise<void> => {
      const after = await dockBoxes();
      for (const [i, box] of before.entries()) {
        const now = after[i];
        if (box === null || now === null || now === undefined) throw new Error('dock box missing');
        for (const k of ['x', 'y', 'width', 'height'] as const) {
          expect(Math.abs(now[k] - box[k])).toBeLessThanOrEqual(0.5);
        }
      }
    };
    const rest = await dockBoxes();
    await scrollProbe(100);
    await scrollProbe(400);
    await expect(name).toHaveText('Pipeline');
    await expectSameBoxes(rest);
    await scrollProbe(0);
    await expect(name).toHaveText('Pipeline');
    await expectSameBoxes(rest);

    // The tab opens Activity, which now carries its own name.
    await tab.click();
    await expect(page).toHaveURL(/\/notifications$/);
    await expect(tab).toHaveAttribute('aria-current', 'page');
    await expect(tab).toContainText('Activity');
    await expect(page.locator('nav [data-tab-name]')).toHaveText('Activity');
    expect((await tab.boundingBox())?.width).toBeGreaterThan(44);

    // Chat: the circle opens the normal chat page.
    await page.locator('[data-chat-tab]').click();
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.locator('[data-chat-tab]')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('nav [data-tab-name]')).toHaveText('Chat');
    expectClean(network);
  },
);
