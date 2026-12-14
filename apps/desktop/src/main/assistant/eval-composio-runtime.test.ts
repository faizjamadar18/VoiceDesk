import { expect, it } from 'vitest'
import { COMPOSIO_PROVIDERS } from './composio/providers'
import { createCalendarTools } from './composio/calendar'
import { createNotionTools } from './composio/notion'
import { createGmailTools } from './composio/gmail'
import { createSlackTools } from './composio/slack'
import { HttpMcpClient } from './mcp/client'
import { McpConnectionError, McpResponseError, McpUnknownOutcomeError } from './mcp/types'
import type { ToolContext } from './types'
import { createInvoker } from './composio/support'

for (const { label, tools } of COMPOSIO_PROVIDERS) {
  it(`reports a disconnected ${label} account without exposing provider details`, async () => {
    const invoke = createInvoker(async () => ({
      isError: true,
      text: JSON.stringify({ errorKind: 'not_connected', error: 'internal diagnostics' })
    }), undefined, label)
    const result = await invoke(tools[0], {}, 'lookup')
    expect(result).toMatchObject({
      ok: false,
      outcome: {
        status: 'error',
        message: `Your ${label} account connection failed. Reconnect ${label} in Settings.`,
        data: { connectionFailure: 'not_connected' }
      }
    })
  })
}

it('stops Slack recipient lookup on a rejected token instead of trying the channel list', async () => {
  let calls = 0
  const tools = createSlackTools({
    callTool: async () => {
      calls++
      return {
        text: JSON.stringify({ successful: true, data: { ok: false, error: 'invalid_auth' } }),
        isError: false
      }
    }
  })
  const send = tools.find((tool) => tool.spec.name === 'slack_send_message')!
  const preview = await send.prepare!(
    { recipient: '#general', message: 'Hi' },
    { dryRun: false } as ToolContext
  )
  expect(preview.outcome?.message).toBe('Your Slack account connection failed. Reconnect Slack in Settings.')
  expect(calls).toBe(1)
})

for (const [error, expected] of [
  [new McpResponseError('internal', 401), 'Your integrations are unavailable. Please check your connector configuration.'],
  [new McpResponseError('internal', 403), "You don't have permission to perform this action."],
  [new McpConnectionError('internal'), "I couldn't reach Gmail. Please try again later."],
  [new McpUnknownOutcomeError('lost reply'), "I couldn't verify whether that action completed. Check the app before trying again."]
] as const) {
  it(`preserves the correct reply for ${expected}`, async () => {
    const invoke = createInvoker(async () => { throw error }, undefined, 'Gmail')
    expect(await invoke('GMAIL_SEND_EMAIL', {}, 'send')).toMatchObject({
      ok: false, outcome: { message: expected }
    })
  })
}

for (const threadId of [undefined, 'thread']) {
  it(`stops Gmail reply preparation if ${threadId ? 'thread' : 'message'} lookup loses authorization`, async () => {
    const tools = createGmailTools({
      callTool: async (slug) => slug === 'GMAIL_FETCH_EMAILS'
        ? { isError: false, text: JSON.stringify({ messages: [{ id: 'mail', threadId }] }) }
        : { isError: true, text: '', structuredContent: { success: false, errorKind: 'auth' } }
    })
    const reply = tools.find((tool) => tool.spec.name === 'gmail_reply_email')!
    const preview = await reply.prepare!({ message: 'Hi' }, { dryRun: false } as ToolContext)
    expect(preview.outcome?.message).toBe('Your Gmail account connection failed. Reconnect Gmail in Settings.')
  })
}

it('preserves a structured account failure through MCP even if its text suggests success', async () => {
  const client = new HttpMcpClient({
    name: 'Composio', transport: 'http', url: 'https://example.test/mcp', enabled: true,
    args: [], env: {}, headers: {}, autoApprove: false, readOnly: false, writeTools: new Set(), tools: null
  }, {
    fetch: async (_, init) => {
      const { id, method } = JSON.parse(String(init.body))
      const result = method === 'tools/call' ? {
        isError: true,
        structuredContent: { errorKind: 'not_connected' },
        content: [{ type: 'text', text: 'Sent' }]
      } : {}
      return Response.json({ jsonrpc: '2.0', id, result })
    }
  })
  const invoke = createInvoker(client.callTool.bind(client), undefined, 'Gmail')
  expect(await invoke('GMAIL_SEND_EMAIL', {}, 'send')).toMatchObject({
    ok: false, outcome: { message: 'Your Gmail account connection failed. Reconnect Gmail in Settings.' }
  })
})

it('does not offer to cancel a meeting when the calendar connection failed', async () => {
  const tools = createCalendarTools({
    now: () => new Date('2026-01-01T00:00:00Z'),
    callTool: async () => ({ isError: true, text: 'not_connected' })
  })
  const cancel = tools.find((tool) => tool.spec.name === 'calendar_cancel_event')!
  const preview = await cancel.prepare!({ query: 'Lunch' }, { dryRun: false } as ToolContext)
  expect(preview.outcome?.message).toBe('Your Google Calendar account connection failed. Reconnect Google Calendar in Settings.')
})

it('does not report a successful search when the requested Notion summary lost access', async () => {
  const tools = createNotionTools({
    callTool: async (slug) => slug === 'NOTION_SEARCH_NOTION_PAGE'
      ? { isError: false, text: JSON.stringify({ results: [{ id: '1', object: 'page' }] }) }
      : { isError: true, text: 'not_connected' }
  })
  const search = tools.find((tool) => tool.spec.name === 'notion_search')!
  const result = await search.run({ query: 'read notes' }, { dryRun: false } as ToolContext)
  expect(result.message).toBe('Your Notion account connection failed. Reconnect Notion in Settings.')
})

it('recognizes a rejected account inside the provider error envelope', async () => {
  const invoke = createInvoker(async () => ({
    isError: true,
    text: JSON.stringify({ successful: false, data: { error: 'token_revoked' } })
  }), undefined, 'Google Drive')
  expect(await invoke('GOOGLESUPER_FIND_FILE', {}, 'find')).toMatchObject({
    ok: false, outcome: { message: 'Your Google Drive account connection failed. Reconnect Google Drive in Settings.' }
  })
})
