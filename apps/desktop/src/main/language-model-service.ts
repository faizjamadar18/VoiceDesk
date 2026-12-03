import {
  BUILT_IN_LANGUAGE_PROVIDER_IDS,
  capabilityKey,
  getCatalogModelsForProvider,
  getDefaultLanguageModel,
  getLanguageProviderDisplayName,
  IPC,
  isCustomLanguageProviderId,
  isLanguageModelProviderId,
  isLearnedTextOnly,
  type ConnectGroqLanguageModelInput,
  type ConnectLanguageModelInput,
  type CustomApiFormat,
  type DisconnectLanguageModelInput,
  type FetchOpenRouterModelsResult,
  type LanguageModelActionResult,
  type LanguageModelProviderId,
  type LanguageModelSettings,
  type LanguageModelStatus,
  type LanguageProviderStatusEntry,
  type SavedLanguageProviderConfig
} from '../shared/types'
import {
  fetchOpenRouterModels as fetchOpenRouterModelsFromApi,
  formatProviderConnectionError,
  getCachedOpenRouterModels,
  getOpenRouterModelMetadata,
  testProviderConnection,
  type FetchLike,
  type ProviderConnectionTestResult
} from './language-providers'
import {
  languageProviderKeySlot,
  maskApiKey,
  type ProviderKeyStore
} from './provider-key-store'
import type { SettingsStore } from './settings-store'

export const GROQ_LANGUAGE_MODEL_NOT_CONNECTED_MESSAGE =
  'Groq Language Model is not connected. Open Language models and connect your Groq API key first.'

export const LANGUAGE_MODEL_NOT_CONNECTED_MESSAGE =
  'Language model is not connected. Open Language models and connect an AI provider first.'

const ERROR_NO_API_KEY = 'Please enter an API key'
const ERROR_CUSTOM_NAME_REQUIRED = 'Name is required for custom API'
const ERROR_CUSTOM_BASE_URL_REQUIRED = 'Base URL is required for custom API'
const ERROR_INVALID_BASE_URL = 'Enter a valid http:// or https:// Base URL.'
const ERROR_MODEL_REQUIRED = 'Enter a model ID'

export interface ActiveLanguageModelConfig {
  provider?: LanguageModelProviderId
  apiKey: string
  model: string
  /** @deprecated Temporary compatibility field until Task 2 updates AssistantService. */
  visionModel: string
  baseUrl?: string
  customName?: string
  customApiFormat?: CustomApiFormat
  acceptsImages?: boolean
  openRouterSupportsTemperature?: boolean
  openRouterInputModalities?: string[] | null
  learnedTextOnlyModels?: Record<string, number>
}

export interface LanguageModelServiceOptions {
  keyStore: ProviderKeyStore
  settingsStore: SettingsStore
  fetch?: FetchLike
}

export interface IpcMainLike {
  handle(
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ): void
}

export interface WebContentsWindowLike {
  isDestroyed(): boolean
  webContents: {
    isDestroyed(): boolean
    send(channel: string, ...args: unknown[]): void
  }
}

/** Map connection errors into clean user-facing strings without leaking secrets. */
export function formatGroqConnectionError(error: unknown): string {
  return formatProviderConnectionError(error)
}

/**
 * Manages multi-provider Language Model BYOK state across encrypted
 * `ProviderKeyStore` and non-secret `SettingsStore`, with live connection testing.
 */
export class LanguageModelService {
  private readonly keyStore: ProviderKeyStore
  private readonly settingsStore: SettingsStore
  private readonly fetchImpl?: FetchLike
  private readonly listeners = new Set<(status: LanguageModelStatus) => void>()

  constructor(options: LanguageModelServiceOptions) {
    this.keyStore = options.keyStore
    this.settingsStore = options.settingsStore
    this.fetchImpl = options.fetch
  }

