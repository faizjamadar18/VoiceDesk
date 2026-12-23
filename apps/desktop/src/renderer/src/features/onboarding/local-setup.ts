interface Attempt {
  speech: boolean
  kokoro: boolean
  onReady: () => void
}

export class LocalSetup {
  private current?: Attempt

  get active(): boolean {
    return this.current !== undefined
  }

  get attempt(): object | undefined {
    return this.current
  }

  async start(
    ensureKokoro: () => Promise<void>,
    onReady: () => void,
    onError: (error: unknown) => void
  ): Promise<void> {
    const attempt: Attempt = { speech: false, kokoro: false, onReady }
    this.current = attempt
    try {
      await ensureKokoro()
    } catch (error) {
      if (this.current === attempt) {
        this.cancel()
        onError(error)
      }
      return
    }
    if (this.current !== attempt) return
    attempt.kokoro = true
    this.checkReady()
  }

  speechReady(): void {
    if (!this.current) return
    this.current.speech = true
    this.checkReady()
  }

  cancel(): void {
    this.current = undefined
  }

  private checkReady(): void {
    const attempt = this.current
    if (!attempt?.speech || !attempt.kokoro) return
    this.current = undefined
    attempt.onReady()
  }
}
