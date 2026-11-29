export type CustomServerFetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface CustomServerTestInput {
  baseUrl: string
  model?: string
  apiKey?: string
}

export interface CustomServerTestResult {
  success: boolean
  error?: string
}

export interface CustomServerTranscribeOptions {
  baseUrl: string
  model?: string
  apiKey?: string
  language?: string
  signal?: AbortSignal
}

const TEST_TIMEOUT_MS = 10_000

/**
 * Resolve an OpenAI-compatible speech endpoint against a user-supplied base URL,
 * matching Vowen's `customServerUrl` verbatim.
 */
export function customServerUrl(baseUrl: string, endpoint: string): string {
  const trimmed = String(baseUrl).trim().replace(/\/+$/, '')
  const parsed = new URL(trimmed)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Invalid protocol')
  }
  const { pathname } = parsed
  if (pathname.endsWith(`/${endpoint}`)) return trimmed
  if (pathname === '/') return `${trimmed}/v1/${endpoint}`
  return `${trimmed}/${endpoint}`
}

function errorMetadata(error: unknown): { message: string; code: string; name: string } {
  if (!(error instanceof Error)) {
    return { message: String(error ?? ''), code: '', name: '' }
  }
  const withCode = error as Error & { code?: unknown; cause?: { code?: unknown } }
  const code =
    typeof withCode.code === 'string'
      ? withCode.code
      : typeof withCode.cause?.code === 'string'
        ? withCode.cause.code
        : ''
  return { message: error.message, code, name: error.name }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

function timeoutMsForBytes(byteLength: number): number {
  const mb = byteLength / (1024 * 1024)
  return Math.max(60_000, Math.round(60_000 + mb * 10_000))
}

function extractModelIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return []
  const data = (payload as { data?: unknown }).data
  if (!Array.isArray(data)) return []

  const ids: string[] = []
  for (const item of data) {
    if (item && typeof item === 'object') {
      const id = (item as { id?: unknown }).id
      if (typeof id === 'string') {
        const trimmed = id.trim()
        if (trimmed) ids.push(trimmed)
      }
    }
  }
  return ids
}

function buildTranscriptionFormData(
  wavBuffer: Uint8Array,
  model: string,
  language: string
): FormData {
  const form = new FormData()
  form.append('file', new Blob([toArrayBuffer(wavBuffer)], { type: 'audio/wav' }), 'audio.wav')
  form.append('response_format', 'json')
  if (model) {
    form.append('model', model)
  }
  if (language && language !== 'auto') {
    form.append('language', language)
  }
  return form
}

function isUnknownModelError(status: number, detail: string): boolean {
  if (status !== 400 && status !== 404) return false
  const lower = detail.toLowerCase()
  return lower.includes('unknown_model') || lower.includes('requested model is not available')
}

async function readErrorDetail(response: Response): Promise<string> {
  try {
    return (await response.text()).trim()
  } catch {
    return ''
  }
}

function httpStatusError(status: number, detail: string): Error {
  if (status === 401 || status === 403) {
    return new Error('Server reached, but it rejected the API key.')
  }
  return new Error(detail || `Custom server returned HTTP ${status}.`)
}

/**
 * Probe a custom OpenAI-compatible speech server (`GET .../models` with 10s
 * timeout), matching Vowen's `testCustomServer`.
 */
