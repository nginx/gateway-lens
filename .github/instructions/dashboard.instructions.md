---
description: "Dashboard frontend conventions for gateway-lens: React 19 + TypeScript + React Flow + ELK structure, hooks and lint gotchas, testing, styling, state persistence."
applyTo: "dashboard/**"
---

# Dashboard Conventions

Validate with `make dashboard-build` (`tsc -b && vite build`), `make dashboard-lint`, and `make dashboard-test` after any change, including dependency bumps.

## Structure (`dashboard/src/`)

- `App.tsx` — the named export `App`. It holds state, data fetching and SSE, filter/collapse logic, and URL sync, and composes presentational components. Keep it lean; new UI goes in `components/`.
- `components/` — `GraphCanvas` (`graph-canvas.tsx`) owns everything React Flow: node/edge types, layout, measured sizes, keyboard navigation, fullscreen, minimap. The others are `TopBar`, `FilterBar`, `CheckboxDropdown`, `IssuesBar`, `InspectorPanel`, and `YamlPanel`.
- `graph/` — pure logic: `graph.ts` (filters, collapsing, styling via `buildFlowElements`), `layout.ts` (ELK layout, `computeLayout`/`buildGraph`, keyboard neighbor lookup), `theme.ts` (per-kind light/dark colors), `summary.ts` (header counts), `inspect.ts`.
- `state/` — persisted preferences (`colorScheme.ts`, `layout.ts` for orientation) and shareable URL state (`urlState.ts`).
- `styles/tokens.css` — color custom properties; `App.css` — app styles.

Put new pure logic in `graph/` or `state/` with unit tests rather than inline in components.

## Layout

- ELK (`elkjs`) is the only layout engine and stays an internal detail of `graph/layout.ts`.
- ELK runs in a Web Worker (`elk-worker.min.js?worker`, lazy-loaded). Tests mock the `?worker` import with elkjs's in-process fake worker and stub `ResizeObserver`.
- ELK needs real card sizes: `GraphCanvas` records measured dimensions and re-runs layout when they change, and unmeasured nodes stay `visibility: hidden` until then. Card padding compensates for border width so selection and error states don't change card size (which would trigger a relayout).
- Namespaces are ELK compound nodes. Wide rows wrap via invisible "wrap" edges toward `targetAspectRatio`.
- Each node renders one hidden source and one hidden target handle; the custom `routed` edge type draws ELK's routes.

## TypeScript and React Gotchas

- Data types passed to React Flow's `Node<T>` must be `type` aliases, not `interface` (TS2344, `Record<string, unknown>` constraint). Other data shapes use `interface`.
- Don't list `useEffectEvent` functions in effect deps. But if an effect's output depends on state read only through a `useEffectEvent`, that state must still be in the effect's deps or the effect won't re-run.
- Derive values each render instead of syncing state in an effect. For example, `colorScheme` is derived from `colorSchemeMode` and `systemColorScheme`; syncing it trips `react-hooks/set-state-in-effect`.
- `fitView()` returns a Promise; `void` it. Automatic fits (initial load, orientation change, fullscreen) pass `autoFitOptions` so large graphs stop at a legible zoom; only the Fit View button zooms out fully.
- `eslint.config.js` has an explicit `allowExportNames` list for files that export non-component helpers (e.g. `inspector.tsx`). Add any new exported helper there or lint fails.
- Keep `typescript` on 6.x until `typescript-eslint` supports TS 7.

## Testing

- Vitest + `@testing-library/react` (`render`, `screen`, `fireEvent`); component tests sit next to components (`*.test.tsx`).
- Mock browser globals with `vi.stubGlobal(...)` + `afterEach(() => vi.unstubAllGlobals())`. Assigning `window.matchMedia` directly trips `unbound-method` and `no-unnecessary-type-assertion`.
- Radix components defer focus moves and outside-click listeners, so wrap those assertions in `waitFor`.
- There is no `App.test.tsx`; push logic out of `App.tsx` into testable modules.

## Styling and UI

- Custom CSS plus Radix primitives (`radix-ui`) for accessible widgets (dropdown menu, popover).
- No hardcoded colors in CSS. Use `var(--color-*)` from `styles/tokens.css`. Dark mode keys off `:root[data-color-scheme='dark']`, which JS sets after resolving `system`. Graph colors in `theme.ts`/`graph.ts` are `Record<ColorScheme, …>` maps.
- Import React Flow's stylesheet before `App.css` so app overrides win.
- To add buttons next to zoom controls, use `<ControlButton>` inside `<Controls>`. Other canvas toggles go in the bottom-right `.canvas-actions` `<Panel>` as `.canvas-action-toggle` buttons with `aria-pressed`.
- Keep keyboard accessibility: cards are tab stops in reading order, arrow keys move between connected cards, Enter/Space activate, and focus rings use `:focus-visible`.
- Search syntax is a plain substring of name or namespace, or `namespace/name` (either side may be blank). Don't add field pickers or prefix DSLs.

## State Persistence

- localStorage modules follow the `load…`/`store…`/type-guard pattern with `gateway-lens:<name>` keys and try/catch, falling back to a default on invalid values.
- URL state (`urlState.ts`) uses `history.replaceState`, never `pushState`. Params are omitted at their defaults; Sets are encoded sorted and comma-joined via `encodeStringSet`/`decodeStringSet`. Group collapse state is not in the URL.
- Selection is an explicit persistent state; empty means nothing is selected. Never auto-select a node.

## Dependencies

- `npx npm-check-updates -u && npm install` for major bumps; `npm outdated` to review.
