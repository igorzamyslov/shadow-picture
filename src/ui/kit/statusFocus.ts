/** The status heading's id, and the way to it: an action whose control goes away hands it the focus. */

export const STATUS_TITLE_ID = 'status-title';

export function focusStatus(): void {
  document.getElementById(STATUS_TITLE_ID)?.focus();
}
