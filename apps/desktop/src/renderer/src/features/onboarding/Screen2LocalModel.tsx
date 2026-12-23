import { useCallback, useEffect, useRef, useState } from 'react'
import type { JSX } from 'react'
import type {
  LocalSpeechDownloadCompletePayload,
  LocalSpeechDownloadErrorPayload,
  LocalSpeechDownloadProgressPayload,
  LocalSpeechModelId,
  LocalSpeechModelStatus,
  SpeechActionResult,
  SpeechProviderStatus
} from '../../../../shared/types'
import {
  CheckIcon,
  DownloadIcon,
  GlobeIcon
} from '../../components/dashboard-icons'
import nvidiaLogo from '../../assets/model-logos/nvidia.svg'
import { LocalSetup } from './local-setup'
import { LiquidGlassButton } from './LiquidGlassButton'
import { OnboardingLayout } from './OnboardingLayout'

type LocalModelId = 'parakeet-v2' | 'nemotron-en'

const LOCAL_MODELS: Array<{
  id: LocalModelId
  speechModelId: LocalSpeechModelId
  name: string
  meta: string
  languageNote: string
  recommended?: boolean
}> = [
  {
    id: 'parakeet-v2',
    speechModelId: 'parakeet-tdt-0.6b-v2',
    name: 'Parakeet V2',
    meta: 'English only · 451 MB',
    languageNote: 'English, with regional accents',
    recommended: true
  },
  {
    id: 'nemotron-en',
    speechModelId: 'nemotron-streaming-en',
    name: 'Nemotron EN',
    meta: 'English only · 667 MB',
    languageNote: 'English, with regional accents'
  }
]

function LocalModelVisual(): JSX.Element {
  return <div className="h-full w-full bg-[#e9e9ee]" aria-hidden="true" />
}

function statusForModel(
  status: SpeechProviderStatus | null,
  modelId: LocalSpeechModelId
): LocalSpeechModelStatus | null {
  if (!status) return null
  if (modelId === 'parakeet-tdt-0.6b-v2') return status.parakeet
  if (modelId === 'nemotron-streaming-en') return status.nemotron
  return null
}

function formatVoiceSetupError(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Could not prepare voices.'
  if (message === 'Voice setup is unavailable.') {
    return 'Voice setup is unavailable.'
  }
  if (/not enough disk space/i.test(message)) {
    const freeSpaceMatch = /free at least\s+(\d+(?:\.\d+)?\s+MB)\s+and try again\.?/i.exec(message)
    if (freeSpaceMatch) {
      return `Not enough disk space to prepare voices. Free at least ${freeSpaceMatch[1]} and try again.`
    }
    return 'Not enough disk space to prepare voices. Free some space and try again.'
  }
  console.warn('Voice setup failed:', error)
  return 'Could not prepare voices. Please try again.'
}

export interface Screen2LocalModelProps {
  onNext: () => void
  backHandlerRef?: { current: (() => boolean) | null }
}

