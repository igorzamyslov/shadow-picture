/**
 * The keyboard shortcuts of Undo and Redo (the insert generator's src/ui/historyKeys.ts): what a key
 * event asks for, where it is left to the browser, and how the buttons name them.
 */

export type HistoryKey = 'undo' | 'redo';

/** Whether the person uses a Mac: the shortcut is Cmd there, and a title says so. */
export function isMac(userAgent: string): boolean {
  return /Mac|iPhone|iPad|iPod/.test(userAgent);
}

type KeyPress = Pick<
  KeyboardEvent,
  'key' | 'code' | 'repeat' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'isComposing'
>;

/**
 * What a key press asks for: Ctrl+Z or Cmd+Z undoes; Shift+Ctrl+Z, Shift+Cmd+Z and Ctrl+Y redo.
 * The key is read by its letter, and by its place on the keyboard when the layout has no Latin
 * letter there (a Cyrillic layout gives "я" for Z).
 */
export function historyKeyOf(e: KeyPress): HistoryKey | null {
  if (e.altKey || e.isComposing || e.repeat) return null;
  const letter = e.key.toLowerCase();
  const key = /^[a-z]$/.test(letter) ? letter : e.code.replace(/^Key/, '').toLowerCase();
  if (key === 'z' && (e.ctrlKey || e.metaKey)) return e.shiftKey ? 'redo' : 'undo';
  // Cmd+Y is the browser's history on a Mac, so it is left.
  return key === 'y' && e.ctrlKey && !e.metaKey && !e.shiftKey ? 'redo' : null;
}

const NO_NATIVE_UNDO = new Set(['button', 'checkbox', 'file', 'radio', 'range']);

/**
 * Whether the focus is somewhere that has its own undo: there the keys belong to the field. A number
 * box has one only while something typed in it waits to be taken (`data-committed` in Fields.tsx).
 */
export function hasNativeUndo(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement)
    return !NO_NATIVE_UNDO.has(target.type) && target.dataset['committed'] === undefined;
  return (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/** The title of an Undo or Redo button: "Undo (Ctrl+Z)", "Undo (⌘Z)" on a Mac. */
export function historyTitle(which: HistoryKey, mac: boolean): string {
  if (which === 'undo') return `Undo (${mac ? '⌘Z' : 'Ctrl+Z'})`;
  return `Redo (${mac ? '⇧⌘Z' : 'Ctrl+Y'})`;
}
