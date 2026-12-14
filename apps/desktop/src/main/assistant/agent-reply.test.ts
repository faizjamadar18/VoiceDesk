import { describe, expect, it } from 'vitest'
import { splitAgentReply } from './agent-reply'

describe('splitAgentReply', () => {
  it('keeps implementation details in the written response', () => {
    const spokenResponse = 'The build works, but this module will stay in the same chunk.'
    const message = 'Vite sees both static and dynamic imports.\n\nCheck `src/main/index.ts`.'
    expect(splitAgentReply(`⟦VOICE⟧ ${spokenResponse}\r\nLIVE_RESPONSE: ${message}`))
      .toEqual({ message, spokenResponse })
  })

  it.each([
    'VOICE:', '[VOICE]', '<VOICE>', 'SPOKEN RESPONSE:', 'SPOKEN TEXT:',
    'SPOKEN LINE:', 'SPEECH MARKER:', '**VOICE:**', '**⟦VOICE⟧**'
  ])('supports a trailing spoken line marked with %s', marker => {
    expect(splitAgentReply(`**LIVE_RESPONSE:** See the invoice.\n${marker} You owe $12.`))
      .toEqual({ message: 'See the invoice.', spokenResponse: 'You owe $12.' })
  })

  it('recognizes the explicit inline marker without swallowing ordinary prose', () => {
    expect(splitAgentReply('See invoice 123. ⟦VOICE⟧ The invoice is ready.'))
      .toEqual({ message: 'See invoice 123.', spokenResponse: 'The invoice is ready.' })
  })

  it.each([
    '  My voice: hello.\r\nUse `VOICE:` for the label.  ',
    'The setting is called [VOICE] in the menu.',
    'Example:\n```text\nVOICE: demo\nLIVE_RESPONSE: demo ⟦VOICE⟧\n```'
  ])('preserves unmarked text and code', raw => {
    expect(splitAgentReply(raw)).toEqual({ message: raw, spokenResponse: raw })
  })

  it.each(['⟦VOICE⟧\nLIVE_RESPONSE: Ready.', '⟦VOICE⟧ Ready.', 'LIVE_RESPONSE: Ready.'])(
    'uses the available text when one part is missing', raw => {
      expect(splitAgentReply(raw)).toEqual({ message: 'Ready.', spokenResponse: 'Ready.' })
    }
  )
})
