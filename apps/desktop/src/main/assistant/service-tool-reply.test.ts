import { expect, it, vi } from 'vitest'
import { ToolRegistry } from './registry'
import { AssistantService } from './service'
import { createGmailTools } from './composio/gmail'
import { CreateFileTool } from './tools'
import type { ToolOutcome } from './types'

const message = 'Created "budget.csv" in C:\\Work.'
const reply = { message: 'Your spreadsheet is ready.', spokenResponse: 'I created your spreadsheet.' }

function fixture(confirm = false, outcome: ToolOutcome = { status: 'ok', action: 'save', message }) {
  const registry = new ToolRegistry()
  const run = vi.fn(() => outcome)
  registry.register({
    spec: {
      name: 'save', description: 'Save file', risk: 'write', requiresConfirmation: confirm,
      parameters: { type: 'object', properties: { filename: { type: 'string' } } }
    },
    applyEdits: (args, edits) => ({ ...args, ...edits }),
    run
  })
  const call = { name: 'save', arguments: { filename: 'budget.csv' }, reply }
  const plan = vi.fn(async () => ({ kind: 'tool' as const, call }))
  const service = new AssistantService({ registry, planner: { plan } })
  return { service, run, plan }
}

it('speaks the planned acknowledgement and shows actual execution details without replanning', async () => {
  const { service, run, plan } = fixture()
  const result = await service.act('Create a budget spreadsheet')
  expect(result).toMatchObject({
    message: 'Your spreadsheet is ready.\n' + message, spokenResponse: reply.spokenResponse
  })
  expect(plan).toHaveBeenCalledTimes(1)
  expect(run).toHaveBeenCalledWith({ filename: 'budget.csv' }, expect.anything())
})

it('keeps a successful card, undo and target while using generated speech', async () => {
  const card = { title: 'budget.csv' }
  const { service } = fixture(false, { status: 'ok', action: 'save', message, card, target: 'budget.csv', canUndo: true })
  expect(await service.act('Save budget.csv')).toMatchObject({
    card, target: 'budget.csv', canUndo: true, spokenResponse: reply.spokenResponse
  })
})

it('waits for approval and caches the rendered result without repeating the action', async () => {
  const { service, run } = fixture(true)
  const pending = await service.act('Create a budget spreadsheet')
  expect(pending.message).not.toContain('ready')
  expect(run).not.toHaveBeenCalled()
  const result = await service.confirm(pending.planId!, true)
  expect(result).toMatchObject({ spokenResponse: reply.spokenResponse, message: 'Your spreadsheet is ready.\n' + message })
  expect(await service.confirm(pending.planId!, true)).toEqual(result)
  expect(run).toHaveBeenCalledTimes(1)
})

it('acknowledges an explicit cancellation with the exact VoiceOS wording', async () => {
  const { service, run } = fixture(true)
  const pending = await service.act('Create budget.csv')
  const cancel = "Okay, I've cancelled that."
  expect(await service.confirm(pending.planId!, false)).toMatchObject({
    status: 'cancelled', message: cancel, spokenResponse: cancel
  })
  expect(run).not.toHaveBeenCalled()
})

it('discards proposed wording after confirmation edits', async () => {
  const { service } = fixture(true, { status: 'ok', action: 'save', message: 'Saved notes.' })
  const pending = await service.act('Save budget.csv')
  expect(await service.confirm(pending.planId!, true, { filename: 'notes.txt' })).toMatchObject({
    message: 'Saved notes.', spokenResponse: 'Saved notes.'
  })
})

it.each([
  { status: 'error', message: "You don't have permission to perform this action." },
  { status: 'ok', message: 'Some recipients were omitted.', data: { partial: true } },
  { status: 'ok', message: 'Staged', spokenResponse: null }
])('preserves the tool outcome on $message', async (outcome) => {
  const { service } = fixture(true, { action: 'save', ...outcome })
  const pending = await service.act('Save budget.csv')
  expect(await service.confirm(pending.planId!, true)).toMatchObject({
    status: outcome.status, message: outcome.message,
    spokenResponse: outcome.spokenResponse === null ? null : outcome.message
  })
})

