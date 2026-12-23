import { describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '../types'
import { createSlackTools } from './slack'
import type { CallTool } from './support'

function makeContext(): ToolContext {
  return {
    dryRun: false,
    clock: () => new Date('2026-12-23T10:00:00Z'),
    fileRoots: [],
    executor: {} as ToolContext['executor'],
    fileOps: {} as ToolContext['fileOps'],
    fileSearch: {} as ToolContext['fileSearch'],
    weather: {} as ToolContext['weather']
  }
}

function jsonReply(data: unknown) {
  return { text: JSON.stringify(data), isError: false }
}

function makeSlackHarness(handler?: (slug: string, args: Record<string, unknown>) => unknown) {
  const calls: Array<{ slug: string; args: Record<string, unknown> }> = []
  const callTool: CallTool = vi.fn(async (slug, args) => {
    calls.push({ slug, args })
    if (handler) {
      return jsonReply(handler(slug, args))
    }
    return jsonReply({ ok: true })
  })
  const tools = createSlackTools({
    callTool,
    now: () => new Date('2026-12-23T10:00:00Z'),
    timezone: () => 'UTC'
  })
  const send = tools.find((t) => t.spec.name === 'slack_send_message')!
  const schedule = tools.find((t) => t.spec.name === 'slack_schedule_message')!
  return { calls, callTool, send, schedule }
}

describe('Slack recipient selection and send routing', () => {
  it('sends directly to an edited DM channel id without searching channels', async () => {
    const { calls, send } = makeSlackHarness((slug) => {
      if (slug === 'SLACK_FIND_CHANNELS' || slug === 'SLACK_LIST_ALL_CHANNELS') {
        return { ok: true, channels: [{ id: 'C0ALLFAIZ', name: 'all-faiz-hq' }] }
      }
      if (slug === 'SLACK_SEND_MESSAGE') {
        return { ok: true, channel: 'D0FAIZ123', ts: '1700000000.000100' }
      }
      return { ok: true }
    })

    const preparedArgs = {
      recipient: '#all-faiz-hq',
      channel: 'C0ALLFAIZ',
      target_label: '#all-faiz-hq',
      target_handle: 'old-handle',
      target_email: 'old@example.com',
      thread_ts: '1700000000.000001',
      message: 'Initial draft'
    }

    const editedArgs = send.applyEdits!(preparedArgs, {
      message: 'Hey Faiz directly',
      channelId: 'D0FAIZ123',
      target: 'Faiz',
      targetType: 'dm'
    })

    expect(editedArgs['channel']).toBe('D0FAIZ123')
    expect(editedArgs['recipient']).toBeUndefined()
    expect(editedArgs['thread_ts']).toBeUndefined()
    expect(editedArgs['target_handle']).toBeUndefined()
    expect(editedArgs['target_email']).toBeUndefined()
    expect(editedArgs['target_label']).toBe('Faiz')
    expect(editedArgs['target_type']).toBe('dm')

    const outcome = await send.run(editedArgs, makeContext())
    expect(outcome.status).toBe('ok')
    expect(outcome.target).toBe('D0FAIZ123')

    const slugs = calls.map((c) => c.slug)
    expect(slugs).not.toContain('SLACK_FIND_CHANNELS')
    expect(slugs).not.toContain('SLACK_LIST_ALL_CHANNELS')

    const sendCall = calls.find((c) => c.slug === 'SLACK_SEND_MESSAGE')!
    expect(sendCall.args['channel']).toBe('D0FAIZ123')
    expect(sendCall.args['markdown_text']).toBe('Hey Faiz directly')
    expect(sendCall.args['thread_ts']).toBeUndefined()
  })

  it('schedules directly to an edited DM channel id without searching channels', async () => {
    const { calls, schedule } = makeSlackHarness((slug) => {
      if (slug === 'SLACK_FIND_CHANNELS' || slug === 'SLACK_LIST_ALL_CHANNELS') {
        return { ok: true, channels: [{ id: 'C0ALLFAIZ', name: 'all-faiz-hq' }] }
      }
      if (slug === 'SLACK_SCHEDULE_MESSAGE') {
        return { ok: true, channel: 'D0FAIZ123', scheduled_message_id: 'Q123' }
      }
      return { ok: true }
    })

    const preparedArgs = {
      recipient: '#all-faiz-hq',
      channel: 'C0ALLFAIZ',
      target_label: '#all-faiz-hq',
      thread_ts: '1700000000.000001',
      when: '2026-12-23T12:00:00Z',
      message: 'Initial scheduled draft'
    }

    const editedArgs = schedule.applyEdits!(preparedArgs, {
      message: 'Scheduled DM',
      channelId: 'D0FAIZ123',
      target: 'Faiz',
      targetType: 'dm'
    })

    const outcome = await schedule.run(editedArgs, makeContext())
    expect(outcome.status).toBe('ok')
    expect(outcome.target).toBe('D0FAIZ123')

    const slugs = calls.map((c) => c.slug)
    expect(slugs).not.toContain('SLACK_FIND_CHANNELS')
    expect(slugs).not.toContain('SLACK_LIST_ALL_CHANNELS')

    const schedCall = calls.find((c) => c.slug === 'SLACK_SCHEDULE_MESSAGE')!
    expect(schedCall.args['channel']).toBe('D0FAIZ123')
    expect(schedCall.args['markdown_text']).toBe('Scheduled DM')
    expect(schedCall.args['thread_ts']).toBeUndefined()
  })

  it('opens a DM via SLACK_OPEN_DM when edited channelId is a raw U... user id', async () => {
    const { calls, send } = makeSlackHarness((slug) => {
      if (slug === 'SLACK_FIND_CHANNELS' || slug === 'SLACK_LIST_ALL_CHANNELS') {
        return { ok: true, channels: [{ id: 'C0ALLFAIZ', name: 'all-faiz-hq' }] }
      }
      if (slug === 'SLACK_OPEN_DM') {
        return { ok: true, channel: { id: 'D0OPENED99' } }
      }
      if (slug === 'SLACK_SEND_MESSAGE') {
        return { ok: true, channel: 'D0OPENED99', ts: '1700000000.000200' }
      }
      return { ok: true }
    })

    const preparedArgs = {
      recipient: '#all-faiz-hq',
      channel: 'C0ALLFAIZ',
      target_label: '#all-faiz-hq',
      thread_ts: '1700000000.000001',
      message: 'Initial draft'
    }

    const editedArgs = send.applyEdits!(preparedArgs, {
      message: 'Hello new DM',
      channelId: 'U0FAIZ999',
      target: 'Faiz',
      targetType: 'dm'
    })

    const outcome = await send.run(editedArgs, makeContext())
    expect(outcome.status).toBe('ok')
    expect(outcome.target).toBe('D0OPENED99')

    const slugs = calls.map((c) => c.slug)
    expect(slugs).not.toContain('SLACK_FIND_CHANNELS')
    expect(slugs).not.toContain('SLACK_LIST_ALL_CHANNELS')
    expect(slugs).toContain('SLACK_OPEN_DM')

    const openCall = calls.find((c) => c.slug === 'SLACK_OPEN_DM')!
    expect(openCall.args['users']).toBe('U0FAIZ999')

    const sendCall = calls.find((c) => c.slug === 'SLACK_SEND_MESSAGE')!
    expect(sendCall.args['channel']).toBe('D0OPENED99')
    expect(sendCall.args['markdown_text']).toBe('Hello new DM')
    expect(sendCall.args['thread_ts']).toBeUndefined()
  })

  it('sends directly to an edited C... channel id and clears stale target metadata and thread_ts', async () => {
    const { calls, send } = makeSlackHarness((slug) => {
      if (slug === 'SLACK_SEND_MESSAGE') {
        return { ok: true, channel: 'C0ENG5678', ts: '1700000000.000300' }
      }
      return { ok: true }
    })

    const preparedArgs = {
      recipient: 'Faiz',
      channel: 'D0FAIZ123',
      target_label: 'Faiz',
      target_handle: 'faiz',
      target_email: 'faiz@example.com',
      thread_ts: '1700000000.000055',
      message: 'Original DM'
    }

    const editedArgs = send.applyEdits!(preparedArgs, {
      message: 'Posting to engineering',
      channelId: 'C0ENG5678',
      targetType: 'channel'
    })

    expect(editedArgs['channel']).toBe('C0ENG5678')
    expect(editedArgs['recipient']).toBeUndefined()
    expect(editedArgs['thread_ts']).toBeUndefined()
    expect(editedArgs['target_label']).toBeUndefined()
    expect(editedArgs['target_handle']).toBeUndefined()
    expect(editedArgs['target_email']).toBeUndefined()
    expect(editedArgs['target_type']).toBe('channel')

    const outcome = await send.run(editedArgs, makeContext())
    expect(outcome.status).toBe('ok')
    expect(outcome.target).toBe('C0ENG5678')
    expect(calls.map((c) => c.slug)).toEqual(['SLACK_SEND_MESSAGE'])
  })

  it('preserves DM intent when edits omit channelId and set targetType to dm', async () => {
    const { calls, send } = makeSlackHarness((slug) => {
      if (slug === 'SLACK_FIND_CHANNELS' || slug === 'SLACK_LIST_ALL_CHANNELS') {
        return { ok: true, channels: [{ id: 'C0ALLFAIZ', name: 'all-faiz-hq' }] }
      }
      if (slug === 'SLACK_FIND_USERS') {
        return {
          ok: true,
          members: [{ id: 'U0FAIZ999', name: 'faiz', real_name: 'Faiz' }]
        }
      }
      if (slug === 'SLACK_OPEN_DM') {
        return { ok: true, channel: { id: 'D0FAIZ123' } }
      }
      if (slug === 'SLACK_SEND_MESSAGE') {
        return { ok: true, channel: 'D0FAIZ123', ts: '1700000000.000400' }
      }
      return { ok: true }
    })

    const preparedArgs = {
      recipient: '#all-faiz-hq',
      channel: 'C0ALLFAIZ',
      target_label: '#all-faiz-hq',
      thread_ts: '1700000000.000001',
      message: 'Initial draft'
    }

    const editedArgs = send.applyEdits!(preparedArgs, {
      message: 'DM only please',
      target: 'Faiz',
      targetType: 'dm'
    })

    expect(editedArgs['target_type']).toBe('dm')
    expect(editedArgs['thread_ts']).toBeUndefined()

    const outcome = await send.run(editedArgs, makeContext())
    expect(outcome.status).toBe('ok')
    expect(outcome.target).toBe('D0FAIZ123')

    const slugs = calls.map((c) => c.slug)
    expect(slugs).not.toContain('SLACK_FIND_CHANNELS')
    expect(slugs).not.toContain('SLACK_LIST_ALL_CHANNELS')
    expect(slugs).toContain('SLACK_FIND_USERS')
    expect(slugs).toContain('SLACK_OPEN_DM')
  })

  it('preserves thread_ts when editing only the message for the same channelId', () => {
    const { send } = makeSlackHarness()

    const preparedArgs = {
      recipient: '#general',
      channel: 'C0GENERAL',
      target_label: '#general',
      thread_ts: '1700000000.000099',
      message: 'Old text'
    }

    const editedArgs = send.applyEdits!(preparedArgs, {
      message: 'Updated thread reply',
      channelId: 'C0GENERAL',
      target: 'general',
      targetType: 'channel'
    })

    expect(editedArgs['channel']).toBe('C0GENERAL')
    expect(editedArgs['thread_ts']).toBe('1700000000.000099')
    expect(editedArgs['message']).toBe('Updated thread reply')
  })
})
