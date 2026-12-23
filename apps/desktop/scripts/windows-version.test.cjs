const assert = require('node:assert/strict')
const test = require('node:test')
const { nextVersion } = require('./windows-version.cjs')

test('increments the current Windows patch version', () => {
  assert.equal(nextVersion('0.1.0', ['v0.1.0']), '0.1.1')
})

test('increments the highest stable version numerically and ignores unrelated tags', () => {
  const tags = ['v0.1.10', 'v0.1.9', 'v0.2.0-beta.1', 'other-v3.0.0', 'v0.1.3']
  assert.equal(nextVersion('0.1.0', tags), '0.1.11')
  assert.equal(nextVersion('0.2.0', tags), '0.2.1')
})
