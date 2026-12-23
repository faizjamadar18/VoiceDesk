import { describe, expect, it } from 'vitest'
import type { HistoryRecord } from '../../shared/types'
import { buildRecentContext, isApprovalPromptText } from './context'

function record(
  id: string,
  createdAt: string,
  prompt: string,
  reply: string,
  tool: string | null = null
): HistoryRecord {
  return {
    id,
    createdAt,
    prompt,
    reply,
    tool,
    mode: 'agent',
    appName: 'VoiceDesk',
    appIcon: null
  }
}

const NOW = new Date('2026-12-23T12:00:00.000Z')

describe('isApprovalPromptText', () => {
  it('matches approval prompts ending in ? Approval needed., . Approval needed., or bare Approval needed.', () => {
    expect(
      isApprovalPromptText('Send "faizjamadar18@gmail.com" to Vaibhav? Approval needed.')
    ).toBe(true)
    expect(
      isApprovalPromptText('Ready to delete report.pdf. Approval needed.')
    ).toBe(true)
    expect(isApprovalPromptText('Approval needed.')).toBe(true)
    expect(isApprovalPromptText('Delete "report.pdf"? Approval needed!  ')).toBe(true)
  })

  it('does not match normal replies or mid-sentence mentions of approval needed', () => {
    expect(isApprovalPromptText('Who should I send it to?')).toBe(false)
    expect(isApprovalPromptText('Is approval needed for this expense report?')).toBe(false)
    expect(
      isApprovalPromptText('Usually there is no approval needed for small expenses.')
    ).toBe(false)
    expect(isApprovalPromptText('Sent to Vaibhav.')).toBe(false)
  })
})

describe('buildRecentContext', () => {
  it('excludes approval-needed replies while keeping normal replies', () => {
    const records: HistoryRecord[] = [
      record(
        '1',
        '2026-12-23T11:55:00.000Z',
        'Vaibhav',
        'Send "faizjamadar18@gmail.com" to Vaibhav? Approval needed.',
        null
      ),
      record(
        '2',
        '2026-12-23T11:56:00.000Z',
        'delete report',
        'Ready to delete report.pdf. Approval needed.',
        'delete_file'
      ),
      record(
        '3',
        '2026-12-23T11:57:00.000Z',
        'send a message',
        'Who should I send it to?',
        null
      ),
      record(
        '4',
        '2026-12-23T11:58:00.000Z',
        'expense policy',
        'Is approval needed for this expense report?',
        null
      ),
      record(
        '5',
        '2026-12-23T11:59:00.000Z',
        'confirm',
        'Approval needed.',
        'slack_send_message'
      )
    ]

    const turns = buildRecentContext(records, NOW)

    expect(turns).toEqual([
      { role: 'user', content: '[3 minutes ago] send a message' },
      { role: 'assistant', content: 'Who should I send it to?' },
      { role: 'user', content: '[2 minutes ago] expense policy' },
      { role: 'assistant', content: 'Is approval needed for this expense report?' }
    ])
  })

  it('applies the turn limit over eligible records after filtering approval prompts', () => {
    const records: HistoryRecord[] = [
      record('1', '2026-12-23T11:50:00.000Z', 'first valid', 'Reply 1.'),
      record('2', '2026-12-23T11:51:00.000Z', 'second valid', 'Reply 2.'),
      record(
        '3',
        '2026-12-23T11:52:00.000Z',
        'slack 1',
        'Send "a" to Bob? Approval needed.',
        'slack_send_message'
      ),
      record(
        '4',
        '2026-12-23T11:53:00.000Z',
        'slack 2',
        'Send "b" to Bob? Approval needed.',
        null
      )
    ]

    const turns = buildRecentContext(records, NOW, 2)

    expect(turns).toEqual([
      { role: 'user', content: '[10 minutes ago] first valid' },
      { role: 'assistant', content: 'Reply 1.' },
      { role: 'user', content: '[9 minutes ago] second valid' },
      { role: 'assistant', content: 'Reply 2.' }
    ])
  })
})
