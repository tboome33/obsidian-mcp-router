/**
 * Thin wrapper around `defuddle/node` for use in the ingestion pipeline.
 *
 * `defuddle` (kepano/defuddle, MIT, the same library obsidian-clipper uses
 * for content extraction) parses an HTML page in a virtual DOM (LinkeDOM
 * for an HTML string, as measured on 0.19.5 — not JSDOM) and returns the "article body" stripped of navigation, header,
 * sidebar, footer, ads, social-share widgets, related-article rails,
 * cookie banners, etc.
 *
 * Why this exists separately from `safe-fetch-html.mjs`:
 *   - `safeFetchHtml` returns the RAW HTML as the page served it.
 *   - `extractMainContent` runs defuddle on top of that raw HTML and
 *     returns ONLY the article body (and metadata defuddle parsed
 *     along the way). This is what the asset downloader feeds to its
 *     image extractor when `defuddleFirst: true` (Phase E.2 default),
 *     so images outside the article (logos, nav icons, ads, share
 *     buttons, tracking pixels) are skipped without a network round-trip.
 *
 * Why a wrapper rather than direct calls:
 *   - One import point so the `defuddle/node` entry is exercised the
 *     same way everywhere (the package has 3 entry shapes — `.`, `./full`,
 *     `./node` — and `./node` is the only one that works in pure Node).
 *   - Injection seam for tests: callers can pass `_defuddleFn` to swap
 *     the real lib for a stub.
 *   - Defensive: if defuddle ever throws on pathological input, we
 *     don't poison the caller — we return an EMPTY content with
 *     `usedFallback: true` so the caller falls back to raw-HTML
 *     extraction. Worst case is "we didn't gain the filter benefit on
 *     this one page", not "the whole ingestion errored out".
 *
 * v0.14.7 P2 hardening — defuddle's deps are `optionalDependencies`:
 *   `defuddle@0.18.1` declared `linkedom`, `mathml-to-latex`, `temml`
 *   and `turndown` as OPTIONAL dependencies (0.19.5 still does for all
 *   but `mathml-to-latex`). With a normal `npm install`
 *   they're installed; but `npm ci --omit=optional` (used in some CI
 *   pipelines, containerized installs, and `node:slim` Docker images)
 *   skips them — then `import 'defuddle/node'` throws `ERR_MODULE_NOT_FOUND`
 *   on `linkedom` at module load. If we did a top-level import here,
 *   that load would happen as part of `src/index.mjs` boot (via
 *   `download-page-assets.mjs` → this file) and the WHOLE MCP server
 *   would fail to start.
 *
 *   Fix: lazy-import inside the function. The wrapper is already
 *   defensive (try/catch + `usedFallback`), so a missing module
 *   degrades gracefully to "defuddle unavailable → caller falls back
 *   to raw HTML scanning". Node caches the resolved module after the
 *   first import, so the call-site cost is amortized to one resolution
 *   per process.
 *
 * NO NETWORK FROM THIS FILE — and until 2026-11-29 there was some.
 *   `defuddle/node` runs `parseAsync()`, and its `useAsync` option DEFAULTS
 *   TO TRUE: site-specific extractors then call the global `fetch`
 *   themselves — some BEFORE the local HTML is even parsed ("preferred
 *   async", e.g. YouTube), the others when it yields no content (measured with a recording stub on an
 *   empty page: 10 requests over an x.com, a reddit.com and a youtube.com URL
 *   on 0.19.5 — to api.fxtwitter.com, publish.twitter.com, old.reddit.com,
 *   www.reddit.com, www.youtube.com — and 8 on 0.18.1; 0 once the option is off). Those
 *   requests go around `safe-fetch-html.mjs` entirely: no pinned IP, no
 *   redirect re-check, no size cap, no timeout of ours, and a third-party
 *   API learns which page the user is reading. This wrapper called the
 *   library with no options, so `download_page_assets` had that behaviour
 *   since `defuddleFirst` became its default.
 *
 *   Every call below therefore passes `useAsync: false`. The page was already
 *   fetched, through the guarded fetcher, by whoever calls this; extraction
 *   is a function of what it was handed — the HTML, the page URL (links are
 *   resolved against it) and the mode — or it is unavailable.
 *
 * @module defuddle-extract
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { sanitizeResponse, NO_TRUNCATION } from './sanitize.mjs';

/**
 * The options every defuddle call from this repository carries. Frozen and
 * exported so the test can assert the property that matters (networking off)
 * on the object that is actually passed.
 */
