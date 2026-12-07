// One catch-up card (9 Nov 2026): one ITEM (a post, a brief, a plan item, a
// bank idea, a chat, a chat thread). Frame: rounded-2xl, the catch-up-card
// surface (light: panel + hairline; dark: panel-3 + strong edge, no shadow:
// it fell on Keep unread / Mark as read under the card). First row: the name row (min-h-14, a faint fg tint, hairline under)
// with the centred title and ⌄; a tap opens the ActionMenu (Open <kind>, Copy
// link; no Mute, no Star). While typing on a phone its left slot is Hide
// keyboard and its right slot the ink check (Mark as read + next). Under it,
// on non-chat cards, the context strip (closed). Then the rows in the chat's
// work layout with the "New" line and day lines; the fill rule places the
// scroll; scrolling up loads older rows without moving the reading position.
// The thread tip is a plain row above the reply box: a top hairline (the list
// ends at it), its words on the row inset, "Got it" ending on the same inset.
// The reply box sits at the bottom. Read only: no edit, no resolve. Pure
// render: the screen owns every read and write.

import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ComponentType } from 'react';
import type { HTMLAttributes, ReactElement, ReactNode, Ref, UIEvent } from 'react';
import { cn } from '@/lib/cn';
import { sized, TIP_LINE_TYPE, useChatLayout } from '@/components/chat/chat-type';
import { Text } from '@/components/ui/Text';
import { Tag } from '@/components/ui/Tag';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { PressableRow } from '@/components/ui/PressableRow';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import {
  ICON_SIZE,
  IconCheck,
  IconCheckCircle,
  IconBank,
  IconBriefs,
  IconChat,
  IconChevronDown,
  IconEyeOff,
  IconKeyboardHide,
  IconPipeline,
  IconPlan,
  type IconProps,
} from '@/components/ui/icons';
import type { PresignCache } from '@/lib/asset-presign';
import { KEEP_UNREAD, MARK_AS_READ } from '@/lib/catch-up/copy';
import { dayBreaks, fillScrollTop } from '@/lib/catch-up/text';
import type { CatchUpItem } from '@/lib/catch-up/queue';
import { wordsFamily } from '@/lib/catch-up/tip';
import type { CatchUpBodyResult, CatchUpMessageRow, CatchUpRow } from '@/lib/catch-up/body';
import { CatchUpRowReactions, useCatchUpReactions } from '@/components/catch-up/CatchUpReactions';
import {
  BoneRows,
  CardError,
  ContextStrip,
  DayLine,
  DayNewLine,
  dividersAt,
  EventRow,
  MessageRow,
  NewLine,
  PointsRow,
} from '@/components/catch-up/CatchUpRows';
import type { ReactionsApi } from '@/lib/reactions/use-reactions';

/** A message the person sent from this card: pending, sent, or Not sent (Retry). */
export interface SentMessage extends CatchUpMessageRow {
  state: 'sending' | 'sent' | 'failed';
}

/** How close to the top (px) a scroll asks for older rows. */
const OLDER_AT_PX = 120;

export interface CatchUpCardProps {
  item: CatchUpItem;
  /** The body once read (undefined while it loads: Bone rows keep the footprint). */
  body: CatchUpBodyResult | undefined;
  /** Older rows loaded by scrolling up (oldest first), drawn above the body's rows. */
  older: readonly CatchUpRow[];
  /** Messages sent from this card (appended, newest last). */
  sent: readonly SentMessage[];
  selfName: string | null;
  timeZone?: string | undefined;
  laptop: boolean;
  /** The swipe tint while dragging: read (the accent ink, bg-accent; never green) or keep (soft grey). */
  tint: 'read' | 'keep' | null;
  /** Phone typing: the name row's slots (Hide keyboard, the check). */
  typing: { onHideKeyboard: () => void; onRead: () => void } | null;
  /** The name row's menu. */
  menu: { title: string; items: readonly ActionMenuItem[] };
  /** The reply box (null for a card with none). */
  reply?: ReactNode;
  /** The thread tip above the reply box (null: none). */
  tip?: { text: string; onDismiss: () => void } | null;
  onRetrySend: (id: string) => void;
  onRetryLoad: () => void;
  /** Open a message's or comment's thread full screen (null rows open none). */
  onOpenThread: (root: CatchUpMessageRow) => void;
  /**
   * Long-press / right-click a message: the one message action layer. `reactions`
   * is the card's reactions api (pass it on the action target, so the sheet's
   * emoji row writes through the same optimistic path as the chips).
   */
  onHoldMessage?:
    | ((row: CatchUpMessageRow, from: HTMLElement, reactions: ReactionsApi) => void)
    | undefined;
  /** Open a feedback point's thread. */
  onOpenPoint: (pointId: string, row: CatchUpRow) => void;
  /** Scroll near the top: load older rows (the screen ignores repeats). */
  onNearTop: () => void;
  cache: PresignCache;
  presignEnabled: boolean;
  onOpenPicture: (pictures: string[], index: number) => void;
  cardRef?: Ref<HTMLDivElement>;
  /** The body's scroller (the screen keeps its position across a thread). */
  bodyRef?: Ref<HTMLDivElement>;
  gesture?: Pick<
    HTMLAttributes<HTMLDivElement>,
    'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onClickCapture'
  >;
}

