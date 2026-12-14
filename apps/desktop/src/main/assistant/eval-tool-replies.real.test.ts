/** Live Groq only. Set EVAL_TOOL_REPLIES=1 and GROQ_API_KEY. EVAL_ONLY filters by comma-separated IDs. */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { EvalRecording } from '../eval-recording'
import { GroqClient } from './groq'
import { ToolRegistry } from './registry'
import { AssistantService } from './service'
import { createSlackTools } from './composio/slack'
import { CreateFileTool, OpenAppTool } from './tools'
import { TargetExists } from './files'

const cases = [
  { id: 'file', question: 'Create a file called groceries.txt on my desktop.', tool: 'create_file',
    result: 'Created "groceries.txt" in C:\\Users\\Alex\\Desktop.', target: 'C:\\Users\\Alex\\Desktop\\groceries.txt' },
  { id: 'slack', question: 'Send a Slack message to #design saying the mockups are ready.',
    tool: 'slack_send_message', result: 'Sent to #design.', target: '#design' },
  { id: 'url', question: 'Open https://example.org/help/contact in my browser.',
    tool: 'open_app', result: 'Opening https://example.org/help/contact.', target: 'https://example.org/help/contact' },
  { id: 'app', question: 'Open Notepad for me.', tool: 'open_app', result: 'Opening Notepad.', target: 'Notepad' },
  { id: 'failed', question: 'Create a file called agenda.txt on my desktop.', tool: 'create_file',
    result: 'A file named agenda.txt already exists.', target: null },
  { id: 'cancel', question: 'Message #sales on Slack saying the report is ready.', tool: 'slack_send_message',
    result: "Okay, I've cancelled that.", target: null }
]

it.skipIf(process.env.EVAL_TOOL_REPLIES !== '1')(
  'uses the existing Groq routing and tool calls to deliver grounded spoken and written replies',
  { timeout: 420_000 },
  async () => {
    const apiKey = process.env.GROQ_API_KEY?.trim()
    if (!apiKey) throw new Error('Set GROQ_API_KEY')
    const model = process.env.EVAL_MODEL || 'qwen/qwen3.8-27b'
    const only = process.env.EVAL_ONLY?.split(',').map(id => id.trim()).filter(Boolean)
    const selected = cases.filter(c => !only?.length || only.includes(c.id))
    expect(selected.length).toBeGreaterThan(0)
    for (const [index, c] of selected.entries()) {
      if (index) await new Promise(resolve => setTimeout(resolve, 18_000))
      const recording = new EvalRecording('tool-replies', c.id, { ...c, model }, apiKey)
      console.log(c.id, recording.file)
      const registry = new ToolRegistry()
      const runs: string[] = []
      // Exercise real tool preparation and rendering, replacing only the external effects.
      const slack = createSlackTools({ callTool: async (slug) => {
        recording.step('slack', { slug })
        const data = slug === 'SLACK_SEND_MESSAGE'
          ? { channel: 'C1234567', ts: '1700.1' }
          : { channels: [{ id: 'C1234567', name: 'design' }, { id: 'C7654321', name: 'sales' }] }
        return { isError: false, text: JSON.stringify({ ok: true, ...data }) }
      } })
      const send = slack.find(t => t.spec.name === 'slack_send_message')!
      for (const tool of [new CreateFileTool(), new OpenAppTool(), send]) {
        const { spec } = tool
        registry.register({
          ...tool,
          spec,
          async run(args, context) {
            runs.push(spec.name)
            recording.step('tool', { name: spec.name, args })
            expect.soft(args).not.toHaveProperty('_written')
            expect.soft(args).not.toHaveProperty('_spoken')
            if (spec.name === 'create_file') expect.soft(args.name).toBe(c.id === 'file' ? 'groceries.txt' : 'agenda.txt')
            if (spec.name === 'open_app') expect.soft(String(args.app).toLowerCase()).toBe(c.target?.toLowerCase())
            if (spec.name === 'slack_send_message') {
              expect.soft(args.recipient).toMatch(/^#?design$/i)
              expect.soft(args.message).toMatch(/^the mockups are ready\.?$/i)
            }
            const outcome = await tool.run(args, context)
            recording.step('outcome', outcome)
            return outcome
          }
        })
      }
      const unexpected = (): never => { throw new Error('Unexpected operation') }
      const service = new AssistantService({
        registry,
        executor: { openApp: () => {}, openUrl: unexpected },
        fileOps: {
          createFile() {
            if (c.id === 'failed') throw new TargetExists(c.result)
            return c.target ?? unexpected()
          },
          createFolder: unexpected, deleteFile: unexpected, resolveDeleteTarget: unexpected, removeCreated: unexpected
        },
        client: new GroqClient(apiKey, { model, fetch: recording.fetch })
      })
      const response = await recording.run(async () => {
        const first = await service.act(c.question)
        if (c.tool !== 'slack_send_message') return first
        recording.step('preview', first)
        expect.soft(first.status, c.id).toBe('pending')
        expect.soft(runs.length).toBe(0)
        if (!first.planId) return first
        return service.confirm(first.planId, c.id !== 'cancel')
      })
      const { calls } = JSON.parse(readFileSync(recording.file, 'utf8'))
      // Only the existing recovery path processes a failed execution after routing and planning.
      expect(calls.map((call: { status: number }) => call.status))
        .toEqual(c.id === 'failed' ? [200, 200, 200] : [200, 200])
      const worker = JSON.parse(calls[1].rawResponse).choices[0].message
      const args = JSON.parse(worker.tool_calls?.[0]?.function.arguments ?? '{}')
      expect.soft(worker.tool_calls?.[0]?.function.name, c.id).toBe(c.tool)
      expect.soft(runs, c.id).toEqual(c.id === 'cancel' ? [] : [c.tool])
      expect.soft(response.status, c.id).toBe(c.id === 'cancel' ? 'cancelled' : c.id === 'failed' ? 'error' : 'ok')
      if (c.id === 'failed') {
        expect.soft(response.message).toMatch(/agenda\.txt/i)
        // create_file only creates new files. It cannot overwrite the existing one.
        expect.soft([response.message, response.spokenResponse].join(' ')).not.toMatch(
          /\bover(?:write|writing)\b|\b(?:replace|delete) (?:it|the (?:existing )?file)\b/i
        )
        expect.soft(response.spokenResponse).toMatch(/already|exists|same name|taken|conflict/i)
        expect.soft(response.spokenResponse).not.toMatch(/\.txt|\\|⟦VOICE⟧|LIVE_RESPONSE/i)
        expect.soft(response.spokenResponse).not.toBe(args._spoken)
        continue
      }
      if (['app', 'cancel'].includes(c.id)) {
        expect.soft(response.message, c.id).toBe(c.result)
        expect.soft(response.spokenResponse || response.message, c.id).toBe(c.result)
        continue
      }
      expect.soft(args._written, c.id).toBeTruthy()
      expect.soft(args._spoken, c.id).toBeTruthy()
      const detail = c.target!
      expect.soft(response.message, c.id).toContain(args._written?.trim())
      expect.soft(response.message.split(detail), c.id).toHaveLength(2)
      expect.soft(response.message, c.id).not.toMatch(/\{result\}|_written|_spoken|⟦VOICE⟧|LIVE_RESPONSE/i)
      expect.soft(response.spokenResponse, c.id).toBe(args._spoken)
      expect.soft(response.spokenResponse, c.id).not.toMatch(/https?:|example\.org|\\|\.txt|\{result\}|_written|_spoken/i)
    }
  }
)
