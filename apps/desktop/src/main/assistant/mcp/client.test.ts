import { expect, it } from 'vitest'
import { createInvoker } from '../composio/support'
import { HttpMcpClient } from './client'
import { McpToolAdapter } from './registry'
import type { ToolContext } from '../types'
import type { McpServerConfig } from './types'

const config: McpServerConfig = {
  name: 'mail',
  transport: 'http',
  url: 'https://mail.test/mcp',
  enabled: true,
  args: [],
  env: {},
  headers: {},
  autoApprove: false,
  readOnly: false,
  writeTools: new Set(),
  tools: null
}

it('detects tool failures inside successful MCP responses before flattening them', async () => {
  const results = [
    { structuredContent: { success: false } },
    { content: [{ type: 'text', text: '{"successful":false}' }] },
    { content: [{ type: 'text', text: 'Sent' }] }
  ]
  const client = new HttpMcpClient(config, {
    fetch: async (_, init) => {
      const { id, method } = JSON.parse(String(init.body))
      const result = method === 'tools/call' ? results.shift() : {}
      return Response.json({ jsonrpc: '2.0', id, result })
    }
  })

  expect((await client.callTool('send', {})).isError).toBe(true)
  expect((await client.callTool('send', {})).isError).toBe(true)
  expect(await client.callTool('send', {})).toEqual({ text: 'Sent', isError: false })
})

it('reports an unknown outcome when the response to a dispatched write is lost', async () => {
  const client = new HttpMcpClient(config, {
    fetch: async (_, init) => {
      const { id, method } = JSON.parse(String(init.body))
      if (method === 'tools/call') throw new Error('response lost')
      return Response.json({ jsonrpc: '2.0', id, result: {} })
    }
  })
  const adapter = new McpToolAdapter(
    config,
    { name: 'send', description: 'Send', inputSchema: {}, readOnly: false },
    client
  )
  const invoke = createInvoker(client.callTool.bind(client))
  const expected = {
    status: 'error',
    message: "I couldn't verify whether that action completed. Check the app before trying again.",
    data: { outcome: 'unknown' }
  }
  expect(await adapter.run({}, { dryRun: false } as ToolContext)).toMatchObject(expected)
  expect(await invoke('send', {}, 'Mail')).toMatchObject({ ok: false, outcome: expected })
})

it('keeps tool names and transport details out of permission errors', async () => {
  const client = new HttpMcpClient(config, {
    fetch: async (_, init) => {
      const { id, method } = JSON.parse(String(init.body))
      if (method === 'tools/call') return new Response('internal diagnostics: HTTP 401', { status: 403 })
      return Response.json({ jsonrpc: '2.0', id, result: {} })
    }
  })
  const adapter = new McpToolAdapter(
    config,
    { name: 'send', description: 'Send', inputSchema: {}, readOnly: false },
    client
  )
  const invoke = createInvoker(client.callTool.bind(client))
  const message = "You don't have permission to perform this action."
  const expected = { message, data: { outcome: 'permission_denied' } }
  expect(await adapter.run({}, { dryRun: false } as ToolContext)).toMatchObject(expected)
  expect(await invoke('send', {}, 'Mail')).toMatchObject({ ok: false, outcome: expected })
})
