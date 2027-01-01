# ui: rules for Claude

Design tokens and the first shadcn-style primitives (Button, Input, Card) on Radix, for `apps/web` only (arch §7.1, §8.2).

## Public API (import from `@kizuna/ui`; `src/index.ts` is the single entry)
- `cn`, `Button`, `buttonVariants`, `Input`, `Card` (+ `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`), `Label`, `Alert` (focusable status or error region; W06-6), `Dialog` (modal sheet on Radix, controlled by `open`; gives the focus back, or to `fallbackFocus`; W11-2).
- `@kizuna/ui/tokens.css`: CSS variables (colour, light and `.dark`) and a Tailwind v4 `@theme inline` block (type scale, spacing, radii). `apps/web` imports it after `@import "tailwindcss"`.

## Rules
- Source package: no build step. `apps/web` compiles it (`transpilePackages`). Only `apps/web` may import it (dependency-cruiser `ui-web-only`).
- Pure presentation: no data fetching, no `@kizuna/*` imports, no Node built-ins.
- Colours stay WCAG 2.2 AA: text 4.5:1, large text and controls 3:1. Check when changing a token.
- Relative imports have no extension (moduleResolution Bundler), so Next resolves them without an alias.
- Add a primitive: new file in `src/components/`, export it from `src/index.ts`.

## How to test
- `pnpm verify:affected` (lint, typecheck). Components are exercised by `apps/web` tests.
