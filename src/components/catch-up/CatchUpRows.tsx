// A catch-up card's body parts (9 Nov 2026), pure render: the chat's work
// layout rows (square photo 36 touch / 32 laptop, 12 to the text), in the
// message family's type (11 Nov 2026): on a phone the name is the family name
// token (SENDER_NAME_TYPE, 17 bold) and the text the message text token
// (BUBBLE_BODY_TYPE, 17/20); laptop keeps the label name and the body text.
// Name to text is one 4 step (a MessageBubble head row's), the same for a one
// line and a two line comment: the text that opens its thread adds no height
// (its 44 tap is a hit area, OPEN_THREAD_HIT), and the corner reaction key is
// out of the flow (on a phone only once the row has reactions: a plain
// message reacts from the long-press sheet). Then the
// feedback points (CheckpointCircle in the photo column, centred on the first
// text line), the event rows (actor, time, the line without the name), the
// day lines (DateLine, only when the card spans more than one day), the New
// line (a thin bad rule, "NEW" in meta at the right), long text (over 250
// words or 30 lines shows its head, then a quiet "more" that unfolds the rest
// in place and never opens the thread), tappable short links, every @name bold (mine in ink, MENTION_ME_PEER) and
// the row that mentions me tinted (MENTION_ME_ROW), the
// context strip (closed by default, a reading window when open; read only)
// and the error state. Tokens only; light and dark at parity.

import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import {
  BUBBLE_BODY_TYPE,
  MESSAGE_AVATAR_ROLE,
  MESSAGE_PHOTO_BOX,
  MESSAGE_PHOTO_COL,
  SENDER_NAME_TYPE,
  sized,
  useChatLayout,
} from '@/components/chat/chat-type';
import { Bone, ITEM_OUT, DUR_SLOW_MS, EASE, MOVE_CLASS, play } from '@/lib/motion';
import { Text, textRole } from '@/components/ui/Text';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { LinkPreviewCard } from '@/components/ui/LinkPreviewCard';
import { useLongPress } from '@/components/ui/useLongPress';
import { PressableRow } from '@/components/ui/PressableRow';
import {
  ICON_SIZE,
  IconAlertTriangle,
  IconChevronDown,
  IconChevronRight,
  IconPlay,
} from '@/components/ui/icons';
import { Thumbnail } from '@/components/media/Thumbnail';
import { CheckpointCircle, CHECKPOINT_HIT_CLASS } from '@/components/comments/CheckpointCircle';
import { DateLine, MENTION_ME_PEER, MENTION_ME_ROW } from '@/components/chat/MessageBubble';
import { ReplyQuoteBox } from '@/components/chat/ReplyQuote';
import { MessageAttachments, useAttachmentUrl } from '@/components/chat/MessageAttachments';
import { classifyAttachment, type MessageAttachment } from '@/lib/chat/attachments';
import { appPresignCache } from '@/lib/shared-presign';
import { env } from '@/lib/env';
import type { PresignCache } from '@/lib/asset-presign';
import { formatDayLabel, formatTime, threadWhen } from '@/lib/time';
import { cutLongText, linkRuns } from '@/lib/catch-up/text';
import { defaultPointOpen } from '@/lib/catch-up/body';
import type {
  CatchUpAuthor,
  CatchUpContext,
  CatchUpEventRow,
  CatchUpMessageRow,
  CatchUpPointsRow,
} from '@/lib/catch-up/body';

/** Long unbroken words (a 120-character link) wrap anywhere, never overflow. */
export const WRAP_ANYWHERE: CSSProperties = { overflowWrap: 'anywhere' };

/** The rows' side padding: the card's photo column starts here (the composer lines up with it). */
export const CATCH_UP_ROW_X = 'px-4';

/** A clip reveal (axis clip, 200 ms ease-ios): the strip and "more" windows open. */
export function clipReveal(el: Element | null): void {
  play(el, ITEM_OUT, [{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0% 0)' }], {
    duration: DUR_SLOW_MS,
    easing: EASE.ios,
  });
}

/**
 * The text that opens its thread: no height of its own (min-h-0 drops the
 * row's 44 minimum, which centred a one line text 12 lower than a two line
 * one), the 44 tap from a hit area centred on the text. The text itself sits
 * above the hit area (OPEN_THREAD_TEXT), so its links and "more" keep their taps.
 */
