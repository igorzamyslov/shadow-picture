/**
 * The pill button (the insert generator's src/kit/Button.tsx). A blocked action stays focusable and
 * says why: `aria-disabled="true"` and `aria-describedby` pointing at a visually hidden sentence,
 * never the `disabled` attribute.
 */

import { type JSX, type ReactNode, useId } from 'react';
import { Icon, type IconName } from './icons';

export interface ButtonProps {
  readonly variant?: 'primary' | 'secondary' | 'quiet' | 'soft';
  readonly icon?: IconName | undefined;
  /** Present: the button is blocked and this says why. */
  readonly blockedReason?: string | undefined;
  readonly wide?: boolean;
  /** Set on a button that shows or hides more: whether the rest is shown now. */
  readonly expanded?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
  readonly title?: string | undefined;
}

export function Button({
  variant = 'secondary',
  icon,
  blockedReason,
  wide = false,
  expanded,
  onClick,
  children,
  title,
}: ButtonProps): JSX.Element {
  const id = useId();
  const blocked = blockedReason !== undefined;
  return (
    <>
      <button
        type="button"
        className={`k-btn k-btn--${variant}${wide ? ' k-btn--wide' : ''}`}
        aria-expanded={expanded}
        aria-disabled={blocked ? 'true' : undefined}
        aria-describedby={blocked ? id : undefined}
        title={blocked ? blockedReason : title}
        onClick={(): void => {
          if (!blocked) onClick();
        }}
      >
        {icon && <Icon name={icon} size={16} />}
        {children}
      </button>
      {blocked && (
        <span id={id} className="visually-hidden">
          {blockedReason}
        </span>
      )}
    </>
  );
}

export function IconButton({
  icon,
  label,
  title = label,
  shortcuts,
  blockedReason,
  onClick,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly title?: string;
  /** Its keys, for a screen reader (`aria-keyshortcuts`). */
  readonly shortcuts?: string;
  /** Present: the button is blocked and this says why. */
  readonly blockedReason?: string | undefined;
  readonly onClick: () => void;
}): JSX.Element {
  const id = useId();
  const blocked = blockedReason !== undefined;
  return (
    <>
      <button
        type="button"
        className="k-iconbtn"
        aria-label={label}
        aria-keyshortcuts={shortcuts}
        aria-disabled={blocked ? 'true' : undefined}
        aria-describedby={blocked ? id : undefined}
        title={blocked ? blockedReason : title}
        onClick={(): void => {
          if (!blocked) onClick();
        }}
      >
        <Icon name={icon} size={18} />
      </button>
      {blocked && (
        <span id={id} className="visually-hidden">
          {blockedReason}
        </span>
      )}
    </>
  );
}
