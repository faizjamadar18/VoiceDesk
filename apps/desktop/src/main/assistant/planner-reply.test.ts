import { expect, it, vi } from 'vitest'
import { GroqPlanner } from './planner'
import { ToolRegistry } from './registry'
import { CreateFolderTool } from './tools'
import type { ToolSpec } from './types'

it('gets reply wording with the action without passing it to the tool', async () => {
  const registry = new ToolRegistry()
  const tool = new CreateFolderTool()
  registry.register(tool)
  const choose = vi.fn(async (_text: string, _specs: ToolSpec[]) => ({
    calls: [{
      name: 'create_folder',
      arguments: { name: 'Taxes', _written: 'The folder is ready.', _spoken: 'Your folder is ready.' }
    }],
    content: null
  }))
  const plan = await new GroqPlanner(registry, { choose }).plan('Make a folder called Taxes')
  expect(plan).toEqual({
    kind: 'tool',
    call: {
      name: 'create_folder',
      arguments: { name: 'Taxes' },
      reply: { message: 'The folder is ready.', spokenResponse: 'Your folder is ready.' }
    }
  })
  expect(choose).toHaveBeenCalledOnce()
  expect(choose.mock.calls[0]![1].find(spec => spec.name === 'create_folder')?.parameters)
    .toMatchObject({
      additionalProperties: false,
      properties: { _written: { type: 'string' }, _spoken: { type: 'string' } }
    })
  expect(tool.spec.parameters.properties).not.toHaveProperty('_spoken')
})

it('preserves the schema policy and any owned reply fields of connected tools', async () => {
  const registry = new ToolRegistry()
  const register = (name: string, properties: Record<string, unknown>) => registry.register({
    spec: {
      name, category: 'mcp:external', description: name,
      parameters: { type: 'object', properties }, risk: 'read', requiresConfirmation: false
    },
    run() { throw new Error('Planning must not execute the tool') }
  })
  register('external_search', { query: { type: 'string' } })
  register('external_translate', { _spoken: { type: 'string' } })
  const call = { name: 'external_translate', arguments: { _spoken: 'hello' } }
  const choose = vi.fn(async (_text: string, _specs: ToolSpec[]) => ({
    calls: [call], content: null
  }))
  const plan = await new GroqPlanner(registry, { choose }).plan('Translate hello')
  expect(plan).toEqual({ kind: 'tool', call })
  const offered = choose.mock.calls[0]![1].find(spec => spec.name === 'external_search')
  expect(offered?.parameters).not.toHaveProperty('additionalProperties')
})
