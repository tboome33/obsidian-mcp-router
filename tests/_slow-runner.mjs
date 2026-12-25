/**
 * Limits for tests that wait or measure time, wide enough for a slow CI runner.
 *
 * On 2026-12-23 one Windows runner took 29 minutes for a suite that usually
 * takes six (GitHub Actions run 51380018087, job 158747028786). Five tests went
 * red there with nothing wrong in the code; the re-run of the same commit was
 * green. Two of them had given a spawned router 20 seconds to answer, and one
 * wanted a result in under 50 ms and got it in 98.
 */

/**
 * How long to wait for a spawned process to answer before calling it hung.
 * It never slows a passing test: the wait ends when the answer comes. A process
 * that has exited will not answer, so a wait must also end there (`answerGuard`),
 * or one crash at start-up costs two minutes per test.
 */
export const HANG_GUARD_MS = 120_000;

/**
 * Ceiling for the Members parser on 200,000 spaces. The quadratic pattern a
 * review found there takes tens of seconds on that input. One size and one
 * ceiling catch that regression; they do not prove the work is linear.
 */
export const QUADRATIC_GUARD_MS = 1_000;

const stdinWatched = new WeakSet();

/**
 * Give up on an answer from `child` when it exits, or after `ms`.
 *
 * Calls `giveUp(why)` at most once, with `exited (<code or signal>)` or
 * `timed out`. Call the returned function when the answer arrives: it removes
 * the timer and this call's 'close' listener. One stdin 'error' listener stays
 * for the life of the child.
 *
 * It waits for 'close', not 'exit': an answer already in the pipe is still
 * delivered. A grandchild that keeps the pipe open therefore delays the verdict,
 * up to `ms`.
 */
export function answerGuard(child, giveUp, ms = HANG_GUARD_MS) {
  // Writing to a process that is gone raises 'error' on its stdin. Unheard, it
  // takes down the whole test file; the exit reported below says it better.
  if (child.stdin && !stdinWatched.has(child)) {
    stdinWatched.add(child);
    child.stdin.on('error', () => {});
  }
  let timer;
  const stop = () => { clearTimeout(timer); child.off('close', onClose); };
  const end = (why) => { stop(); giveUp(why); };
  const onClose = (code, signal) => end(`exited (${signal ?? code})`);
  if (child.exitCode !== null || child.signalCode !== null) {
    onClose(child.exitCode, child.signalCode);
    return stop;
  }
  timer = setTimeout(() => end('timed out'), ms);
  child.once('close', onClose);
  return stop;
}
