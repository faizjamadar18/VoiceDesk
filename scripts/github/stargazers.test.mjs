import assert from 'node:assert/strict'
import { generateStargazers } from './stargazers.mjs'

const empty = await generateStargazers('owner/repo', 'secret', async () => Response.json([]))
assert.match(empty, /<svg .*viewBox="0 0 \d+ \d+"/)
assert.doesNotMatch(empty, /<image/)

const avatar = id => ({ login: 'private-name', avatar_url: `https://avatars.githubusercontent.com/u/${id}?v=4` })
const portrait = id => new Response(`photo-${id}`, { headers: { 'content-type': 'image/png' } })
const single = await generateStargazers('owner/repo', 'secret', async (url, options) => {
  if (String(url).startsWith('https://api.github.com/')) {
    assert.equal(options.headers.Authorization, 'Bearer secret')
    return Response.json([avatar(42)])
  }
  assert.equal(new URL(url).pathname, '/u/42')
  assert.equal(new Headers(options?.headers).has('authorization'), false)
  return portrait(42)
})
assert.match(single, /viewBox="0 0 44 44"/)
assert.match(single, /clip-path=/)
assert.match(single, /data:image\/png;base64,cGhvdG8tNDI=/)
assert.doesNotMatch(single, /private-name|secret|avatars\.githubusercontent/)

// A short final page needs two previous pages to fill the grid.
const many = await generateStargazers('owner/repo', 'secret', async url => {
  const { hostname, searchParams, pathname } = new URL(url)
  if (hostname === 'avatars.githubusercontent.com') return portrait(pathname.slice(3))
  const page = Number(searchParams.get('page'))
  const users = Array.from({ length: page === 5 ? 3 : 100 }, (_, i) => avatar(100 * (page - 1) + i + 1))
  return Response.json(users, { headers: {
    link: '<https://api.github.com/repositories/1/stargazers?per_page=100&page=5>; rel="last"'
  } })
})
assert.equal(many.match(/<image /g).length, 160)
assert.match(many, /viewBox="0 0 824 512"/)
assert.match(many, /x="780" y="468"/)
const ids = Array.from(many.matchAll(/base64,([^"]+)/g), m => Buffer.from(m[1], 'base64').toString())
assert.deepEqual(ids, Array.from({ length: 160 }, (_, i) => `photo-${403 - i}`))

await assert.rejects(generateStargazers('owner/repo', 'secret', async () => new Response(null, { status: 403 })), /403/)
await assert.rejects(generateStargazers('owner/repo', 'secret', async () =>
  Response.json([{ avatar_url: 'https://example.com/untrusted.png' }])
), /avatar host/)
await assert.rejects(generateStargazers('owner/repo', 'secret', async url =>
  new URL(url).hostname === 'api.github.com' ? Response.json([avatar(1)]) :
    new Response(null, { headers: { 'content-type': 'image/png' } })
), /empty avatar/i)
