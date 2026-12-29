/** "Open a kit": asks for a downloaded kit's zip, or the project.json out of one. */

import { type JSX } from 'react';
import { Button } from './kit/Button';

const TITLE = 'A zip you downloaded here before, or the project.json in it';

export function KitButton({ onChoose }: { readonly onChoose: () => void }): JSX.Element {
  return (
    <Button variant="quiet" title={TITLE} onClick={onChoose}>
      Open a kit
    </Button>
  );
}
