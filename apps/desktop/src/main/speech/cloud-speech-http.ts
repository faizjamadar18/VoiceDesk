export type SpeechFetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface VerifyCloudSpeechKeyResult {
  ok: boolean
  error?: string
}

export interface CloudSpeechErrorMessages {
  providerName: string
  invalidKeyMessage?: string
  quotaMessage?: string
  rateLimitMessage?: string
  verificationTimeoutMessage?: string
  transcriptionTimeoutMessage?: string
  networkMessage?: string
  defaultVerificationFailure?: string
  defaultTranscriptionFailure?: string
  isInvalidKey?: (status: number | undefined, combinedMessage: string) => boolean
  statusOverrides?: Partial<Record<number, string>>
}

export interface MapCloudSpeechErrorOptions {
  status?: number
  context?: 'transcription' | 'verification'
  messages: CloudSpeechErrorMessages
}

export interface ExecuteSpeechFetchOptions {
  timeoutMs: number
  signal?: AbortSignal
  context?: 'transcription' | 'verification'
  errorMessages: CloudSpeechErrorMessages
}

export interface VerifyCloudSpeechApiKeyOptions {
  apiKey: string
  emptyKeyMessage: string
  url: string
  method?: 'GET' | 'POST'
  headers: (trimmedKey: string) => Record<string, string>
  body?: string
  timeoutMs?: number
  fetchImpl?: SpeechFetchLike
  errorMessages: CloudSpeechErrorMessages
  validateResponse?: (
    response: Response
  ) => Promise<VerifyCloudSpeechKeyResult> | VerifyCloudSpeechKeyResult
}

const DEFAULT_VERIFY_TIMEOUT_MS = 15_000

function extractErrorDetails(error: unknown): { message: string; code: string; name: string } {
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

/** Extract a concise human-readable message from JSON/text error bodies. */
export function extractSpeechBodyMessage(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        err_msg?: unknown
        error?: { message?: unknown } | unknown
        message?: unknown
      }
      if (typeof parsed?.err_msg === 'string' && parsed.err_msg.trim()) {
        return parsed.err_msg.trim()
      }
      if (
        typeof parsed?.error === 'object' &&
        parsed.error !== null &&
        'message' in parsed.error &&
        typeof (parsed.error as { message?: unknown }).message === 'string' &&
        (parsed.error as { message: string }).message.trim()
      ) {
        return (parsed.error as { message: string }).message.trim()
      }
      if (typeof parsed?.message === 'string' && parsed.message.trim()) {
        return parsed.message.trim()
      }
      if (typeof parsed?.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim()
      }
    } catch {
      // Keep raw text when response body is not valid JSON.
    }
  }
  return trimmed
}

/** Map HTTP status codes and transport failures into actionable user-facing errors. */
export function mapCloudSpeechError(
  error: unknown,
  options: MapCloudSpeechErrorOptions
): Error {
  const { status, context = 'transcription', messages } = options
  const { message, code, name } = extractErrorDetails(error)
  const parsedMessage = extractSpeechBodyMessage(message)
  const combined = `${parsedMessage} ${code} ${name}`

  const statusOverride = status !== undefined ? messages.statusOverrides?.[status] : undefined
  if (statusOverride) {
    return new Error(statusOverride)
  }

  const invalidKey = messages.isInvalidKey
    ? messages.isInvalidKey(status, combined)
    : status === 401 ||
      status === 403 ||
      /\b401\b|unauthorized|invalid.*api.*key/i.test(combined)

  if (invalidKey) {
    return new Error(
      messages.invalidKeyMessage ??
        `Invalid API key. Please check your ${messages.providerName} API key in Speech Models.`
    )
  }

  if (/quota|billing/i.test(combined)) {
    return new Error(
      messages.quotaMessage ??
        `API quota exceeded. Please check your ${messages.providerName} account billing.`
    )
  }

  if (status === 429 || /\b429\b|rate.?limit/i.test(combined)) {
    return new Error(
      messages.rateLimitMessage ??
        'Rate limit exceeded. Please wait a moment and try again.'
    )
  }

  if (name === 'TimeoutError' || /timed?\s*out/i.test(combined)) {
    return new Error(
      context === 'verification'
        ? (messages.verificationTimeoutMessage ??
            `${messages.providerName} API key verification timed out. Please try again.`)
        : (messages.transcriptionTimeoutMessage ??
            `${messages.providerName} transcription timed out. Please try again.`)
    )
  }

  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|fetch failed|network/i.test(combined)) {
    return new Error(
      messages.networkMessage ??
        'Network error. Check your internet connection and try again.'
    )
  }

  if (parsedMessage && parsedMessage !== message) {
    return new Error(parsedMessage)
  }

  if (error instanceof Error) {
    return error
  }

  return new Error(
    parsedMessage ||
      (context === 'verification'
        ? (messages.defaultVerificationFailure ??
            `${messages.providerName} API key verification failed.`)
        : (messages.defaultTranscriptionFailure ??
            `${messages.providerName} transcription failed.`))
  )
}

