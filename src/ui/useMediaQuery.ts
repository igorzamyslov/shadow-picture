import { useEffect, useState } from 'react';

/** The phone layout: the rail becomes a sheet at the foot of the screen (app.css has the same line). */
export const PHONE_QUERY = '(width < 760px)';

/** Whether a media query holds now; draws again when that changes. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => globalThis.matchMedia(query).matches);
  useEffect(() => {
    const list = globalThis.matchMedia(query);
    const update = (): void => {
      setMatches(list.matches);
    };
    update();
    list.addEventListener('change', update);
    return (): void => {
      list.removeEventListener('change', update);
    };
  }, [query]);
  return matches;
}
