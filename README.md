# IxDOM

**IxDOM** (Interactive DOM) evaluates DOM element interactivity and filters the DOM for interactive subtrees. For instance, to ground a web agent with DOM snapshots that approximate GUI snapshots.

> *Interactivity is defined hierarchically in terms of an element's application state: an element is (visually) perceivable if it is exposed to the user through the GUI. A perceivable element is further interactive if it is not excluded from user input. Actionability could moreover be narrowed down to interactive elements that have dynamic behaviour attached – a property that cannot reliably be detected at the element level.*
>
> Actionable ⊂ **Interactive** ⊂ All Elements

### Example

> Get an idea of how it works: try the 🧪 **[Interactive Demo](./demo/demo.html)** in a local browser.

``` js
import { checkInteractivity, filterInteractive } from "@webfuse-com/ixdom";

// Check if an element is interactive:
const click = targetElement => {
  const { isInteractive } = checkInteractivity(targetElement, {
    invisible: false  // disables invisible check
  });

  if(!isInteractive) return;

  automation.click(targetElement);
};

// Create a DOM snapshot (weakly corresponding to the GUI):
const surfaceDOMSnapshot = () => {
  return filterInteractive(document, {
    offViewport: true
  }).outerHTML;
};
```

### Integrate

``` ts
checkInteractivity(
  element: Element,
  checks?: Checks,
  options?: Options
): {
  isInteractive: boolean;
  reason?: "notElement" | keyof Checks;
  isContent?: boolean;
}

filterInteractive(
  dom: Document | Element,
  checks?: Checks,
  elementOverrideChecks?:
    | { [ tagName: string ]: Partial<Checks> }
    | Map<string, Partial<Checks>>,
  virtualDOM?: Document | Element,  // pass dom to filter in place
  onNonInteractive?: (element: Element, reason: keyof Checks) => void
): Element  // virtual DOM (root as passed)
```

``` ts
type Checks = {
  clipped?: boolean;       // true
  collapsed?: boolean;     // true
  disabled?: boolean;      // true
  disconnected?: boolean;  // true
  hidden?: boolean;        // true
  inert?: boolean;         // true
  invisible?: boolean;     // true
  modalBlocked?: boolean;  // true
  occluded?: boolean;      // true
  unclickable?: boolean;   // true
  unrendered?: boolean;    // true
  ariaDisabled?: boolean;  // false
  ariaHidden?: boolean;    // false
  transparent?: boolean;   // false
  offScrolled?: boolean;   // false
  offViewport?: boolean;   // false
};

type Options = {
  skipParentChecks?: boolean;  // false: skip checks inherited from parents ('hidden', 'inert', 'disabled', 'ariaHidden', 'unrendered', 'transparent'), e.g., when parents are checked already
};
```

> `filterInteractive` creates a 'surface'-only DOM. By default, `elementOverrideChecks` relaxes `input`, `select` and `textarea` elements to account for custom-style input patterns (e.g., occluded by a click-receiver element):
>
> ``` ts
> {
>   "input":    { clipped: false, collapsed: false, hidden: false, invisible: false, occluded: false, transparent: false, unclickable: false, unrendered: false },
>   "select":   { clipped: false, collapsed: false, hidden: false, invisible: false, occluded: false, transparent: false, unclickable: false, unrendered: false },
>   "textarea": { clipped: false, collapsed: false, hidden: false, invisible: false, occluded: false, transparent: false, unclickable: false, unrendered: false }
> }
> ```

> The `occluded` check temporarily scrolls elements into view (restored once done; the resulting scroll events are suppressed, ahead of page listeners if `observeScrollEvents()` is called before page scripts). With `offViewport` or `offScrolled` enabled, the window or scroll containers, respectively, are not scrolled: elements that pass these checks are partially in view already.

#### Module

``` console
npm install webfuse-com/ixdom
```

``` js
import * as IxDOM from "@webfuse-com/ixdom";
```

### Shadow DOM

Checks follow the rendered (flat) tree: slotted elements are assessed within their slot, and `filterInteractive` keeps open shadow roots in the virtual DOM. Closed shadow roots are inspected if attached after `exposeClosedShadowRoots()` (called by the browser bundle). Otherwise, their contents are not filtered, and content slotted into them is assessed as if placed in the host. Closed `<details>` are handled explicitly.

### Experiments

#### Setup

``` console
npm install
```

#### Build

``` console
npm run build
```

> Tests and debugging use the browser build (`dist.browser/IxDOM.js`): build first.

#### Test

``` console
npm run test
```

``` console
npm run test:<SUITE> -- [<FLAG>*]
```

| Suite | Note |
| :- | :- |
| `checkInteractivity` | _Per-check fixtures (`test/checkInteractivity/*.test.html`)_ |
| `filterInteractive` | _Virtual DOM fixtures (`test/filterInteractive/*.test.html`)_ |
| `scrollEvents` | _Scroll restoration and event suppression of the `occluded` check_ |

| Flag | Description | Default |
| :- | :- | :- |
| `--no-headless` | Show the browsers. | – |
| `--timeout <ms>` | Keep visible browsers open after each fixture. | `2000` |
| `--keepalive` | Do not close browsers. | – |
| `--concurrency <N>` | Parallel browsers. | `4` |

#### Debug

``` console
npm run debug -- [<URL=https://example.org>]
```

> Opens a visible browser on the page with the library injected as `window.IxDOM`.

#### Evaluate

> Provide `MODEL_PROVIDER_API_KEY`, `MODEL_PROVIDER_BASE_URL`, and `MODEL_NAME` to .env (compare [example](./.env.example)).

``` console
git submodule update --init eval/webarena
npm install
python3.10 -m pip install --user -r eval/requirements.txt
python3.10 -m playwright install chromium && python3.10 -m nltk.downloader punkt punkt_tab
```

##### WebArena

``` console
npm run eval:webarena:install
```

``` console
npm run eval:webarena:sites:<command>
```

> `<command>` ∈ { `start`, `status`, `reset`, `stop` }

``` console
npm run eval:webarena:<subject> -- --verbose --no-headless --split 10,20 --workers 4 --resume
```

> `<subject>` ∈ { `dom`, `dom-interactive-only`, `dom-perceivable-only`, `dom-declared-only` }

``` console
npm run eval:webarena:_summarize -- <results-date>
```