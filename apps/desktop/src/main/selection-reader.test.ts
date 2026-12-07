import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { SelectionReaderService, type SpawnedSelectionReader } from './selection-reader'

class FakeReader extends EventEmitter implements SpawnedSelectionReader {
  readonly writes: string[] = []
  killed = false
  readonly stdin = {
    write: (chunk: string): boolean => {
      this.writes.push(chunk)
      return true
    }
  }
  readonly stdout = new EventEmitter()
  readonly stderr = new EventEmitter()

  kill(): void {
    this.killed = true
  }

  respond(payload: Record<string, unknown>): void {
    this.stdout.emit('data', Buffer.from(`${JSON.stringify(payload)}\n`, 'utf8'))
  }
}

function createService(options: { timeoutMs?: number; spawn?: () => FakeReader } = {}): {
  service: SelectionReaderService
  reader: FakeReader
  spawns: () => number
} {
  let spawned = 0
  const reader = new FakeReader()
  const service = new SelectionReaderService({
    binaryPath: 'C:\\fake\\selection-reader.exe',
    timeoutMs: options.timeoutMs ?? 500,
    spawnProcess: () => {
      spawned += 1
      return options.spawn ? options.spawn() : reader
    }
  })
  return { service, reader, spawns: () => spawned }
}

describe('SelectionReaderService', () => {
  it('returns the text from the reader response for the matching request', async () => {
    const { service, reader } = createService()
    const promise = service.getSelectedText()

    expect(reader.writes).toHaveLength(1)
    const command = JSON.parse(reader.writes[0])
    expect(command).toMatchObject({ command: 'get-text', format: 'json' })

    reader.respond({ requestId: command.requestId, success: true, text: 'hello world' })

    await expect(promise).resolves.toBe('hello world')
  })

  it('ignores responses for unknown request ids', async () => {
    const { service, reader } = createService()
    const promise = service.getSelectedText()
    const command = JSON.parse(reader.writes[0])

    reader.respond({ requestId: 'someone-else', success: true, text: 'wrong' })
    reader.respond({ requestId: command.requestId, success: true, text: 'right' })

    await expect(promise).resolves.toBe('right')
  })

  it('returns null when the reader reports no selection', async () => {
    const { service, reader } = createService()
    const promise = service.getSelectedText()
    const command = JSON.parse(reader.writes[0])

    reader.respond({ requestId: command.requestId, success: false, text: null })

    await expect(promise).resolves.toBeNull()
  })

  it('returns null instead of hanging when the reader times out', async () => {
    const { service } = createService({ timeoutMs: 10 })

    await expect(service.getSelectedText()).resolves.toBeNull()
  })

  it('returns null and respawns on the next request after the process exits', async () => {
    const { service, reader, spawns } = createService()

    const first = service.getSelectedText()
    const firstCommand = JSON.parse(reader.writes[0])
    reader.emit('close', 1)
    reader.respond({ requestId: firstCommand.requestId, success: true, text: 'late' })
    await expect(first).resolves.toBeNull()
    expect(spawns()).toBe(1)

    const second = service.getSelectedText()
    expect(spawns()).toBe(2)
    const secondCommand = JSON.parse(reader.writes.at(-1) ?? '{}')
    reader.respond({ requestId: secondCommand.requestId, success: true, text: 'again' })
    await expect(second).resolves.toBe('again')
  })

  it('terminate kills the process and settles pending requests', async () => {
    const { service, reader } = createService()

    const pending = service.getSelectedText()
    service.terminate()

    await expect(pending).resolves.toBeNull()
    expect(reader.killed).toBe(true)
  })
})
