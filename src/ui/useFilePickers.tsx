/**
 * The browser's file dialog, for each kind of file the app takes. One hidden input for each, so
 * that any button on the page can ask for a file: the rail's, the first visit's, and the banner's
 * after a file that could not be read.
 */

import { type JSX, useRef } from 'react';

export type FileKind = 'picture' | 'silhouette' | 'kit';

const KINDS: readonly FileKind[] = ['picture', 'silhouette', 'kit'];
const ACCEPT: Readonly<Record<FileKind, string>> = {
  // Another picture, or a kit to go on with: the rail's one button for both.
  picture: 'image/*,.zip,.json,application/zip,application/json',
  silhouette: 'image/*',
  kit: '.zip,.json,application/zip,application/json',
};

export interface FilePickers {
  readonly choose: (kind: FileKind) => void;
  /** To be drawn once, anywhere. */
  readonly inputs: JSX.Element;
}

export function useFilePickers(onFile: (kind: FileKind, file: File) => void): FilePickers {
  const ref = useRef<HTMLSpanElement | null>(null);
  return {
    choose: (kind): void => {
      ref.current?.querySelector<HTMLInputElement>(`input[data-kind="${kind}"]`)?.click();
    },
    inputs: (
      <span ref={ref} hidden>
        {KINDS.map((kind) => (
          <input
            key={kind}
            type="file"
            accept={ACCEPT[kind]}
            data-kind={kind}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event): void => {
              const file = event.target.files?.[0];
              if (file) onFile(kind, file);
              // Reset so the same file can be picked again.
              event.target.value = '';
            }}
          />
        ))}
      </span>
    ),
  };
}