export async function testCustomServer(
  input: CustomServerTestInput,
  fetchImpl: CustomServerFetchLike = (url, init) => globalThis.fetch(url, init)
): Promise<CustomServerTestResult> {
  const rawBaseUrl = typeof input.baseUrl === 'string' ? input.baseUrl.trim() : ''
  if (!rawBaseUrl) {
    return { success: false, error: 'Server URL is required.' }
  }

  let modelsUrl: string
  try {
    modelsUrl = customServerUrl(rawBaseUrl, 'models')
  } catch {
    return {
      success: false,
      error: 'That does not look like a valid URL. Include http:// or https://.'
    }
  }

  const trimmedKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
  const headers: Record<string, string> = trimmedKey
    ? { Authorization: `Bearer ${trimmedKey}` }
    : {}

  try {
    const response = await fetchImpl(modelsUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS)
    })

    if (response.status === 401 || response.status === 403) {
      return { success: false, error: 'Server reached, but it rejected the API key.' }
    }

    const trimmedModel = typeof input.model === 'string' ? input.model.trim() : ''
    if (trimmedModel && response.ok) {
      let ids: string[] = []
      try {
        const parsed = (await response.json()) as unknown
        ids = extractModelIds(parsed)
      } catch {
        // Non-JSON /models responses are allowed for Vowen compatibility.
      }
      if (ids.length > 0 && !ids.includes(trimmedModel)) {
        return {
          success: false,
          error: `Model "${trimmedModel}" was not found on this server (available: ${ids.join(', ')}). Leave Model Name blank for single-model servers, or enter an exact ID above.`
        }
      }
    }
    return { success: true }
  } catch (error) {
    const { message, code, name } = errorMetadata(error)
    const combined = `${message} ${code}`

    if (combined.includes('ECONNREFUSED')) {
      return {
        success: false,
        error: `Nothing is listening at ${rawBaseUrl}. Make sure the server is running.`
      }
    }
    if (combined.includes('ENOTFOUND')) {
      return {
        success: false,
        error: `Server not found at ${rawBaseUrl}. Check the URL.`
      }
    }
    if (name === 'TimeoutError' || name === 'AbortError' || /timeout|timed out/i.test(combined)) {
      return {
        success: false,
        error: `${rawBaseUrl} did not respond within 10 seconds.`
      }
    }
    return { success: false, error: message || 'Unknown error' }
  }
}

/**
 * Transcribe a WAV buffer via a custom OpenAI-compatible server
 * (`POST .../audio/transcriptions`), matching Vowen's `transcribeWithCustomServer`.
 */
export async function transcribeWithCustomServer(
  wavBuffer: Uint8Array,
  options: CustomServerTranscribeOptions,
  fetchImpl: CustomServerFetchLike = (url, init) => globalThis.fetch(url, init)
): Promise<string> {
  const baseUrl = typeof options.baseUrl === 'string' ? options.baseUrl.trim() : ''
  if (!baseUrl) {
    throw new Error('Custom server base URL is required. Please configure it in Speech Models.')
  }

  const endpoint = customServerUrl(baseUrl, 'audio/transcriptions')
  const model = typeof options.model === 'string' ? options.model.trim() : ''
  const language = typeof options.language === 'string' ? options.language.trim() : 'auto'
  const apiKey = typeof options.apiKey === 'string' ? options.apiKey.trim() : ''
  const headers: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {}

  const timeoutSignal = AbortSignal.timeout(timeoutMsForBytes(wavBuffer.byteLength))
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal

  const postTranscription = (selectedModel: string): Promise<Response> =>
    fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: buildTranscriptionFormData(wavBuffer, selectedModel, language),
      signal
    })

  try {
    let response = await postTranscription(model)

    if (response.status >= 400) {
      if (response.status === 401 || response.status === 403) {
        throw httpStatusError(response.status, '')
      }
      const detail = await readErrorDetail(response)
      if (model && !signal.aborted && isUnknownModelError(response.status, detail)) {
        response = await postTranscription('')
        if (response.status >= 400) {
          const retryDetail =
            response.status === 401 || response.status === 403
              ? ''
              : await readErrorDetail(response)
          throw httpStatusError(response.status, retryDetail)
        }
      } else {
        throw httpStatusError(response.status, detail)
      }
    }

    const bodyText = await response.text()
    const contentType = response.headers.get('content-type') ?? ''
    if (contentType.includes('application/json') || bodyText.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(bodyText) as { text?: unknown }
        if (parsed && typeof parsed.text === 'string') {
          return parsed.text
        }
      } catch {
        // Fall through to plain text check if body wasn't JSON.
      }
      if (contentType.includes('application/json')) {
        throw new Error('Unexpected response format from custom transcription server')
      }
    }

    return bodyText
  } catch (error) {
    if (options.signal?.aborted) {
      throw error instanceof Error ? error : new Error('Aborted')
    }
    const { message, code, name } = errorMetadata(error)
    const combined = `${message} ${code}`

    if (combined.includes('ECONNREFUSED')) {
      throw new Error(
        `Cannot connect to custom server at ${baseUrl}. Make sure the server is running.`
      )
    }
    if (combined.includes('ENOTFOUND')) {
      throw new Error(`Server not found at ${baseUrl}. Check the URL in Speech Models.`)
    }
    if (name === 'TimeoutError' || /timeout|timed out/i.test(combined)) {
      throw new Error(
        `Custom server at ${baseUrl} timed out. The server may be overloaded or the audio too long.`
      )
    }
    throw error instanceof Error ? error : new Error(message || 'Custom server transcription failed.')
  }
}
