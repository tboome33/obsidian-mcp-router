/**
 * `answerGuard`: how a test stops waiting for a spawned process.
 *
 * The router tests wait up to two minutes for an answer, so that a slow runner
 * does not fail them. Without the exit half of the guard, a router that crashes
 * at start-up would cost those two minutes in every test.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';

import { answerGuard } from './_slow-runner.mjs';

function run(t, code) {
  const child = spawn(process.execPath, ['-e', code], { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  return child;
}

test('a child that reads the request and exits without replying ends the wait, with its exit code', async (t) => {
  const child = run(t, "process.stdin.once('data', () => process.exit(3));");
  const why = await new Promise((giveUp) => {
    answerGuard(child, giveUp);
    child.stdin.write('request\n');
  });
  assert.equal(why, 'exited (3)');
});

test('an answer still in the pipe when the child exits is received, not reported as an exit', async (t) => {
  const child = run(t, "process.stdin.once('data', () => { require('node:fs').writeSync(1, 'answer\\n'); process.exit(0); });");
  const events = [];
  child.once('exit', () => events.push('exit'));
  const outcome = new Promise((resolve) => {
    const stop = answerGuard(child, (why) => { events.push(why); resolve(); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stop(); events.push(chunk); resolve(); });
  });
  // Paused, the answer stays unread; Node itself resumes the stream after 'exit'.
  child.stdout.pause();
  child.stdin.write('request\n');
  await outcome;
  assert.deepEqual(events, ['exit', 'answer\n']);
});

test('a child already gone is reported at once', async (t) => {
  const child = run(t, 'process.exit(4);');
  await once(child, 'close');
  const whys = [];
  answerGuard(child, (why) => whys.push(why));
  assert.deepEqual(whys, ['exited (4)']);
});

test('a broken pipe on stdin is left to the exit report, one listener per child', (t) => {
  // Emitted by hand: whether a real write to a dying process raises it depends
  // on timing and platform. Without a listener, this line throws.
  const child = run(t, 'setInterval(() => {}, 1000);');
  const stops = [1, 2, 3].map(() => answerGuard(child, () => {}));
  child.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
  assert.equal(child.stdin.listenerCount('error'), 1);
  for (const stop of stops) stop();
});

test('a silent child is given up on when the time is over, once', async (t) => {
  const child = run(t, 'setInterval(() => {}, 1000);');
  const whys = [];
  await new Promise((resolve) => answerGuard(child, (why) => { whys.push(why); resolve(); }, 50));
  child.kill();
  await once(child, 'close');
  assert.deepEqual(whys, ['timed out'], 'the exit that follows is not a second verdict');
});

test('once the answer has come, neither the time nor the exit gives up', async (t) => {
  const child = run(t, 'setInterval(() => {}, 1000);');
  const whys = [];
  const before = child.listenerCount('close');
  const stop = answerGuard(child, (why) => whys.push(why), 50);
  stop();
  assert.equal(child.listenerCount('close'), before, 'nothing is left listening');
  await new Promise((resolve) => setTimeout(resolve, 200));
  child.kill();
  await once(child, 'close');
  assert.deepEqual(whys, []);
});
