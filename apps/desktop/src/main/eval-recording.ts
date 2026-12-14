import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface ProviderCall {
  requestBody: string
  status?: number
  rawResponse?: string
  error?: string
}

function safeName(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'case'
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function readBody(url: Parameters<typeof fetch>[0], init?: RequestInit): Promise<string> {
  if (typeof init?.body === 'string') return init.body
  if (init?.body instanceof ReadableStream) throw new Error('Streamed request body omitted')
  if (init?.body != null) return new Response(init.body).text()
  return url instanceof Request ? url.clone().text() : ''
}

/** One on-disk trace per evaluation. Only request and response bodies are collected. */
export class EvalRecording {
  readonly file: string
  private readonly directory: string
  private readonly calls: ProviderCall[] = []
  private readonly steps: { name: string; response: unknown }[] = []
  private readonly screenshots = new Map<string, string>()
  private readonly context: unknown
  private finalResponse: unknown
  private error?: string

  constructor(
    private readonly suite: string,
    private readonly id: string,
    context: unknown,
    private readonly apiKey: string,
    root = join(process.cwd(), 'coverage', 'eval-recordings')
  ) {
    mkdirSync(root, { recursive: true })
    this.directory = mkdtempSync(join(root, safeName(this.redact(suite)) + '-' + safeName(this.redact(id)) + '-'))
    this.file = join(this.directory, 'recording.json')
    this.context = structuredClone(context)
    this.save()
  }

  private redact(text: string): string {
    return this.apiKey ? text.replaceAll(this.apiKey, '[REDACTED]') : text
  }

  private save(): void {
    const trace = {
      suite: this.suite,
      id: this.id,
      context: this.context,
      calls: this.calls,
      screenshots: [...this.screenshots.values()],
      steps: this.steps,
      finalResponse: this.finalResponse,
      error: this.error
    }
    writeFileSync(this.file, JSON.stringify(trace, (_, value) =>
      typeof value === 'string' ? this.redact(value) : value, 2), { mode: 0o600 })
  }

  screenshot(base64: string, mimeType = 'image/jpeg'): void {
    const bytes = Buffer.from(base64, 'base64')
    const digest = createHash('sha256').update(bytes).digest('hex')
    if (this.screenshots.has(digest)) return
    const extension = mimeType.toLowerCase() === 'image/png' ? 'png' : 'jpg'
    const name = `screen-${this.screenshots.size + 1}.${extension}`
    writeFileSync(join(this.directory, name), bytes, { mode: 0o600 })
    this.screenshots.set(digest, name)
    this.save()
  }

  // A recorder failure must never cause the provider client to retry a paid request.
  private checkpoint(call: ProviderCall): void {
    try {
      this.save()
    } catch (error) {
      call.error ??= errorMessage(error)
    }
  }

  readonly fetch = async (url: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const call: ProviderCall = { requestBody: '' }
    this.calls.push(call)
    try {
      call.requestBody = await readBody(url, init)
      for (const match of call.requestBody.matchAll(/data:(image\/(?:jpe?g|png));base64,([a-z0-9+/=]+)/gi)) {
        this.screenshot(match[2]!, match[1])
      }
    } catch (error) {
      call.error = errorMessage(error)
    }
    this.checkpoint(call)

    let response: Response
    try {
      response = await globalThis.fetch(url, init)
    } catch (error) {
      call.error = errorMessage(error)
      this.checkpoint(call)
      throw error
    }

    call.status = response.status
    try {
      call.rawResponse = await response.clone().text()
    } catch (error) {
      call.error = errorMessage(error)
    }
    this.checkpoint(call)
    return response
  }

  step(name: string, response: unknown): void {
    this.steps.push({ name, response: structuredClone(response) })
    this.save()
  }

  finish(finalResponse: unknown): void {
    this.finalResponse = structuredClone(finalResponse)
    this.save()
  }

  fail(error: unknown): void {
    this.error = errorMessage(error)
    this.save()
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    try {
      const result = await work()
      this.finish(result)
      return result
    } catch (error) {
      this.fail(error)
      throw error
    }
  }
}
