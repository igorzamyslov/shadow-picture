/** The paper a template is printed on, by where the browser says the person is. */

/** Where Letter is the usual paper; everywhere else it is A4. */
const LETTER = new Set([
  ...['US', 'CA', 'MX', 'PH', 'PR'],
  ...['CL', 'CO', 'CR', 'DO', 'GT', 'NI', 'PA', 'SV', 'VE'],
]);

export function paperFor(language: string): 'a4' | 'letter' {
  try {
    const { region } = new Intl.Locale(language);
    return region !== undefined && LETTER.has(region) ? 'letter' : 'a4';
  } catch {
    return 'a4';
  }
}
