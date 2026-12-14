import { expect, it, vi } from 'vitest'
import { recoverIntent } from './intent-recovery'
import { CreateFileTool } from './tools'

it('keeps file extensions on screen when a recovery answer repeats one aloud', async () => {
  // Recorded Groq failure from tool-replies-failed-bB3SDG.
  const written = 'The creation request failed because agenda.txt is already present on your Desktop.'
  const choose = vi.fn(async () => ({
    calls: [],
    content: `⟦VOICE⟧ A file named agenda.txt already exists on your desktop.\nLIVE_RESPONSE: ${written}`
  }))
  const result = await recoverIntent(
    { choose }, 'Create a file called agenda.txt on my desktop.', new CreateFileTool().spec,
    { name: 'agenda.txt', location: 'Desktop' },
    { status: 'error', action: 'create_file', message: 'A file named agenda.txt already exists.' },
    [], async () => null
  )
  expect(result).toMatchObject({
    status: 'error',
    message: written,
    spokenResponse: 'A file named agenda already exists on your desktop.'
  })
  expect(choose).toHaveBeenCalledTimes(1)
})