export const OPEN_THREAD_HIT =
  "relative block min-h-0 before:absolute before:inset-x-0 before:top-1/2 before:h-11 before:-translate-y-1/2 before:content-['']";
const OPEN_THREAD_TEXT = 'relative block';

const NAME_CHAR = /[\p{L}\p{N}_]/u;

/** One run of a text: plain, or a mention ("@name") that draws bold; `self` = mine. */
export interface MentionRun {
  text: string;
  mention: boolean;
  self: boolean;
}

/**
 * A text split around its mentions (13 Nov 2026, Slack way): each "@name" of
 * `labels` (the row's mentions) and my own "@name" as whole words. Pure.
 */
export function mentionRuns(
  text: string,
  labels: readonly string[],
  selfName: string | null,
): MentionRun[] {
  const self = selfName !== null && selfName !== '' ? `@${selfName}` : null;
  const all = [...new Set([...labels, ...(self !== null ? [self] : [])])]
    .filter((label) => label.length > 1)
    .sort((a, b) => b.length - a.length);
  const runs: MentionRun[] = [];
  let plain = '';
  let at = 0;
  while (at < text.length) {
    const before = at === 0 ? '' : (text[at - 1] ?? '');
    const hit =
      text[at] === '@' && !NAME_CHAR.test(before)
        ? all.find((label) => {
            if (!text.startsWith(label, at)) return false;
            const after = text[at + label.length] ?? '';
            return after === '' || !NAME_CHAR.test(after);
          })
        : undefined;
    if (hit === undefined) {
      plain += text[at] ?? '';
      at += 1;
      continue;
    }
    if (plain !== '') runs.push({ text: plain, mention: false, self: false });
    plain = '';
    runs.push({ text: hit, mention: true, self: hit === self });
    at += hit.length;
  }
  if (plain !== '') runs.push({ text: plain, mention: false, self: false });
  return runs;
}

/** Whether a row's mentions name me (the row tint). Pure. */
export function rowMentionsMe(
  labels: readonly string[] | undefined,
  selfName: string | null,
): boolean {
  return selfName !== null && selfName !== '' && (labels ?? []).includes(`@${selfName}`);
}

/**
 * A text with links (new tab, short labels) and its mentions bold (mine in
 * ink), in the message text token (17/20 on a phone; laptop is the body role).
 */
export function RichText(props: {
  text: string;
  selfName: string | null;
  /** The row's mention labels (catchUpText); absent: only my own @name. */
  mentions?: readonly string[] | undefined;
  className?: string;
}): ReactElement {
  const layout = useChatLayout();
  let at = 0;
  return (
    <Text
      role="body"
      as="p"
      data-catch-up-text=""
      style={WRAP_ANYWHERE}
      className={cn(
        'whitespace-pre-wrap text-fg',
        sized(BUBBLE_BODY_TYPE, layout),
        props.className,
      )}
    >
      {linkRuns(props.text).map((run) => {
        const key = at;
        if (run.kind === 'link') {
          at += run.href.length;
          return (
            <a
              key={key}
              href={run.href}
              target="_blank"
              rel="noopener noreferrer"
              data-catch-up-link=""
              className="text-fg underline"
            >
              {run.label}
            </a>
          );
        }
        at += run.text.length;
        let inner = 0;
        return (
          <span key={key}>
            {mentionRuns(run.text, props.mentions ?? [], props.selfName).map((seg) => {
              const k = inner;
              inner += seg.text.length;
              return seg.mention ? (
                <span
                  key={k}
                  data-catch-up-mention=""
                  data-catch-up-mention-me={seg.self ? '' : undefined}
                  className={cn('font-semibold', seg.self ? MENTION_ME_PEER : 'text-accent-hover')}
                >
                  {seg.text}
                </span>
              ) : (
                <span key={k}>{seg.text}</span>
              );
            })}
          </span>
        );
      })}
    </Text>
  );
}

/**
 * Long text (cutLongText: over 250 words or 30 lines): the head (the first
 * 250 words, at most 30 lines), then a quiet "more" (secondary, fg-2, 44 hit).
 * "more" unfolds the whole text in place: no inner scroll box, no window, and
 * never the thread (its press never reaches the open-thread button). Short
 * text renders whole.
 */
