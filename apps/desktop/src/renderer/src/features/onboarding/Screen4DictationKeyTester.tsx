import type { JSX } from 'react'
import { TestTriggerKeyContent } from './TestTriggerKeyContent'

export interface Screen4DictationKeyTesterProps {
  onComplete: () => void
  onSignOut?: () => Promise<void> | void
}

export function Screen4DictationKeyTester({
  onComplete,
  onSignOut
}: Screen4DictationKeyTesterProps): JSX.Element {
  return <TestTriggerKeyContent mode="dictation" onNext={onComplete} onSignOut={onSignOut} />
}
