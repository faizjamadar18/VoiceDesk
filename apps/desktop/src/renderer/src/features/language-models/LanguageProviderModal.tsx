import { useEffect, useState, type FormEvent, type JSX } from 'react'
import {
  getCatalogModelsForProvider,
  getDefaultLanguageModel,
  isBuiltInLanguageProviderId,
  isCustomLanguageProviderId,
  LANGUAGE_MODEL_PROVIDER_META,
  LANGUAGE_MODEL_PROVIDERS,
  modelAcceptsImages,
  type ConnectLanguageModelInput,
  type LanguageModelActionResult,
  type LanguageModelOption,
  type LanguageModelProviderId,
  type LanguageModelStatus,
  type LanguageProviderStatusEntry
} from '../../../../shared/types'
import {
  ModelModalShell,
  openExternalUrl,
  ProviderLogo,
  ReuseGroqKeyControl
} from '../models/ModelShared'
import { CloseXIcon } from '../models/ProviderLogos'

const CUSTOM_MODEL_ID_OPTION = '__custom_model_id__'
const MAX_DISPLAY_ERROR_CHARS = 200

function EyeOffIcon({ size = 11 }: { size?: number }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  )
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function isLanguageProviderConnected(
  status: LanguageModelStatus,
  providerId: LanguageModelProviderId
): boolean {
  const entry = status.providers?.[providerId]
  if (entry) return entry.connected
  return status.connected && status.provider === providerId
}

function getProviderEntry(
  status: LanguageModelStatus,
  providerId: LanguageModelProviderId
): LanguageProviderStatusEntry | undefined {
  const entry = status.providers?.[providerId]
  if (entry) return entry
  if (status.provider === providerId) {
    return {
      provider: providerId,
      connected: status.connected,
      model: status.model,
      maskedKey: status.maskedKey,
      hasSavedKey: Boolean(status.maskedKey),
      baseUrl: status.baseUrl,
      customName: status.customName,
      customApiFormat: status.customApiFormat,
      acceptsImages: status.acceptsImages
    }
  }
  return undefined
}

interface FallbackProviderOption {
  id: LanguageModelProviderId
  name: string
  logoProvider: string
}

function getFallbackProviderOptions(
  status: LanguageModelStatus,
  excludedProviderId: LanguageModelProviderId
): FallbackProviderOption[] {
  const builtIns: FallbackProviderOption[] = LANGUAGE_MODEL_PROVIDERS.filter(
    (meta) => meta.id !== excludedProviderId && isLanguageProviderConnected(status, meta.id)
  ).map((meta) => ({
    id: meta.id,
    name: meta.name,
    logoProvider: meta.id === 'gemini' ? 'google' : meta.id
  }))

  const customs: FallbackProviderOption[] = (status.customApiEntries ?? [])
    .filter(
      (entry) => entry.id !== excludedProviderId && isLanguageProviderConnected(status, entry.id)
    )
    .map((entry) => ({
      id: entry.id,
      name: entry.name || 'Custom API',
      logoProvider: 'custom'
    }))

  return [...builtIns, ...customs]
}

export interface LanguageProviderModalProps {
  isOpen?: boolean
  providerId: LanguageModelProviderId | null
  status: LanguageModelStatus
  openRouterModels: readonly LanguageModelOption[] | null
  isLoadingOpenRouter?: boolean
  openRouterModelsLoading?: boolean
  onClose: () => void
  onConnected: (status: LanguageModelStatus, message: string) => void
  onDisconnected: (status: LanguageModelStatus, message: string | null) => void
  isDarkMode: boolean
  portal?: boolean
}

