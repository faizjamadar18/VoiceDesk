import { describe, expect, it } from 'vitest'
import { chooseCategories, ROUTER_SYSTEM_PROMPT } from './category-router'
import { buildToolMenu } from './tool-menu'
import type { LlmClient, ToolSpec } from './types'

function spec(name: string, category: string): ToolSpec {
  return {
    name,
    description: `${name} tool`,
    parameters: { type: 'object', properties: {}, required: [] },
    risk: 'read',
    requiresConfirmation: false,
    category
  }
}

const MENU = buildToolMenu([
  spec('open_app', 'apps'),
  spec('type_text', 'writing'),
  spec('gmail_send', 'gmail')
])

interface RouterPrompt {
  prompt: string
  system?: string
  maxTokens?: number
  temperature?: number
}

class ScriptedRouterClient implements LlmClient {
  readonly prompts: RouterPrompt[] = []

  constructor(
    private readonly respond:
      | string
      | Error
      | ((prompt: string) => Promise<string> | string)
  ) {}

  async choose(): Promise<never> {
    throw new Error('The worker call must not run while routing.')
  }

  async complete(
    prompt: string,
    options?: { system?: string; maxTokens?: number; temperature?: number }
  ): Promise<string> {
    this.prompts.push({ prompt, ...options })
    if (typeof this.respond === 'string') {
      return this.respond
    }
    if (this.respond instanceof Error) {
      throw this.respond
    }
    return await this.respond(prompt)
  }
}

describe('chooseCategories', () => {
  it('parses one category ID', async () => {
    const client = new ScriptedRouterClient('{"categories":["gmail"]}')

    await expect(chooseCategories(client, 'send an email', MENU, {})).resolves.toEqual(
      { status: 'ok', categories: ['gmail'] }
    )
  })

  it('parses two category IDs', async () => {
    const client = new ScriptedRouterClient(
      '{"categories":["apps","writing"]}'
    )

    await expect(chooseCategories(client, 'open Word and type it', MENU, {})).resolves.toEqual(
      { status: 'ok', categories: ['apps', 'writing'] }
    )
  })

  it('strips a markdown code fence around the JSON', async () => {
    const client = new ScriptedRouterClient(
      '```json\n{"categories": ["apps"]}\n```'
    )

    await expect(chooseCategories(client, 'open Slack', MENU, {})).resolves.toEqual(
      { status: 'ok', categories: ['apps'] }
    )
  })

  it('honours an explicit unclear status', async () => {
    const client = new ScriptedRouterClient(
      '{"categories":[],"status":"unclear"}'
    )

    await expect(chooseCategories(client, 'hmm', MENU, {})).resolves.toEqual({
      status: 'unclear'
    })
  })

  it('returns unclear when no returned ID is in the menu', async () => {
    const client = new ScriptedRouterClient('{"categories":["bogus"]}')

    await expect(chooseCategories(client, 'do the thing', MENU, {})).resolves.toEqual(
      { status: 'unclear' }
    )
  })

  it('keeps only the first two IDs', async () => {
    const client = new ScriptedRouterClient(
      '{"categories":["apps","writing","gmail"]}'
    )

    await expect(
      chooseCategories(client, 'do everything', MENU, {})
    ).resolves.toEqual({ status: 'ok', categories: ['apps', 'writing'] })
  })

  it('deduplicates repeated IDs', async () => {
    const client = new ScriptedRouterClient(
      '{"categories":["gmail","gmail"]}'
    )

    await expect(chooseCategories(client, 'email', MENU, {})).resolves.toEqual({
      status: 'ok',
      categories: ['gmail']
    })
  })

  it('drops non-string entries but keeps valid IDs', async () => {
    const client = new ScriptedRouterClient('{"categories":[1,"gmail"]}')

    await expect(chooseCategories(client, 'email', MENU, {})).resolves.toEqual({
      status: 'ok',
      categories: ['gmail']
    })
  })

  it('never throws on malformed output or a failed request', async () => {
    const replies = [
      'I think you want the apps category.',
      '{"categories":"gmail"}',
      '{"categories":[1,2]}',
      '',
      '{}'
    ]

    for (const reply of replies) {
      const client = new ScriptedRouterClient(reply)
      await expect(
        chooseCategories(client, 'open Slack', MENU, {})
      ).resolves.toEqual({ status: 'unclear' })
    }

    const failing = new ScriptedRouterClient(async () => {
      throw new Error('network down')
    })
    await expect(
      chooseCategories(failing, 'open Slack', MENU, {})
    ).resolves.toEqual({ status: 'unclear' })
  })

  it('sends the verbatim router prompt with no tools and a small token budget', async () => {
    const client = new ScriptedRouterClient('{"categories":["apps"]}')

    await chooseCategories(client, 'open Slack', MENU, {})

    const [call] = client.prompts
    expect(call.system).toBe(ROUTER_SYSTEM_PROMPT)
    expect(call.system).toContain(
      'Return JSON only: {"categories":["id"]} or {"categories":[],"status":"unclear"}.'
    )
    expect(call.maxTokens).toBe(96)
    expect(call.temperature).toBe(0)
    expect(call.prompt).not.toContain('"parameters"')
  })

  it('builds the menu and context block, omitting unknown context lines', async () => {
    const client = new ScriptedRouterClient('{"categories":["apps"]}')

    await chooseCategories(client, 'open Slack', MENU, {
      activeApp: 'Chrome',
      hasSelection: true,
      previousAction: 'Opened Slack.'
    })

    const { prompt } = client.prompts[0]
    expect(prompt).toContain('Categories:')
    expect(prompt).toContain('apps — open an installed application.')
    expect(prompt).toContain('gmail — read, search, send, reply to, or draft email.')
    expect(prompt).toContain('active app: Chrome')
    expect(prompt).toContain('text selected: yes')
    expect(prompt).not.toContain('screenshot attached:')
    expect(prompt).not.toContain('reminder visible:')
    expect(prompt).toContain('previous action: Opened Slack.')
    expect(prompt).toContain('Request: "open Slack"')
  })

  it('omits the context block entirely when no hint is known', async () => {
    const client = new ScriptedRouterClient('{"categories":["apps"]}')

    await chooseCategories(client, 'open Slack', MENU, {})

    expect(client.prompts[0].prompt).not.toContain('Context:')
  })

  it('caps the previous action at roughly 160 characters', async () => {
    const client = new ScriptedRouterClient('{"categories":["apps"]}')
    const longAction = 'a'.repeat(400)

    await chooseCategories(client, 'open Slack', MENU, {
      previousAction: longAction
    })

    const { prompt } = client.prompts[0]
    const line = prompt
      .split('\n')
      .find((candidate) => candidate.startsWith('previous action:'))
    expect(line).toBeDefined()
    expect(line?.length).toBeLessThan(180)
  })
})
