
# Demo vite pipeline notes

This branch contains a Claude-generated port of the [original rust pipeline created by Juliana Gaibler](https://github.com/FirefoxUX/acorn-web/)

The intent of this branch is a proof of concept to show that vite can be used to build a transformation pipeline.

This code should not be considered production ready, and it's likely that a future version built for production would be based on a detailed specification that covers consumer use-cases and technical considerations in more detail.

This code can be used to explore that as a frame of reference and as a starting point for a more detailed specification.

## Open questions:

* Should this pipeline live in-tree for building an acorn-web package as well as our internal storybook?
* Are the transformation choices here correct for the output needed?
* Do we need to provide different options for output? (e.g. when to emit a file versus inlining).
* Would the resulting package assume consumers would use fluent?
* For web consumption what are the trade-offs around performance? How much of that can that be deferred to consumer tools?
* How can we test the output that is produced so that we would know if the output is broken by changes to components?


---


# acorn-web

Firefox `moz-*` web components, extracted and transformed for use outside Firefox.

## Usage

### Import everything

Registers all components at once:

```js
import "acorn-web";
```

### Import a single component

```js
import "acorn-web/components/moz-button";
```

### HTML

Components render with English strings by default — no setup required:

```html
<moz-button label="Click me"></moz-button>

<moz-checkbox label="Enable feature" checked></moz-checkbox>

<moz-toggle label="Dark mode"></moz-toggle>

<moz-message-bar
  type="warning"
  message="This action cannot be undone."
></moz-message-bar>

<moz-card>
  <span slot="header">Card title</span>
  Card body content.
</moz-card>
```

### Global styles

Import shared Firefox design-system styles (tokens, resets, typography):

```js
import "acorn-web/styles/common-shared.css";
```

### Localization

- **English (default)**: Components work out of the box — aria-labels, titles, and alt text are all present.
- **Fluent (optional)**: Install `@fluent/bundle` and `@fluent/dom`, then call `initFluent()`. All `data-l10n-id` elements translate automatically. FTL files ship at `dist/locales/en-US/`.
- **Custom i18n**: Set up your own `document.l10n` implementation, or set attributes (`title`, `aria-label`, `alt`) directly on component host elements.

### Vite

No special configuration required — acorn-web ships ES modules. Assets (icons, images) are at `dist/assets/` and referenced via relative URLs inside the package.

---

## Development

### Prerequisites

- Node.js >= 18
- A local Firefox source checkout with a built objdir (for the build step)

### Build components from Firefox source

```bash
export FIREFOX_ROOT=/path/to/firefox
npm run build
```

If `chrome-map.json` doesn't exist yet under an `obj-*/` directory in your
Firefox checkout, generate it first:

```bash
./mach build-backend --backend=ChromeMap
```

### View in Storybook

```bash
npm ci
npm run storybook
```

Storybook runs at http://localhost:6006.

### Quality checks

```bash
npm test              # Run the Vitest suite
npm run typecheck      # tsc --noEmit, type-checks JSDoc across src/vite-plugins/
npm run lint           # ESLint
npm run format         # Prettier — write formatting fixes
npm run format:check   # Prettier — check only, no writes
```

## License

[MPL-2.0](https://opensource.org/licenses/MPL-2.0)
