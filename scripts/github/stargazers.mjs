import { writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const size = 44
const step = size + 8
const columns = 16

async function portrait(user, request) {
  const url = new URL(user.avatar_url)
  if (url.origin !== 'https://avatars.githubusercontent.com') throw new Error('Unexpected avatar host')
  url.searchParams.set('s', '88')
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  const mime = response.headers.get('content-type')?.split(';')[0]
  if (!response.ok || !/^image\/(png|jpeg|gif|webp)$/.test(mime)) throw new Error('Invalid GitHub avatar')
  const bytes = await response.arrayBuffer()
  if (!bytes.byteLength) throw new Error('Empty avatar')
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
}

async function recentStars(repo, token, request) {
  async function page(number) {
    const response = await request(`https://api.github.com/repos/${repo}/stargazers?per_page=100&page=${number}`, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error', signal: AbortSignal.timeout(15000)
    })
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`)
    const users = await response.json()
    if (!Array.isArray(users)) throw new Error('Invalid GitHub response')
    return { users, links: response.headers.get('link') ?? '' }
  }

  const first = await page(1)
  const last = first.links.match(/<([^>]+)>;\s*rel="last"/)?.[1]
  let number = last ? Number(new URL(last).searchParams.get('page')) : 1
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('Invalid GitHub pagination')
  const users = []
  while (number > 0 && users.length < 160) {
    const batch = number === 1 ? first : await page(number)
    users.push(...batch.users.reverse())
    number--
  }
  return users.slice(0, 160)
}

export async function generateStargazers(repo, token, request = fetch) {
  const users = await recentStars(repo, token, request)
  if (!users.length) return '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="44" viewBox="0 0 160 44"><text x="8" y="28" fill="#808080">Be the first to star</text></svg>'

  const photos = []
  for (let i = 0; i < users.length; i += 8) {
    photos.push(...await Promise.all(users.slice(i, i + 8).map(user => portrait(user, request))))
  }
  const width = Math.min(photos.length, columns) * step - 8
  const height = Math.ceil(photos.length / columns) * step - 8
  const images = photos.map((src, index) =>
    `<image x="${index % columns * step}" y="${Math.floor(index / columns) * step}" width="${size}" height="${size}" clip-path="url(#round)" xlink:href="${src}"/>`
  )
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs><clipPath id="round" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/></clipPath></defs>
${images.join('\n')}
</svg>\n`
}

if (typeof process !== 'undefined' && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY, GITHUB_TOKEN } = process.env
  const output = process.argv[2]
  if (!output || !GITHUB_REPOSITORY || !GITHUB_TOKEN) {
    throw new Error('Expected an output path, GITHUB_REPOSITORY and GITHUB_TOKEN')
  }
  const svg = await generateStargazers(GITHUB_REPOSITORY, GITHUB_TOKEN)
  await writeFile(output, svg)
}
