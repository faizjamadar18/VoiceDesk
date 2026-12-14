// Opt in with GROQ_API_KEY and RUN_RECOVERY_EVALS=1. Uses synthetic contacts only.
import { describe, expect, it } from 'vitest'
import { cases, evaluateRecovery } from './eval-recovery'

const key = process.env.GROQ_API_KEY?.trim()
describe.runIf(process.env.RUN_RECOVERY_EVALS === '1' && !!key)('Groq action recovery', () => {
  it.each(cases)('%s', async (scenario) => {
    const result = await evaluateRecovery(scenario, key!, process.env.EVAL_MODEL?.trim() || undefined)
    console.info(JSON.stringify(result))
    expect(result.failures).toEqual([])
  }, 90_000)
})
