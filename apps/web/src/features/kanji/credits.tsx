import type { ContentCredit } from '../../shared/content';

/** The small line that the licences ask for wherever the data is shown. */
export const Credits = ({ credits }: { credits: readonly ContentCredit[] }) => (
  <p className="text-xs text-muted-foreground">
    Strokes, parts and dictionary data:{' '}
    {credits.map(({ name, license, licenseUrl, url, attribution }, i) => {
      const href = licenseUrl ?? url;
      // Without the source's remark in brackets, which the full notice in `title` repeats.
      const label = `${name} (${license.replace(/\s*\(.*\)$/, '')})`;
      return (
        <span key={name}>
          {i > 0 ? ', ' : null}
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              title={attribution}
              className="scroll-mb-28 underline focus-visible:outline-2 focus-visible:outline-ring"
            >
              {label}
            </a>
          ) : (
            label
          )}
        </span>
      );
    })}
    .
  </p>
);
