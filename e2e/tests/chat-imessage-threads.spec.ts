import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectMinTouchTarget } from '../helpers/touch-target';
import { installHarnessNetwork, type HarnessNetwork } from '../fixtures/harness-routes';
import { MAYA_NAME, REFUSED_SEND, THREAD_GROUP_NAME, THREAD_IDS } from '../fixtures/chat-data';

// Chat replies, WhatsApp way (7 Dec 2026; replaces the 8 Nov threads): every
// message, replies included, sits in the chat in time order and a reply
// carries a quote of the message it answers. No replies row, no thread
// screen. Real app tree against fixture data, iPhone 13 viewport, light and
// dark projects. Linux WebKit approximates iOS WebKit, it is not iOS.

/** A message row by its fixture key. */
function row(page: Page, key: string): Locator {
  return page.locator(`li[data-msg-id="${THREAD_IDS[key] ?? key}"]`).first();
}

async function openChat(page: Page, name: string): Promise<void> {
  await page.goto('/chat');
  const target = page.getByText(name, { exact: true }).first();
  await target.waitFor({ state: 'visible' });
  await target.click();
  await page.locator('[data-msg-id]').first().waitFor({ state: 'visible', timeout: 8000 });
}

/** Every rendered row's look: its class and which rail pieces it draws. */
async function rowLooks(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const out: Record<string, string> = {};
    for (const li of document.querySelectorAll('li[data-msg-id]')) {
      const id = li.getAttribute('data-msg-id') ?? '';
      const rails = [...li.querySelectorAll('[data-rail]')]
        .map((el) => el.getAttribute('data-rail'))
        .join(',');
      const quote = li.querySelector('[data-reply-quote], blockquote') !== null ? 'quote' : '';
      out[id] = `${li.className}|${rails}|${quote}`;
    }
    return out;
  });
}

function expectClean(network: HarnessNetwork): void {
  expect(network.blocked, 'blocked non-fixture requests').toEqual([]);
  expect([...new Set(network.unmatched)], 'unrecognised fixture requests').toEqual([]);
}

test('DM: the first paint is final once history is released', async ({ page }) => {
  const network = await installHarnessNetwork(page);
  await page.goto('/chat');
  const target = page.getByText(MAYA_NAME, { exact: true }).first();
  await target.waitFor({ state: 'visible' });
  const gate = network.holdHistory();
  await target.click();
  await page.waitForTimeout(300);
  gate.release();
  await page.locator('[data-msg-id]').first().waitFor({ state: 'visible', timeout: 8000 });
  const first = await rowLooks(page);
  // Quotes land with the page: nothing restyles after it.
  await page.waitForTimeout(2500);
  expect(await rowLooks(page)).toEqual(first);
  // No replies row, rail or chip.
  await expect(page.locator('[data-replies-row]')).toHaveCount(0);
  await expect(page.locator('[data-rail]')).toHaveCount(0);
  await expect(page.locator('[data-thread-chip]')).toHaveCount(0);
  expectClean(network);
});

test(
  'DM: old thread replies sit in the chat, each with its quote',
  { tag: '@theme' },
  async ({ page }) => {
    const network = await installHarnessNetwork(page);
    await openChat(page, MAYA_NAME);
    for (const key of ['r1', 'r1a', 'r1b', 'r1c']) {
      await expect(page.locator(`li[data-msg-id="${THREAD_IDS[key] ?? key}"]`)).toHaveCount(1);
    }
    const quote = row(page, 'r1b').getByRole('button', { name: 'Go to quoted message' });
    await expect(quote).toBeVisible();
    expectMinTouchTarget(await quote.boundingBox(), { dimension: 'height' });
    await expect(page.locator('[data-replies-row]')).toHaveCount(0);
    expectClean(network);
  },
);

test('DM: Reply quotes, sends into the chat, and shows a refused reply', async ({ page }) => {
  const network = await installHarnessNetwork(page);
  await openChat(page, MAYA_NAME);
  const root = row(page, 'p1').locator('[data-bubble]').first();
  await root.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await root.tap();
  const menu = page.getByRole('menu', { name: 'Message actions' });
  await menu.locator('[data-menu-item="reply"]').click();
  await expect(page.getByRole('button', { name: 'Cancel reply' })).toBeVisible();
  const input = page.locator('form textarea').first();
  await input.fill('Reply with a quote');
  await page.getByRole('button', { name: 'Send' }).click();
  const sent = page.locator('li[data-msg-id]', { hasText: 'Reply with a quote' });
  await expect(sent).toBeVisible();
  await expect(sent.getByRole('button', { name: 'Go to quoted message' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel reply' })).toHaveCount(0);
  await expect(page.locator('[data-thread-view]')).toHaveCount(0);

  // A refused send (a 400 P0001, refused for good): "Not sent" with the
  // reason and Delete only, no Retry.
  await input.fill(REFUSED_SEND);
  await page.getByRole('button', { name: 'Send' }).click();
  const failed = page.locator('li[data-msg-id]', { hasText: REFUSED_SEND });
  await expect(failed.locator('[data-failed-reason]')).toBeVisible({ timeout: 8000 });
  await expect(failed.locator('[data-failed-delete]')).toBeVisible();
  await expect(failed.locator('[data-failed-retry]')).toHaveCount(0);
  expectClean(network);
});

test('group: every head carries the square photo at 16; replies keep their names', async ({
  page,
}) => {
  const network = await installHarnessNetwork(page);
  await openChat(page, THREAD_GROUP_NAME);
  const plainPhoto = await row(page, 'ge').locator(':scope > *').first().boundingBox();
  expect(Math.round(plainPhoto?.x ?? 0)).toBe(16);
  await expect(row(page, 'ga')).toContainText('Ana Silva');
  expectClean(network);
});

test('laptop: right-click opens the actions in the sheet order, tiles first', async ({
  browser,
}, info) => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    isMobile: false,
    hasTouch: false,
    colorScheme: info.project.use.colorScheme ?? 'dark',
  });
  const page = await context.newPage();
  const network = await installHarnessNetwork(page);
  await openChat(page, MAYA_NAME);
  const own = row(page, 'r1');
  await own.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await own.locator('[data-bubble]').click({ button: 'right' });
  const keys = await page
    .getByRole('menu', { name: 'Message actions' })
    .locator('[data-menu-item]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-menu-item')));
  const actions = keys.filter((k) => k !== null && !k.startsWith('react'));
  expect(actions[0]).toBe('reply');
  expect(actions.indexOf('copy-link')).toBeGreaterThan(actions.indexOf('reply'));
  expectClean(network);
  await context.close();
});