export const DEFUDDLE_BASE_OPTIONS = Object.freeze({ useAsync: false });

/**
 * Would this text be blank once the wire boundary has normalised it? A
 * PREDICATE: it returns a boolean and never the normalised text, so a caller
 * cannot use it to sanitise early (tool results leave their module raw and
 * are normalised once, in `wrapResult`).
 *
 * @param {*} text
 * @returns {boolean}
 */
export function isBlankOnTheWire(text) {
  if (typeof text !== 'string') return true;
  const wire = sanitizeResponse(text, { maxLen: NO_TRUNCATION });
  return typeof wire !== 'string' || wire.trim() === '';
}

/**
 * What the library RETURNS, as the "markdown", when its HTML→Markdown
 * conversion throws: this header, then the HTML it was converting. It does not
 * reject. A caller that only checks "non-empty string" therefore reports a
 * successful extraction and hands HTML to whoever asked for Markdown. (Codex
 * review, 2026-11-29: forced a Turndown failure on 0.18.1 and 0.19.5 — the
 * tool answered `extracted`.)
 *
 * THE HEADER ALONE PROVES NOTHING. An article is free to begin with that very
 * sentence, and a first version of this check, matching the sentence as a
 * prefix, threw such an article away as `extractor-error` (second Codex round,
 * reproduced on both versions). So a match on the header only opens the
 * question; `isFailedConversion` below answers it by comparison.
 */
export const CONVERSION_FAILURE_HEADER = 'Partial conversion completed with errors. Original HTML:\n\n';

/**
 * The first argument of the console.error the library emits from the same
 * catch block that returns the header above (0.18.1 and 0.19.5). Seen during a
 * call, it says the conversion threw — whatever the returned text looks like.
 */
export const CONVERSION_ERROR_LOG = 'Error converting HTML to Markdown:';

