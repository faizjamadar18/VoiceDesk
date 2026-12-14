import { strictEqual } from 'node:assert'
import { it } from 'vitest'
import { McpResponseError } from '../mcp/types'
import { ComposioClient } from './client'
import { ComposioIntegration } from './integration'
import type { ComposioKeyStore } from './key'
import { COMPOSIO_PROVIDERS } from './providers'

function fixture() {
  let discoveryStatus = 200
  let sessionStatus = 200
  let toolkitStatus = 200
  let items: unknown = [{ slug: 'gmail' }]
  const integration = new ComposioIntegration({
    keyStore: { read: () => ({ key: 'test', source: 'stored' }) } as ComposioKeyStore,
    userId: 'synthetic',
    sleep: async () => {},
    clientFactory: (apiKey) => new ComposioClient({
      apiKey,
      fetch: async (url) => url.includes('/toolkits?')
        ? Response.json({ items }, { status: toolkitStatus })
        : Response.json(
            { session_id: 'test', mcp: { url: 'https://example.invalid/mcp' } },
            { status: sessionStatus }
          )
    }),
    mcpClientFactory: () => ({
      name: 'synthetic',
      listTools: () => {
        if (discoveryStatus !== 200) throw new McpResponseError('Failed', discoveryStatus)
        return COMPOSIO_PROVIDERS.flatMap(({ tools }) =>
          tools.map((name) => ({ name, description: '', inputSchema: {}, readOnly: false }))
        )
      },
      callTool: () => { throw new Error('Unexpected action') },
      close: () => {}
    })
  })
  return {
    integration,
    discovery(status: number) { discoveryStatus = status },
    session(status: number) { sessionStatus = status },
    toolkits(status: number, next: unknown = items) {
      toolkitStatus = status
      items = next
    }
  }
}

it('reports a rejected project key across providers and clears it on recovery', async () => {
  const { integration, session } = fixture()
  session(401)
  await integration.initialize()
  for (const { id } of COMPOSIO_PROVIDERS) {
    strictEqual(integration.connectionFailure(id), 'configuration')
  }
  session(200)
  await integration.refresh()
  strictEqual(integration.connectionFailure('gmail'), null)
  strictEqual(integration.connectionFailure('slack'), 'not_connected')
})

it('distinguishes refresh failures from disconnection until discovery succeeds', async () => {
  const { integration, toolkits } = fixture()
  await integration.initialize()
  toolkits(403)
  await integration.refresh()
  strictEqual(integration.connectionFailure('gmail'), 'configuration')
  strictEqual(integration.tools.length, 0)
  toolkits(503)
  await integration.refresh()
  strictEqual(integration.connectionFailure('gmail'), 'transient')
  toolkits(200, [{ slug: 'slack' }])
  await integration.refresh()
  strictEqual(integration.connectionFailure('gmail'), 'not_connected')
  strictEqual(integration.connectionFailure('slack'), null)
})

it('does not recommend reconnecting when the toolkit response is malformed', async () => {
  const { integration, toolkits } = fixture()
  toolkits(200, null)
  await integration.initialize()
  strictEqual(integration.connectionFailure('gmail'), 'transient')
  toolkits(200, [])
  await integration.refresh()
  strictEqual(integration.connectionFailure('gmail'), 'not_connected')
})

it('surfaces a rejected key during OAuth polling and clears stale tools', async () => {
  const { integration, toolkits } = fixture()
  await integration.initialize()
  toolkits(401)
  strictEqual(await integration.waitForConnection('slack'), false)
  strictEqual(integration.connectionFailure('slack'), 'configuration')
  strictEqual(integration.tools.length, 0)
})

it('distinguishes MCP authorization from a temporary discovery outage', async () => {
  const { integration, discovery } = fixture()
  discovery(401)
  await integration.initialize()
  strictEqual(integration.connectionFailure('gmail'), 'configuration')
  discovery(503)
  await integration.refresh()
  strictEqual(integration.connectionFailure('gmail'), 'transient')
  strictEqual(integration.connectionFailure('slack'), 'not_connected')
  discovery(200)
  await integration.refresh()
  strictEqual(integration.connectionFailure('gmail'), null)
})

it('reports a revoked key discovered while linking another provider', async () => {
  const { integration, session } = fixture()
  await integration.initialize()
  session(401)
  strictEqual((await integration.connect('slack')).ok, false)
  strictEqual(integration.connectionFailure('gmail'), 'configuration')
  strictEqual(integration.tools.length, 0)
})

it('reports a revoked key discovered while disconnecting a provider', async () => {
  const { integration, session } = fixture()
  await integration.initialize()
  session(401)
  strictEqual((await integration.disconnect('gmail')).ok, false)
  strictEqual(integration.connectionFailure('slack'), 'configuration')
  strictEqual(integration.tools.length, 0)
})