/**
 * The fill rule's scrollTop moved DOWN to the next row top (tops ascending),
 * so the top row starts whole and the newest rows are never cut under the
 * reply box (16 Nov 2026, Slack: a photo on the last comment was cut). The
 * browser clamps past the bottom, so the newest row always ends in view. Pure.
 */
export function snapToRowTop(scrollTop: number, rowTops: readonly number[]): number {
  const next = rowTops.find((top) => top >= scrollTop);
  return Math.max(0, next ?? scrollTop);
}

/** The kind sticker on a card's name row: the nav icon + word. Pure. */
export function stickerOf(kind: CatchUpItem['kind']): {
  label: string;
  Icon: ComponentType<IconProps>;
} {
  switch (kind) {
    case 'post':
      return { label: 'Post', Icon: IconPipeline };
    case 'plan-item':
      return { label: 'Plan', Icon: IconPlan };
    case 'brief':
      return { label: 'Brief', Icon: IconBriefs };
    case 'idea':
      return { label: 'Idea', Icon: IconBank };
    default:
      return { label: 'Chat', Icon: IconChat };
  }
}

/** The solid kind sticker (ui/Tag, ink fill: black in light, white in dark; never grey, never faded). */
export function KindSticker(props: { kind: CatchUpItem['kind'] }): ReactElement {
  const { label, Icon } = stickerOf(props.kind);
  return (
    <span data-catch-up-sticker={props.kind} className="mr-1 flex shrink-0">
      <Tag label={label} icon={Icon} className="bg-accent font-semibold uppercase text-accent-fg" />
    </span>
  );
}

function setRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref !== undefined && ref !== null) (ref as { current: T | null }).current = value;
}

/**
 * The ink check (Mark as read + next) on the typing name row: round 48,
 * primary (bg-accent: black in light, white in dark), never green; it matches
 * Hide keyboard on the left in size and weight.
 */
export function TypingCheck(props: { onPress: () => void }): ReactElement {
  return (
    <Button
      type="button"
      variant="primary"
      shape="round"
      aria-label={MARK_AS_READ}
      data-catch-up-typing-read=""
      className="h-12 w-12"
      // Keep the keyboard: mouse down is swallowed until the press lands.
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onPress}
    >
      <IconCheck size={ICON_SIZE.nav} />
    </Button>
  );
}