  onChange(listener: (status: LanguageModelStatus) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getStatus(): LanguageModelStatus {
    const languageModel = this.settingsStore.load().languageModel
    const storedKey = this.keyStore.getKey(LANGUAGE_GROQ_SLOT)
    const connected = languageModel.connected === true && storedKey !== null

    return {
      provider: 'groq',
      connected,
      model: languageModel.model.trim() || DEFAULT_GROQ_MODEL,
      availableModels: GROQ_LANGUAGE_MODELS.map((option) => ({ ...option })),
      maskedKey: connected ? maskApiKey(storedKey) : null,
      visionModel: DEFAULT_VISION_MODEL,
      hasReusableSpeechGroqKey: this.keyStore.hasReusableGroqKey(LANGUAGE_GROQ_SLOT)
    }
  }

  getActiveConfig(): ActiveLanguageModelConfig | null {
    const languageModel = this.settingsStore.load().languageModel
    if (languageModel.connected !== true) {
      return null
    }
    const apiKey = this.keyStore.getKey(LANGUAGE_GROQ_SLOT)
    if (apiKey === null) {
      return null
    }
    return {
      apiKey,
      model: languageModel.model.trim() || DEFAULT_GROQ_MODEL,
      visionModel: DEFAULT_VISION_MODEL
    }
  }

  async testAndConnectGroq(
    input: ConnectGroqLanguageModelInput
  ): Promise<LanguageModelActionResult> {
    const candidateKey = this.resolveCandidateKey(input)
    if (candidateKey === null) {
      return {
        ok: false,
        status: this.getStatus(),
        error: ERROR_NO_API_KEY
      }
    }

    const targetModel =
      typeof input.model === 'string' && input.model.trim()
        ? input.model.trim()
        : DEFAULT_GROQ_MODEL

    const client = new GroqClient(candidateKey, {
      model: targetModel,
      fetch: this.fetchImpl
    })

    try {
      await client.testConnection()
    } catch (error) {
      return {
        ok: false,
        status: this.getStatus(),
        error: formatGroqConnectionError(error)
      }
    }

    this.keyStore.setKey(LANGUAGE_GROQ_SLOT, candidateKey)
    this.settingsStore.save({
      languageModel: {
        provider: 'groq',
        connected: true,
        model: targetModel,
        visionModel: DEFAULT_VISION_MODEL
      }
    })

    const status = this.getStatus()
    this.notify(status)

    return {
      ok: true,
      status,
      message: `Successfully connected to "${targetModel}"`
    }
  }

  async disconnectGroq(): Promise<LanguageModelActionResult> {
    this.keyStore.clearKey(LANGUAGE_GROQ_SLOT)
    const current = this.settingsStore.load().languageModel
    this.settingsStore.save({
      languageModel: {
        provider: 'groq',
        connected: false,
        model: current.model.trim() || DEFAULT_GROQ_MODEL,
        visionModel: DEFAULT_VISION_MODEL
      }
    })

    const status = this.getStatus()
    this.notify(status)

    return {
      ok: true,
      status
    }
  }

  private resolveCandidateKey(input: ConnectGroqLanguageModelInput): string | null {
    const explicitKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
    if (explicitKey) {
      return explicitKey
    }

    if (input.reuseSavedGroqKey) {
      return this.keyStore.findReusableGroqKey(LANGUAGE_GROQ_SLOT)
    }

    const savedKey = this.keyStore.getKey(LANGUAGE_GROQ_SLOT)
    const isConnected = this.settingsStore.load().languageModel.connected === true
    if (isConnected && savedKey !== null) {
      return savedKey
    }

    return null
  }

  private notify(status: LanguageModelStatus): void {
    for (const listener of this.listeners) {
      listener(status)
    }
  }
}

function normalizeConnectInput(raw: unknown): ConnectGroqLanguageModelInput {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { model: DEFAULT_GROQ_MODEL }
  }
  const record = raw as Record<string, unknown>
  return {
    apiKey: typeof record.apiKey === 'string' ? record.apiKey : undefined,
    model: typeof record.model === 'string' ? record.model : DEFAULT_GROQ_MODEL,
    reuseSavedGroqKey: record.reuseSavedGroqKey === true
  }
}

/** Wire Language Model IPC handlers and broadcast updates to live windows. */
export function registerLanguageModelIpc(
  ipcMain: IpcMainLike,
  service: LanguageModelService,
  getWindows: () => Array<WebContentsWindowLike | null | undefined>
): () => void {
  ipcMain.handle(IPC.languageModelGetStatus, () => service.getStatus())
  ipcMain.handle(IPC.languageModelConnectGroq, (_event, input) =>
    service.testAndConnectGroq(normalizeConnectInput(input))
  )
  ipcMain.handle(IPC.languageModelDisconnectGroq, () => service.disconnectGroq())

  return service.onChange((status) => {
    for (const win of getWindows()) {
      if (!win || win.isDestroyed() || win.webContents.isDestroyed()) continue
      win.webContents.send(IPC.languageModelChanged, status)
    }
  })
}