/** Execute a fetch call with combined abort/timeout handling and normalized cloud errors. */
export async function executeSpeechFetch(
  fetchImpl: SpeechFetchLike,
  url: string,
  init: RequestInit,
  options: ExecuteSpeechFetchOptions
): Promise<Response> {
  const { timeoutMs, signal: callerSignal, context = 'transcription', errorMessages } = options

  if (callerSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError')
  }

  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal

  let response: Response
  try {
    response = await fetchImpl(url, { ...init, signal })
  } catch (error) {
    if (callerSignal?.aborted) {
      throw error instanceof Error ? error : new Error('Aborted')
    }
    if (timeoutSignal.aborted && error instanceof Error && error.name === 'AbortError') {
      throw mapCloudSpeechError(new DOMException('Request timed out', 'TimeoutError'), {
        context,
        messages: errorMessages
      })
    }
    throw mapCloudSpeechError(error, { context, messages: errorMessages })
  }

  if (response.status >= 400) {
    let errorBody = ''
    try {
      errorBody = await response.text()
    } catch {
      errorBody = ''
    }
    throw mapCloudSpeechError(
      new Error(errorBody || `${errorMessages.providerName} HTTP ${response.status}`),
      {
        status: response.status,
        context,
        messages: errorMessages
      }
    )
  }

  return response
}

/** POST JSON to a cloud speech endpoint and validate a JSON object response. */
export async function postCloudSpeechJson<T = unknown>(
  fetchImpl: SpeechFetchLike,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  options: ExecuteSpeechFetchOptions
): Promise<T> {
  const response = await executeSpeechFetch(
    fetchImpl,
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers
      },
      body: JSON.stringify(body)
    },
    options
  )

  let data: unknown
  try {
    data = await response.json()
  } catch {
    throw new Error(`${options.errorMessages.providerName} returned an invalid JSON response.`)
  }
  if (typeof data !== 'object' || data === null) {
    throw new Error(`${options.errorMessages.providerName} returned an unexpected response.`)
  }
  return data as T
}

/** Shared API key verifier used across all cloud BYOK speech providers. */
export async function verifyCloudSpeechApiKey(
  options: VerifyCloudSpeechApiKeyOptions
): Promise<VerifyCloudSpeechKeyResult> {
  const trimmedKey = typeof options.apiKey === 'string' ? options.apiKey.trim() : ''
  if (!trimmedKey) {
    return { ok: false, error: options.emptyKeyMessage }
  }

  const fetchImpl: SpeechFetchLike =
    options.fetchImpl ?? ((url, init) => globalThis.fetch(url, init))

  try {
    const response = await executeSpeechFetch(
      fetchImpl,
      options.url,
      {
        method: options.method ?? 'GET',
        headers: options.headers(trimmedKey),
        ...(options.body !== undefined ? { body: options.body } : {})
      },
      {
        timeoutMs: options.timeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS,
        context: 'verification',
        errorMessages: options.errorMessages
      }
    )
    if (options.validateResponse) {
      return await options.validateResponse(response)
    }
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

export interface SanitizeSpeechVocabularyOptions {
  maxTerms: number
  maxCharsPerTerm?: number
  maxWordsPerTerm?: number
  forbiddenChars?: RegExp
  normalizeNfc?: boolean
}

/**
 * Clean, deduplicate (case-insensitively), and cap custom vocabulary entries
 * according to provider limits.
 */
export function sanitizeSpeechVocabularyTerms(
  terms: readonly string[] | undefined,
  options: SanitizeSpeechVocabularyOptions
): string[] {
  if (!terms || terms.length === 0) return []

  const selected: string[] = []
  const seen = new Set<string>()

  for (const raw of terms) {
    if (selected.length >= options.maxTerms) break
    if (typeof raw !== 'string') continue

    let term = raw.trim()
    if (!term) continue
    if (options.forbiddenChars) {
      term = term.replace(options.forbiddenChars, ' ')
    }
    if (options.normalizeNfc) {
      term = term.normalize('NFC')
    }
    term = term.replace(/\s+/g, ' ').trim()
    if (!term) continue

    if (options.maxCharsPerTerm !== undefined && term.length > options.maxCharsPerTerm) {
      continue
    }
    if (
      options.maxWordsPerTerm !== undefined &&
      term.split(/\s+/).filter(Boolean).length > options.maxWordsPerTerm
    ) {
      continue
    }

    const key = term.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    selected.push(term)
  }

  return selected
}

