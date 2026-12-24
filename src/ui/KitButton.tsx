/** "Open a kit": takes a downloaded kit's zip, or the project.json out of one. */

import { type JSX, useRef } from 'react';
import { Button } from './kit/Button';

const TITLE = 'A zip you downloaded here before, or the project.json in it';

export function KitButton({
  onKit,
  link = false,
}: {
  readonly onKit: (file: File) => void;
  /** As a link in a line of text. */
  readonly link?: boolean;
}): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const choose = (): void => inputRef.current?.click();
  return (
    <>
      {link ? (
        <button type="button" className="link" title={TITLE} onClick={choose}>
          Open a kit
        </button>
      ) : (
        <Button variant="quiet" title={TITLE} onClick={choose}>
          Open a kit
        </Button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept=".zip,.json,application/zip,application/json"
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event): void => {
          const file = event.target.files?.[0];
          if (file) onKit(file);
          // Reset so the same file can be picked again.
          event.target.value = '';
        }}
      />
    </>
  );
}
