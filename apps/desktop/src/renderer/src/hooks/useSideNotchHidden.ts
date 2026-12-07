import { useEffect, useState } from 'react'

const MAX_TIMEOUT_MS = 2_147_483_647

/** Returns whether the side notch is currently hidden permanently or via a temporary timer. */
export function useSideNotchHidden(permanent: boolean, hiddenUntil: number): boolean {
  const [now, setNow] = useState<number>(() => Date.now())

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const schedule = () => {
      const currentNow = Date.now()
      setNow(currentNow)
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      const remaining = hiddenUntil - currentNow
      if (remaining > 0) {
        timer = setTimeout(schedule, Math.min(remaining, MAX_TIMEOUT_MS))
      }
    }
    schedule()
    window.addEventListener('focus', schedule)
    document.addEventListener('visibilitychange', schedule)
    return () => {
      if (timer !== null) clearTimeout(timer)
      window.removeEventListener('focus', schedule)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [hiddenUntil])

  return permanent || hiddenUntil > now
}
