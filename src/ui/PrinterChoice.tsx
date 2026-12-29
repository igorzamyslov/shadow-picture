/**
 * The printer: a short list by name and size, and "Other" for a bed of any size. It decides how big
 * a block may be and how many plates there are, so it is in the open, before a download.
 */

import { type JSX, useState } from 'react';
import { NumberField } from './Fields';
import { PRINTER_ID, RANGES } from './fieldRules';
import { Icon } from './kit/icons';
import { PRINTER_PRESETS, type Printer, sameBed } from './settings';

const OTHER = 'other';

const bedOf = ({ side, height }: (typeof PRINTER_PRESETS)[number]): Printer => ({
  bedWidthMm: side,
  bedDepthMm: side,
  bedHeightMm: height,
});

export function PrinterChoice({
  printer,
  onPrinter,
}: {
  readonly printer: Printer;
  readonly onPrinter: (patch: Partial<Printer>) => void;
}): JSX.Element {
  /** "Other" was chosen, though its size may still be that of a printer in the list. */
  const [other, setOther] = useState(false);
  const preset = PRINTER_PRESETS.find((p) => sameBed(bedOf(p), printer));
  const own = other || preset === undefined;
  const { bedWidthMm, bedDepthMm, bedHeightMm } = printer;
  return (
    <>
      <div className="k-field">
        <label className="k-field__label" htmlFor={PRINTER_ID}>
          Printer
        </label>
        <span className="k-field__box k-select field-box">
          <select
            id={PRINTER_ID}
            className="k-field__input"
            value={own ? OTHER : String(preset.side)}
            onChange={(e): void => {
              const chosen = PRINTER_PRESETS.find((p) => String(p.side) === e.target.value);
              setOther(chosen === undefined);
              if (chosen) onPrinter(bedOf(chosen));
            }}
          >
            {PRINTER_PRESETS.map((p) => (
              <option key={p.side} value={String(p.side)}>
                {`${String(p.side)} mm bed: ${p.names}`}
              </option>
            ))}
            <option value={OTHER}>Other</option>
          </select>
          <Icon name="chevron-down" size={16} />
        </span>
      </div>
      {own && (
        <div className="opt-grid opt-grid--three">
          <NumberField
            label="Bed width"
            unit="mm"
            value={bedWidthMm}
            {...RANGES.bedWidthMm}
            onCommit={(v): void => {
              onPrinter({ bedWidthMm: v });
            }}
          />
          <NumberField
            label="Bed depth"
            unit="mm"
            value={bedDepthMm}
            {...RANGES.bedDepthMm}
            onCommit={(v): void => {
              onPrinter({ bedDepthMm: v });
            }}
          />
          <NumberField
            label="Height"
            unit="mm"
            value={bedHeightMm}
            {...RANGES.bedHeightMm}
            onCommit={(v): void => {
              onPrinter({ bedHeightMm: v });
            }}
          />
        </div>
      )}
    </>
  );
}
