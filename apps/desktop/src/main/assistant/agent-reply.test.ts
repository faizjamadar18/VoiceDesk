import { describe, expect, it } from 'vitest'
import { AgentReplyStreamTracker, splitAgentReply } from './agent-reply'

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

describe('AgentReplyStreamTracker', () => {
  it('emits spoken line as soon as the ⟦VOICE⟧ line newline arrives across chunks', () => {
    const tracker = new AgentReplyStreamTracker()

    expect(tracker.push('⟦VOICE⟧ Checking ')).toEqual({ spokenReady: null, partialMessage: null })
    expect(tracker.push('your inbox now.\nLIVE_RESP')).toEqual({
      spokenReady: 'Checking your inbox now.',
      partialMessage: null
    })
    expect(tracker.push('ONSE: Found three ')).toEqual({
      spokenReady: null,
      partialMessage: 'Found three '
    })
    expect(tracker.push('unread emails.')).toEqual({
      spokenReady: null,
      partialMessage: 'Found three unread emails.'
    })

    expect(tracker.finish()).toEqual({
      message: 'Found three unread emails.',
      spokenResponse: 'Checking your inbox now.'
    })
  })

  it('suppresses early spoken emission on explicit verbatim requests', () => {
    const tracker = new AgentReplyStreamTracker('read my poem verbatim')

    expect(tracker.push('⟦VOICE⟧ A summary.\nLIVE_RESPONSE: Full verbatim line.')).toEqual({
      spokenReady: null,
      partialMessage: 'Full verbatim line.'
    })
    expect(tracker.finish()).toEqual({
      message: 'Full verbatim line.',
      spokenResponse: 'Full verbatim line.'
    })
  })

  it('ignores markers inside code fences and empty voice lines until finish', () => {
    const tracker = new AgentReplyStreamTracker()

    expect(tracker.push('Example:\n```text\n⟦VOICE⟧ Fake voice\n```')).toEqual({
      spokenReady: null,
      partialMessage: null
    })
    expect(tracker.earlySpoken).toBeNull()

    const emptyVoiceTracker = new AgentReplyStreamTracker()
    expect(emptyVoiceTracker.push('⟦VOICE⟧\nLIVE_RESPONSE: Actual answer.')).toEqual({
      spokenReady: null,
      partialMessage: 'Actual answer.'
    })
    expect(emptyVoiceTracker.finish()).toEqual({
      message: 'Actual answer.',
      spokenResponse: 'Actual answer.'
    })
  })
})
