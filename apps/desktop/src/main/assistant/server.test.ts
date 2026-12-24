import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_NATIVE_ACTION_TOGGLES } from '../../shared/types'
import { HttpActionClient } from '../action-client'
import { PromptInsertService } from './prompt-insert'
import { AssistantServer } from './server'
import { AssistantHttpError, AssistantService } from './service'
import { CreatePromptTool } from './tools'
import { ToolRegistry } from './registry'
import type { AssistantTurnContext, LlmClient, Planner } from './types'
import { GroqPlanner } from './planner'

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const activeServers: AssistantServer[] = []

async function startServer(service: AssistantService): Promise<AssistantServer> {
  const server = new AssistantServer({ service, port: 0 })
  await server.listen()
  activeServers.push(server)
  return server
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop()
    if (server) await server.close()
  }
})

async function postJson(
  baseUrl: string,
  path: string,
  payload: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
  const body = (await res.json()) as Record<string, unknown>
  return { status: res.status, body }
}

describe('AssistantServer multimodal /act, PromptInsertService, and error status mapping', () => {
  it('exposes getPromptInsertService() delegating to AssistantService', () => {
    const promptInsert = new PromptInsertService()
    const service = new AssistantService({ promptInsert })
    const server = new AssistantServer({ service, port: 0 })

    expect(server.getPromptInsertService()).toBe(promptInsert)
  })

  it('passes panel text through HTTP as assistant history and keeps the user command separate', async () => {
    const registry = new ToolRegistry()
    const choose = vi.fn(async () => ({ calls: [], content: 'Summary' }))
    const service = new AssistantService({ registry, planner: new GroqPlanner(registry, { choose }) })
    const server = await startServer(service)
    const actionClient = new HttpActionClient({ baseUrl: server.url() })

    await actionClient.act('summarize this', { panelReply: 'Example panel text' })

    const args = choose.mock.calls[0] as unknown[]
    expect(args[0]).toBe('summarize this')
    expect(args).toContainEqual(
      expect.arrayContaining([{ role: 'assistant', content: 'Example panel text' }])
    )
  })

  it('parses targetEditable, turnShots (base64 -> Buffer), and images and passes AssistantTurnContext to service.act', async () => {
    const promptInsert = new PromptInsertService()
    const registry = new ToolRegistry()
    registry.register(new CreatePromptTool())

    const client: LlmClient = {
      async choose() {
        return {
          calls: [
            {
              name: 'create_prompt',
              arguments: { prompt: 'Fix [img 1]', screenshot_badges: [1] }
            }
          ],
          content: null
        }
      }
    }

    const service = new AssistantService({
      registry,
      planner: new GroqPlanner(registry, client),
      promptInsert
    })
    const actSpy = vi.spyOn(service, 'act')

    const server = await startServer(service)
    const actionClient = new HttpActionClient({ baseUrl: server.url() })

    const rawBytes = Buffer.from('hello-jpeg')
    const response = await actionClient.act('write a prompt', {
      selectedText: 'some code',
      targetEditable: false,
      turnShots: [
        {
          badge: 1,
          appName: 'VS Code',
          windowTitle: 'main.ts',
          dataBase64: rawBytes.toString('base64'),
          thumbDataUrl: 'data:image/jpeg;base64,MQ==',
          voicedMsAtCapture: 250,
          capturedAtMs: 1_700_000_000
        }
      ],
      images: [
        {
          imageBase64: PNG_BASE64,
          mimeType: 'image/png',
          label: 'Screenshot 1'
        }
      ]
    })

    expect(response.status).toBe('ok')
    expect(response.action).toBe('create_prompt')
    expect(response.prompt).toBe('Fix [img 1]')
    expect(response.shots?.map((s) => s.badge)).toEqual([1])

    expect(actSpy).toHaveBeenCalledTimes(1)
    const [transcript, selectedText, turnContext] = actSpy.mock.calls[0] as [
      string,
      string | null | undefined,
      AssistantTurnContext | null | undefined
    ]
    expect(transcript).toBe('write a prompt')
    expect(selectedText).toBe('some code')
    expect(turnContext?.targetEditable).toBe(false)
    expect(turnContext?.turnShots).toHaveLength(1)
    expect(Buffer.isBuffer(turnContext?.turnShots?.[0].data)).toBe(true)
    expect(turnContext?.turnShots?.[0].data.equals(rawBytes)).toBe(true)
    expect(turnContext?.turnShots?.[0].appName).toBe('VS Code')
    expect(turnContext?.turnShots?.[0].voicedMsAtCapture).toBe(250)
    expect(turnContext?.images).toEqual([
      { imageBase64: PNG_BASE64, mimeType: 'image/png', label: 'Screenshot 1' }
    ])
  })

  it('rejects malformed targetEditable, turnShots, and images with HTTP 400', async () => {
    const planner: Planner = {
      async plan() {
        return { kind: 'answer', message: 'ok' }
      }
    }
    const service = new AssistantService({ planner })
    const server = await startServer(service)
    const baseUrl = server.url()

    const validShot = {
      badge: 1,
      dataBase64: Buffer.from('img').toString('base64'),
      thumbDataUrl: 'data:image/jpeg;base64,MQ==',
      capturedAtMs: 1000
    }
    const validImage = {
      imageBase64: PNG_BASE64,
      mimeType: 'image/png'
    }

    const badPayloads: unknown[] = [
      { transcript: 'hi', targetEditable: 'yes' },
      { transcript: 'hi', turnShots: 'not-array' },
      { transcript: 'hi', turnShots: Array.from({ length: 9 }, () => validShot) },
      { transcript: 'hi', turnShots: [{ ...validShot, badge: 0 }] },
      { transcript: 'hi', turnShots: [{ ...validShot, dataBase64: 'not-base64!' }] },
      { transcript: 'hi', turnShots: [{ ...validShot, dataBase64: '' }] },
      { transcript: 'hi', turnShots: [{ ...validShot, thumbDataUrl: '' }] },
      { transcript: 'hi', turnShots: [{ ...validShot, capturedAtMs: -1 }] },
      { transcript: 'hi', turnShots: [{ ...validShot, capturedAtMs: '1000' }] },
      { transcript: 'hi', images: 'not-array' },
      { transcript: 'hi', images: Array.from({ length: 17 }, () => validImage) },
      { transcript: 'hi', images: [{ imageBase64: '', mimeType: 'image/png' }] },
      { transcript: 'hi', images: [{ imageBase64: PNG_BASE64, mimeType: '' }] },
      { transcript: 'hi', images: [{ ...validImage, label: 123 }] }
    ]

    expect((await postJson(baseUrl, '/act', { transcript: 'hi', panelReply: 42 })).status).toBe(422)
    expect((await postJson(baseUrl, '/act', { transcript: 'hi', panelReply: 'a'.repeat(4001) })).status).toBe(422)
    for (const payload of badPayloads) {
      const res = await postJson(baseUrl, '/act', payload)
      expect(res.status).toBe(400)
    }
  })

  it('maps AssistantHttpError status codes (403 and 400) to exact HTTP response status', async () => {
    const service = new AssistantService({
      getNativeActionToggles: () => ({
        ...DEFAULT_NATIVE_ACTION_TOGGLES,
        insertText: false
      }),
      visionClient: {
        async answer() {
          return 'unused'
        }
      }
    })
    const server = await startServer(service)
    const baseUrl = server.url()

    const forbidden = await postJson(baseUrl, '/screen/ask', {
      question: 'what is on screen?',
      image: PNG_BASE64,
      marked: false
    })
    expect(forbidden.status).toBe(403)
    expect(forbidden.body.detail).toBe(
      'Point and ask about your screen is turned off in Agent settings.'
    )

    vi.spyOn(service, 'act').mockRejectedValueOnce(
      new AssistantHttpError(400, 'Malformed action request.')
    )
    const badRequest = await postJson(baseUrl, '/act', { transcript: 'hello' })
    expect(badRequest.status).toBe(400)
    expect(badRequest.body.detail).toBe('Malformed action request.')
  })
})

