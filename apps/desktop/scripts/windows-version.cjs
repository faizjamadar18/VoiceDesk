const { execFileSync } = require('node:child_process')

const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

function nextVersion(base, tags) {
  if (!stable.test(base)) throw new Error('Expected a stable desktop package version')
  const versions = [base, ...tags.map(tag => tag.replace(/^v/, '')).filter(tag => stable.test(tag))]
  if (versions.length === 1) return base
  const [major, minor, patch] = versions
    .map(version => version.split('.').map(Number))
    .sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0]
  return `${major}.${minor}.${patch + 1}`
}

if (require.main === module) {
  const { version } = require('../package.json')
  const tags = execFileSync('git', ['tag', '--list'], { encoding: 'utf8', cwd: __dirname })
  console.log(nextVersion(version, tags.split(/\r?\n/)))
}

module.exports = { nextVersion }
