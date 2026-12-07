// The chat's reply tip above the composer (7 Dec 2026). Its rule (3 Got its
// or 3 days) lives in src/lib/chat/thread-tip.ts. Tokens only, so light and dark stay at parity.
// Flat look: no frame or fill, a --border hairline above it.

import { useEffect, useState, type ReactElement } from 'react';
import type { ChatLayout } from '@/components/chat/chat-type';
import { Button } from '@/components/ui/Button';
import { LANE_STRIP, PHONE_PAD_FLUSH, TEXT_KEY_PULL } from '@/components/ui/layout';
import { cn } from '@/lib/cn';
import {
  HOLD_TIP_DISMISS,
  HOLD_TIP_TEXT,
  HOLD_TIP_TEXT_LAPTOP,
  dismissHoldTip,
  noteHoldTipShown,
  shouldShowHoldTip,
} from '@/lib/chat/thread-tip';

/** The tip's markup. Hook-free so it is unit tested. Laptop names the right-click. */
export function holdTipView(onDismiss: () => void, layout: ChatLayout = 'touch'): ReactElement {
  return (
    <div
      data-hold-tip=""
      role="note"
      data-lane="strip"
      className={cn(
        LANE_STRIP,
        'flex items-center gap-3 border-t border-border py-1 pr-1 text-base text-fg-2',
        // Phone (12 Nov 2026): the strip and its words on the 16 page edge, the
        // words wrap to a second line; "Got it" whole, its words ending 16 from
        // the right (TEXT_KEY_PULL). Laptop: as before.
        layout === 'laptop' ? 'pl-3' : 'pl-1',
        PHONE_PAD_FLUSH,
      )}
    >
      <p className={cn('min-w-0 flex-1', layout === 'laptop' && 'truncate')}>
        {layout === 'laptop' ? HOLD_TIP_TEXT_LAPTOP : HOLD_TIP_TEXT}
      </p>
      <Button
        type="button"
        variant="link"
        onClick={onDismiss}
        className={cn('min-w-11 shrink-0', TEXT_KEY_PULL)}
      >
        {HOLD_TIP_DISMISS}
      </Button>
    </div>
  );
}

/**
 * `empty`: the chat has no messages yet (a new chat, empty notes): nothing to
 * reply to, so the tip waits. `joinedAt`: the account's sign-up time (the tip
 * goes for good 3 days after it). Got it hides it for this chat open (the
 * mount); the third Got it retires it (lib/chat/thread-tip.ts).
 */
export function ThreadHoldTip({
  userId,
  layout = 'touch',
  empty = false,
  joinedAt = null,
}: {
  userId: string;
  layout?: ChatLayout;
  empty?: boolean;
  joinedAt?: string | null;
}): ReactElement | null {
  const [show, setShow] = useState(() => shouldShowHoldTip(userId, { joinedAt }));
  useEffect(() => {
    setShow(shouldShowHoldTip(userId, { joinedAt }));
  }, [userId, joinedAt]);
  useEffect(() => {
    if (show && !empty) noteHoldTipShown(userId);
  }, [show, empty, userId]);
  if (!show || empty) return null;
  return holdTipView(() => {
    dismissHoldTip(userId);
    setShow(false);
  }, layout);
}