it('does not announce success on dry runs', async () => {
  vi.stubEnv('KESTREL_ACTION_DRY_RUN', '1')
  try {
    expect(await fixture().service.act('Save budget.csv')).toMatchObject({ message, dryRun: true })
  } finally {
    vi.unstubAllEnvs()
  }
})

it('keeps real read facts in speech even if the planner guessed a value', async () => {
  const registry = new ToolRegistry()
  registry.register({
    spec: {
      name: 'lookup', description: 'Look up launch date', risk: 'read', requiresConfirmation: false,
      parameters: { type: 'object', properties: {} }
    },
    run: () => ({ status: 'ok', action: 'lookup', message: 'Scheduled 12/12', spokenResponse: 'December twelfth.' })
  })
  const call = { name: 'lookup', arguments: {}, reply: { message: 'Launch:', spokenResponse: 'January first.' } }
  const service = new AssistantService({ registry, planner: { plan: async () => ({ kind: 'tool', call }) } })
  expect(await service.act('Look up launch date')).toMatchObject({
    message: 'Launch:\nScheduled 12/12', spokenResponse: 'December twelfth.'
  })
})


it('uses the actual destination under the heading without repeating a canned receipt', async () => {
  const resultDetails = 'C:\\Work\\budget.csv'
  const { service } = fixture(true, { status: 'ok', action: 'save', message, resultDetails })
  const pending = await service.act('Save budget.csv')
  expect(await service.confirm(pending.planId!, true)).toMatchObject({
    message: 'Your spreadsheet is ready.\n' + resultDetails, spokenResponse: reply.spokenResponse
  })
})

it('shows the path actually returned by file creation without a second completion sentence', async () => {
  const registry = new ToolRegistry()
  registry.register(new CreateFileTool())
  const target = 'C:\\Work\\budget.csv'
  const call = { name: 'create_file', arguments: { name: 'budget.csv' }, reply }
  const service = new AssistantService({
    registry,
    planner: { plan: async () => ({ kind: 'tool', call }) },
    fileOps: {
      createFile: () => target,
      createFolder: vi.fn(), deleteFile: vi.fn(), resolveDeleteTarget: vi.fn(), removeCreated: vi.fn()
    }
  })
  expect(await service.act('Create budget.csv')).toMatchObject({
    message: reply.message + '\n' + target, spokenResponse: reply.spokenResponse, target
  })
})

it('keeps a dropped CC warning instead of announcing complete success', async () => {
  const registry = new ToolRegistry()
  const tools = createGmailTools({
    callTool: async () => ({ text: JSON.stringify({ successful: true, data: {} }), isError: false })
  })
  registry.register(tools.find(tool => tool.spec.name === 'gmail_send_email')!)
  const call = {
    name: 'gmail_send_email',
    arguments: { recipient: 'alex@example.com', cc: 'Sam', subject: 'Budget', body: 'Thanks' },
    reply: { message: 'Email sent.', spokenResponse: 'I sent the email.' }
  }
  const service = new AssistantService({ registry, planner: { plan: async () => ({ kind: 'tool', call }) } })
  const pending = await service.act('Send Alex the budget and copy Sam')
  const result = await service.confirm(pending.planId!, true)
  expect(result.message).toContain("didn't add Sam")
  expect(result.spokenResponse).toContain("didn't add Sam")
})

it.each([
  ['Message sent to #design.', 'Message sent to #design.'],
  ['Message sent to #design-team.', 'Message sent to #design-team.\n#design']
])('only suppresses an exact repeated result token in %s', async (written, expected) => {
  const { service, plan } = fixture(false, { status: 'ok', action: 'save', message, resultDetails: '#design' })
  plan.mockResolvedValueOnce({
    kind: 'tool', call: { name: 'save', arguments: { filename: 'budget.csv' }, reply: { ...reply, message: written } }
  })
  expect((await service.act('Send this to #design')).message).toBe(expected)
})
