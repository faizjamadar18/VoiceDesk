import { strictEqual } from 'node:assert'
import { it } from 'vitest'
import { confirmationError, toFriendlyError } from './friendly-error'
import { HttpMcpClient } from './mcp/client'
import type { McpServerConfig } from './mcp/types'

const diagnostics = 'MAIL_LOOKUP failed at provider.ts:152 (trace_id=private-example)'
const permission = 'Action request failed (403): ' + diagnostics

for (const [raw, expected] of [
  ['Action request failed (401): ' + diagnostics, 'Your session has expired. Please sign in again.'],
  [permission, "You don't have permission to perform this action."],
  ['HTTP 404: ' + diagnostics, 'The requested resource was not found.'],
  ['DEADLINE_EXCEEDED: ' + diagnostics, 'The request timed out. Please try again.'],
  ['ECONNRESET: ' + diagnostics, 'Unable to connect to the server. Please check your connection.'],
  [diagnostics, 'The request was interrupted. Please try again.']
]) {
  it('keeps diagnostics out of the reply: ' + expected, () => {
    strictEqual(toFriendlyError(raw), expected)
  })
}

// The same transport error has different implications after an approval or cancellation.
for (const [approved, raw, expected] of [
  [false, permission, 'That action was cancelled.'],
  [true, permission, "I couldn't verify whether that action completed. Check the app before trying again."],
  [true, 'Action request failed (404): Unknown tool for plan.',
    'That action did not run because its confirmation could not be delivered. Please try again.'],
  [true, 'Action request failed (404): Provider resource missing.',
    "I couldn't verify whether that action completed. Check the app before trying again."]
] as const) {
  it('handles ' + (approved ? 'approval' : 'cancellation') + ' with ' + raw, () => {
    strictEqual(confirmationError(approved, raw), expected)
  })
}

const config: McpServerConfig = {
  name: 'mail', transport: 'http', url: 'https://mail.test/mcp', enabled: true,
  args: [], env: {}, headers: {}, autoApprove: false, readOnly: false, writeTools: new Set(), tools: null
}

for (const [label, payload, isError] of [
  ['nested refusal', { ok: false }, true],
  ['explicit error', { error: 'Not delivered' }, true],
  ['null response', null, true],
  ['confirmed success', { success: true, error: '  ' }, false]
] as const) {
  it('classifies a nested tool result even after a success-looking text block: ' + label, async () => {
    const client = new HttpMcpClient(config, {
      fetch: async (_, init) => {
        const { id, method } = JSON.parse(String(init.body))
        const result = method === 'tools/call'
          ? { content: [
              { type: 'text', text: 'Sent' },
              { type: 'text', text: JSON.stringify(payload === null ? null : { structuredContent: payload }) }
            ] }
          : {}
        return Response.json({ jsonrpc: '2.0', id, result })
      }
    })
    try {
      strictEqual((await client.callTool('send', {})).isError, isError)
    } finally {
      await client.close()
    }
  })
}