describe('AssistantServer OAuth callback HTML', () => {
  it('serves honest Returning to VoiceDesk copy, clears URL tokens via replaceState, and defaults to voicedesk://', async () => {
    const service = new AssistantService()
    const server = await startServer(service)

    for (const path of ['/callback', '/auth/callback']) {
      const res = await fetch(`${server.url()}${path}`)
      expect(res.status).toBe(200)
      const html = await res.text()
      expect(html).toContain('Returning to VoiceDesk')
      expect(html).not.toContain('Login Successful')
      expect(html).toContain('window.history.replaceState')
      expect(html).toContain("'voicedesk://auth/callback'")
      expect(html.indexOf('window.location.hash')).toBeLessThan(
        html.indexOf('window.history.replaceState')
      )
      expect(html.indexOf('window.location.search')).toBeLessThan(
        html.indexOf('window.history.replaceState')
      )
    }
  })

  it('uses voicedesk-dev:// when configured with protocolScheme voicedesk-dev', async () => {
    const service = new AssistantService()
    const server = new AssistantServer({
      service,
      port: 0,
      protocolScheme: 'voicedesk-dev'
    })
    await server.listen()
    activeServers.push(server)

    const res = await fetch(`${server.url()}/callback`)
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain("'voicedesk-dev://auth/callback'")
    expect(html).not.toContain("'voicedesk://auth/callback'")
  })

  it('falls back to voicedesk:// for disallowed protocolScheme values', async () => {
    const service = new AssistantService()
    const server = new AssistantServer({
      service,
      port: 0,
      protocolScheme: "javascript';alert(1)//"
    })
    await server.listen()
    activeServers.push(server)

    const res = await fetch(`${server.url()}/callback`)
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain("'voicedesk://auth/callback'")
    expect(html).not.toContain('javascript')
    expect(html).not.toContain('alert(1)')
  })
})