export function LongText(props: {
  text: string;
  selfName: string | null;
  /** The row's mention labels, drawn bold (RichText). */
  mentions?: readonly string[] | undefined;
  /** Wraps the text (the open-thread button); "more" always sits outside it. */
  wrap?: ((text: ReactElement) => ReactElement) | undefined;
}): ReactElement {
  const cut = cutLongText(props.text);
  const [open, setOpen] = useState(false);
  const wrap = props.wrap ?? ((text: ReactElement) => text);
  if (!cut.long || open) {
    return wrap(<RichText text={props.text} selfName={props.selfName} mentions={props.mentions} />);
  }
  return (
    <>
      {wrap(<RichText text={cut.head} selfName={props.selfName} mentions={props.mentions} />)}
      <PressableRow
        inline
        type="button"
        data-catch-up-more=""
        // Keep focus (and the keyboard) where it is; the click still lands.
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
        className={textRole(
          'secondary',
          'min-h-11 min-w-11 self-start text-left text-fg-2 focus-visible:lit-focus',
        )}
      >
        more
      </PressableRow>
    </>
  );
}

/**
 * The row head: square photo column (36 touch, 32 laptop; 12 to the text), then
 * the name (one line: the family name token on a phone, the label role on
 * laptop) + clock time (meta) on one baseline; the line is as tall as the
 * name's own line (the 16 meta line sits inside it), then 4 to the text.
 */