/**
 * THE LIBRARY TALKS ON THE CONSOLE, AND WHAT IT SAYS IS PAGE TEXT. In the
 * failed-conversion path it calls console.log with the first 1000 characters
 * of the article HTML it was converting; on a malformed JSON-LD block it calls console.error with the
 * block. Stdout is the MCP channel — one stray line desynchronises the
 * framing, with attacker-chosen bytes in it — and stderr is a log file, which
 * is not where a fetched page belongs either.
 *
 * So while a library call is in flight the console methods are wrapped, and a
 * wrapper DROPS a call only when it is made in that library call's async
 * context while the call is still open (`AsyncLocalStorage`: the store exists
 * in the call's own async context and nowhere else; it is switched off when
 * our own continuation of the call runs). Called from anywhere else — another
 * tool running at the same moment, a logger that kept a reference, this file
 * reporting its count — the wrapper passes the call through to the function it
 * replaced (or, when that was one of our own wrappers, to the function that one
 * passes through to). Two consequences that an unconditional replacement did not have
 * (third Codex round):
 *
 *   - concurrent code keeps its diagnostics while an extraction runs;
 *   - a wrapper that outlives its call does not drop anything. Other code may
 *     save `console.log` during a call (getting our wrapper), install its own,
 *     and put "the original" back after we are gone: the wrapper it puts back
 *     forwards to the function it was BUILT to pass through to. If the host
 *     has since retired that function, the output goes to the retired one —
 *     this file cannot know which replacement the host meant.
 *
 * A call that dropped at least one console call says how many, best effort,
 * through whatever `console.error` is at that moment (a quiet call says
 * nothing). A count only — and a count of everything dropped in that context,
 * which can include host calls (see the limit below).
 *
 * WHAT THIS COVERS, exactly: a call of one of the nine methods listed below,
 * made through the global `console` object from inside a library call (the
 * other console methods that print — `assert`, `group`, `count`, `time` —
 * go through one of the nine). Not covered: `process.stdout.write` and
 * `process.stderr.write` called directly; the
 * WARNINGS some console methods raise through `process.emitWarning`, which
 * carry the label they were given to stderr (`timeEnd`, `timeLog` or
 * `countReset` on an unknown label, `time` on a duplicate one — ninth round;
 * the library's 0.18.1 code calls only `error`, `log` and `warn`); a reference
 * to a console method captured before the call; and a logger that other code
 * installs over ours DURING the call (the library's lines then go to that
 * logger, and the conversion-error line with them: that call is left with the
 * comparison alone to detect a failed conversion). On 0.18.1 and 0.19.5 the extraction path with networking off was
 * seen to use none of the first two; that is an observation on the inputs
 * tried, not a proof. A wider guarantee needs a separate process.
 *
 * Methods are put back when the LAST call in flight ends, not before, and a
 * method is put back only if it still holds the very wrapper a call installed
 * on it: a logger other code installed meanwhile is theirs and stays. So does
 * one of our wrappers that other code MOVED during a call — saved from
 * `console.log`, assigned to `console.error`: it is on a method we did not
 * put it on, it stays there, and it passes through to the old `console.log`
 * (seventh round, reproduced). That is what the host's assignment asked for.
 *
 * More rules, each one a defect found by a review round (fourth to thirteenth):
 *
 *   - A store is switched off when its call settles. Work the call left behind
 *     (a promise continuation, a timer) still carries the store; without the
 *     switch its output would be dropped for as long as any wrapper is
 *     installed, charged to a call that is over.
 *   - Our wrappers are remembered, each with the function it forwards to.
 *     When other code puts one back after we are gone — on the same method or
 *     on another — the next call wraps it with one that forwards to that same
 *     function, so OUR wrappers never stack however often it happens. That
 *     holds for the wrapper object itself. A host that puts back something it
 *     built AROUND our wrapper — `console.log.bind(console)`, or its own
 *     function calling the saved one — adds a frame of its own each time
 *     (ninth round: depths 1 to 6 over six calls); we cannot see through it.
 *   - Every call wraps, at its start, every method that holds a function,
 *     overlapping calls included, and the layers are taken off newest first
 *     when the last call in flight ends. A method that cannot be wrapped fails
 *     the extraction (see `installConsoleWrappers`). Two limits of "when the
 *     last call ends" (tenth round, both reproduced). A library call that
 *     NEVER settles keeps every later call's layers recorded: one more per
 *     method that holds a function, per LIBRARY PASS — nine for an ordinary
 *     extraction on a stock console (9, 99, 909 and 9009 entries after 0, 10,
 *     100 and 1000 later calls), eighteen for a Markdown extraction that has
 *     to compare (two passes), eight when the host removed one method
 *     (eleventh round), and six for an attempt REFUSED at `warn` on a stock
 *     console: the methods before it in the list were wrapped (five if one of
 *     them is missing) and that attempt ran no library pass — an earlier pass
 *     of the same extraction may have run (twelfth and thirteenth rounds) — and
 *     the console stays wrapped, passing through, until
 *     the process ends. And a console SETTER that starts an extraction of its
 *     own while the layers are being taken off can leave wrappers on the
 *     methods the loop had not reached yet (it goes newest first: a setter on
 *     `dir` left `log`, `info` and `debug` wrapped); they pass through.
 *   - The count line is written from OUTSIDE every store (a helper call nested
 *     in another one would otherwise have its report dropped by the outer
 *     one), and a logger that throws there cannot turn a successful extraction
 *     into a failed one. A logger that returns something that rejects does not
 *     end the process either: the value is awaited in a try/catch — the
 *     contract and what it leaves out are stated at `consumeRejection`.
 *   - STILL TRUE, AND NOT FIXABLE HERE, in both directions:
 *       · code of the HOST that runs in the call's context before our
 *         continuation — synchronously inside the library call (a
 *         `diagnostics_channel` subscriber fired by a module load), or as a
 *         reaction the host attached to the library's own promise — has its
 *         console output dropped with the library's, and counted with it;
 *       · work the LIBRARY detaches and that runs after the call settled is
 *         no longer dropped. On 0.18.1 and 0.19.5 with networking off none was
 *         observed (fifth Codex round: zero callbacks after settlement over the
 *         paths tried); a stub or a later release may differ.
 *     Telling host from library, or holding a call open for work it did not
 *     await, takes a separate process.
 */
export const QUIETED_CONSOLE_METHODS = Object.freeze(
  ['log', 'info', 'debug', 'dir', 'dirxml', 'table', 'warn', 'error', 'trace'],
);
const _libraryCall = new AsyncLocalStorage();
// wrapper -> the function it forwards to outside a library call.
const _ourWrappers = new WeakMap();
let _quietDepth = 0;
// What the calls in flight installed, in order: { name, displaced, wrapper }.
let _installed = [];

