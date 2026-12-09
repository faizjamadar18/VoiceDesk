import type { JSX } from 'react'
import { TestTriggerKeyContent } from './TestTriggerKeyContent'

export interface Screen2AgentKeyTesterProps {
  onNext: () => void
  onSignOut?: () => Promise<void> | void
}

export function Screen2AgentKeyTester({
  onNext,
  onSignOut
}: Screen2AgentKeyTesterProps): JSX.Element {
  return <TestTriggerKeyContent mode="agent" onNext={onNext} onSignOut={onSignOut} />
}