function RowFrame(props: {
  author: CatchUpAuthor;
  createdAt: string;
  timeZone: string | undefined;
  hook: Record<string, string>;
  under?: ReactNode;
  children: ReactNode;
  photo?: ReactNode;
  /** A thread reply's time (threadWhen 'relative'); absent: the clock time. */
  when?: string | undefined;
  /** The row's reactions (catch-up/CatchUpReactions): chips under the text, or the corner smiley. */
  reactions?: ReactNode;
  /** False: the corner smiley shows from md only (a phone card row with no reactions). */
  phoneKey?: boolean | undefined;
  /** It mentions me: the row tint + left bar (MENTION_ME_ROW, Slack way). */
  mentionsMe?: boolean | undefined;
}): ReactElement {
  const reacts = props.reactions !== undefined && props.reactions !== null;
  const layout = useChatLayout();
  const frame = cn('relative flex gap-3 py-2', CATCH_UP_ROW_X);
  return (
    <li
      {...props.hook}
      data-mentions-me={props.mentionsMe === true ? '' : undefined}
      // The tint sits under the row's own layer (isolate), never over its text.
      className={cn(frame, props.mentionsMe === true && 'isolate')}
    >
      {props.mentionsMe === true ? (
        <span aria-hidden="true" data-mention-me-tint="" className={MENTION_ME_ROW} />
      ) : null}
      <span data-catch-up-photo="" className={cn('shrink-0', sized(MESSAGE_PHOTO_COL, layout))}>
        {props.photo ?? (
          <Avatar
            name={props.author.name}
            {...(props.author.avatarUrl !== null ? { src: props.author.avatarUrl } : {})}
            role={MESSAGE_AVATAR_ROLE[layout]}
            decorative
          />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {/* With reactions wired, the head line ends clear of the corner smiley (40 + 4). */}
        <div
          className={cn(
            'flex min-w-0 items-baseline gap-2',
            reacts && (props.phoneKey === false ? 'md:pr-11' : 'pr-11'),
          )}
        >
          <Text
            role="label"
            className={cn(
              'min-w-0 truncate text-fg',
              layout === 'touch' && sized(SENDER_NAME_TYPE, layout),
            )}
            data-catch-up-name=""
          >
            {props.author.name}
          </Text>
          <Text role="meta" as="time" dateTime={props.createdAt} className="shrink-0">
            {props.when ?? formatTime(props.createdAt, props.timeZone)}
          </Text>
        </div>
        {props.under}
        {props.children}
        {props.reactions}
      </div>
    </li>
  );
}

/** A person's first name ("Priya Shah" -> "Priya"). Pure. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/** The first link in a text (its preview card), or null. Pure. */
export function firstLinkOf(text: string): string | null {
  for (const run of linkRuns(text)) if (run.kind === 'link') return run.href;
  return null;
}

/** The grey line on a reply drawn on its card, by the card's words family. Pure. */
export function repliedLine(family: 'chat' | 'comment', root: CatchUpMessageRow): string {
  return family === 'chat'
    ? `Replied in thread: ${root.text}`
    : `Replied to ${firstName(root.author.name)}: ${root.text}`;
}

/**
 * "N replies" under a message (chat's RepliesRow look): up to 2 replier photos,
 * bold count, the full last reply time on one line. Photos wrap away (hidden)
 * before the time ever truncates. Opens its thread.
 */
function RepliesLink(props: {
  count: number;
  repliers: readonly CatchUpAuthor[];
  lastAt: string | undefined;
  timeZone: string | undefined;
  onOpen: () => void;
}): ReactElement {
  return (
    <PressableRow
      inline
      type="button"
      data-catch-up-replies=""
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onOpen}
      className="relative flex min-h-11 min-w-11 max-w-full items-center gap-2 self-start text-left focus-visible:lit-focus"
    >
      {props.repliers.length > 0 ? (
        <span
          data-catch-up-replies-photos=""
          className="flex h-8 min-w-0 flex-wrap gap-1 overflow-hidden"
        >
          {props.repliers.map((r, i) => (
            <Avatar
              key={r.id ?? i}
              role="stack"
              name={r.name}
              {...(r.avatarUrl !== null ? { src: r.avatarUrl } : {})}
              decorative
            />
          ))}
        </span>
      ) : null}
      <Text role="label" className="shrink-0 font-semibold text-fg">
        {props.count === 1 ? '1 reply' : `${props.count} replies`}
      </Text>
      {props.lastAt !== undefined ? (
        <Text
          role="meta"
          as="time"
          dateTime={props.lastAt}
          data-catch-up-replies-time=""
          className="shrink-0 whitespace-nowrap"
        >
          {threadWhen(props.lastAt, 'relative', new Date(), props.timeZone)}
        </Text>
      ) : null}
    </PressableRow>
  );
}

/** A message or a comment in the chat's work layout. */
export function MessageRow(props: {
  row: CatchUpMessageRow;
  selfName: string | null;
  timeZone: string | undefined;
  /** Open its thread (null: the item has no threads, or inside a thread). */
  onOpenThread: (() => void) | null;
  trailing?: ReactNode;
  /** Inside a thread: the reply's time as threadWhen 'relative' ("Today at 10:12 AM"). */
  threadTime?: boolean | undefined;
  /** Its reactions (chips under the text, after the replies link); absent: none. */
  reactions?: ReactNode;
  /** The card's words family (the grey "Replied ..." line); default chat. */
  family?: 'chat' | 'comment' | undefined;
  /** Long-press / right-click: the one message action layer, anchored on the row. */
  onHold?: ((from: HTMLElement) => void) | undefined;
  /** A plain tap opens that same layer too (chat cards, 7 Dec 2026: Reply quotes). */
  tapHolds?: boolean | undefined;
  /** False: no corner smiley on a phone (its reactions part hides it there too). */
  phoneKey?: boolean | undefined;
  /** Tap a photo: the card's lightbox over the row's photos at that index. */
  onOpenPicture?: ((pictures: string[], index: number) => void) | undefined;
}): ReactElement {
  const { row } = props;
  const layout = useChatLayout();
  const rowRef = useRef<HTMLDivElement>(null);
  const hold = (): void => {
    if (rowRef.current !== null) props.onHold?.(rowRef.current);
  };
  const press = useLongPress(hold, { ignoreMouse: true });
  const link = firstLinkOf(row.text);
  const onOpenThread =
    props.onOpenThread ?? (props.tapHolds === true && props.onHold !== undefined ? hold : null);
  const text = (
    <LongText
      text={row.text}
      selfName={props.selfName}
      mentions={row.mentions}
      wrap={
        onOpenThread !== null
          ? (inner) => (
              <PressableRow
                type="button"
                data-catch-up-open-thread=""
                // Keep focus (and the keyboard) in the reply box: mouse down is swallowed
                // so no blur reflows the card and the click lands.
                onMouseDown={(event) => event.preventDefault()}
                onClick={onOpenThread}
                className={cn('text-left focus-visible:lit-focus', OPEN_THREAD_HIT)}
              >
                <span className={OPEN_THREAD_TEXT}>{inner}</span>
              </PressableRow>
            )
          : undefined
      }
    />
  );
  return (
    <RowFrame
      reactions={props.reactions}
      phoneKey={props.phoneKey}
      // My own rows (a reply sent from here) are never tinted.
      mentionsMe={!('state' in row) && rowMentionsMe(row.mentions, props.selfName)}
      author={row.author}
      createdAt={row.createdAt}
      timeZone={props.timeZone}
      when={
        props.threadTime === true
          ? threadWhen(row.createdAt, 'relative', new Date(), props.timeZone)
          : undefined
      }
      hook={{ 'data-catch-up-message': row.id }}
    >
      {row.earlierCaption != null && row.earlierCaption !== '' ? (
        <div
          data-catch-up-earlier=""
          className="flex flex-col gap-1 border-l border-border-strong pl-3"
        >
          <Text role="meta">Earlier caption</Text>
          <Text role="body" as="p" style={WRAP_ANYWHERE} className="text-fg-3">
            {row.earlierCaption}
          </Text>
        </div>
      ) : null}
      {row.quote !== undefined ? (
        <div data-catch-up-quote="">
          <ReplyQuoteBox author={row.quote.author} preview={row.quote.text} inBubble={layout} />
        </div>
      ) : null}
      {row.threadRoot !== undefined ? (
        <Text role="secondary" as="p" data-catch-up-in-thread="" className="truncate">
          {repliedLine(props.family ?? 'chat', row.threadRoot)}
        </Text>
      ) : null}
      <div
        ref={rowRef}
        {...(props.onHold !== undefined ? press.handlers : {})}
        onContextMenu={
          props.onHold !== undefined
            ? (event) => {
                event.preventDefault();
                hold();
              }
            : undefined
        }
        onClickCapture={(event) => {
          if (props.onHold !== undefined && press.consumeClickSuppression())
            event.stopPropagation();
        }}
        className="flex min-w-0 flex-col gap-1"
      >
        {text}
        {row.files !== undefined && row.files.length > 0 ? (
          <RowFiles files={row.files} onOpenPicture={props.onOpenPicture} />
        ) : null}
        {link !== null ? (
          // relative: above the text's hit area, so its top edge keeps its own tap.
          <LinkPreviewCard
            url={link}
            size="compact"
            tone="plain"
            className="relative w-full max-w-sm"
          />
        ) : null}
      </div>
      {props.onOpenThread !== null && row.replyCount > 0 ? (
        <RepliesLink
          count={row.replyCount}
          repliers={row.repliers ?? []}
          lastAt={row.lastReplyAt}
          timeZone={props.timeZone}
          onOpen={props.onOpenThread}
        />
      ) : null}
      {props.trailing}
    </RowFrame>
  );
}

/**
 * A row's photos and files (16 Nov 2026), under its text as chat draws them:
 * photos as one album (chat's AlbumGrid, the album's 240 width), other files
 * as chat's file rows. A photo tap opens the card's lightbox at that photo.
 */
export function RowFiles(props: {
  files: readonly MessageAttachment[];
  onOpenPicture: ((pictures: string[], index: number) => void) | undefined;
}): ReactElement {
  const images = props.files.filter((f) => classifyAttachment(f.mime) === 'image');
  const ids = images.map((f) => f.assetId);
  return (
    <div data-catch-up-files="" className={cn('min-w-0 max-w-full', images.length > 0 && 'w-60')}>
      <MessageAttachments
        attachments={props.files}
        cache={appPresignCache()}
        presignEnabled={env.VITE_ASSET_READ_URL !== undefined}
        album={images.length > 0}
        albumCorners="rounded-lg"
        onImageClick={(file) => props.onOpenPicture?.(ids, Math.max(0, ids.indexOf(file.assetId)))}
      />
    </div>
  );
}

/**
 * A feedback batch: the author row + "N checkpoints"; then each point with its
 * CheckpointCircle in the photo column (centred on the first text line: the
 * text block is py-3 on the 20 text line (centre 22; the message text token keeps the 20 line), the circle box h-11 (centre 22)), "{n} · {text}" on the
 * message text column, a chevron right. Tap toggles; an open point offers
 * "Reply" (its thread). No Resolve on cards.
 */
export function PointsRow(props: {
  row: CatchUpPointsRow;
  selfName: string | null;
  timeZone: string | undefined;
  onReply: (pointId: string) => void;
}): ReactElement {
  const { row } = props;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(row.points.filter(defaultPointOpen).map((p) => p.id)),
  );
  const toggle = (id: string): void =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const layout = useChatLayout();
  return (
    <>
      <RowFrame
        author={row.author}
        createdAt={row.createdAt}
        timeZone={props.timeZone}
        hook={{ 'data-catch-up-points': row.id }}
        under={
          <Text role="secondary" as="p">
            {row.points.length === 1 ? '1 checkpoint' : `${row.points.length} checkpoints`}
          </Text>
        }
      >
        {null}
      </RowFrame>
      {row.points.map((point) => {
        const isOpen = expanded.has(point.id);
        return (
          <li key={point.id} data-catch-up-point={point.id} data-open={isOpen ? '' : undefined}>
            <PressableRow
              flat
              insetFocus
              type="button"
              aria-expanded={isOpen}
              onClick={() => toggle(point.id)}
              className={cn(
                'flex w-full gap-3 text-left focus-visible:lit-focus-inset',
                CATCH_UP_ROW_X,
              )}
            >
              {/* The photo column (36 touch, 32 laptop): the 44 circle box centred on the first text line (22 down). */}
              <span
                className={cn('flex shrink-0 justify-center', sized(MESSAGE_PHOTO_COL, layout))}
              >
                <span data-catch-up-point-circle="" className={CHECKPOINT_HIT_CLASS}>
                  <CheckpointCircle n={point.n} state={point.open ? 'open' : 'resolved'} />
                </span>
              </span>
              <span
                data-catch-up-point-text=""
                style={WRAP_ANYWHERE}
                className={cn(
                  'min-w-0 flex-1 py-3',
                  textRole('body'),
                  sized(BUBBLE_BODY_TYPE, layout),
                  isOpen ? 'whitespace-pre-wrap text-fg' : 'truncate text-fg-2',
                )}
              >
                {`${point.n} · ${point.text}`}
              </span>
              <span className="flex h-11 shrink-0 items-center text-fg-3">
                <IconChevronRight size={ICON_SIZE.inline} />
              </span>
            </PressableRow>
            {isOpen && point.open ? (
              <div className={cn('flex gap-3', CATCH_UP_ROW_X)}>
                <span className={cn('shrink-0', sized(MESSAGE_PHOTO_COL, layout))} />
                <Button
                  type="button"
                  variant="ghost"
                  data-catch-up-point-reply=""
                  onClick={() => props.onReply(point.id)}
                  className="-ml-4"
                >
                  {point.replyCount > 0
                    ? `Reply · ${point.replyCount === 1 ? '1 reply' : `${point.replyCount} replies`}`
                    : 'Reply'}
                </Button>
              </div>
            ) : null}
          </li>
        );
      })}
    </>
  );
}