function wrapperFor(name, displaced) {
  // Built over one of ours: forward to what that one forwards to, not to it.
  // Chained, they added a frame each time other code put a saved wrapper back
  // (on the same method: fourth Codex round; moved from one method to the
  // other and back: sixth round, 1000 moves, 1000 frames).
  const real = _ourWrappers.get(displaced) ?? displaced;
  const wrapper = function quietedConsoleMethod(...args) {
    const call = _libraryCall.getStore();
    if (!call || !call.active) return real.apply(this, args);
    call.dropped += 1;
    if (name === 'error' && args[0] === CONVERSION_ERROR_LOG) call.conversionErrorLogged = true;
    return undefined;
  };
  _ourWrappers.set(wrapper, real);
  return wrapper;
}

/**
 * EVERY call wraps EVERY method that holds a function, whatever function it
 * is — a foreign one, a wrapper of an overlapping call, a wrapper other code
 * put back or moved from another method. No "already ours, leave it"
 * shortcut: two of them were wrong. Recognising a wrapper without regard to
 * its method let a `log` wrapper sit on `console.error` (fifth Codex round: a
 * failed conversion came back "extracted"); installing only for the first
 * call in flight left the second one on a method changed in between (sixth
 * round, same outcome).
 *
 * THROWS when a method cannot be wrapped — a frozen console, a read-only
 * property, a setter that ignores the write or throws. The caller then
 * reports the extraction as failed: running the library with a method left
 * unguarded would put page text on that stream (seventh round, reproduced
 * with a setter that ignores: the text reached the host logger and a failed
 * conversion came back "extracted"). Before throwing, the function that was
 * there is assigned back, in case the refused write went through all the same
 * (a setter that stores and then throws: eighth round). A layer is recorded
 * only once it is in place.
 *
 * Consequences, stated: while a method stays unwrappable EVERY extraction
 * that gets past the empty-input check and the library load answers
 * `extractor-error`, without the library being called (an empty input still
 * answers `empty-input`, a missing library `library-unavailable`) — a console frozen for good
 * (`node --frozen-intrinsics`), or a method that was made read-only during an
 * earlier call (see the restore loop). And the check is one read after one
 * write: an accessor that answers differently from one read to the next can
 * pass it and still hand the library another function, or keep whatever was
 * written each time. And an accessor that does not hand back what it stores
 * (it returns a bound copy, or a function of its own around the stored one)
 * FAILS the check on every call, and each refused call writes to it twice —
 * the wrapper, then the function read before: its setter runs twice and what
 * it keeps can grow (ninth round: a getter returning `(...a) => stored(...a)`
 * recursed after one refused call). Nothing here can hold such a property
 * still, and reading it is the only way we have to know what was there.
 */
function installConsoleWrappers() {
  for (const name of QUIETED_CONSOLE_METHODS) {
    const current = console[name];
    if (typeof current !== 'function') continue;
    const wrapper = wrapperFor(name, current);
    let placed = false;
    try {
      console[name] = wrapper;
      placed = console[name] === wrapper;
    } catch {
      placed = false;
    }
    if (!placed) {
      try { console[name] = current; } catch { /* it cannot be written at all */ }
      throw new Error(`console.${name} cannot be wrapped`);
    }
    _installed.push({ name, displaced: current, wrapper });
  }
}