export function CatchUpCard(props: CatchUpCardProps): ReactElement {
  const { item, body } = props;
  const layout = useChatLayout();
  const chat = item.kind === 'chat-main';
  const ready = body !== undefined && body !== 'skip' && body !== 'error' ? body : null;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const placedRef = useRef(false);
  // The scrollTop the fill rule last wrote; a scroll elsewhere is the person's own.
  const placedTopRef = useRef<number | null>(null);
  const userScrolledRef = useRef(false);
  const olderHeightRef = useRef<number | null>(null);
  const rows: CatchUpRow[] = ready !== null ? [...props.older, ...ready.rows] : [];
  const firstRowId = rows[0]?.id ?? null;
  // Every shown message / comment's reactions: one batched read for the card
  // (older rows add one more, for their ids only), after paint.
  const reactionIds = rows.filter((r) => r.kind === 'message').map((r) => r.id);
  const reactions = useCatchUpReactions(item, reactionIds, ready);
  const lastSentId = props.sent[props.sent.length - 1]?.id ?? null;

  // The fill rule, when the card's rows land: at the "New" line when what
  // follows is taller than the body, else at the bottom. Until the person
  // scrolls, rows that grow later (reactions, link previews, photos) re-apply
  // it, so the newest row never ends under the reply box.
  const place = (el: HTMLDivElement): void => {
    const line = el.querySelector<HTMLElement>('[data-new-line]');
    const rowEls = el.querySelectorAll<HTMLElement>('[data-catch-up-rows] > li');
    // offsetTop counts from the card (the positioned parent), not from this
    // scroll body: take the body's own offset off, or the New line lands
    // above the visible rows by the name row + strip height.
    const base = rowEls[0]?.offsetParent === el ? 0 : el.offsetTop;
    const top = fillScrollTop({
      newTop: line !== null ? line.offsetTop - base : null,
      contentHeight: el.scrollHeight,
      bodyHeight: el.clientHeight,
    });
    // No half-cut row at the top, never a cut row at the bottom: the next row top.
    el.scrollTop = snapToRowTop(
      top,
      Array.from(rowEls, (r) => r.offsetTop - base),
    );
    placedTopRef.current = el.scrollTop;
  };
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el === null || ready === null || placedRef.current) return;
    placedRef.current = true;
    place(el);
    // Once per card; place reads only refs.
  }, [ready]);
  const placed = ready !== null;
  useEffect(() => {
    const el = scrollRef.current;
    const list = el?.querySelector('[data-catch-up-rows]');
    if (el == null || list == null || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => {
      if (userScrolledRef.current) watch.disconnect();
      else place(el);
    });
    watch.observe(list);
    return () => watch.disconnect();
    // Once the rows list exists; place reads only refs.
  }, [placed]);

  // Older rows above: keep the reading position (add what grew above).
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const before = olderHeightRef.current;
    if (el === null || before === null) return;
    olderHeightRef.current = null;
    el.scrollTop += el.scrollHeight - before;
  }, [firstRowId]);

  // A sent message shows at once (scrolled to the bottom).
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el === null || lastSentId === null) return;
    userScrolledRef.current = true;
    el.scrollTop = el.scrollHeight;
  }, [lastSentId]);

  const onScroll = (event: UIEvent<HTMLDivElement>): void => {
    const el = event.currentTarget;
    const at = placedTopRef.current;
    if (at !== null && Math.abs(el.scrollTop - at) > 1) userScrolledRef.current = true;
    if (ready === null || !ready.hasOlder || el.scrollTop > OLDER_AT_PX) return;
    userScrolledRef.current = true;
    if (olderHeightRef.current === null) olderHeightRef.current = el.scrollHeight;
    props.onNearTop();
  };

  const breaks = dayBreaks(rows, props.timeZone);
  const drawn: ReactNode[] = [];
  rows.forEach((row, i) => {
    // Day and New at the same row: one combined line (Slack parity, 9 Nov 2026).
    const dividers = dividersAt(i, row.id, breaks, ready?.firstNewId ?? null);
    if (dividers === 'day-new') {
      drawn.push(<DayNewLine key="new" at={row.createdAt} timeZone={props.timeZone} />);
    } else if (dividers === 'day') {
      drawn.push(
        <DayLine
          key={`day-${row.id}`}
          at={row.createdAt}
          timeZone={props.timeZone}
          laptop={props.laptop}
        />,
      );
    } else if (dividers === 'new') {
      drawn.push(<NewLine key="new" />);
    }
    if (row.kind === 'message') {
      drawn.push(
        <MessageRow
          key={row.id}
          row={row}
          selfName={props.selfName}
          timeZone={props.timeZone}
          onOpenThread={
            ready?.threads === true ? () => props.onOpenThread(row.threadRoot ?? row) : null
          }
          // Chat cards (7 Dec 2026): a tap opens the long-press sheet; Reply quotes.
          tapHolds={chat}
          family={wordsFamily(item.kind)}
          onHold={
            props.onHoldMessage !== undefined
              ? (from) => props.onHoldMessage?.(row, from, reactions)
              : undefined
          }
          // Phone: no corner smiley on a row with no reactions (the long-press sheet reacts).
          phoneKey={false}
          onOpenPicture={props.onOpenPicture}
          reactions={
            <CatchUpRowReactions
              id={row.id}
              api={reactions}
              workspaceId={item.workspaceId}
              phoneKey={false}
            />
          }
        />,
      );
    } else if (row.kind === 'points') {
      drawn.push(
        <PointsRow
          key={row.id}
          row={row}
          selfName={props.selfName}
          timeZone={props.timeZone}
          onReply={(pointId) => props.onOpenPoint(pointId, row)}
        />,
      );
    } else {
      drawn.push(<EventRow key={row.id} row={row} timeZone={props.timeZone} />);
    }
  });
  for (const message of props.sent) {
    drawn.push(
      <MessageRow
        key={message.id}
        row={message}
        selfName={props.selfName}
        timeZone={props.timeZone}
        onOpenThread={null}
        trailing={
          message.state === 'failed' ? (
            <span data-catch-up-not-sent="" className="flex items-center gap-2">
              <Text role="secondary" className="text-bad">
                Not sent
              </Text>
              <Button variant="ghost" type="button" onClick={() => props.onRetrySend(message.id)}>
                Retry
              </Button>
            </span>
          ) : null
        }
      />,
    );
  }

  const title = ready?.title ?? props.menu.title;
  const nameButton = (
    <PressableRow
      inline
      align="center"
      data-catch-up-name-row-button=""
      aria-haspopup="menu"
      className="flex min-w-11 max-w-full items-center justify-center gap-1 px-2"
    >
      <KindSticker kind={item.kind} />
      <Text role="heading" as="h2" data-catch-up-title="" className="min-w-0 truncate">
        {title}
      </Text>
      <span className="shrink-0 text-fg-2">
        <IconChevronDown size={ICON_SIZE.inline} />
      </span>
    </PressableRow>
  );

  return (
    <div
      ref={props.cardRef}
      data-catch-up-card={item.key}
      data-catch-up-kind={item.kind}
      {...props.gesture}
      className="catch-up-card relative flex min-h-0 flex-1 touch-pan-y select-none flex-col overflow-hidden rounded-2xl border"
    >
      <div
        data-catch-up-name-row=""
        className="flex min-h-14 shrink-0 items-center gap-2 border-b border-border bg-fg/[0.03] px-2"
      >
        <span className="flex w-12 shrink-0 justify-start">
          {props.typing !== null ? (
            <IconButton
              type="button"
              label="Hide keyboard"
              data-catch-up-hide-keyboard=""
              onMouseDown={(event) => event.preventDefault()}
              onClick={props.typing.onHideKeyboard}
              className="h-12 w-12 rounded-full bg-fg/10"
            >
              <IconKeyboardHide size={ICON_SIZE.nav} />
            </IconButton>
          ) : null}
        </span>
        {/* The menu's opener wrappers may shrink, so a long title ends in "…"
            inside the row instead of running past the card's edge. */}
        <span className="flex min-w-0 flex-1 justify-center [&>span>span]:min-w-0 [&>span]:min-w-0">
          <ActionMenu
            title={props.menu.title}
            items={props.menu.items}
            trigger={nameButton}
            align="left"
          />
        </span>
        <span className="flex w-12 shrink-0 justify-end">
          {props.typing !== null ? <TypingCheck onPress={props.typing.onRead} /> : null}
        </span>
      </div>
      {ready?.context != null ? (
        <ContextStrip
          context={ready.context}
          cache={props.cache}
          presignEnabled={props.presignEnabled}
          onOpenPicture={(index) => props.onOpenPicture(ready.context?.pictures ?? [], index)}
        />
      ) : null}
      <div
        ref={(el) => {
          scrollRef.current = el;
          setRef(props.bodyRef, el);
        }}
        data-catch-up-body=""
        onScroll={onScroll}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
      >
        {body === 'error' ? (
          <CardError onRetry={props.onRetryLoad} />
        ) : ready === null ? (
          <BoneRows count={chat ? 4 : 3} />
        ) : (
          <>
            {ready.hasOlder ? <BoneRows count={1} /> : null}
            <ul data-catch-up-rows="" className="flex flex-col py-2">
              {drawn}
            </ul>
          </>
        )}
      </div>
      {props.tip != null && props.reply != null && props.typing === null ? (
        <div
          data-catch-up-tip=""
          // A plain row: the list ends at its hairline; words on the row inset
          // (16, the photos' x); "Got it" (px-3 hit) ends on the same inset.
          className="flex shrink-0 items-center justify-between gap-2 border-t border-border pl-4 pr-1"
        >
          <Text
            role="body"
            data-catch-up-tip-text=""
            // The secondary look (fg-2). Phone: the words wrap to a second
            // line (never cut, never under "Got it"); from 768 one line, cut.
            className={cn('min-w-0 text-fg-2 md:truncate', sized(TIP_LINE_TYPE, layout))}
          >
            {props.tip.text}
          </Text>
          <Button
            type="button"
            variant="link"
            data-catch-up-tip-dismiss=""
            className="min-h-11 shrink-0 px-3"
            onClick={props.tip.onDismiss}
          >
            Got it
          </Button>
        </div>
      ) : null}
      {props.reply != null ? (
        // Mid-swipe the card is on its way out: its reply box takes no taps.
        <div
          data-catch-up-reply-slot=""
          aria-hidden={props.tint !== null ? true : undefined}
          className={cn('shrink-0', props.tint !== null && 'pointer-events-none')}
        >
          {props.reply}
        </div>
      ) : null}
      {props.tint !== null ? (
        <div
          aria-hidden="true"
          data-catch-up-tint={props.tint}
          className={cn(
            'pointer-events-none absolute inset-0 z-raised flex flex-col items-center justify-center gap-3',
            props.tint === 'read' ? 'bg-accent text-accent-fg' : 'bg-fg/10 text-fg',
          )}
        >
          {props.tint === 'read' ? (
            <IconCheckCircle size={ICON_SIZE.status} />
          ) : (
            <IconEyeOff size={ICON_SIZE.status} />
          )}
          <Text role="heading" className="text-current">
            {props.tint === 'read' ? MARK_AS_READ : KEEP_UNREAD}
          </Text>
        </div>
      ) : null}
    </div>
  );
}