/** An event with no comment of its own: actor, time, the line without the name. */
export function EventRow(props: {
  row: CatchUpEventRow;
  timeZone: string | undefined;
}): ReactElement {
  const layout = useChatLayout();
  return (
    <RowFrame
      author={props.row.author}
      createdAt={props.row.createdAt}
      timeZone={props.timeZone}
      hook={{ 'data-catch-up-event': props.row.id }}
    >
      <Text
        role="body"
        as="p"
        data-catch-up-text=""
        style={WRAP_ANYWHERE}
        className={cn('text-fg', sized(BUBBLE_BODY_TYPE, layout))}
      >
        {props.row.line}
      </Text>
    </RowFrame>
  );
}

/** A day line between rows of different days ("Today", "Yesterday", "Fri 9 Oct"). */
export function DayLine(props: {
  at: string;
  timeZone: string | undefined;
  laptop: boolean;
}): ReactElement {
  return (
    <DateLine
      label={formatDayLabel(props.at, new Date(), props.timeZone)}
      layout={props.laptop ? 'laptop' : 'touch'}
    />
  );
}

/** The New line's rule: one thin line in the bad token. */
const NEW_RULE_CLASS = 'h-px flex-1 bg-bad';

/** The New line's word: "NEW" in the bad token, uppercase, semibold, meta size. No pill. */
function NewWord(): ReactElement {
  return (
    <span
      aria-hidden="true"
      data-new-word=""
      className={textRole('meta', 'shrink-0 font-semibold uppercase text-bad')}
    >
      New
    </span>
  );
}

