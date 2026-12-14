export const AGENT_REPLY_INSTRUCTION = `For user-facing answers only, return exactly two lines in the user's language:
⟦VOICE⟧ Speak one short sentence in everyday words. Keep essential facts. Refer to technical items by role (the file, the module, the link). Never say filenames, paths, URLs, IDs or code here unless the user explicitly asks to read them.
LIVE_RESPONSE: Full standalone written answer with useful details, including relevant names and paths.
For explicit verbatim requests preserve exact wording in both. Never put markers in tool calls, drafts or arguments.`

const voiceLabel = /^\s*(?:\*\*|__)?(?:⟦VOICE⟧|\[VOICE\]|<VOICE>|(?:VOICE|SPOKEN[ _](?:RESPONSE|TEXT|LINE)|SPEECH[ _]MARKER)\s*:)(?:\*\*|__)?\s*:?\s*/i
const displayLabel = /^\s*(?:\*\*|__)?LIVE_RESPONSE\s*:(?:\*\*|__)?\s*/i

export function splitAgentReply(raw: string, request = ''): { message: string; spokenResponse: string } {
  const written: string[] = []
  let spoken = ''
  let marked = false
  let fence = ''

  for (const line of raw.split(/\r?\n/)) {
    const delimiter = line.trimStart().match(/^(```|~~~)/)?.[0]
    if (delimiter || fence) {
      if (delimiter) fence = fence === delimiter ? '' : fence || delimiter
      written.push(line)
      continue
    }
    if (voiceLabel.test(line)) {
      marked = true
      spoken = line.replace(voiceLabel, '').replace(/<\/VOICE>\s*$/i, '').trim()
      continue
    }
    const text = line.replace(displayLabel, '')
    if (text !== line) marked = true
    const inline = text.match(/\s+⟦VOICE⟧\s*:?\s*(.*)$/i)
    if (inline) {
      marked = true
      spoken = inline[1]!.trim()
      written.push(text.slice(0, inline.index))
    } else {
      written.push(text)
    }
  }
  if (!marked) return { message: raw, spokenResponse: raw }
  const message = written.join('\n').trim() || spoken
  const instruction = request.split(':', 1)[0]
  if (
    /\b(?:read|repeat|say)\b[^.!?]*\b(?:verbatim|word[ -]for[ -]word)\b/i.test(instruction) &&
    !/\b(?:not|never|no|without|don['’]?t|avoid)\b/i.test(instruction)
  ) {
    return { message, spokenResponse: message }
  }
  return { message, spokenResponse: spoken || message }
}
