// The licence is stated in many files. A leftover "Apache 2.0" in one of them would tell a
// reader they hold rights the LICENSE file no longer grants, so the places must agree.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replaceAll('\r\n', '\n');
const json = (rel) => JSON.parse(read(rel));

// sha256 of PolyForm-Shield-1.0.0.md at tag 1.0.0 of polyformproject/polyform-licenses.
const SHIELD_SHA256 = '56328093d57c87dcf2811ddcc824caf2723a07ffc332e6fbe4f9f108a2893a91';
const SHIELD_TITLE = '# PolyForm Shield License 1.0.0\n';

describe('licence consistency', () => {
  test('LICENSE is the official PolyForm Shield text, after the notice lines', () => {
    const text = read('LICENSE');
    const at = text.indexOf(SHIELD_TITLE);
    assert.ok(at > 0, 'the PolyForm Shield title was not found after the notices');
    const digest = crypto.createHash('sha256').update(text.slice(at)).digest('hex');
    assert.equal(digest, SHIELD_SHA256);
    const notices = text.slice(0, at).trim().split('\n');
    assert.equal(notices.length, 3);
    for (const line of notices) {
      assert.match(line, /^(Required Notice|Licensor Line of Business): /);
    }
  });

  test('view-agent ships the same licence', () => {
    assert.equal(read('view-agent/LICENSE'), read('LICENSE'));
  });

  test('every manifest declares the new licence', () => {
    assert.equal(json('package.json').license, 'SEE LICENSE IN LICENSE');
    assert.equal(json('package-lock.json').packages[''].license, 'SEE LICENSE IN LICENSE');
    assert.equal(json('.claude-plugin/plugin.json').license, 'LicenseRef-PolyForm-Shield-1.0.0');
    const { plugins } = json('.claude-plugin/marketplace.json');
    const router = plugins.filter((p) => p.license !== undefined);
    assert.ok(router.length > 0, 'no marketplace entry declares a licence');
    for (const p of router) assert.equal(p.license, 'LicenseRef-PolyForm-Shield-1.0.0', p.name);
  });

  test('the additional permission ships wherever LICENSE ships', () => {
    assert.ok(json('package.json').files.includes('LICENSE-COMMERCIAL.md'));
    const { targets } = json('contracts/export-allowlist.json');
    const withLicence = Object.entries(targets).filter(([, t]) => t.zones.authored.includes('LICENSE'));
    assert.equal(withLicence.length, 2, 'expected the bundle and the release targets');
    for (const [name, t] of withLicence) {
      assert.ok(t.zones.authored.includes('LICENSE-COMMERCIAL.md'), name);
    }
  });
});
