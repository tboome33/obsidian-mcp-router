// A `node --test` reporter that writes one JSON document: every failure event.
//
// `tests/_run-all.mjs` reads it because node's exit code is not enough. When the
// BODY of a `describe` throws, its tests are never registered: node prints the
// error, counts "fail 0" and exits 0 (measured on 24.13.0). Only the failure
// event says it.
//
// `todo` tests are expected to fail, and node does not count them either.
export default async function* failureReporter(source) {
  const failures = [];
  for await (const { type, data } of source) {
    if (type !== 'test:fail') continue;
    if (data.todo !== undefined && data.todo !== false) continue;
    const error = data.details?.error;
    failures.push({
      name: data.name,
      kind: data.details?.type ?? 'test',
      file: data.file ?? null,
      line: data.line ?? null,
      message: String(error?.cause?.message ?? error?.message ?? 'no message'),
    });
  }
  yield `${JSON.stringify({ failures })}\n`;
}
