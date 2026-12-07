import { mark } from '@/lib/perf-marks';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { appPresignCache } from '@/lib/shared-presign';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { LoadMore } from '@/components/ui/LoadMore';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorNote } from '@/components/ui/ErrorNote';
import { useInboxStore } from '@/components/shell/InboxStoreProvider';
import { ICON_SIZE, IconActivity, IconAt } from '@/components/ui/icons';
import { ActivityCard } from '@/components/pages/activity/ActivityCard';
import { LIST_CARD_STACK } from '@/components/ui/ListCard';
import { useMinuteClock } from '@/components/ui/use-minute-clock';
import { ActivityFilterBar, activityChip } from '@/components/pages/activity/ActivityFilterBar';
import { Text } from '@/components/ui/Text';
import { ListScreen } from '@/components/shell/ListScreen';
import { mentionHandle } from '@/lib/chat/mentions';
import { errorText } from '@/lib/error-copy';
import { useViewerSide } from '@/lib/chat/viewer-role';
import { logger } from '@/lib/logger';
import { INBOX_CHANGED_EVENT } from '@/lib/events';
import { POLL_CHANGE_SOURCE } from '@/lib/inbox/inbox-live';
import { getFillCount } from '@/lib/use-fill-count';
import {
  ACTIVITY_SORT_DEFAULT,
  EMPTY_LINES,
  activityPageKey,
  editKeptActivityPages,
  invalidateActivityReads,
  mentionCountKey,
  peekActivityPage,
  peekMentionCount,
  sharedActivityPage,
  sharedMentionCount,
  type LoadResult,
  appendUnique,
  cursorAfter,
  fetchActivityEntries,
  filterByState,
  groupDigest,
  ACTIVITY_LOAD_FAILED,
  MARKED_READ_LABEL,
  markEntryRead,
  markAllEntriesRead,
  markAllTargets,
  mergeFresh,
  fetchActivityEntry,
  msUntilZonedMidnight,
  openAction,
  type ActivityDirection,
  type ActivityItem,
} from '@/components/pages/activity/data';
import { readActivityBadge } from '@/lib/inbox/inbox-reads';
import { generateTraceId } from '@/lib/trace';
import { supabase } from '@/lib/supabase';
import { useNewTrace } from '@/lib/trace-context';
import { useSession } from '@/lib/session-context';
import { keptViewKey, useKeptScroll, useKeptState, useUntouched } from '@/lib/kept-view';
import { onSessionReadsHydrated } from '@/lib/session-read';
import { useCurrentProfile } from '@/lib/use-current-profile';
import { useWorkspace } from '@/lib/workspace-context';
import { env } from '@/lib/env';
import { INDUCTION_KEYS } from '@/lib/induction';
import { useWorkspaceDataChanged } from '@/lib/use-workspace-data-changed';
import { useOptionalToast } from '@/components/ui/toast';
import { undoFailureTitle } from '@/lib/use-undoable-action';
import { useHadBoxes, useSettleOnLanding } from '@/lib/motion';
import {
  ACTIVITY_LIST,
  ACTIVITY_SECTION,
  ActivityBoxes,
} from '@/components/pages/activity/ActivityBoxes';
import { heldEntries } from '@/lib/catch-up/queue';
import { CATCH_UP_PARAM, THREADS_LIST_PARAM, oldCatchUpTarget } from '@/lib/catch-up/route';
import { activityLoadMore, readViewport } from '@/lib/load-more-rule';
import { ROW_HEIGHT, ROW_HEIGHT_PHONE } from '@/components/ui/layout';

/** Failure copy for Mark all read: "Couldn't mark as read. {reason}" */
const MARK_READ_FAILED = undoFailureTitle(MARKED_READ_LABEL);
/** The list's Mark all as read words (7 Dec 2026). */
export const MARK_ALL_LABEL = 'Mark all as read';
/** Over the first heading's line, right: link's px-2 pulled out so the words end on the times' edge. */
const MARK_ALL_PLACE = 'absolute -right-2 top-1/2 -translate-y-1/2';

/** The page title: the surface is Activity. */
export const ACTIVITY_TITLE = 'Activity';

/**
 * How a feed load lands: 'reset' clears the list first (a chip or workspace
 * change); 'refresh' replaces it but keeps it on a failure; 'merge'
 * folds a fresh page one into it (new rows from the shell's poll).
 */
