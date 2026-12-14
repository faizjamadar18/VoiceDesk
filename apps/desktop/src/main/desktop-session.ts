export function shouldStartDesktop(isPackaged: boolean, rendererUrl: string | undefined): boolean {
  return isPackaged || Boolean(rendererUrl?.trim())
}

// A terminal can disappear without electron-vite receiving a shutdown signal.
export function watchDesktopParent(parentPid: number, quit: () => void): () => void {
  const timer = setInterval(() => {
    try {
      process.kill(parentPid, 0)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return
      clearInterval(timer)
      quit()
    }
  }, 1000)
  timer.unref()
  return () => clearInterval(timer)
}