export function LanguageProviderModal({
  isOpen: propIsOpen,
  providerId,
  status,
  openRouterModels,
  isLoadingOpenRouter: propIsLoadingOpenRouter,
  openRouterModelsLoading,
  onClose,
  onConnected,
  onDisconnected,
  isDarkMode,
  portal = true
}: LanguageProviderModalProps): JSX.Element | null {
  const isOpen = propIsOpen ?? providerId !== null
  const isLoadingOpenRouter = propIsLoadingOpenRouter ?? openRouterModelsLoading ?? false
  const [apiKey, setApiKey] = useState('')
  const [clearSavedApiKey, setClearSavedApiKey] = useState(false)
  const [reuseSavedKey, setReuseSavedKey] = useState(false)
  const [model, setModel] = useState('')
  const [customModelMode, setCustomModelMode] = useState<boolean | null>(null)
  const [baseUrl, setBaseUrl] = useState('')
  const [customName, setCustomName] = useState('')
  const [acceptsImages, setAcceptsImages] = useState(false)
  const [isConnecting, setIsConnecting] = useState(false)
  const [isDisconnecting, setIsDisconnecting] = useState(false)
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false)
  const [selectedFallback, setSelectedFallback] = useState<LanguageModelProviderId | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen || !providerId) return

    const entry = getProviderEntry(status, providerId)
    const isDynamic = isCustomLanguageProviderId(providerId)
    const savedEntryName = isDynamic
      ? status.customApiEntries?.find((item) => item.id === providerId)?.name
      : undefined
    const defaultModel = getDefaultLanguageModel(providerId)
    const initialModel = entry?.model?.trim() || defaultModel

    setApiKey('')
    setClearSavedApiKey(false)
    setReuseSavedKey(false)
    setModel(initialModel)
    setCustomModelMode(null)
    setBaseUrl(entry?.baseUrl ?? '')
    setCustomName(entry?.customName ?? savedEntryName ?? '')
    setAcceptsImages(typeof entry?.acceptsImages === 'boolean' ? entry.acceptsImages : false)
    setIsConnecting(false)
    setIsDisconnecting(false)
    setConfirmingDisconnect(false)
    const fallbacks = getFallbackProviderOptions(status, providerId)
    setSelectedFallback(fallbacks[0]?.id ?? null)
    setError(null)
    // Reset local form inputs only when the modal opens or switches provider.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, providerId])

  if (!isOpen || !providerId) return null

  const isDynamicCustom = isCustomLanguageProviderId(providerId)
  const isCustom = providerId === 'custom' || isDynamicCustom
  const builtInMeta = isBuiltInLanguageProviderId(providerId)
    ? LANGUAGE_MODEL_PROVIDER_META[providerId]
    : null

  if (!isDynamicCustom && !builtInMeta) return null

  const entry = getProviderEntry(status, providerId)
  const isProviderConnected = isLanguageProviderConnected(status, providerId)
  const isActiveProvider = Boolean(status.connected && status.provider === providerId)
  const hasSavedKey = Boolean(entry?.hasSavedKey || entry?.maskedKey)
  const savedEntryName = isDynamicCustom
    ? status.customApiEntries?.find((item) => item.id === providerId)?.name
    : undefined

  const displayName = isDynamicCustom
    ? customName.trim() || savedEntryName || 'Custom API'
    : builtInMeta!.name
  const modalTitle = isDynamicCustom
    ? `${customName.trim() || savedEntryName || 'New Custom API'} (OpenAI-compatible)`
    : builtInMeta!.sublabel
      ? `${builtInMeta!.name} (${builtInMeta!.sublabel})`
      : builtInMeta!.name
  const modalSubtitle = isDynamicCustom
    ? 'Configure your custom API connection'
    : `Configure your ${builtInMeta!.name} API connection`
  const logoProvider = isDynamicCustom
    ? 'custom'
    : providerId === 'gemini'
      ? 'google'
      : providerId

  const catalog = getCatalogModelsForProvider(providerId, openRouterModels)
  const defaultModel = getDefaultLanguageModel(providerId)
  const isCustomModelActive = (() => {
    if (isCustom) return false
    if (typeof customModelMode === 'boolean') return customModelMode
    if (!model || (providerId === 'openrouter' && isLoadingOpenRouter)) return false
    return catalog.length > 0 && !catalog.some((opt) => opt.id === model)
  })()

  const effectiveModel = isCustom
    ? model.trim() || defaultModel
    : isCustomModelActive
      ? model.trim()
      : model.trim() || defaultModel
  const catalogMatch = catalog.find((opt) => opt.id === effectiveModel)
  const showTextOnlyPill =
    (isCustom || effectiveModel.length > 0) &&
    !modelAcceptsImages(providerId, effectiveModel, {
      learned: status.learnedTextOnlyModels ?? null,
      acceptsImages: isCustom ? acceptsImages : undefined,
      catalogImages: catalogMatch?.images
    })

  const fallbackOptions = getFallbackProviderOptions(status, providerId)
  const busy = isConnecting || isDisconnecting
  const displayError =
    error && error.length > MAX_DISPLAY_ERROR_CHARS
      ? `${error.substring(0, MAX_DISPLAY_ERROR_CHARS)}...`
      : error

  const handleOpenDisconnectConfirm = (): void => {
    setSelectedFallback(fallbackOptions[0]?.id ?? null)
    setConfirmingDisconnect(true)
    setError(null)
  }

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy || confirmingDisconnect) return
    setError(null)

    const trimmedKey = apiKey.trim()
    if (!isCustom && !isProviderConnected && !trimmedKey && !reuseSavedKey) {
      setError('Please enter an API key')
      return
    }
    if (!isCustom && isCustomModelActive && !model.trim()) {
      setError('Enter a model ID')
      return
    }
    if (isDynamicCustom && !customName.trim()) {
      setError('Name is required for custom API')
      return
    }
    if (isCustom && !baseUrl.trim()) {
      setError('Base URL is required for custom API')
      return
    }
    if (isCustom && !isValidHttpUrl(baseUrl.trim())) {
      setError('Enter a valid http:// or https:// Base URL.')
      return
    }

    const targetModel = model.trim() || defaultModel
    if (!targetModel) {
      setError('Enter a model ID')
      return
    }

    const payload: ConnectLanguageModelInput = {
      provider: providerId,
      apiKey: trimmedKey || undefined,
      model: targetModel,
      ...(isCustom ? { baseUrl: baseUrl.trim(), acceptsImages } : {}),
      ...(isDynamicCustom ? { customName: customName.trim() } : {}),
      ...(isCustom && clearSavedApiKey && !trimmedKey ? { removeApiKey: true } : {}),
      ...(providerId === 'groq' && reuseSavedKey ? { reuseSavedGroqKey: true } : {})
    }

    setIsConnecting(true)
    try {
      const result: LanguageModelActionResult | undefined =
        await window.kestrel?.connectLanguageModel?.(payload)

      if (!result) {
        setError('Language model controls are unavailable.')
        return
      }
      if (!result.ok) {
        setError(result.error ?? `Failed to connect ${displayName}.`)
        return
      }

      const connectedModel = result.status.model || targetModel
      const toastMsg =
        result.message || `Successfully connected to "${displayName} - ${connectedModel}"`
      onConnected(result.status, toastMsg)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to connect ${displayName}.`)
    } finally {
      setIsConnecting(false)
    }
  }

  const handleConfirmDisconnect = async (): Promise<void> => {
    if (busy) return
    setError(null)
    setIsDisconnecting(true)
    try {
      const result = await window.kestrel?.disconnectLanguageModel?.({
        provider: providerId,
        fallbackProvider: isActiveProvider ? selectedFallback : undefined
      })
      if (!result) {
        setError('Language model controls are unavailable.')
        return
      }
      if (!result.ok) {
        setError(result.error ?? `Failed to disconnect ${displayName}.`)
        return
      }

      const fallbackName = selectedFallback
        ? fallbackOptions.find((item) => item.id === selectedFallback)?.name
        : undefined
      const toastMsg =
        result.message ??
        (isActiveProvider && fallbackName ? `Switched to ${fallbackName}` : null)
      onDisconnected(result.status, toastMsg)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to disconnect ${displayName}.`)
    } finally {
      setIsDisconnecting(false)
    }
  }

  return (
    <ModelModalShell
      isOpen={isOpen}
      title={modalTitle}
      subtitle={modalSubtitle}
      logoProvider={logoProvider}
      logoAlt={displayName}
      onClose={onClose}
      isDarkMode={isDarkMode}
      portal={portal}
      disableClose={busy}
    >