/**
 * Keep a rejection of the count line's logger from ending the process, without
 * waiting for it: the value is AWAITED, literally, inside a try/catch, in an
 * async function nobody waits for.
 *
 * NOT AN IMITATION OF `await`, on purpose. Four earlier versions imitated it
 * by hand, and each one differed from it on some value: an `undefined`
 * success handler crashed a thenable that calls it later (seventh round);
 * calling the `then` of what a `then` RETURNED ran code `await` never runs,
 * which created a rejection, and spun the event loop on a child that resolves
 * to itself (eighth round); testing `instanceof Promise` took objects the
 * built-in `then` refuses (eighth round); and `Promise.resolve(v)` followed by
 * the built-in `then` read `constructor` a second time and `Symbol.species`
 * once, which `await` does not — a rejected promise whose `constructor`
 * answers differently on the second read ended the process (ninth round).
 * With the real `await` the contract is true by construction:
 *
 *   A VALUE THAT SURVIVES `await` INSIDE A try/catch SURVIVES HERE,
 *   and no code of the value runs that `await` would not run.
 *
 * A promise, an async logger, a thenable of any make that `await` accepts, a
 * value that never settles (the async function then stays suspended; nothing
 * holds it). Like any `await`, this RUNS a lazy thenable, and the part of
 * `await` that is synchronous — reading the value's `constructor` and `then` —
 * runs before the extraction returns: a getter that takes 400 ms delays it by
 * 400 ms (tenth round, measured). So does the BODY of a thenable's `then`: it
 * is called in a microtask that runs before the extraction's own continuation
 * (twelfth round, 400 ms again). What the logger's promise does after that is
 * not waited for.
 *
 * NOT covered, because `await` does not survive it either — stated as a RULE,
 * since a list of makes was incomplete (tenth round: seven more shapes, all
 * ending the process under a plain `await` too): A REJECTED PROMISE, OR AN
 * ERROR THROWN LATER, THAT THE `await` NEVER GETS TO HOLD. What `await` does
 * hold is discarded: the value itself when it can attach to it, and whatever
 * reading `constructor` or `then`, or calling `then`, throws on the spot (a
 * `then` that throws, a `then` getter that throws, a `constructor` getter
 * that throws on a FULFILLED promise all survive — twelfth round, 3 of 3).
 * Examples of what it does not hold, not a census, each one measured to end
 * the process under a plain `await` and here alike: a rejected promise the
 * logger wrapped in a plain Proxy; a rejected promise whose `constructor`
 * getter throws; a `then` that makes a rejection and drops it, hands one back
 * as its RETURN value (which the language ignores), or throws later from a
 * timer. A logger that makes such a value has to handle its own rejection.
 *
 * NOT an example, although a tenth-round version of this comment listed it: a
 * rejected promise of this realm that merely carries an own `then` — not
 * callable, throwing, or ignoring its handlers. `await` does not consult the
 * `then` of a native promise whose `constructor` is the realm's `Promise`, so
 * such a value survives both (eleventh round: 3 of 3 survived). The same
 * object with a foreign `constructor` is consulted, and does not.
 */
function consumeRejection(value) {
  (async () => { try { await value; } catch { /* discarded: that is the point */ } })();
}

/**
 * Run one library call with its console output dropped.
 *
 * @returns {Promise<{value: *, conversionErrorLogged: boolean}>}
 */
async function withConsoleQuieted(fn) {
  _quietDepth += 1;
  const call = { active: true, dropped: 0, conversionErrorLogged: false };
  try {
    // Inside the try: if a method cannot be wrapped, the layers this call
    // recorded are taken off below — at once, or when the last call in flight
    // ends — and the depth stays true (seventh round: 40 entries left behind
    // after five calls on a read-only console.error).
    installConsoleWrappers();
    const value = await _libraryCall.run(call, fn);
    return { value, conversionErrorLogged: call.conversionErrorLogged };
  } finally {
    call.active = false;
    _quietDepth -= 1;
    if (_quietDepth === 0) {
      // Newest first, each one only if it is still in place: a method wrapped
      // by several overlapping calls unwinds layer by layer to what was there
      // before the first, and a function other code installed meanwhile stays.
      const installed = _installed;
      _installed = [];
      for (let i = installed.length - 1; i >= 0; i -= 1) {
        const { name, displaced, wrapper } = installed[i];
        try {
          if (console[name] === wrapper) console[name] = displaced;
        } catch {
          // Made read-only during the call: it cannot be put back, and that
          // is not a reason to fail an extraction that succeeded. The other
          // layers are still taken off. The wrapper left there passes through
          // to the function it was built over (or to that one's own target),
          // and since the method can no longer be wrapped, every LATER
          // extraction is refused (see `installConsoleWrappers`).
        }
      }
    }
    if (call.dropped > 0) {
      const dropped = call.dropped;
      try {
        _libraryCall.exit(() => {
          consumeRejection(console.error(`defuddle-extract: dropped ${dropped} console call(s) made during extraction`));
        });
      } catch {
        // A diagnostic that cannot be written is not an extraction failure.
      }
    }
  }
}

