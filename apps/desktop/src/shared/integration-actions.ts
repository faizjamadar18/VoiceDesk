import type { IntegrationId } from './types'

export interface IntegrationActionDefinition {
  readonly id: string
  readonly tools: readonly string[]
  readonly confirmable: boolean
  readonly pinned: boolean
}

export interface IntegrationToolMapping {
  readonly appId: IntegrationId
  readonly actionId: string
  readonly confirmable: boolean
  readonly pinned: boolean
}

/**
 * Canonical action-to-tool mapping for the 5 wired Composio integrations.
 * Covers all 22 backend voice tools and declares confirmation & pinning policy.
 */
export const INTEGRATION_ACTIONS: Record<IntegrationId, readonly IntegrationActionDefinition[]> = {
  gmail: [
    {
      id: 'send',
      tools: ['gmail_send_email'],
      confirmable: true,
      pinned: false
    },
    {
      id: 'draft',
      tools: ['gmail_create_draft'],
      confirmable: true,
      pinned: false
    },
    {
      id: 'read',
      tools: ['gmail_list_emails', 'gmail_read_email'],
      confirmable: false,
      pinned: false
    },
    {
      id: 'reply',
      tools: ['gmail_reply_email'],
      confirmable: false,
      pinned: false
    }
  ],
  googlecalendar: [
    {
      id: 'create',
      tools: ['calendar_create_event'],
      confirmable: true,
      pinned: false
    },
    {
      id: 'read',
      tools: ['calendar_list_events'],
      confirmable: false,
      pinned: false
    },
    {
      id: 'update',
      tools: ['calendar_move_event'],
      confirmable: true,
      pinned: false
    },
    {
      id: 'delete',
      tools: ['calendar_cancel_event'],
      confirmable: true,
      pinned: true
    }
  ],
  slack: [
    {
      id: 'send',
      tools: ['slack_send_message'],
      confirmable: true,
      pinned: false
    },
    {
      id: 'schedule',
      tools: ['slack_schedule_message'],
      confirmable: true,
      pinned: false
    },
    {
      id: 'read',
      tools: ['slack_read_messages'],
      confirmable: false,
      pinned: false
    },
    {
      id: 'dm',
      tools: ['slack_open_dm'],
      confirmable: false,
      pinned: false
    },
    {
      id: 'reminder',
      tools: ['slack_reminder'],
      confirmable: true,
      pinned: false
    }
  ],
  googlesuper: [
    {
      id: 'drive-find',
      tools: ['drive_find_files'],
      confirmable: false,
      pinned: false
    },
    {
      id: 'drive-create-file',
      tools: ['drive_create_file'],
      confirmable: true,
      pinned: false
    },
    {
      id: 'drive-share',
      tools: ['drive_share_file'],
      confirmable: true,
      pinned: false
    },
    {
      id: 'drive-delete',
      tools: ['drive_delete_file'],
      confirmable: true,
      pinned: true
    }
  ],
  notion: [
    {
      id: 'read',
      tools: ['notion_search', 'notion_read_page'],
      confirmable: false,
      pinned: false
    },
    {
      id: 'database-read',
      tools: ['notion_query_database'],
      confirmable: false,
      pinned: false
    },
    {
      id: 'page-create',
      tools: ['notion_create_page'],
      confirmable: true,
      pinned: false
    }
  ]
}

const TOOL_MAPPINGS = new Map<string, IntegrationToolMapping>()
for (const [appId, actions] of Object.entries(INTEGRATION_ACTIONS) as Array<
  [IntegrationId, readonly IntegrationActionDefinition[]]
>) {
  for (const action of actions) {
    for (const toolName of action.tools) {
      TOOL_MAPPINGS.set(toolName, {
        appId,
        actionId: action.id,
        confirmable: action.confirmable,
        pinned: action.pinned
      })
    }
  }
}

/** Build the persisted override key for an integration action. */
export function integrationActionPermissionKey(appId: string, actionId: string): string {
  return `${appId}:${actionId}`
}

/** Return the canonical action definitions for a wired integration, or empty for others. */
export function getIntegrationActions(appId: string): readonly IntegrationActionDefinition[] {
  if (!Object.prototype.hasOwnProperty.call(INTEGRATION_ACTIONS, appId)) {
    return []
  }
  return INTEGRATION_ACTIONS[appId as IntegrationId]
}

/** Look up one canonical action definition by `(appId, actionId)`. */
export function findIntegrationAction(
  appId: string,
  actionId: string
): IntegrationActionDefinition | null {
  const actions = getIntegrationActions(appId)
  return actions.find((entry) => entry.id === actionId) ?? null
}

/** Reverse-lookup a backend tool name to its integration action policy, if wired. */
export function getIntegrationToolMapping(toolName: string): IntegrationToolMapping | null {
  return TOOL_MAPPINGS.get(toolName) ?? null
}

/** List every backend tool name mapped in the canonical integration contract. */
export function getAllIntegrationToolNames(): string[] {
  return Array.from(TOOL_MAPPINGS.keys())
}

/**
 * Normalize and sanitize persisted action permission overrides, dropping unknown
 * keys, non-boolean values, non-confirmable actions, and `false` overrides for
 * pinned destructive actions.
 */
export function normalizeIntegrationActionPermissions(raw: unknown): Record<string, boolean> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {}
  }
  const normalized: Record<string, boolean> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'boolean') continue
    const separator = key.indexOf(':')
    if (separator <= 0) continue
    const appId = key.slice(0, separator)
    const actionId = key.slice(separator + 1)
    const action = findIntegrationAction(appId, actionId)
    if (!action || !action.confirmable) continue
    if (action.pinned && value === false) continue
    normalized[integrationActionPermissionKey(appId, actionId)] = value
  }
  return normalized
}

/** Resolve whether an integration action currently requires confirmation before running. */
export function resolveIntegrationActionAsksFirst(
  appId: string,
  actionId: string,
  overrides?: Record<string, boolean> | null
): boolean {
  const action = findIntegrationAction(appId, actionId)
  if (!action || !action.confirmable) return false
  if (action.pinned) return true
  const key = integrationActionPermissionKey(appId, actionId)
  return overrides?.[key] !== false
}

/**
 * Determine whether `toolName` requires user confirmation before execution,
 * honoring per-account permission overrides while locking pinned destructive tools.
 */
export function shouldToolRequireConfirmation(
  toolName: string,
  defaultRequiresConfirmation: boolean,
  overrides?: Record<string, boolean> | null
): boolean {
  const mapping = getIntegrationToolMapping(toolName)
  if (mapping?.pinned) {
    return true
  }
  if (!defaultRequiresConfirmation) {
    return false
  }
  if (!mapping || !mapping.confirmable) {
    return true
  }
  const key = integrationActionPermissionKey(mapping.appId, mapping.actionId)
  return overrides?.[key] !== false
}