export function Screen2LocalModel({
  onNext,
  backHandlerRef
}: Screen2LocalModelProps): JSX.Element {
  const [selectedModel, setSelectedModel] = useState<LocalModelId>('parakeet-v2')
  const [status, setStatus] = useState<SpeechProviderStatus | null>(null)
  const [isDownloading, setIsDownloading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [setup] = useState(() => new LocalSetup())
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const advanceTimerRef = useRef<number | null>(null)
  const hasAdvancedRef = useRef(false)
  const onNextRef = useRef(onNext)
  onNextRef.current = onNext

  const selectedSpec = LOCAL_MODELS.find((model) => model.id === selectedModel) ?? LOCAL_MODELS[0]
  const selectedSpeechModelId = selectedSpec.speechModelId
  const selectedStatus = statusForModel(status, selectedSpeechModelId)
  const isInstalled = Boolean(selectedStatus?.downloaded)

  const advanceToNext = useCallback((): void => {
    if (hasAdvancedRef.current) return
    hasAdvancedRef.current = true
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current)
    }
    advanceTimerRef.current = window.setTimeout(() => {
      advanceTimerRef.current = null
      onNextRef.current()
    }, 450)
  }, [])

  const startSetup = useCallback(() => {
    if (setup.active || hasAdvancedRef.current) return
    void setup.start(
      () => {
        const pending = window.kestrel?.ensureKokoro?.()
        if (!pending) throw new Error('Voice setup is unavailable.')
        return pending
      },
      () => {
        setProgress(100)
        advanceToNext()
      },
      (error) => {
        setIsDownloading(false)
        setDownloadError(formatVoiceSetupError(error))
        void window.kestrel?.cancelLocalSpeechDownload?.(selectedSpeechModelId).catch((reason) => {
          console.warn('Failed to cancel speech model download:', reason)
        })
      }
    )
  }, [advanceToNext, selectedSpeechModelId, setup])

  const stopSetup = useCallback(() => {
    setup.cancel()
    void window.kestrel?.cancelKokoro?.().catch((error) => {
      console.warn('Failed to cancel voice setup:', error)
    })
  }, [setup])

  useEffect(() => () => {
    if (setup.active) stopSetup()
  }, [setup, stopSetup])

  const cancelDownload = useCallback(async (): Promise<void> => {
    stopSetup()
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current)
      advanceTimerRef.current = null
    }
    hasAdvancedRef.current = true
    setIsDownloading(false)
    setProgress(0)
    setDownloadError(null)

    try {
      const api = window.kestrel
      let result: SpeechActionResult | undefined
      if (typeof api?.cancelLocalSpeechDownload === 'function') {
        result = await api.cancelLocalSpeechDownload(selectedSpeechModelId)
      } else if (
        selectedSpeechModelId === 'parakeet-tdt-0.6b-v2' &&
        typeof api?.cancelParakeetDownload === 'function'
      ) {
        result = await api.cancelParakeetDownload()
      }
      if (result?.status) setStatus(result.status)
    } catch (error) {
      console.warn('Failed to cancel speech model download:', error)
    }
  }, [selectedSpeechModelId, stopSetup])

  useEffect(() => {
    if (!backHandlerRef) return undefined
    backHandlerRef.current = () => {
      if (!isDownloading) return false
      void cancelDownload()
      return true
    }
    return () => {
      backHandlerRef.current = null
    }
  }, [backHandlerRef, cancelDownload, isDownloading])

  useEffect(() => {
    let cancelled = false
    const readStatus = window.kestrel?.getSpeechStatus
    if (typeof readStatus !== 'function') return undefined

    void readStatus()
      .then((next) => {
        if (cancelled) return
        setStatus(next)
        const current = statusForModel(next, selectedSpeechModelId)
        if (current?.downloading) {
          setIsDownloading(true)
          setProgress(Math.max(1, Math.round(current.progress)))
          startSetup()
        } else if (current?.downloaded) {
          setProgress(100)
        }
      })
      .catch((error) => {
        console.warn('Failed to read speech model status:', error)
      })

    return () => {
      cancelled = true
    }
  }, [selectedSpeechModelId, startSetup])

  useEffect(() => {
    const api = window.kestrel
    if (!api) return undefined

    const matches = (modelId: LocalSpeechModelId): boolean =>
      modelId === selectedSpeechModelId

    const handleProgress = (payload: LocalSpeechDownloadProgressPayload): void => {
      if (!setup.active || !matches(payload.modelId)) return
      setIsDownloading(true)
      setProgress(Math.max(1, Math.round(payload.progress)))
    }

    const handleComplete = (payload: LocalSpeechDownloadCompletePayload): void => {
      if (!setup.active || !matches(payload.modelId)) return
      setStatus(payload.status)
      setProgress(100)
      setup.speechReady()
    }

    const handleError = (payload: LocalSpeechDownloadErrorPayload): void => {
      if (!setup.active || !matches(payload.modelId)) return
      stopSetup()
      setStatus(payload.status)
      setIsDownloading(false)
      setProgress(0)
      if (!payload.cancelled) {
        setDownloadError(payload.error || 'Model download failed.')
      }
    }

    const hasLocalEvents = typeof api.onLocalSpeechDownloadProgress === 'function'
    const unsubscribers = hasLocalEvents
      ? [
          api.onLocalSpeechDownloadProgress?.(handleProgress),
          api.onLocalSpeechDownloadComplete?.(handleComplete),
          api.onLocalSpeechDownloadError?.(handleError)
        ]
      : [
          api.onParakeetDownloadProgress?.(handleProgress),
          api.onParakeetDownloadComplete?.(handleComplete),
          api.onParakeetDownloadError?.(handleError)
        ]

    return () => {
      for (const unsubscribe of unsubscribers) {
        unsubscribe?.()
      }
    }
  }, [selectedSpeechModelId, setup, stopSetup])

  useEffect(() => {
    return () => {
      if (advanceTimerRef.current !== null) {
        window.clearTimeout(advanceTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    hasAdvancedRef.current = false
    setProgress(0)
    setDownloadError(null)
  }, [selectedModel])

  const handleDownload = async (): Promise<void> => {
    if (isDownloading) return

    setDownloadError(null)
    setProgress(1)
    setIsDownloading(true)
    hasAdvancedRef.current = false

    startSetup()
    const attempt = setup.attempt
    if (!attempt) return
    try {
      const api = window.kestrel
      let result: SpeechActionResult | undefined

      if (typeof api?.startLocalSpeechDownload === 'function') {
        result = await api.startLocalSpeechDownload(selectedSpeechModelId)
      } else if (
        selectedSpeechModelId === 'parakeet-tdt-0.6b-v2' &&
        typeof api?.startParakeetDownload === 'function'
      ) {
        result = await api.startParakeetDownload()
      } else {
        throw new Error('Model downloading is unavailable in this build.')
      }

      if (setup.attempt !== attempt) return
      if (!result) {
        throw new Error('Model download did not start.')
      }
      if (!result.ok) {
        throw new Error(result.error || 'Model download did not start.')
      }

      setStatus(result.status)
      const nextStatus = statusForModel(result.status, selectedSpeechModelId)
      if (nextStatus?.downloaded) {
        setProgress(100)
        setup.speechReady()
      } else if (!nextStatus?.downloading) {
        stopSetup()
        setProgress(0)
        setIsDownloading(false)
        setDownloadError(nextStatus?.error || 'Model download did not start.')
      }
    } catch (error) {
      if (setup.attempt !== attempt) return
      stopSetup()
      setProgress(0)
      setIsDownloading(false)
      setDownloadError(
        error instanceof Error ? error.message : 'Model download failed.'
      )
    }
  }

  return (
    <OnboardingLayout
      splitScreen
      leftContent={
        <div className="flex min-h-[400px] w-full max-w-[520px] flex-col justify-between pt-16 pb-8">
          <div>
            <h1
              style={{ marginBottom: 16 }}
              className="text-[26px] font-normal leading-[1.25] tracking-[-0.012em] text-gray-900"
            >
              Your local AI
            </h1>
            <p
              style={{ marginBottom: 16 }}
              className="max-w-[380px] text-[15px] font-normal leading-[1.6] text-black/60"
            >
              Speech recognition and voices run on your device.
            </p>

            {isDownloading ? (
              <div className="w-full">
                <div
                  className="mb-2.5 h-1 w-full overflow-hidden rounded-[2px] bg-gray-200"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                  aria-label="Downloading local model"
                >
                  <div
                    className="h-full rounded-[2px] bg-[#126ff6] transition-[width] duration-150 ease-linear"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <p className="text-[13px] text-black/30">
                  {progress >= 100 ? 'Preparing voices…' : `Downloading speech recognition ${progress}%`}
                </p>
              </div>
            ) : (
              <>
                <div className="mb-6 flex flex-col gap-1.5">
                  {LOCAL_MODELS.map((model) => {
                    const isSelected = model.id === selectedModel
                    return (
                      <button
                        key={model.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedModel(model.id)}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '32px 1fr 18px',
                          alignItems: 'center',
                          gap: 12,
                          width: '100%',
                          padding: '9px 12px',
                          borderRadius: 10,
                          border: `1px solid ${isSelected ? '#0b1220' : '#e5e7eb'}`,
                          backgroundColor: isSelected ? '#0b1220' : '#ffffff',
                          color: isSelected ? '#ffffff' : '#111827',
                          textAlign: 'left',
                          boxShadow: isSelected
                            ? '0 12px 24px -14px rgba(15,23,42,0.55)'
                            : '0 1px 2px rgba(15,23,42,0.03)',
                          transition: 'border-color 0.2s ease, background-color 0.2s ease, box-shadow 0.2s ease'
                        }}
                      >
                        <span
                          className="flex h-8 w-8 items-center justify-center rounded-[8px]"
                          style={{
                            backgroundColor: isSelected ? '#ffffff' : '#f5f5f5'
                          }}
                        >
                          <img
                            src={nvidiaLogo}
                            alt="NVIDIA"
                            className="h-5 w-5"
                          />
                        </span>

                        <span className="min-w-0">
                          <span className="flex items-center gap-2">
                            <span
                              style={{ color: isSelected ? '#ffffff' : '#1f2937' }}
                              className="truncate text-[13px] font-semibold leading-[1.3]"
                            >
                              {model.name}
                            </span>
                            {model.recommended && (
                              <span
                                style={{ color: isSelected ? '#5b93ff' : '#4f86ff' }}
                                className="text-[11px] font-medium"
                              >
                                Recommended
                              </span>
                            )}
                          </span>
                          <span
                            style={{
                              color: isSelected ? 'rgba(255,255,255,0.6)' : '#6b7280'
                            }}
                            className="mt-px block text-[11px] leading-[1.3]"
                          >
                            {model.meta}
                          </span>
                        </span>

                        <span className="flex items-center justify-end">
                          {isSelected ? (
                            <CheckIcon size={18} className="text-[#22c55e]" />
                          ) : (
                            <span className="h-[18px] w-[18px] rounded-full border-2 border-gray-300" />
                          )}
                        </span>
                      </button>
                    )
                  })}
                </div>

                <div className="max-w-[380px]">
                  <div
                    style={{ color: 'rgba(0,0,0,0.62)' }}
                    className="flex items-center gap-1.5 py-1 text-[13px] leading-[1.2]"
                  >
                    <GlobeIcon size={17} className="text-black/50" />
                    <span>
                      {LOCAL_MODELS.find((model) => model.id === selectedModel)?.languageNote}
                    </span>
                  </div>
                  <p
                    style={{ color: 'rgba(0,0,0,0.3)', marginTop: 14 }}
                    className="text-[12px] leading-[1.5]"
                  >
                    VoiceDesk currently transcribes English. Regional accents are fully supported.
                  </p>
                </div>
              </>
            )}
          </div>

          {downloadError && !isDownloading && (
            <p className="mt-3 text-[12px] leading-[1.5] text-red-500" role="alert">
              {downloadError}
            </p>
          )}

          {!isDownloading && (
            <div className="mt-16 flex">
              <LiquidGlassButton onClick={() => void handleDownload()}>
                <span className="inline-flex items-center gap-2">
                  <span>{isInstalled ? 'Continue' : 'Download model'}</span>
                  {!isInstalled && <DownloadIcon size={14} />}
                </span>
              </LiquidGlassButton>
            </div>
          )}
        </div>
      }
      rightContent={<LocalModelVisual />}
    />
  )
}