/**
 * What the library does to the HTML before converting it, and therefore what
 * its catch block hands back: every `<wbr>` removed, by this very expression
 * (0.18.1 `dist/markdown.js:650`, 0.19.5 `:845`). HTML mode does not do it.
 */
const stripWbr = (html) => html.replace(/<wbr\s*\/?>/gi, '');

/**
 * Did the conversion fail? The header must be there, and then EITHER signal
 * is enough:
 *
 *   1. the library logged its conversion error during this very call; or
 *   2. what follows the header is what the same input extracts to in HTML
 *      mode, after the one preparation step the converter applies to it.
 *
 * Two signals because each one alone has been wrong. The comparison without
 * the preparation step missed every page with a `<wbr>` in an attribute — the
 * failure came back as "extracted" Markdown (third Codex round, both
 * versions). The log line is the library's own statement, but it is a string
 * of theirs that a release may reword, and a stub does not emit it.
 *
 * An article that merely begins with the header triggers neither and is kept.
 *
 * The comparison costs a second extraction, only on a header match with no
 * log line. If that extraction fails there is nothing to compare with: answer
 * "failed", because handing out HTML as Markdown is the worse mistake.
 */
async function isFailedConversion(content, conversionErrorLogged, extractAsHtml) {
  if (!content.startsWith(CONVERSION_FAILURE_HEADER)) return false;
  if (conversionErrorLogged) return true;
  try {
    const again = await extractAsHtml();
    if (typeof again?.content !== 'string') return true;
    const returned = content.slice(CONVERSION_FAILURE_HEADER.length);
    return returned === again.content || returned === stripWbr(again.content);
  } catch {
    return true;
  }
}

// Cache the resolved `Defuddle` function across calls. Hit on call 2+.
// A FAILED load is remembered too, for the life of the process: a library
// that could not be imported once is not tried again.
//
// ONE LOAD, kept as its promise, whatever its outcome. Two variables — the
// function, and the error — were kept before, and two cases slipped between
// them (nineteenth round, both reproduced): a failure whose thrown value is
// falsy (`throw null`) was not remembered, so the next call tried again and
// could succeed; and two first calls that overlapped each started a load of
// their own and could get different answers. With one promise every caller,
// first or later, overlapping or not, gets the same outcome.
let _defuddleLoad = null;

//
// The promise is STORED BEFORE the import starts (the import runs in a
// reaction of an already-settled promise, one microtask later). Started in
// the same expression that stores it, the import could run code — a
// synchronous module-resolution hook — that called this helper again while
// the variable was still empty: a second load began, and that inner caller
// could get the library when everyone else got "unavailable" (twenty-first
// round, reproduced: 2 loads, answers differing).
function loadDefuddle() {
  _defuddleLoad ??= Promise.resolve().then(async () => {
    const mod = await import('defuddle/node');
    if (typeof mod.Defuddle !== 'function') {
      // Defensive: defuddle changed its export shape upstream. Treat as
      // load failure so we hit the usedFallback path. Checked BEFORE the
      // value is kept: kept first, a truthy export that is not a function
      // was served from the cache on the next call, which then answered
      // `extractor-error` instead of `library-unavailable` (seventeenth
      // round).
      throw new Error('defuddle/node did not export a Defuddle function');
    }
    return mod.Defuddle;
  });
  return _defuddleLoad;
}