type LoadMode = 'reset' | 'refresh' | 'merge';

/** The topmost on-screen card and where it sat, to hold it still across a merge. */
interface ScrollAnchor {
  id: string;
  top: number;
}

/** The nearest scrolling ancestor of an element, or null for the window. */
function scrollParentOf(el: HTMLElement | null): HTMLElement | null {
  for (let node = el?.parentElement ?? null; node !== null; node = node.parentElement) {
    const { overflowY } = window.getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
      return node;
    }
  }
  return null;
}

/** The first card at or below the top of the viewport, once the list is scrolled. */
function captureAnchor(list: HTMLElement | null): ScrollAnchor | null {
  if (list === null) return null;
  const scroller = scrollParentOf(list);
  const scrolled = scroller !== null ? scroller.scrollTop : window.scrollY;
  if (scrolled <= 0) return null;
  for (const card of list.querySelectorAll<HTMLElement>('[data-activity-id]')) {
    const top = card.getBoundingClientRect().top;
    if (top >= 0) return { id: card.dataset.activityId ?? '', top };
  }
  return null;
}

/** Scroll by however far the anchor card moved, so cards added above it never jump the view. */
function restoreAnchor(list: HTMLElement | null, anchor: ScrollAnchor): void {
  if (list === null) return;
  const card = list.querySelector<HTMLElement>(`[data-activity-id="${anchor.id}"]`);
  if (card === null) return;
  const delta = card.getBoundingClientRect().top - anchor.top;
  if (delta === 0) return;
  const scroller = scrollParentOf(list);
  if (scroller !== null) scroller.scrollTop += delta;
  else window.scrollBy(0, delta);
}

/** A load failure: the plain copy and Retry. */
function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div>
      <ErrorNote>{ACTIVITY_LOAD_FAILED}</ErrorNote>
      <div className="mt-3">
        <Button variant="ghost" onClick={onRetry}>
          Retry
        </Button>
      </div>
    </div>
  );
}

