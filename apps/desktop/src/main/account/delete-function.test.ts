import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

describe('Supabase delete-account Edge Function', () => {
  const url = 'https://project.supabase.co'
  const userId = '867ba81a-aed6-4bd6-a396-00e6fd59ca12'
  const env: Record<string, string> = {
    SUPABASE_URL: url,
    SUPABASE_SERVICE_ROLE_KEY: 'server-secret'
  }
  const fetchMock = vi.fn<typeof fetch>()
  let handle: (request: Request) => Promise<Response>

  beforeAll(async () => {
    vi.stubGlobal('Deno', {
      env: { get: (name: string) => env[name] },
      serve: (handler: typeof handle) => { handle = handler }
    })
    vi.stubGlobal('fetch', fetchMock)
    // Run the dashboard's standalone Deno entry point without adding Deno types to Electron.
    const entry = fileURLToPath(
      new URL('../../../../../supabase/functions/delete-account/index.ts', import.meta.url)
    )
    await import(/* @vite-ignore */ entry)
  })

  beforeEach(() => {
    fetchMock.mockReset()
    env.SUPABASE_SERVICE_ROLE_KEY = 'server-secret'
    delete env.SUPABASE_PUBLISHABLE_KEYS
    delete env.SUPABASE_SECRET_KEYS
  })
  afterAll(() => { vi.unstubAllGlobals() })

  function deleteRequest(extraHeaders: Record<string, string> = {}): Request {
    return new Request(url + '/functions/v1/delete-account', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer user-token', ...extraHeaders },
      body: JSON.stringify({ id: 'another-user' })
    })
  }

  it('uses modern Supabase keys without a legacy service role token', async () => {
    delete env.SUPABASE_SERVICE_ROLE_KEY
    env.SUPABASE_PUBLISHABLE_KEYS = JSON.stringify({ default: 'sb_publishable_test' })
    env.SUPABASE_SECRET_KEYS = JSON.stringify({ default: 'sb_secret_test' })
    fetchMock
      .mockResolvedValueOnce(Response.json({ id: userId }))
      .mockResolvedValueOnce(Response.json({ id: userId }))

    const request = deleteRequest()
    const response = await handle(request)
    expect(response.status).toBe(204)
    const verify = new Request(...fetchMock.mock.calls[0])
    const remove = new Request(...fetchMock.mock.calls[1])
    expect(verify.headers.get('apikey')).toBe('sb_publishable_test')
    expect(verify.headers.get('authorization')).toBe(request.headers.get('authorization'))
    expect(remove.headers.get('apikey')).toBe('sb_secret_test')
    expect(remove.headers.has('authorization')).toBe(false)
  })

  it('deletes only the user Supabase authenticated, ignoring any caller-supplied ID', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ id: userId }))
      .mockResolvedValueOnce(Response.json({ id: userId }))

    const response = await handle(deleteRequest({ 'x-user-id': userId }))

    expect(response.status).toBe(204)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [verify, remove] = fetchMock.mock.calls.map(([input, init]) => new Request(input, init))
    expect(verify.url).toBe(url + '/auth/v1/user')
    expect(verify.headers.get('authorization')).toBe('Bearer user-token')
    expect(verify.headers.get('apikey')).toBe('server-secret')
    expect(remove.method).toBe('DELETE')
    expect(remove.url).toBe(url + '/auth/v1/admin/users/' + userId)
    expect(remove.headers.get('authorization')).toBe('Bearer server-secret')
    expect(remove.headers.get('apikey')).toBe('server-secret')
  })

  it('rejects other methods and missing bearer credentials before contacting Auth', async () => {
    const endpoint = url + '/functions/v1/delete-account'
    expect((await handle(new Request(endpoint))).status).toBe(405)
    expect((await handle(new Request(endpoint, { method: 'DELETE' }))).status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not delete when Supabase rejects the session', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }))
    expect((await handle(deleteRequest())).status).toBe(401)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops when the signed-in account differs from the local account', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ id: userId }))
    expect((await handle(deleteRequest({ 'x-user-id': 'different' }))).status).toBe(403)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not confirm a failed deletion or expose upstream errors', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ id: userId }))
      .mockResolvedValueOnce(new Response('private details', { status: 404 }))
    const response = await handle(deleteRequest())
    expect(response.status).toBe(502)
    expect(await response.text()).toBe('')
  })
})
