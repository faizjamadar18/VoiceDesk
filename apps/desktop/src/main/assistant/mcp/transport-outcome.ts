import { UNKNOWN_ACTION_MESSAGE } from '../intent-recovery'
import type { ToolOutcome } from '../types'
import { permissionDeniedMessage } from '../friendly-error'
import { McpResponseError, McpUnknownOutcomeError } from './types'

export function transportOutcome(error: unknown, action: string): ToolOutcome | null {
  if (error instanceof McpResponseError && error.httpStatus === 403) {
    return {
      status: 'error',
      action,
      message: permissionDeniedMessage(),
      data: { outcome: 'permission_denied' }
    }
  }
  if (!(error instanceof McpUnknownOutcomeError)) return null
  return {
    status: 'error',
    action,
    message: UNKNOWN_ACTION_MESSAGE,
    data: { outcome: error.outcome, error: error.message }
  }
}
