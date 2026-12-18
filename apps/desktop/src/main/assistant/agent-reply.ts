export const AGENT_REPLY_INSTRUCTION = `For user-facing answers only, return exactly two lines in the user's language:
⟦VOICE⟧ Speak one short sentence in everyday words. Keep essential facts. Refer to technical items by role (the file, the module, the link). Never say filenames, paths, URLs, IDs or code here unless the user explicitly asks to read them.
LIVE_RESPONSE: Full standalone written answer with useful details, including relevant names and paths.
For explicit verbatim requests preserve exact wording in both. Never put markers in tool calls, drafts or arguments.`

const voiceLabel = /^\s*(?:\*\*|__)?(?:⟦VOICE⟧|\[VOICE\]|<VOICE>|(?:VOICE|SPOKEN[ _](?:RESPONSE|TEXT|LINE)|SPEECH[ _]MARKER)\s*:)(?:\*\*|__)?\s*:?\s*/i
const displayLabel = /^\s*(?:\*\*|__)?LIVE_RESPONSE\s*:(?:\*\*|__)?\s*/i

interface LineParseState {
  fence: string
  marked: boolean
  spoken: string
  written: string[]
}

const partialTagLead = /^(?:\s*(?:\*\*|__)?(?:LIVE_RESPONSE|⟦|\[|<|VOICE|SPOKEN|SPEECH))/i

function processAgentReplyLine(line: string, state: LineParseState): boolean {
  const delimiter = line.trimStart().match(/^(```|~~~)/)?.[0]
  if (delimiter || state.fence) {
    if (delimiter) state.fence = state.fence === delimiter ? '' : state.fence || delimiter
    state.written.push(line)
    return false
  }
  if (voiceLabel.test(line)) {
    state.marked = true
    const extracted = line.replace(voiceLabel, '').replace(/<\/VOICE>\s*$/i, '').trim()
    state.spoken = extracted
    return extracted.length > 0
  }
  const text = line.replace(displayLabel, '')
  if (text !== line) state.marked = true
  const inline = text.match(/\s+⟦VOICE⟧\s*:?\s*(.*)$/i)
  if (inline) {
    state.marked = true
    state.spoken = inline[1]!.trim()
    state.written.push(text.slice(0, inline.index))
    return state.spoken.length > 0
  }
  state.written.push(text)
  return false
}

function prefersVerbatimSpeech(request: string): boolean {
  const instruction = request.split(':', 1)[0]
  return (
    /\b(?:read|repeat|say)\b[^.!?]*\b(?:verbatim|word[ -]for[ -]word)\b/i.test(instruction) &&
    !/\b(?:not|never|no|without|don['’]?t|avoid)\b/i.test(instruction)
  )
}

export interface AgentReplyStreamProgress {
  /** Populated once when the spoken ⟦VOICE⟧ line completes cleanly outside verbatim mode. */
  spokenReady: string | null
  /** Accumulated display text stripped of reply markers once LIVE_RESPONSE output begins. */
  partialMessage: string | null
}

/**
 * Incrementally parses streamed assistant deltas so callers can start TTS on the
 * leading ⟦VOICE⟧ line before LIVE_RESPONSE generation completes.
 */
export class AgentReplyStreamTracker {
  private buffer = ''
  private raw = ''
  private emittedSpoken: string | null = null
  private readonly verbatim: boolean
  private readonly state: LineParseState = {
    fence: '',
    marked: false,
    spoken: '',
    written: []
  }

  constructor(private readonly request = '') {
    this.verbatim = prefersVerbatimSpeech(request)
  }

  get earlySpoken(): string | null {
    return this.emittedSpoken
  }

  push(delta: string): AgentReplyStreamProgress {
    if (!delta) return { spokenReady: null, partialMessage: this.buildPartialMessage() }
    this.raw += delta
    this.buffer += delta

    let spokenReady: string | null = null
    let nlIndex = this.buffer.indexOf('\n')
    while (nlIndex >= 0) {
      const line = this.buffer.slice(0, nlIndex).replace(/\r$/, '')
      this.buffer = this.buffer.slice(nlIndex + 1)
      const hasSpoken = processAgentReplyLine(line, this.state)
      if (hasSpoken && !this.verbatim && this.emittedSpoken === null) {
        this.emittedSpoken = this.state.spoken
        spokenReady = this.state.spoken
      }
      nlIndex = this.buffer.indexOf('\n')
    }

    return {
      spokenReady,
      partialMessage: this.buildPartialMessage()
    }
  }

  finish(): { message: string; spokenResponse: string } {
    return splitAgentReply(this.raw, this.request)
  }

  private buildPartialMessage(): string | null {
    if (!this.state.marked) return null
    const parts = [...this.state.written]
    if (this.buffer) {
      if (this.state.fence) {
        parts.push(this.buffer)
      } else if (displayLabel.test(this.buffer)) {
        const stripped = this.buffer.replace(displayLabel, '')
        if (stripped) parts.push(stripped)
      } else if (this.state.written.length > 0 && !partialTagLead.test(this.buffer)) {
        parts.push(this.buffer)
      }
    }
    const text = parts.join('\n').trimStart()
    return text.length > 0 ? text : null
  }
}

export function createSpeechReadyDeltaHandler(
  requestText: string,
  onSpeechReady: (text: string) => void
): { onDelta: (delta: string) => void; reset: () => void } {
  let tracker = new AgentReplyStreamTracker(requestText)
  let emitted = false
  return {
    onDelta: (delta: string): void => {
      if (emitted) return
      const { spokenReady } = tracker.push(delta)
      if (spokenReady) {
        emitted = true
        onSpeechReady(spokenReady)
      }
    },
    reset: (): void => {
      if (!emitted) {
        tracker = new AgentReplyStreamTracker(requestText)
      }
    }
  }
}

export function splitAgentReply(raw: string, request = ''): { message: string; spokenResponse: string } {
  const state: LineParseState = {
    fence: '',
    marked: false,
    spoken: '',
    written: []
  }

  for (const line of raw.split(/\r?\n/)) {
    processAgentReplyLine(line, state)
  }
  if (!state.marked) return { message: raw, spokenResponse: raw }
  const message = state.written.join('\n').trim() || state.spoken
  if (prefersVerbatimSpeech(request)) {
    return { message, spokenResponse: message }
  }
  return { message, spokenResponse: state.spoken || message }
}
