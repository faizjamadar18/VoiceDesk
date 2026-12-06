import { describe, expect, it } from 'vitest'
import {
  INTEGRATION_ACTIONS,
  findIntegrationAction,
  getAllIntegrationToolNames,
  getIntegrationActions,
  getIntegrationToolMapping,
  integrationActionPermissionKey,
  normalizeIntegrationActionPermissions,
  resolveIntegrationActionAsksFirst,
  shouldToolRequireConfirmation
} from './integration-actions'

describe('integration-actions canonical contract', () => {
  it('maps all 5 wired integrations and all 22 backend tools without duplicates', () => {
    expect(Object.keys(INTEGRATION_ACTIONS).sort()).toEqual([
      'gmail',
      'googlecalendar',
      'googlesuper',
      'notion',
      'slack'
    ])

    const expectedTools: Array<{
      tool: string
      appId: keyof typeof INTEGRATION_ACTIONS
      actionId: string
      confirmable: boolean
      pinned: boolean
    }> = [
      // gmail (5 tools)
      { tool: 'gmail_send_email', appId: 'gmail', actionId: 'send', confirmable: true, pinned: false },
      { tool: 'gmail_create_draft', appId: 'gmail', actionId: 'draft', confirmable: true, pinned: false },
      { tool: 'gmail_list_emails', appId: 'gmail', actionId: 'read', confirmable: false, pinned: false },
      { tool: 'gmail_read_email', appId: 'gmail', actionId: 'read', confirmable: false, pinned: false },
      { tool: 'gmail_reply_email', appId: 'gmail', actionId: 'reply', confirmable: false, pinned: false },
      // googlecalendar (4 tools)
      { tool: 'calendar_create_event', appId: 'googlecalendar', actionId: 'create', confirmable: true, pinned: false },
      { tool: 'calendar_list_events', appId: 'googlecalendar', actionId: 'read', confirmable: false, pinned: false },
      { tool: 'calendar_move_event', appId: 'googlecalendar', actionId: 'update', confirmable: true, pinned: false },
      { tool: 'calendar_cancel_event', appId: 'googlecalendar', actionId: 'delete', confirmable: true, pinned: true },
      // slack (5 tools)
      { tool: 'slack_send_message', appId: 'slack', actionId: 'send', confirmable: true, pinned: false },
      { tool: 'slack_schedule_message', appId: 'slack', actionId: 'schedule', confirmable: true, pinned: false },
      { tool: 'slack_read_messages', appId: 'slack', actionId: 'read', confirmable: false, pinned: false },
      { tool: 'slack_open_dm', appId: 'slack', actionId: 'dm', confirmable: false, pinned: false },
      { tool: 'slack_reminder', appId: 'slack', actionId: 'reminder', confirmable: true, pinned: false },
      // googlesuper (4 tools)
      { tool: 'drive_find_files', appId: 'googlesuper', actionId: 'drive-find', confirmable: false, pinned: false },
      { tool: 'drive_create_file', appId: 'googlesuper', actionId: 'drive-create-file', confirmable: true, pinned: false },
      { tool: 'drive_share_file', appId: 'googlesuper', actionId: 'drive-share', confirmable: true, pinned: false },
      { tool: 'drive_delete_file', appId: 'googlesuper', actionId: 'drive-delete', confirmable: true, pinned: true },
      // notion (4 tools)
      { tool: 'notion_search', appId: 'notion', actionId: 'read', confirmable: false, pinned: false },
      { tool: 'notion_read_page', appId: 'notion', actionId: 'read', confirmable: false, pinned: false },
      { tool: 'notion_query_database', appId: 'notion', actionId: 'database-read', confirmable: false, pinned: false },
      { tool: 'notion_create_page', appId: 'notion', actionId: 'page-create', confirmable: true, pinned: false }
    ]

    const allTools = getAllIntegrationToolNames()
    expect(allTools).toHaveLength(22)
    expect(new Set(allTools).size).toBe(22)
    expect(allTools.sort()).toEqual(expectedTools.map((entry) => entry.tool).sort())

    for (const entry of expectedTools) {
      expect(getIntegrationToolMapping(entry.tool)).toEqual({
        appId: entry.appId,
        actionId: entry.actionId,
        confirmable: entry.confirmable,
        pinned: entry.pinned
      })
      expect(findIntegrationAction(entry.appId, entry.actionId)).toMatchObject({
        id: entry.actionId,
        confirmable: entry.confirmable,
        pinned: entry.pinned
      })
    }

    expect(getIntegrationToolMapping('unknown_tool')).toBeNull()
    expect(getIntegrationActions('spotify')).toEqual([])
    expect(findIntegrationAction('spotify', 'play')).toBeNull()
  })

  it('builds canonical permission keys and resolves confirmation policy safely', () => {
    expect(integrationActionPermissionKey('gmail', 'send')).toBe('gmail:send')
    expect(integrationActionPermissionKey('googlesuper', 'drive-delete')).toBe(
      'googlesuper:drive-delete'
    )

    // Defaults to asking permission when unset or true
    expect(shouldToolRequireConfirmation('gmail_send_email', true)).toBe(true)
    expect(shouldToolRequireConfirmation('gmail_send_email', true, {})).toBe(true)
    expect(shouldToolRequireConfirmation('gmail_send_email', true, { 'gmail:send': true })).toBe(
      true
    )
    expect(resolveIntegrationActionAsksFirst('gmail', 'send')).toBe(true)

    // Explicit false disables confirmation for non-pinned confirmable actions
    expect(shouldToolRequireConfirmation('gmail_send_email', true, { 'gmail:send': false })).toBe(
      false
    )
    expect(
      shouldToolRequireConfirmation('gmail_create_draft', true, { 'gmail:draft': false })
    ).toBe(false)
    expect(
      shouldToolRequireConfirmation('slack_reminder', true, { 'slack:reminder': false })
    ).toBe(false)
    expect(resolveIntegrationActionAsksFirst('gmail', 'send', { 'gmail:send': false })).toBe(
      false
    )

    // Pinned destructive deletes ALWAYS require confirmation even when overridden to false
    expect(
      shouldToolRequireConfirmation('calendar_cancel_event', true, {
        'googlecalendar:delete': false
      })
    ).toBe(true)
    expect(
      shouldToolRequireConfirmation('calendar_cancel_event', false, {
        'googlecalendar:delete': false
      })
    ).toBe(true)
    expect(
      shouldToolRequireConfirmation('drive_delete_file', true, {
        'googlesuper:drive-delete': false
      })
    ).toBe(true)
    expect(
      resolveIntegrationActionAsksFirst('googlecalendar', 'delete', {
        'googlecalendar:delete': false
      })
    ).toBe(true)
    expect(
      resolveIntegrationActionAsksFirst('googlesuper', 'drive-delete', {
        'googlesuper:drive-delete': false
      })
    ).toBe(true)

    // Non-confirmable tools stay false when default is false, and ignore bogus false overrides
    expect(shouldToolRequireConfirmation('gmail_list_emails', false, { 'gmail:read': true })).toBe(
      false
    )
    expect(shouldToolRequireConfirmation('gmail_reply_email', true, { 'gmail:reply': false })).toBe(
      true
    )
    expect(resolveIntegrationActionAsksFirst('gmail', 'read', { 'gmail:read': true })).toBe(false)

    // Non-Composio tools honor defaultRequiresConfirmation untouched
    expect(shouldToolRequireConfirmation('delete_file', true, { 'gmail:send': false })).toBe(true)
    expect(shouldToolRequireConfirmation('list_files', false, { 'gmail:send': false })).toBe(false)
  })

  it('normalizes and sanitizes invalid, non-confirmable, and pinned false overrides', () => {
    expect(normalizeIntegrationActionPermissions(undefined)).toEqual({})
    expect(normalizeIntegrationActionPermissions(null)).toEqual({})
    expect(normalizeIntegrationActionPermissions('bad')).toEqual({})
    expect(normalizeIntegrationActionPermissions(['gmail:send'])).toEqual({})

    expect(
      normalizeIntegrationActionPermissions({
        'gmail:send': false,
        'gmail:draft': true,
        'gmail:read': false,
        'gmail:reply': false,
        'googlecalendar:delete': false,
        'googlesuper:drive-delete': false,
        'slack:send': 'false',
        'unknown:send': false,
        'gmail:missing': false,
        badkey: false
      })
    ).toEqual({
      'gmail:send': false,
      'gmail:draft': true
    })
  })
})
