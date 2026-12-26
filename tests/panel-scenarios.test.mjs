import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { contract } from '../contracts/panel-scenarios.mjs'

test('six bilingual panel references agree with the shipping English dictionary', async () => {
  const dictionary = JSON.parse(await readFile(new URL('../locales/en.json', import.meta.url), 'utf8'))
  // Written here too, so that a reference dropped from the contract is noticed.
  const expected = {
    'normal': 'primary-name primary-rights retained secondary-access both-answer refresh pause-offered',
    'no-primary': 'no-default primary-default choose offered',
    'closed-vault': 'primary-default offer-open closed-name closed-mark primary-name primary-open',
    'paused-vault': 'retained pause-selected secondary-access resume',
    'silent-router': 'unreachable primary-default name count refresh',
    'family-not-activated': 'family-off activate no-member no-notes private-view',
  }
  assert.equal(contract.scenarios.length, Object.keys(expected).length)
  assert.deepEqual(Object.fromEntries(contract.scenarios.map(s => [s.id, s.facts.map(f => f.id).join(' ')])), expected)
  assert.ok(Object.keys(contract.englishTexts).length > 0)
  for (const [key, value] of Object.entries(contract.englishTexts)) {
    assert.equal(value, dictionary[key], key)
  }
  for (const scenario of contract.scenarios) {
    assert.ok(scenario.facts.length >= 4 && scenario.facts.length <= 7, scenario.id)
    assert.equal(new Set(scenario.facts.map(f => f.id)).size, scenario.facts.length)
    for (const lang of ['fr', 'en']) {
      assert.ok(scenario.title?.[lang]?.trim(), scenario.id + ' title ' + lang)
      for (const fact of scenario.facts) {
        assert.ok(fact.meaning?.[lang]?.trim(), fact.id + ' meaning ' + lang)
        assert.ok(fact[lang]?.trim(), fact.id + ' text ' + lang)
      }
    }
  }
})
