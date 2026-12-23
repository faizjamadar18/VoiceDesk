// Deploy this file as "delete-account". Admin credentials stay in this function.
function defaultKey(name: string): string | undefined {
  const raw = Deno.env.get(name)
  if (!raw) return undefined
  const key = JSON.parse(raw)?.default
  return typeof key === 'string' ? key.trim() || undefined : undefined
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method !== 'DELETE') {
    return new Response(null, { status: 405, headers: { Allow: 'DELETE' } })
  }

  const authorization = request.headers.get('authorization')
  if (!authorization || !/^Bearer \S+$/i.test(authorization)) {
    return new Response(null, { status: 401 })
  }

  const url = Deno.env.get('SUPABASE_URL')?.replace(/\/+$/, '')
  try {
    const secret = defaultKey('SUPABASE_SECRET_KEYS')
    const adminKey = secret ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    const publicKey = defaultKey('SUPABASE_PUBLISHABLE_KEYS') ?? Deno.env.get('SUPABASE_ANON_KEY')
    const verifyKey = publicKey ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!url || !adminKey || !verifyKey) return new Response(null, { status: 500 })

    // Verify the caller with Auth. Neither the request body nor headers select the target.
    const verified = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: verifyKey, Authorization: authorization },
      redirect: 'error'
    })
    if (!verified.ok) {
      const status = [401, 403].includes(verified.status) ? 401 : 502
      return new Response(null, { status })
    }
    const { id } = await verified.json()
    if (typeof id !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)) {
      return new Response(null, { status: 502 })
    }
    const expectedId = request.headers.get('x-user-id')
    if (expectedId !== null && expectedId !== id) return new Response(null, { status: 403 })

    const adminHeaders = new Headers({ apikey: adminKey })
    // Only legacy service role keys are JWTs.
    if (!secret) adminHeaders.set('Authorization', `Bearer ${adminKey}`)
    const removed = await fetch(`${url}/auth/v1/admin/users/${id}`, {
      method: 'DELETE',
      headers: adminHeaders,
      redirect: 'error'
    })
    const confirmed = removed.status === 200 || removed.status === 204
    return new Response(null, { status: confirmed ? 204 : 502 })
  } catch {
    return new Response(null, { status: 502 })
  }
})