/**
 * A card's New line (the first unread row): a thin rule in the bad token with
 * "NEW" in the same token at the right; no pill. data-new-line: the fill rule
 * scrolls to it. Tokens only, so light and dark flip together.
 */
export function NewLine(): ReactElement {
  return (
    <li
      role="separator"
      aria-label="New"
      data-new-line=""
      data-catch-up-new=""
      className="flex select-none items-center gap-2 px-4 pb-1 pt-3"
    >
      <span aria-hidden="true" data-new-rule="" className={NEW_RULE_CLASS} />
      <NewWord />
    </li>
  );
}

/**
 * The day line and the New line when they fall at the same row (the first
 * unread row starts a new day): ONE line, Slack's way. The day on the left, one
 * thin bad rule, "NEW" (bad, meta) on the right; never two stacked dividers.
 * Keeps data-new-line, so the fill rule scrolls to it like the New line.
 */
export function DayNewLine(props: { at: string; timeZone: string | undefined }): ReactElement {
  const label = formatDayLabel(props.at, new Date(), props.timeZone);
  return (
    <li
      role="separator"
      aria-label={`${label}, New`}
      data-new-line=""
      data-catch-up-day-new=""
      className="flex select-none items-center gap-2 px-4 pb-1 pt-3"
    >
      <span data-catch-up-day-label="" className={textRole('label', 'shrink-0 text-fg-2')}>
        {label}
      </span>
      <span aria-hidden="true" data-new-rule="" className={NEW_RULE_CLASS} />
      <NewWord />
    </li>
  );
}

