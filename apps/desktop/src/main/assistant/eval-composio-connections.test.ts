import { strict as assert } from 'node:assert'
import { it } from 'vitest'
import { ComposioClient } from './composio/client'
import { ComposioIntegration } from './composio/integration'
import { ComposioKeyStore } from './composio/key'
import { COMPOSIO_PROVIDERS } from './composio/providers'
import { AssistantService } from './service'

function fixture(category: string, alternate?: string) {
  const state = { status: 200, connected: [] as string[], choices: 0, dispatches: 0 }
  let session = 0
  const keyStore = new ComposioKeyStore('unused')
  keyStore.read = () => ({ source: 'stored', key: 'fixture' })
  const integrations = new ComposioIntegration({
    keyStore,
    userId: 'fixture',
    clientFactory: apiKey => new ComposioClient({
      apiKey,
      fetch: async (_url, init) => {
        if (state.status !== 200) return new Response('internal detail', { status: state.status })
        return Response.json(init.method === 'POST'
          ? { session_id: 'fake-' + ++session, mcp: { url: 'https://example.invalid/mcp' } }
          : { items: state.connected.map(slug => ({ slug })) })
      }
    }),
    mcpClientFactory: () => ({
      name: 'fixture',
      listTools: () => COMPOSIO_PROVIDERS.flatMap(p => p.tools.map(name =>
        ({ name, description: '', readOnly: false, inputSchema: {} }))),
      callTool: () => {
        state.dispatches++
        return { isError: true, text: JSON.stringify({ errorKind: 'not_connected' }) }
      },
      close: () => {}
    })
  })
  const service = new AssistantService({
    integrations,
    client: {
      complete: async menu => JSON.stringify({
        categories: [menu.includes(category + ' — ') ? category : 'chat', alternate].filter(Boolean)
      }),
      choose: async (_request, tools) => {
        state.choices++
        if (tools.some(t => t.name === 'gmail_send_email')) {
          return { calls: [{ name: 'gmail_send_email', arguments: {
            recipient: 'sam@example.com', subject: 'Lunch', body: 'See you soon'
          } }], content: null }
        }
        if (tools.some(t => t.name === 'slack_send_message')) {
          return { calls: [{ name: 'slack_send_message', arguments: {
            recipient: 'C0123456789', message: 'See you soon'
          } }], content: null }
        }
        return { calls: [], content: 'Regular chat reply' }
      }
    }
  })
  return { state, service, integrations }
}

const requests = [
  ['gmail', 'Gmail', 'Email Sam about lunch'],
  ['slack', 'Slack', 'Send a Slack message to the team'],
  ['drive', 'Google Drive', 'Find the budget in Google Drive'],
  ['calendar', 'Google Calendar', 'Schedule a meeting tomorrow'],
  ['notion', 'Notion', 'Search my Notion pages']
] as const

for (const [category, label, request] of requests) {
  for (const [status, expected] of [
    [401, 'Your integrations are unavailable. Please check your connector configuration.'],
    [200, 'Your ' + label + ' account connection failed. Reconnect ' + label + ' in Settings.'],
    [503, "I couldn't reach " + label + '. Please try again later.']
  ] as const) {
    it(label + ' routes without tools and reports ' + expected, async () => {
      const { service, state } = fixture(category)
      state.status = status
      await service.refreshIntegrations()
      const result = await service.act(request)
      assert.equal(result.message, expected)
      assert.equal(result.spokenResponse, expected)
      assert.equal(result.status, 'error')
      assert.equal(result.planId, null)
      assert.equal(state.choices, 0)
      assert.equal(state.dispatches, 0)
    })
  }
}

it('keeps chat available when every connector fails', async () => {
  const { service, state } = fixture('chat')
  state.status = 401
  await service.refreshIntegrations()
  const result = await service.act('What is Slack?')
  assert.equal(result.message, 'Regular chat reply')
})

for (const [category, card] of [['gmail', 'email_compose'], ['slack', 'slack_message']]) {
  it(category + ' returns to preview after reconnect even with other apps disconnected', async () => {
    const { service, state } = fixture(category)
    const request = category === 'gmail' ? 'Email Sam about lunch' : 'Send a Slack message to the team'
    await service.refreshIntegrations()
    assert.equal((await service.act(request)).status, 'error')
    state.connected = [category]
    await service.refreshIntegrations()
    const preview = await service.act(request)
    assert.equal(preview.status, 'pending')
    assert.equal(preview.card?.kind, card)
    assert.equal(state.dispatches, 0)
  })
}

it('preserves a confirmed connection error during approval without AI rewording', async () => {
  const { service, state } = fixture('gmail')
  state.connected = ['gmail']
  await service.refreshIntegrations()
  const preview = await service.act('Email Sam about lunch')
  assert.ok(preview.planId)
  const result = await service.confirm(preview.planId, true)
  assert.equal(result.message, 'Your Gmail account connection failed. Reconnect Gmail in Settings.')
  assert.equal(result.spokenResponse, result.message)
  assert.equal(result.status, 'error')
  assert.equal(state.choices, 1)
  assert.equal(state.dispatches, 1)
})

it('reports a lost connection between preview and approval without sending', async () => {
  const { service, state } = fixture('gmail')
  state.connected = ['gmail']
  await service.refreshIntegrations()
  const preview = await service.act('Email Sam about lunch')
  assert.ok(preview.planId)
  state.connected = []
  await service.refreshIntegrations()
  const result = await service.confirm(preview.planId, true)
  assert.equal(result.message, 'Your Gmail account connection failed. Reconnect Gmail in Settings.')
  assert.equal(result.spokenResponse, result.message)
  assert.equal(result.status, 'error')
  state.connected = ['gmail']
  await service.refreshIntegrations()
  const duplicate = await service.confirm(preview.planId, true)
  assert.equal(duplicate.message, result.message)
  assert.equal(state.dispatches, 0)
})

it('uses newly connected tools after an external account refresh', async () => {
  const { service, state, integrations } = fixture('gmail')
  await service.refreshIntegrations()
  state.connected = ['gmail']
  await integrations.switchAccount()
  const result = await service.act('Email Sam about lunch')
  assert.equal(result.status, 'pending')
  assert.equal(result.card?.kind, 'email_compose')
  assert.equal(state.dispatches, 0)
})

it('keeps a local writing request available when Gmail is only an alternative', async () => {
  const { service } = fixture('writing', 'gmail')
  await service.refreshIntegrations()
  const result = await service.act('Help me draft an email in this document')
  assert.equal(result.message, 'Regular chat reply')
})

it('expires a preview when a different Composio session takes its place', async () => {
  const { service, state, integrations } = fixture('gmail')
  state.connected = ['gmail']
  await service.refreshIntegrations()
  const preview = await service.act('Email Sam about lunch')
  assert.ok(preview.planId)
  await integrations.switchAccount()
  await assert.rejects(service.confirm(preview.planId, true), /Unknown or expired plan/)
  assert.equal(state.dispatches, 0)
})
