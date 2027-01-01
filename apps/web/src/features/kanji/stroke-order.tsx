'use client';

import { Button, cn } from '@kizuna/ui';
import { Play, SkipForward, StepForward } from 'lucide-react';
import { useEffect, useReducer, type CSSProperties } from 'react';
import { STROKE_VIEW_BOX } from '../../shared/content';
import { numberPlaces, opened, strokeReducer, strokeTime } from './stroke-player';
import { useReducedMotion } from './use-reduced-motion';

const LINE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 4,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

/**
 * Draws a kanji stroke by stroke, over the kanji itself, in a parent with `relative`. It takes no
 * room, so it can come late: the drawing fills the `size-40` square at the top, the buttons stand
 * on both sides of it.
 */
export function StrokeOrder({ strokes }: { strokes: readonly string[] }) {
  const reducedMotion = useReducedMotion();
  const [player, dispatch] = useReducer(strokeReducer, null, () =>
    opened(strokes.length, reducedMotion),
  );
  const { shown, mode } = player;
  const time = strokeTime(strokes.length);

  useEffect(() => {
    if (mode !== 'playing') return;
    const timer = setTimeout(() => dispatch('strokeDone'), time + 120);
    return () => clearTimeout(timer);
  }, [mode, shown, time]);

  const numbered = mode === 'stepping' || (mode === 'finished' && reducedMotion);
  const visible = strokes.slice(0, shown);
  return (
    <>
      <svg
        viewBox={STROKE_VIEW_BOX}
        aria-hidden
        data-strokes={shown}
        className="pointer-events-none absolute left-1/2 top-0 size-40 -translate-x-1/2"
        style={{ '--stroke-time': `${time}ms` } as CSSProperties}
      >
        <g className="text-border">
          {strokes.slice(shown).map((d, i) => (
            <path key={i} d={d} {...LINE} />
          ))}
        </g>
        {visible.map((d, i) => {
          const isNewest = mode !== 'finished' && i === shown - 1;
          return (
            <g key={i}>
              {isNewest ? <path d={d} {...LINE} className="text-border" /> : null}
              <path
                // A single stroke that plays again must start its animation again.
                key={isNewest ? 'drawing' : 'drawn'}
                d={d}
                {...LINE}
                pathLength={1}
                strokeDasharray={isNewest ? 1 : undefined}
                className={cn(isNewest && 'text-primary motion-safe:animate-stroke')}
              />
            </g>
          );
        })}
        {numbered
          ? numberPlaces(visible).map((at, i) =>
              at ? (
                <text
                  key={i}
                  {...at}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className="fill-primary stroke-card text-[8px] font-semibold [paint-order:stroke]"
                  strokeWidth={2.5}
                >
                  {i + 1}
                </text>
              ) : null,
            )
          : null}
      </svg>
      <StrokeButton
        className="right-[calc(50%+5.25rem)]"
        onClick={() => dispatch(mode === 'playing' ? 'stop' : 'play')}
      >
        {mode === 'playing' ? (
          <>
            <SkipForward aria-hidden className="size-5" /> Show all
          </>
        ) : (
          <>
            <Play aria-hidden className="size-5" /> Play again
          </>
        )}
      </StrokeButton>
      <StrokeButton className="left-[calc(50%+5.25rem)]" onClick={() => dispatch('next')}>
        <StepForward aria-hidden className="size-5" /> Next stroke
      </StrokeButton>
      <p role="status" className="sr-only">
        {mode === 'stepping' ? `Stroke ${shown} of ${strokes.length}` : ''}
      </p>
    </>
  );
}

const StrokeButton = ({ className, ...props }: React.ComponentProps<typeof Button>) => (
  <Button
    variant="ghost"
    className={cn(
      'absolute top-12 h-16 flex-col gap-1 whitespace-nowrap px-1 text-xs',
      // The smallest phones have no room for two words side by side (W11-4).
      'max-[359px]:w-14 max-[359px]:whitespace-normal',
      className,
    )}
    {...props}
  />
);