/**
 * Run defuddle on an HTML string and return the cleaned article HTML
 * (plus a small bag of metadata defuddle parses along the way).
 *
 * @param {string} html — raw HTML
 * @param {object} [opts]
 * @param {string} [opts.url] — page URL, used by defuddle for relative
 *                              URL resolution and Schema.org parsing.
 *                              Optional but recommended.
 * @param {boolean} [opts.markdown] — ask for the article as Markdown instead
 *                              of cleaned HTML. Default false.
 * @param {Function} [opts._defuddleFn] — test injection seam.
 *                                        Defaults to lazy-loaded
 *                                        `Defuddle` from `defuddle/node`.
 * @returns {Promise<{content: string, title?: string, author?: string,
 *                    image?: string, wordCount?: number, usedFallback: boolean,
 *                    fallbackReason?: string}>}
 *
 *   - `content`: cleaned article HTML, or Markdown when `markdown: true`.
 *                Empty string whenever `usedFallback` is true.
 *   - other fields are passed through from defuddle when available.
 *   - `usedFallback: true` with a `fallbackReason`:
 *       `empty-input`         the HTML was empty or not a string;
 *       `library-unavailable` the module wasn't installed
 *                             (`--omit=optional`) or changed shape;
 *       `no-article-found`    defuddle ran and returned no body (usually a
 *                             landing page with no article structure);
 *       `extractor-error`     defuddle threw, its Markdown conversion failed,
 *                             or a console method could not be wrapped.
 *     The caller then falls back to scanning the original HTML.
 *
 *   The promise REJECTS, instead of answering with a reason, when something
 *   throws BEFORE the library is reached — everything up to the `try` below:
 *   reading `opts` (`null`, a revoked Proxy, a property getter that throws —
 *   tenth and eleventh rounds), and trimming the input (a host that replaced
 *   `String.prototype.trim` with a function that throws). Callers in this
 *   repository always pass a plain object. And AFTER the last line: the
 *   language reads `then` on the object this function returns, so a host
 *   that defined `Object.prototype.then` decides what the promise does — it
 *   rejected, or never settled, on each of the six `return` statements below
 *   (3 tried in the twelfth round, 6 of 6 in the thirteenth). Nothing between
 *   the `try` and the return was seen to reject.
 */
export async function extractMainContent(html, opts = {}) {
  const { url, markdown = false, _defuddleFn } = opts;
  const safeHtml = typeof html === 'string' ? html : '';

  // `fallbackReason` says WHY there is no content, for the caller that has to
  // report it (extract_page_metadata's `includeMarkdown`). The asset
  // downloader only reads `usedFallback` and is unaffected.
  if (safeHtml.trim() === '') {
    return { content: '', usedFallback: true, fallbackReason: 'empty-input' };
  }

  // Resolve the defuddle function lazily — see module comment for why.
  // Tests bypass this by passing `_defuddleFn` directly.
  let defuddle;
  if (_defuddleFn) {
    defuddle = _defuddleFn;
  } else {
    try {
      defuddle = await loadDefuddle();
    } catch {
      // Module not installed (--omit=optional) OR upstream shape change.
      // Either way, signal fallback — the caller scans raw HTML.
      return { content: '', usedFallback: true, fallbackReason: 'library-unavailable' };
    }
  }

  try {
    // Defuddle signature: `Defuddle(input, url, options)` — url is the
    // SECOND positional argument (a string, not an object). Pre-v0.14.7
    // we incorrectly passed `{url}` which triggered "Invalid URL"
    // warnings in defuddle's extractor registry. The function still
    // returned content, but the warnings were noisy.
    //
    // Third argument: networking OFF, always (see the module comment), plus
    // `markdown: true` when the caller wants the article as Markdown instead
    // of cleaned HTML.
    const { value: result, conversionErrorLogged } = await withConsoleQuieted(() => defuddle(
      safeHtml,
      url || undefined,
      markdown ? { ...DEFUDDLE_BASE_OPTIONS, markdown: true } : { ...DEFUDDLE_BASE_OPTIONS },
    ));
    const content = typeof result?.content === 'string' ? result.content : '';
    if (markdown && await isFailedConversion(content, conversionErrorLogged, async () => (
      await withConsoleQuieted(() => defuddle(safeHtml, url || undefined, { ...DEFUDDLE_BASE_OPTIONS }))
    ).value)) {
      // The conversion threw inside the library and it answered with the
      // HTML behind a header. That is not Markdown: unavailable.
      return { content: '', usedFallback: true, fallbackReason: 'extractor-error' };
    }
    if (content.trim() === '') {
      // Defuddle ran without throwing but produced no body — likely a
      // landing/index page. Signal fallback so the caller can decide
      // whether to scan the raw HTML instead.
      return { content: '', usedFallback: true, fallbackReason: 'no-article-found' };
    }
    return {
      content,
      title: result?.title || undefined,
      author: result?.author || undefined,
      image: result?.image || undefined,
      wordCount: typeof result?.wordCount === 'number' ? result.wordCount : undefined,
      usedFallback: false,
    };
  } catch {
    // Defuddle is best-effort. Pathological HTML, DOM parse errors,
    // CSS-too-complex, etc. should not break ingestion. Signal fallback.
    return { content: '', usedFallback: true, fallbackReason: 'extractor-error' };
  }
}
