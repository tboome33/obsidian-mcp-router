/**
 * Preload for a spawned CLI (`node --import <this file's URL> …`): moves the
 * child's clock so that it STARTS at the instant named by
 * `SHIFTED_CLOCK_START` (an ISO-8601 string), then lets it run.
 *
 * Why it exists: a sealed preview binds the date the apply will stamp
 * (`confirmedAt`, see `planBindingRepair`'s `today`), so a preview and an apply
 * spawned on either side of UTC midnight refuse — correctly. A test that
 * spawns both against the real clock fails whenever CI happens to straddle
 * 00:00 UTC (GitHub Actions run 50930410852, 2026-12-21T23:59 → 2026-12-22T00:00).
 * Giving every spawn the same start instant removes the race without
 * touching the CLI.
 *
 * SHIFTED, NOT FROZEN. The clock keeps advancing from the start instant,
 * because the code under test may measure elapsed time (a lock wait, a
 * timeout); a frozen `Date.now()` would turn such a loop into a hang.
 *
 * Only `Date` is touched. `performance.now()` and `process.hrtime()` are
 * monotonic elapsed-time sources and are left alone.
 */

const start = process.env.SHIFTED_CLOCK_START;
if (start !== undefined) {
  const RealDate = Date;
  const target = RealDate.parse(start);
  if (Number.isNaN(target)) {
    throw new Error(`shifted-clock: SHIFTED_CLOCK_START is not a date: ${JSON.stringify(start)}`);
  }
  const offset = target - RealDate.now();
  const now = () => RealDate.now() + offset;

  // A function, not a class: `Date()` called WITHOUT `new` returns a string,
  // and a class constructor would throw there instead.
  function ShiftedDate(...args) {
    if (!new.target) return new RealDate(now()).toString();
    return args.length === 0 ? new RealDate(now()) : new RealDate(...args);
  }
  ShiftedDate.prototype = RealDate.prototype;
  ShiftedDate.now = now;
  ShiftedDate.parse = RealDate.parse;
  ShiftedDate.UTC = RealDate.UTC;
  globalThis.Date = ShiftedDate;
}
