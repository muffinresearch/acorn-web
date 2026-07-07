// Shim that maps Firefox's lit.all.mjs exports to the npm lit package.
// This ensures a single Lit instance in Storybook, avoiding the
// <!--?lit$...-->  template-part markers that appear with two instances.
export { html, css, unsafeCSS, LitElement, nothing, noChange } from 'lit';
export { classMap } from 'lit/directives/class-map.js';
export { styleMap } from 'lit/directives/style-map.js';
export { ifDefined } from 'lit/directives/if-defined.js';
export { ref, createRef } from 'lit/directives/ref.js';
export { repeat } from 'lit/directives/repeat.js';
export { when } from 'lit/directives/when.js';
export { directive, Directive } from 'lit/directive.js';
export { literal, html as staticHtml, unsafeStatic } from 'lit/static-html.js';
