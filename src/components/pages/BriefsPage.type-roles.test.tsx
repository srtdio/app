// @vitest-environment jsdom
// Type roles on the Briefs list (design rules, 24 Oct 2026): the time-group
// heading is the section label (sm/600 uppercase tracking-label fg-2), a
// card title is the ui/ListCard heading role (15/600), the objective is the secondary role (13/18 fg-2), and the
// due line is sm fg-3 meta. Mocks mirror BriefsPage.w5-list.test.tsx.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BriefWithThumbnail } from '@srtdio/briefs';
import { BriefsPage } from '@/components/pages/BriefsPage';
import { briefDueLabel } from '@/components/pages/BriefCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
}

const { listBriefs } = vi.hoisted(() => ({ listBriefs: vi.fn() }));

vi.mock('@/lib/brief-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // The page reads keyset pages; a mocked plain list is one (last) page, and a
    // mocked { items, next } page passes through as is.
    listBriefsPage: async (...args: unknown[]) => {
      const result = (await listBriefs(...args)) as
        | { ok: true; data: unknown }
        | { ok: false; error: unknown };
      if (!result.ok || !Array.isArray(result.data)) return result;
      return { ok: true, data: { items: result.data, next: { done: true } } };
    },
    // The first page paints before its thumbnails; here the mocked rows carry
    // their thumbnails already, so the thumbnails read finds nothing more.
    listBriefsFirstPage: async (...args: unknown[]) => {
      const result = (await listBriefs(...args)) as
        | { ok: true; data: unknown }
        | { ok: false; error: unknown };
      if (!result.ok) return result;
      const page = Array.isArray(result.data)
        ? { items: result.data, next: { done: true } }
        : (result.data as { items: unknown[]; next: unknown });
      const thumbs = Promise.resolve({ ok: true, data: new Map() });
      return { ok: true, data: { ...page, thumbs } };
    },
  };
});
// Chip counts are server HEAD counts; none are needed for these specs.
vi.mock('@/lib/brief-counts', () => ({
  countBriefsByFilter: async () => ({ ok: true, data: { all: 0, open: 0, closed: 0 } }),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));
vi.mock('@/lib/workspace-context', () => ({
  useWorkspace: () => ({
    workspaceId: 'w1',
    workspaceKey: 'ACME',
    workspaces: [{ id: 'w1', timezone: 'UTC', week_start_day: 1 }],
  }),
}));
vi.mock('@/lib/workspace-context-capability', () => ({
  useWorkspaceCapability: (key: string) => key === 'brief.create',
}));
vi.mock('@/lib/use-workspace-data-changed', () => ({ useWorkspaceDataChanged: () => {} }));
vi.mock('@/components/pages/CreateBriefSheet', () => ({ CreateBriefSheet: () => null }));

// Always a few days ahead of today: a fixed date turned into "Nd late" (the
// bad token, not fg-3) once it passed, and failed main's CI from 1 Dec 2026.
const TARGET_DATE = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);

function brief(over: Partial<BriefWithThumbnail> = {}): BriefWithThumbnail {
  return {
    id: 'b1',
    workspace_id: 'w1',
    number: 1,
    title: 'Launch reel',
    objective: 'Build hype for the drop',
    legacy_author_name: null,
    status: 'open',
    target_date: TARGET_DATE,
    reference_links: null,
    mentions: null,
    format_requested: null,
    brand_requirements: null,
    closed_at: null,
    closed_by: null,
    created_by: 'u1',
    created_via: 'manual',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    deleted_at: null,
    row_version: 1,
    thumbnailAssetVersionId: null,
    ...over,
  };
}

let root: Root | null = null;

async function mount() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter initialEntries={['/briefs']}>
        <Routes>
          <Route path="/briefs" element={<BriefsPage />} />
        </Routes>
      </MemoryRouter>,
    );
  });
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}

/** The deepest element whose whole text is `text`. */
function byText(text: string): HTMLElement {
  const hits = [...document.body.querySelectorAll<HTMLElement>('*')].filter(
    (el) => el.textContent?.trim() === text,
  );
  const deepest = hits.find((el) => ![...el.children].some((c) => c.textContent?.trim() === text));
  if (deepest === undefined) throw new Error(`no element with text "${text}"`);
  return deepest;
}

function expectRole(el: Element, classes: string[]): void {
  const list = el.className.split(/\s+/);
  for (const c of classes) expect(list).toContain(c);
}

beforeEach(() => {
  listBriefs.mockReset().mockResolvedValue({ ok: true, data: [brief()] });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('Briefs list type roles', () => {
  it('the time-group heading is the section label', async () => {
    await mount();
    const label = byText('This week');
    expect(label.tagName).toBe('H3');
    expectRole(label, ['text-sm', 'font-semibold', 'uppercase', 'tracking-label', 'text-fg-2']);
  });

  it('the card title is the ui/ListCard heading role and the objective is secondary fg-2', async () => {
    await mount();
    const title = byText('Launch reel');
    // The heading size; a row with nothing unread reads at regular weight.
    expectRole(title.parentElement as HTMLElement, ['text-lg', 'font-normal', 'truncate']);
    expect(title.parentElement?.className).not.toContain('font-semibold');
    expectRole(byText('Build hype for the drop'), ['text-md', 'text-fg-2', 'truncate']);
  });

  it('the due line is sm fg-3 meta', async () => {
    await mount();
    const due = byText(briefDueLabel(TARGET_DATE, 'UTC'));
    expectRole(due, ['font-mono', 'text-sm', 'tabular-nums', 'text-fg-3']);
  });

  it('no arbitrary pixel sizes or bold weights in the rendered list', async () => {
    await mount();
    const html = document.body.innerHTML;
    expect(html).not.toMatch(/text-\[\d+(\.\d+)?px\]/);
    expect(html).not.toMatch(/text-legacy-/);
    expect(html).not.toContain('font-bold');
  });
});