/**
 * What goes above row `i` (pure): the combined day + New line when both fall
 * there, else the day line and/or the New line alone. Day lines only exist
 * when the card spans more than one day (dayBreaks).
 */
export function dividersAt(
  i: number,
  rowId: string,
  breaks: ReadonlySet<number>,
  firstNewId: string | null,
): 'day-new' | 'day' | 'new' | null {
  const day = breaks.has(i);
  const isNew = firstNewId !== null && rowId === firstNewId;
  if (day && isNew) return 'day-new';
  if (day) return 'day';
  return isNew ? 'new' : null;
}

/** Loading rows (Bone), the rows' own footprint, no spinner. */
export function BoneRows({ count = 3 }: { count?: number }): ReactElement {
  const layout = useChatLayout();
  return (
    <ul data-catch-up-bones="" aria-hidden="true" className="flex flex-col py-2">
      {Array.from({ length: count }, (_, place) => `bone-${place}`).map((id) => (
        <li key={id} className={cn('flex gap-3 py-2', CATCH_UP_ROW_X)}>
          <Bone
            lit="flat"
            className={cn('shrink-0 rounded-lg', sized(MESSAGE_PHOTO_BOX, layout))}
          />
          <span className="flex min-w-0 flex-1 flex-col gap-2">
            <Bone lit="flat" className="h-4 w-1/3 rounded" />
            <Bone lit="flat" className="h-4 w-3/4 rounded" />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The card's error state: the reply box and buttons stay usable. */
export function CardError(props: { onRetry: () => void }): ReactElement {
  return (
    <div
      data-catch-up-error=""
      role="status"
      className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-8 text-center"
    >
      <span className="text-fg-3">
        <IconAlertTriangle size={ICON_SIZE.status} />
      </span>
      <Text role="label">Couldn&apos;t load this card.</Text>
      <Button type="button" variant="secondary" onClick={props.onRetry}>
        Retry
      </Button>
    </div>
  );
}

/** The big picture in the reading window, with its 1/N marker; tap opens the lightbox. */
function StripPicture(props: {
  pictures: string[];
  cache: PresignCache;
  presignEnabled: boolean;
  onOpen: (index: number) => void;
}): ReactElement {
  const first = props.pictures[0] ?? null;
  return (
    <PressableRow
      type="button"
      data-catch-up-strip-picture=""
      onClick={() => props.onOpen(0)}
      className="relative block h-44 w-full overflow-hidden rounded-lg focus-visible:lit-focus"
    >
      <Thumbnail
        assetVersionId={first}
        cache={props.cache}
        presignEnabled={props.presignEnabled}
        aspect="square"
        fallback={{ kind: 'glyph' }}
        alt="Post picture"
      />
      {props.pictures.length > 1 ? (
        <span
          className={textRole(
            'meta',
            'lit-pill absolute right-2 top-2 rounded-full bg-bg px-2 text-fg',
          )}
        >
          {`1/${props.pictures.length}`}
        </span>
      ) : null}
    </PressableRow>
  );
}

function StripVideo(props: {
  versionId: string;
  cache: PresignCache;
  presignEnabled: boolean;
}): ReactElement {
  const { url } = useAttachmentUrl(props.versionId, props.cache, props.presignEnabled);
  return url !== null ? (
    // A video post plays inline with its controls (muted captions are the post's own).
    <video
      data-catch-up-strip-video=""
      src={url}
      controls
      playsInline
      className="h-44 w-full rounded-lg bg-bg"
    />
  ) : (
    <Bone lit="flat" className="block h-44 w-full rounded-lg" />
  );
}

/**
 * The context strip (non-chat cards), under the name row, closed by default:
 * one min-h-11 row (thumbnail 36 touch / 32 laptop, label, due, first line, ⌄). Open: a reading
 * window (max-h-64, scrolls itself): the big picture (1/N; tap opens the
 * lightbox), a video inline, then the full text. Read only. Closing resets
 * its scroll.
 */
export function ContextStrip(props: {
  context: CatchUpContext;
  cache: PresignCache;
  presignEnabled: boolean;
  onOpenPicture: (index: number) => void;
}): ReactElement {
  const { context } = props;
  const [open, setOpen] = useState(false);
  const windowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) clipReveal(windowRef.current);
  }, [open]);
  const firstLine = context.text.split('\n')[0] ?? '';
  const thumb = context.pictures[0] ?? null;
  const layout = useChatLayout();
  return (
    <div
      data-catch-up-strip=""
      data-open={open ? '' : undefined}
      className="shrink-0 border-b border-border"
    >
      <PressableRow
        flat
        insetFocus
        type="button"
        aria-expanded={open}
        data-catch-up-strip-toggle=""
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'flex min-h-11 w-full items-center gap-3 py-1 text-left focus-visible:lit-focus-inset',
          CATCH_UP_ROW_X,
        )}
      >
        {thumb !== null || context.video !== null ? (
          <span
            className={cn(
              'relative shrink-0 overflow-hidden rounded-lg',
              sized(MESSAGE_PHOTO_BOX, layout),
            )}
          >
            <Thumbnail
              assetVersionId={thumb}
              cache={props.cache}
              presignEnabled={props.presignEnabled}
              aspect="square"
              fallback={{ kind: 'glyph' }}
              alt=""
            />
            {context.video !== null ? (
              <span className="absolute inset-0 flex items-center justify-center text-fg">
                <IconPlay size={ICON_SIZE.inline} />
              </span>
            ) : null}
          </span>
        ) : null}
        <span data-catch-up-strip-text="" className="flex min-w-0 flex-1 items-center gap-2">
          <Text role="label" className="shrink-0 text-fg">
            {context.label}
          </Text>
          {context.due !== null ? (
            <Text role="secondary" className={cn('shrink-0', context.due.bad && 'text-bad')}>
              {context.due.text}
            </Text>
          ) : null}
          {context.due !== null && !open && firstLine !== '' ? (
            <Text role="secondary" aria-hidden="true" className="shrink-0">
              ·
            </Text>
          ) : null}
          {!open && firstLine !== '' ? (
            <Text role="secondary" className="min-w-0 truncate">
              {firstLine}
            </Text>
          ) : null}
        </span>
        <span className={cn('shrink-0 text-fg-2', MOVE_CLASS.turn, open && 'rotate-180')}>
          <IconChevronDown size={ICON_SIZE.inline} />
        </span>
      </PressableRow>
      {open ? (
        <div
          ref={windowRef}
          data-catch-up-strip-window=""
          className="lit-well mx-4 mb-3 flex max-h-64 flex-col gap-3 overflow-y-auto overscroll-contain rounded-lg border border-border bg-panel-2 p-3"
        >
          {context.video !== null ? (
            <StripVideo
              versionId={context.video}
              cache={props.cache}
              presignEnabled={props.presignEnabled}
            />
          ) : context.pictures.length > 0 ? (
            <StripPicture
              pictures={context.pictures}
              cache={props.cache}
              presignEnabled={props.presignEnabled}
              onOpen={props.onOpenPicture}
            />
          ) : null}
          {context.text !== '' ? (
            <Text role="body" as="p" style={WRAP_ANYWHERE} className="whitespace-pre-wrap text-fg">
              {context.text}
            </Text>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
