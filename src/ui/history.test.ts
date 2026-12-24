// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { pushStep, redoStep, startHistory, undoStep } from './history';
import { hasNativeUndo, historyKeyOf, historyTitle } from './historyKeys';

describe('history', () => {
  it('steps back and forward, and a new change drops what was undone', () => {
    let h = pushStep(pushStep(startHistory('a'), 'b', 0), 'c', 0);
    h = undoStep(undoStep(h));
    expect(h.present).toBe('a');
    expect(undoStep(h)).toBe(h);
    h = redoStep(h);
    expect(h.present).toBe('b');
    h = pushStep(h, 'd', 0);
    expect(h.future).toEqual([]);
    expect(undoStep(h).present).toBe('b');
  });

  it('joins changes of one kind in quick succession, and no others', () => {
    let h = pushStep(startHistory(0), 1, 0, 'size');
    h = pushStep(h, 2, 900, 'size');
    h = pushStep(h, 3, 1800, 'size');
    expect(h.past).toEqual([0]);
    h = pushStep(h, 4, 1900, 'gap');
    h = pushStep(h, 5, 9000, 'gap');
    expect(h.past).toEqual([0, 3, 4]);
    // After going back, the next change is a step of its own.
    h = pushStep(undoStep(h), 6, 9001, 'gap');
    expect(h.past).toEqual([0, 3, 4]);
  });

  it('keeps a hundred steps', () => {
    let h = startHistory(0);
    for (let i = 1; i <= 150; i++) h = pushStep(h, i, 0);
    expect(h.past).toHaveLength(100);
    expect(h.past[0]).toBe(50);
  });
});

describe('the keys', () => {
  const key = (k: string, more: KeyboardEventInit = {}): KeyboardEvent =>
    new KeyboardEvent('keydown', { key: k, ...more });

  it('are Ctrl or Cmd with Z, with Shift to redo, and Ctrl+Y', () => {
    expect(historyKeyOf(key('z', { ctrlKey: true }))).toBe('undo');
    expect(historyKeyOf(key('z', { metaKey: true }))).toBe('undo');
    expect(historyKeyOf(key('Z', { metaKey: true, shiftKey: true }))).toBe('redo');
    expect(historyKeyOf(key('y', { ctrlKey: true }))).toBe('redo');
    expect(historyKeyOf(key('я', { ctrlKey: true, code: 'KeyZ' }))).toBe('undo');
    expect(historyKeyOf(key('y', { metaKey: true }))).toBeNull();
    expect(historyKeyOf(key('z'))).toBeNull();
    expect(historyTitle('undo', true)).toBe('Undo (⌘Z)');
  });

  it('are left to a text field, not to a slider', () => {
    const input = document.createElement('input');
    expect(hasNativeUndo(input)).toBe(true);
    input.type = 'range';
    expect(hasNativeUndo(input)).toBe(false);
  });
});
