/** Files dropped anywhere on the page, or pasted. */

import { useEffect, useState } from 'react';
import { dragHasFiles, pictureFrom } from '../io/imageLoader';
import { NOT_A_PICTURE } from './ImageDrop';
import { kitFrom } from './project';
import { type FileKind } from './useFilePickers';
import { type PictureFiles } from './usePictureFiles';

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement)
  );
}

/** Where a file held over the page would go, while one is. */
export function useFileDrop({
  loadPicture,
  openKit,
  setFileError,
}: Pick<PictureFiles, 'loadPicture' | 'openKit' | 'setFileError'>): FileKind | null {
  const [dragging, setDragging] = useState<FileKind | null>(null);
  // A picture dropped anywhere on the page, or pasted, is the picture; a kit is opened. The
  // silhouette field takes its own drops and stops them reaching here; while a
  // file is held over it, the page's message says it will be the silhouette.
  // Entering and leaving are counted, not judged by `relatedTarget` (null in
  // Safari between children), so the message does not flicker.
  useEffect(() => {
    let depth = 0;
    const targetOf = (e: DragEvent): FileKind => {
      // While it is held only its type is known, not its name.
      const { items } = e.dataTransfer ?? {};
      if (Array.from(items ?? []).some((i) => /zip|json/.test(i.type))) return 'kit';
      return e.target instanceof Element && e.target.closest('[data-drop="silhouette"]')
        ? 'silhouette'
        : 'picture';
    };
    const enter = (e: DragEvent): void => {
      if (!dragHasFiles(e.dataTransfer)) return;
      depth++;
      setDragging(targetOf(e));
    };
    const over = (e: DragEvent): void => {
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      setDragging(targetOf(e));
    };
    const leave = (): void => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(null);
    };
    const end = (): void => {
      depth = 0;
      setDragging(null);
    };
    const drop = (e: DragEvent): void => {
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      const kit = kitFrom(e.dataTransfer);
      const file = pictureFrom(e.dataTransfer);
      if (kit) openKit(kit);
      else if (file) loadPicture(file);
      else setFileError('picture', NOT_A_PICTURE);
    };
    const paste = (e: ClipboardEvent): void => {
      if (isTyping(e.target)) return;
      const file = pictureFrom(e.clipboardData);
      if (!file) return;
      e.preventDefault();
      loadPicture(file);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    // Capture: a field's own drop stops the event before it bubbles to the window.
    window.addEventListener('drop', end, true);
    window.addEventListener('dragend', end);
    document.addEventListener('paste', paste);
    return (): void => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
      window.removeEventListener('drop', end, true);
      window.removeEventListener('dragend', end);
      document.removeEventListener('paste', paste);
    };
  }, [loadPicture, openKit, setFileError]);

  return dragging;
}