export function NotificationsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { workspaceId, workspaceKey, workspaces } = useWorkspace();
  // Today and Yesterday follow the workspace's timezone, not the device's.
  const tz = workspaces.find((row) => row.id === workspaceId)?.timezone ?? null;
  const newTrace = useNewTrace();
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  const { profile } = useCurrentProfile();
  // A plan_opened alert reads "shared with you" for a client.
  const { side } = useViewerSide(workspaceId);
  // Mentions render @username, so my own accent matches my handle (name when none).
  const selfName =
    profile != null
      ? mentionHandle({ displayName: profile.display_name, username: profile.username })
      : null;

  // A return lands on the same chip and scroll (src/lib/kept-view.ts).
  const keptKey = (what: string): string | null =>
    userId !== null && workspaceId !== null
      ? keptViewKey(userId, workspaceId, `activity:${what}`)
      : null;
  const [keptChip, setState] = useKeptState<string>(keptKey('chip'), 'all');
  // A chip kept from before a chip was retired (Snoozed, Briefs, Plans) reads as All.
  const state = activityChip(keptChip);
  const untouched = useUntouched();

  // The order: Newest first, always (the top bar has no sort, decided 7 Nov).
  // Page one is read server-side in that order (keyset on created_at, id).
  const sort: ActivityDirection = ACTIVITY_SORT_DEFAULT;

  // The chip's page one as the bell press or an earlier visit this session
  // read it: the first frame is the list, refreshed quietly behind it. Else
  // the first frame is the loading line, never the zero state (loading starts
  // true: the load runs in an effect, after the first paint).
  const [items, setItems] = useState<ActivityItem[]>(() =>
    userId !== null && workspaceId !== null
      ? (peekActivityPage(activityPageKey(userId, workspaceId, state, sort)) ?? [])
      : [],
  );
  const [loading, setLoading] = useState(
    () =>
      userId === null ||
      workspaceId === null ||
      peekActivityPage(activityPageKey(userId, workspaceId, state, sort)) === undefined,
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(false);
  // The list's one clock: the shared minute clock (useMinuteClock, one interval
  // app-wide, no timer per card) ages every card's "5m"; a load stamps
  // the instant it landed so a fresh page never reads an older minute.
  const clockMs = useMinuteClock();
  const [loadedMs, setNowMs] = useState(() => Date.now());
  const nowMs = Math.max(clockMs, loadedMs);
  const [mentionCount, setMentionCount] = useState(
    () =>
      (userId !== null && workspaceId !== null
        ? peekMentionCount(mentionCountKey(userId, workspaceId))
        : undefined) ?? 0,
  );
  const toast = useOptionalToast();
  // A failure line rides the shared toast in its error tone.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const push = useCallback((message: string): void => {
    toastRef.current?.show({ title: message, tone: 'error' });
  }, []);

  // One presign cache for the whole feed: it bounds concurrency and caches URLs
  // so every card thumbnail shares a single cap, mirroring PipelinePage. Cards
  // lazy-resolve their own thumbnail via useInView; the page adds no fetches.
  const presignEnabled = env.VITE_ASSET_READ_URL !== undefined;
  const cache = appPresignCache();

  // The latest values, read by async loads to drop a result that went stale.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  // The page key whose device-saved page one painted late (the saved screens
  // seeded after this mount): the read already running for it lands quietly.
  const lateKeptRef = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const sortRef = useRef(sort);
  sortRef.current = sort;
  // Bumped by every reset or refresh: an older load, merge or load-more is dropped.
  const activitySeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  // Cards a live merge just added (they slide up), and the card to hold still.
  const [entering, setEntering] = useState<ReadonlySet<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<ScrollAnchor | null>(null);

  // Load page one for the active chip. Every chip filters server-side (All has
  // no filter) and the server orders newest first, so older matches are never
  // hidden behind the page cap. A stale response (the chip or workspace moved
  // on) is dropped. A failure with rows on screen keeps them and
  // toasts; only a first load with nothing on screen shows the error box.
  // Page one is the chip's shared session read (activity/data.ts): a chip
  // switch (or the mount) paints the kept page at once and refreshes quietly
  // behind it (no request while it is fresh); the refresh behind the arrival
  // paint (`arrival`) is applied only while the person has not touched the
  // screen, else held for the next visit. A refresh (a retry, a failed write,
  // workspace data) reads anew; a merge follows an inbox change, which already
  // marked the kept pages stale.
  const loadActivity = useCallback(
    async (mode: LoadMode = 'refresh', arrival = false) => {
      if (workspaceId === null) return;
      if (mode !== 'merge') activitySeqRef.current += 1;
      const seq = activitySeqRef.current;
      const key = userId !== null ? activityPageKey(userId, workspaceId, state, sort) : null;
      if (mode !== 'merge') lateKeptRef.current = null;
      if (mode === 'refresh' && key !== null) invalidateActivityReads(key);
      // The kept page painted by this reset; its refresh is quiet.
      const held = mode === 'reset' && key !== null ? peekActivityPage(key) : undefined;
      if (mode === 'reset') {
        setItems(held ?? []);
        // A kept page from an earlier load can be longer than this load's count.
        setHasMore(held !== undefined && held.length >= getFillCount());
        setEntering(new Set());
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
      if (held !== undefined) {
        setNowMs(Date.now());
        setLoading(false);
        setError(false);
      } else if (mode !== 'merge') {
        setLoading(true);
        setError(false);
      }
      const read = (): Promise<LoadResult> =>
        fetchActivityEntries(supabase, workspaceId, {
          state,
          direction: sort,
          // Page one fills the screen (getFillCount: sync, read once per app load).
          pageSize: getFillCount(),
        });
      mark('activity:page1:start');
      const result = key !== null ? await sharedActivityPage(key, read) : await read();
      mark('activity:page1:end');
      if (seq !== activitySeqRef.current) return;
      setNowMs(Date.now());
      if (mode !== 'merge') setLoading(false);
      // A kept page is on screen: painted by this reset, or seeded late from the device.
      const quiet = held !== undefined || (key !== null && lateKeptRef.current === key);
      if (!result.ok) {
        logger.warn('notifications: load failed', { error: result.error });
        // A failed quiet refresh keeps the kept page, silently.
        if (mode === 'merge' || quiet) return;
        if (itemsRef.current.length > 0) push(errorText('refresh', result.error));
        else setError(true);
        return;
      }
      // A quiet refresh behind the arrival paint never moves what the person touched.
      if (quiet && arrival && !untouched()) return;
      if (mode === 'merge') {
        const known = new Set(itemsRef.current.map((item) => item.id));
        const added = result.data.filter((item) => !known.has(item.id));
        setEntering(new Set(added.map((item) => item.id)));
        anchorRef.current = captureAnchor(listRef.current);
        setItems((prev) => mergeFresh(prev, result.data, sort));
        return;
      }
      setItems(result.data);
      setHasMore(result.data.length >= getFillCount());
    },
    [workspaceId, userId, state, sort, push, untouched],
  );

  // Hold the topmost visible card still when a merge adds cards above it.
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    anchorRef.current = null;
    if (anchor !== null) restoreAnchor(listRef.current, anchor);
  }, [items]);

  // Fetch the next page in the sort order after the last loaded (created_at,
  // id) and append it without duplicates. It carries the chip and sort it
  // started with and is ignored if they (or the list) changed since.
  const loadMore = useCallback(async () => {
    if (workspaceId === null || loadingMoreRef.current) return;
    const cursor = cursorAfter(itemsRef.current);
    if (cursor === undefined) return;
    const seq = activitySeqRef.current;
    const chip = state;
    const direction = sort;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const result = await fetchActivityEntries(supabase, workspaceId, {
      state: chip,
      direction,
      cursor,
      // Load more adds the same count again.
      pageSize: getFillCount(),
    });
    loadingMoreRef.current = false;
    setLoadingMore(false);
    if (
      seq !== activitySeqRef.current ||
      stateRef.current !== chip ||
      sortRef.current !== direction
    ) {
      return;
    }
    if (!result.ok) {
      push(errorText('load more activity', result.error));
      return;
    }
    setItems((prev) => appendUnique(prev, result.data));
    setHasMore(result.data.length >= getFillCount());
  }, [workspaceId, state, sort, push]);

  // The unread-mention count for the Mentions chip. Independent of the active
  // view, so it is not affected by the chips. It rides the shared activity
  // badge read (one activity_badge_read gives the shell's badge and this count).
  // The mount and the shell poll's event (`join`) join the bell press's or the
  // tick's read while fresh; every other load (a write) refreshes, and the
  // change event that write dispatches joins that same read.
  // Only the newest Mentions read lands (reads overlap and can answer out of
  // order; an older answer landing last would flick the count back).
  const mentionSeqRef = useRef(0);
  const loadMentionCount = useCallback(
    async (join = false) => {
      if (workspaceId === null || userId === null) return;
      mentionSeqRef.current += 1;
      const seq = mentionSeqRef.current;
      const key = mentionCountKey(userId, workspaceId);
      if (!join) invalidateActivityReads(key);
      const res = await sharedMentionCount(key, async () => {
        const badge = await readActivityBadge(supabase, {
          userId,
          workspaceId,
          traceId: generateTraceId(),
          refresh: !join,
        });
        return badge.ok ? { ok: true as const, data: badge.data.mentions } : badge;
      });
      if (res.ok && seq === mentionSeqRef.current) setMentionCount(res.data);
    },
    [workspaceId, userId],
  );

  // The first load of this mount is the arrival (the identity of the first
  // loadActivity: a chip, sort or workspace change makes a new one).
  const arrivalLoadRef = useRef<typeof loadActivity | null>(null);
  useEffect(() => {
    mark('activity:mount');
    arrivalLoadRef.current ??= loadActivity;
    const arrival = arrivalLoadRef.current === loadActivity;
    void loadActivity('reset', arrival);
  }, [loadActivity]);

  // A cold open can mount this page before the device's saved screens are
  // seeded (hydrateSessionReads runs beside the boot; nothing waits on it).
  // When they land, a list still on its loading line paints the saved page one
  // at once, and the read already running lands over it as a quiet refresh.
  // The Mentions count takes its saved value the same way.
  // Adds no read and no wait: it only paints sooner than the read would.
  useEffect(() => {
    if (userId === null || workspaceId === null) return undefined;
    return onSessionReadsHydrated(() => {
      const count = peekMentionCount(mentionCountKey(userId, workspaceId));
      if (count !== undefined) setMentionCount(count);
      if (!loadingRef.current || itemsRef.current.length > 0) return;
      const key = activityPageKey(userId, workspaceId, stateRef.current, sortRef.current);
      const kept = peekActivityPage(key);
      if (kept === undefined) return;
      lateKeptRef.current = key;
      setItems(kept);
      setHasMore(kept.length >= getFillCount());
      setNowMs(Date.now());
      setLoading(false);
      setError(false);
      mark('activity:kept-paint');
    });
  }, [userId, workspaceId]);

  // New rows found by the shell's poll: fold page one in (no duplicates, no
  // scroll jump) and refresh the Mentions count. A local write's event is not
  // the poll's, so the page never reloads for its own mark-read.
  useEffect(() => {
    const onChanged = (event: Event): void => {
      if (!(event instanceof CustomEvent) || event.detail !== POLL_CHANGE_SOURCE) return;
      void loadActivity('merge');
      // The tick already read the badge: join it.
      void loadMentionCount(true);
    };
    window.addEventListener(INBOX_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(INBOX_CHANGED_EVENT, onChanged);
  }, [loadActivity, loadMentionCount]);

  // Relative times keep moving on the shared minute clock (clockMs above); the
  // return to a hidden tab re-stamps at once so nothing reads a stale minute.
  useEffect(() => {
    const onVisibility = (): void => {
      if (!document.hidden) setNowMs(Date.now());
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Today and Yesterday roll over at midnight in the workspace timezone.
  useEffect(() => {
    const timer = window.setTimeout(() => setNowMs(Date.now()), msUntilZonedMidnight(nowMs, tz));
    return () => window.clearTimeout(timer);
  }, [nowMs, tz]);

  useEffect(() => {
    void loadMentionCount(true);
  }, [loadMentionCount]);
  useWorkspaceDataChanged(() => {
    void loadActivity();
    void loadMentionCount();
  });

  const buckets = useMemo(
    () => groupDigest(filterByState(items, state, nowMs), sort, { nowMs, tz }),
    [items, state, sort, nowMs, tz],
  );

  // One unread count (Part 6, 10 Nov 2026): the Unread chip and Catch up use
  // the server count the Activity tab badge shows (the inbox store), never
  // the loaded rows'.
  const totalUnread = useInboxStore().unreadCount;

  // An own write lands at once, on screen and in every kept chip page, so a
  // return paints it.
  const editItems = useCallback(
    (edit: (items: ActivityItem[]) => ActivityItem[]) => {
      setItems(edit);
      if (userId !== null && workspaceId !== null) {
        editKeptActivityPages(userId, workspaceId, edit);
      }
    },
    [userId, workspaceId],
  );

  // Put rows a failed save had marked back to unread (only those still carrying its stamp).
  const revertRead = useCallback(
    (ids: ReadonlySet<string>, stamp: string) => {
      editItems((prev) =>
        prev.map((item) =>
          ids.has(item.id) && item.readAt === stamp ? { ...item, readAt: null } : item,
        ),
      );
    },
    [editItems],
  );

  // Mark entries read at once (optimistic, one trace) and save them together.
  // Only the rows whose save failed go back to unread, with the fixed toast; any
  // success refreshes the Mentions count and the nav badge.
  const markEntriesRead = useCallback(
    (entries: readonly ActivityItem[]) => {
      if (workspaceId === null || entries.length === 0) return;
      const ids = new Set(entries.map((entry) => entry.id));
      const stamp = new Date().toISOString();
      editItems((prev) =>
        prev.map((item) =>
          ids.has(item.id) && item.readAt === null ? { ...item, readAt: stamp } : item,
        ),
      );
      const traceId = newTrace();
      void Promise.all(
        entries.map((entry) => markEntryRead(supabase, entry, workspaceId, traceId)),
      ).then((results) => {
        const failed = new Set(
          entries.flatMap((entry, i) => (results[i]?.ok === true ? [] : [entry.id])),
        );
        if (failed.size > 0) {
          logger.warn('notifications: mark read failed', {
            trace_id: traceId,
            count: failed.size,
          });
          revertRead(failed, stamp);
          toast?.show({ title: MARK_READ_FAILED });
        }
        if (failed.size < entries.length) {
          void loadMentionCount();
          window.dispatchEvent(new CustomEvent(INBOX_CHANGED_EVENT));
        }
      });
    },
    [workspaceId, newTrace, editItems, revertRead, toast, loadMentionCount],
  );

  // Mark all as read (7 Dec 2026): the words at the top right of the list, on
  // the first day heading. Every unread, unsnoozed entry in the workspace in one
  // call (inbox_mark_all_read), whatever the chip; optimistic on screen, no
  // toast, no Undo; tab catch-ups clear through INBOX_CHANGED_EVENT. Shows only
  // while something is unread (hide what can't be done). No read on paint or tap.
  const markAllRead = useCallback(() => {
    if (workspaceId === null || totalUnread === 0) return;
    const ids = new Set(markAllTargets(items, 'all', Date.now()).map((entry) => entry.id));
    const stamp = new Date().toISOString();
    editItems((prev) =>
      prev.map((item) =>
        ids.has(item.id) && item.readAt === null ? { ...item, readAt: stamp } : item,
      ),
    );
    const traceId = newTrace();
    void markAllEntriesRead(supabase, workspaceId, traceId).then((result) => {
      if (!result.ok) {
        logger.warn('notifications: mark all read failed', { trace_id: traceId });
        revertRead(ids, stamp);
        toast?.show({ title: MARK_READ_FAILED });
        return;
      }
      void loadMentionCount();
      window.dispatchEvent(new CustomEvent(INBOX_CHANGED_EVENT));
    });
  }, [workspaceId, totalUnread, items, editItems, newTrace, revertRead, toast, loadMentionCount]);

  // A row tap: every unread entry of the item read in one batch, then its
  // newest entry opens at its exact place (the row hands it over).
  const handleOpenGroup = useCallback(
    (group: ActivityItem[], entry: ActivityItem) => {
      if (workspaceId === null) return;
      const open = openAction(entry, workspaceKey, side);
      const unread = group.filter(
        (e) => e.readAt === null && openAction(e, workspaceKey, side).markRead,
      );
      if (unread.length > 0) markEntriesRead(unread);
      if (open.toast !== null) toast?.show({ title: open.toast });
      if (open.href !== null) navigate(open.href);
    },
    [workspaceId, workspaceKey, side, navigate, markEntriesRead, toast],
  );

  // Load more only when there is more (src/lib/load-more-rule, 10 Nov 2026):
  // the depth is ITEM ROWS after grouping, never entries. The first depth is
  // the rows that fill 1.45 viewports from the list's top, each Load more adds
  // one viewport; a chip short of it reads entry pages silently (one read per
  // landed page, so a failed read stops and the button comes back as Retry).
  const [listTop, setListTop] = useState(ACTIVITY_LIST_TOP_GUESS);
  // The rows' real heights (a 2-line preview row is 20 taller), read when the
  // list resizes (a row's preview cut lands after its first paint), kept by
  // row id. A row cut off at the depth keeps its measured height: read by
  // position, the hidden row fell back to the 60/72 guess, fit again, showed,
  // measured taller, hid, and the list's last row and Load more blinked on
  // and off without end (22 Nov 2026).
  const heightByIdRef = useRef(new Map<string, number>());
  const [heightsSeen, setHeightsSeen] = useState(0);
  const rowHeights = useMemo(
    () =>
      buckets.flatMap((bucket) =>
        bucket.groups.map((group) => {
          const id = group[0]?.id;
          return id !== undefined ? heightByIdRef.current.get(id) : undefined;
        }),
      ),
    // heightsSeen: the map changed (a ref, so it is named here).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [buckets, heightsSeen],
  );
  const [moreTaps, setMoreTaps] = useState(0);
  const [tapsFor, setTapsFor] = useState(state);
  if (tapsFor !== state) {
    setTapsFor(state);
    setMoreTaps(0);
  }
  const viewport = readViewport();
  const more = activityLoadMore({
    layout: {
      sections: buckets.map((bucket) => bucket.groups.length),
      // One column on every width (17 Nov 2026).
      columns: 1,
      // A row not measured yet: the row height at this width (60 under 768).
      rowPx: viewport.width < 768 ? ROW_HEIGHT_PHONE : ROW_HEIGHT,
      headingPx: ACTIVITY_HEADING_PX,
      gapPx: ACTIVITY_SECTION_GAP_PX,
      rowHeights,
    },
    listTop,
    viewportH: viewport.height,
    taps: moreTaps,
    serverMore: hasMore,
  });
  const shownBuckets = useMemo(() => capBuckets(buckets, more.shown), [buckets, more.shown]);
  const [triedAt, setTriedAt] = useState<number | null>(null);
  const [pressedAt, setPressedAt] = useState<number | null>(null);
  const filling = more.fill && triedAt !== items.length;
  useEffect(() => {
    if (!filling || loading || loadingMore || error) return;
    setTriedAt(items.length);
    void loadMore();
  }, [filling, loading, loadingMore, error, items.length, loadMore]);
  const showLoadMore =
    more.button ||
    (more.fill && !filling && !loadingMore) ||
    (loadingMore && pressedAt === items.length);
  const onLoadMore = (): void => {
    setMoreTaps((n) => n + 1);
    setPressedAt(items.length);
    if (more.hidden === 0 && hasMore) void loadMore();
  };

  // The list's top in the page, measured once when it paints (before the frame shows).
  const hasRows = shownBuckets.length > 0;
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el === null) return;
    const top = Math.round(
      el.getBoundingClientRect().top +
        window.scrollY +
        (parseFloat(getComputedStyle(el).paddingTop) || 0),
    );
    if (top > 0) setListTop((prev) => (Math.abs(top - prev) > 1 ? top : prev));
    if (typeof ResizeObserver === 'undefined') return undefined;
    const read = (): void => {
      const known = heightByIdRef.current;
      let changed = false;
      for (const row of el.querySelectorAll<HTMLElement>('[data-list-card][data-activity-id]')) {
        const id = row.dataset.activityId;
        if (id === undefined || row.offsetHeight <= 0) continue;
        if (known.get(id) !== row.offsetHeight) {
          known.set(id, row.offsetHeight);
          changed = true;
        }
      }
      if (changed) setHeightsSeen((n) => n + 1);
    };
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasRows]);

  const listLoading =
    workspaceId === null ||
    (loading && items.length === 0) ||
    (filling && buckets.length === 0 && !error);
  // Catch up moved to each tab (13 Nov 2026): Activity has no catch-up rows,
  // no Threads list and never opens a card stack. An old link
  // (/activity?catchup=<entry | newest | threads>, /activity?threads=1) lands
  // on the right tab's catch up: an entry on its item's tab with it first
  // (the entry this screen holds is handed over, else the tab reads it by id).
  const oldCatchUp = searchParams.get(CATCH_UP_PARAM);
  const oldThreads = searchParams.get(THREADS_LIST_PARAM);
  useEffect(() => {
    if (oldCatchUp === null && oldThreads === null) return;
    const go = (entry: ActivityItem | null): void =>
      navigate(oldCatchUpTarget({ catchUp: oldCatchUp, threads: oldThreads, entry }), {
        replace: true,
      });
    const isEntry = oldCatchUp !== null && oldCatchUp !== 'newest' && oldCatchUp !== 'threads';
    if (!isEntry || workspaceId === null) {
      go(null);
      return;
    }
    const held =
      userId !== null
        ? heldEntries(
            items,
            peekActivityPage(activityPageKey(userId, workspaceId, 'unread', sort)),
            peekActivityPage(activityPageKey(userId, workspaceId, 'all', sort)),
          )
        : items;
    const known = held.find((item) => item.id === oldCatchUp);
    if (known !== undefined) {
      go(known);
      return;
    }
    // A cold link: the entry by id (its tab is its item's), then the tab.
    void fetchActivityEntry(supabase, workspaceId, oldCatchUp).then((res) => {
      if (!res.ok) logger.warn('catch-up: old link entry read failed', { error: res.error });
      go(res.ok ? res.data : null);
    });
    // Runs once per old link; the list it reads is whatever the screen holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oldCatchUp, oldThreads]);

  if (!listLoading) mark('activity:paint');
  // What the first frame painted (?paintlog): the kept or device-saved page,
  // or the loading line (nothing saved for this chip yet).
  const firstPaintRef = useRef<string | null>(null);
  firstPaintRef.current ??= listLoading ? 'activity:loading-paint' : 'activity:kept-paint';
  useLayoutEffect(() => {
    if (firstPaintRef.current !== null) mark(firstPaintRef.current);
  }, []);
  useKeptScroll(keptKey('scroll'), !listLoading);
  // Boxes only while nothing is held for the list; the cards settle once when
  // they land after them (a kept or device-saved page paints at once).
  const hadBoxes = useHadBoxes(listLoading && !(error && items.length === 0));
  useSettleOnLanding(listRef, !listLoading, hadBoxes);

  return (
    <>
      {/* No visible title (as Pipeline, Briefs, Assets and Plan): the page
          starts with the shell's chip row (All, Unread, Mentions); no
          catch-up rows (they live on each tab, 13 Nov 2026). ListScreen keeps
          the sr-only h1 for screen readers and e2e. The
          list sits in the shell's content: 16 under the chips, the gutter. */}
      <ListScreen
        title={ACTIVITY_TITLE}
        chips={
          <ActivityFilterBar
            state={state}
            onStateChange={setState}
            totalUnread={totalUnread}
            mentionCount={mentionCount}
          />
        }
      >
        {error && items.length === 0 ? (
          <LoadFailed onRetry={() => void loadActivity()} />
        ) : listLoading ? (
          <ActivityBoxes />
        ) : buckets.length === 0 ? (
          state === 'mentions' ? (
            <EmptyState icon={<IconAt size={ICON_SIZE.status} />} title={EMPTY_LINES.mentions} />
          ) : state === 'unread' ? (
            <EmptyState
              icon={<IconActivity size={ICON_SIZE.status} />}
              title={EMPTY_LINES.unread}
            />
          ) : (
            <EmptyState
              icon={<IconActivity size={ICON_SIZE.status} />}
              title="Activity across posts, briefs and people shows up here."
            />
          )
        ) : (
          // Plan's list frame (PlanTabList): 24 between sections, 16 heading
          // to rows; one heading per section, no count.
          <div ref={listRef} data-activity-list="" className={ACTIVITY_LIST_FRAME}>
            {shownBuckets.map((bucket, bucketIndex) => (
              <section
                key={bucket.key}
                data-activity-section={bucket.key}
                className={ACTIVITY_SECTION}
              >
                {bucketIndex === 0 && totalUnread > 0 ? (
                  // The heading keeps its own height: the 44 tall Tool sits
                  // over the line (absolute), its words on the times' right edge.
                  <div data-activity-head="" className="relative flex items-center">
                    <Text as="h2" role="section" data-activity-heading="">
                      {bucket.label}
                    </Text>
                    <Button
                      variant="link"
                      data-activity-mark-all=""
                      onClick={markAllRead}
                      className={MARK_ALL_PLACE}
                    >
                      {MARK_ALL_LABEL}
                    </Button>
                  </div>
                ) : (
                  <Text as="h2" role="section" data-activity-heading="">
                    {bucket.label}
                  </Text>
                )}
                <div className={LIST_CARD_STACK}>
                  {bucket.groups.map((group, groupIndex) => {
                    const id = group[0]?.id ?? bucket.key;
                    const card = (
                      <ActivityCard
                        group={group}
                        nowMs={nowMs}
                        timeZone={tz}
                        cache={cache}
                        presignEnabled={presignEnabled}
                        onOpenGroup={handleOpenGroup}
                        selfName={selfName}
                        side={side}
                        entering={entering.has(id)}
                      />
                    );
                    // Every row sits in the same box, so a new row arriving on
                    // top never remounts the one it pushes down (a remount
                    // re-reads its picture and flashes the row). The newest
                    // row's box is what the induction points at.
                    const first = bucketIndex === 0 && groupIndex === 0;
                    return (
                      <div
                        key={id}
                        {...(first ? { 'data-induction': INDUCTION_KEYS.activityList } : {})}
                        className="min-w-0"
                      >
                        {card}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}

            {showLoadMore ? (
              <LoadMore data-activity-load-more="" busy={loadingMore} onMore={onLoadMore} />
            ) : null}
          </div>
        )}
      </ListScreen>
    </>
  );
}

/**
 * Activity reads top to bottom on every width (17 Nov 2026): one column, at
 * most 720 wide (max-w-activity), on the chips' left edge, so a row whose
 * preview unfolds only pushes the rows under it. LIST_CARD_STACK, never the
 * list-card grid.
 */
const ACTIVITY_LIST_FRAME = `${ACTIVITY_LIST} w-full max-w-activity`;

/** Before the list paints: a guess at its top (top bar + chip row + the lead slot + the 16 under it). */
const ACTIVITY_LIST_TOP_GUESS = 168;
/** A section heading (16 line) and its 16 step to the rows (Plan's list frame). */
const ACTIVITY_HEADING_PX = 32;
/** Between sections (Plan's list frame). */
const ACTIVITY_SECTION_GAP_PX = 24;

/** The first `rows` item rows across the buckets, in order (empty buckets dropped). Pure. */
function capBuckets<B extends { groups: readonly unknown[] }>(
  buckets: readonly B[],
  rows: number,
): B[] {
  const out: B[] = [];
  let left = rows;
  for (const bucket of buckets) {
    if (left <= 0) break;
    const groups = bucket.groups.slice(0, left);
    left -= groups.length;
    out.push(groups.length === bucket.groups.length ? bucket : { ...bucket, groups });
  }
  return out;
}
