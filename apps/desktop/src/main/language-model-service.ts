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
    const settings = this.settingsStore.load().languageModel
    const providers = this.buildProvidersStatusMap(settings)
    const activeProvider = settings.provider
    const activeEntry = providers[activeProvider]
    const activeModel = activeEntry?.model || getDefaultLanguageModel(activeProvider)
    const activeConnected = activeEntry?.connected ?? false
    const cachedOpenRouter =
      activeProvider === 'openrouter' ? getCachedOpenRouterModels() : null

    return {
      provider: activeProvider,
      connected: activeConnected,
      model: activeModel,
      availableModels: getCatalogModelsForProvider(activeProvider, cachedOpenRouter),
      maskedKey: activeConnected ? (activeEntry?.maskedKey ?? null) : null,
      visionModel: activeModel,
      hasReusableSpeechGroqKey: this.keyStore.hasReusableGroqKey('language:groq'),
      ...(activeEntry?.baseUrl ? { baseUrl: activeEntry.baseUrl } : {}),
      ...(activeEntry?.customName ? { customName: activeEntry.customName } : {}),
      ...(activeEntry?.customApiFormat
        ? { customApiFormat: activeEntry.customApiFormat }
        : {}),
      ...(typeof activeEntry?.acceptsImages === 'boolean'
        ? { acceptsImages: activeEntry.acceptsImages }
        : {}),
      providers,
      customApiEntries: settings.customApiEntries.map((entry) => ({ ...entry })),
      learnedTextOnlyModels: { ...settings.learnedTextOnlyModels }
    }
  }

  getActiveConfig(): ActiveLanguageModelConfig | null {
    const settings = this.settingsStore.load().languageModel
    const provider = settings.provider
    if (settings.connected !== true) {
      return null
    }

    const isCustom = isCustomProvider(provider)
    const storedKey = this.keyStore.getKey(languageProviderKeySlot(provider))
    if (!isCustom && storedKey === null) {
      return null
    }

    const saved = settings.configs[provider]
    const baseUrl = saved?.baseUrl ?? settings.baseUrl
    if (isCustom && !(baseUrl && baseUrl.trim())) {
      return null
    }

    const model = (saved?.model || settings.model).trim() || getDefaultLanguageModel(provider)
    const customApiFormat = saved?.customApiFormat ?? settings.customApiFormat
    const acceptsImages =
      typeof saved?.acceptsImages === 'boolean'
        ? saved.acceptsImages
        : settings.acceptsImages
    const customName = isCustomLanguageProviderId(provider)
      ? settings.customApiEntries.find((entry) => entry.id === provider)?.name
      : undefined
    const openRouterMeta =
      provider === 'openrouter' ? getOpenRouterModelMetadata(model) : null

    return {
      provider,
      apiKey: storedKey ?? '',
      model,
      visionModel: model,
      ...(baseUrl ? { baseUrl } : {}),
      ...(customName ? { customName } : {}),
      ...(customApiFormat ? { customApiFormat } : {}),
      ...(typeof acceptsImages === 'boolean' ? { acceptsImages } : {}),
      ...(openRouterMeta
        ? {
            openRouterSupportsTemperature: openRouterMeta.supportsTemperature,
            openRouterInputModalities: openRouterMeta.inputModalities
          }
        : {}),
      learnedTextOnlyModels: { ...settings.learnedTextOnlyModels }
    }
  }

  async testAndConnect(
    input: ConnectLanguageModelInput
  ): Promise<LanguageModelActionResult> {
    const provider = input.provider
    if (!isLanguageModelProviderId(provider)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: 'Unsupported language model provider.'
      }
    }

    const current = this.settingsStore.load().languageModel
    const isDynamicCustom = isCustomLanguageProviderId(provider)
    const isCustom = isCustomProvider(provider)
    const existingConfig = current.configs[provider]
    const existingEntry = isDynamicCustom
      ? current.customApiEntries.find((entry) => entry.id === provider)
      : undefined

    const resolvedCustomName =
      typeof input.customName === 'string' && input.customName.trim()
        ? input.customName.trim()
        : existingEntry?.name ?? ''
    if (isDynamicCustom && !resolvedCustomName) {
      return { ok: false, status: this.getStatus(), error: ERROR_CUSTOM_NAME_REQUIRED }
    }

    const baseUrl =
      typeof input.baseUrl === 'string'
        ? input.baseUrl.trim().replace(/\/+$/, '')
        : existingConfig?.baseUrl ?? (current.provider === provider ? current.baseUrl ?? '' : '')
    if (isCustom) {
      if (!baseUrl) {
        return { ok: false, status: this.getStatus(), error: ERROR_CUSTOM_BASE_URL_REQUIRED }
      }
      if (!isValidHttpUrl(baseUrl)) {
        return { ok: false, status: this.getStatus(), error: ERROR_INVALID_BASE_URL }
      }
    }

    const trimmedModel = typeof input.model === 'string' ? input.model.trim() : ''
    const targetModel = trimmedModel || getDefaultLanguageModel(provider)
    if (!targetModel) {
      return { ok: false, status: this.getStatus(), error: ERROR_MODEL_REQUIRED }
    }

    const candidateKey = this.resolveCandidateKey(provider, input, current)
    if (!isCustom && !candidateKey) {
      return { ok: false, status: this.getStatus(), error: ERROR_NO_API_KEY }
    }

    let testResult: ProviderConnectionTestResult
    try {
      testResult = await testProviderConnection(
        {
          provider,
          apiKey: candidateKey,
          model: targetModel,
          ...(isCustom ? { baseUrl } : {}),
          customApiFormat: input.customApiFormat ?? existingConfig?.customApiFormat,
          acceptsImages:
            typeof input.acceptsImages === 'boolean'
              ? input.acceptsImages
              : existingConfig?.acceptsImages
        },
        this.fetchImpl
      )
    } catch (error) {
      return {
        ok: false,
        status: this.getStatus(),
        error: formatProviderConnectionError(error)
      }
    }

    const slot = languageProviderKeySlot(provider)
    if (candidateKey) {
      this.keyStore.setKey(slot, candidateKey)
    } else if (isCustom) {
      this.keyStore.clearKey(slot)
    }

    const resolvedFormat =
      testResult.customApiFormat ?? input.customApiFormat ?? existingConfig?.customApiFormat
    const resolvedAcceptsImages =
      typeof input.acceptsImages === 'boolean'
        ? input.acceptsImages
        : existingConfig?.acceptsImages

    const nextConfigs = snapshotActiveConfig(current)
    const savedConfig: SavedLanguageProviderConfig = {
      provider,
      connected: true,
      model: targetModel,
      ...(isCustom && baseUrl ? { baseUrl } : {}),
      ...(isCustom && resolvedFormat ? { customApiFormat: resolvedFormat } : {}),
      ...(typeof resolvedAcceptsImages === 'boolean'
        ? { acceptsImages: resolvedAcceptsImages }
        : {})
    }
    nextConfigs[provider] = savedConfig

    const nextEntries = isDynamicCustom
      ? upsertCustomApiEntry(current.customApiEntries, provider, resolvedCustomName)
      : current.customApiEntries

    const nextLearned = { ...current.learnedTextOnlyModels }
    delete nextLearned[capabilityKey(provider, targetModel)]

    this.settingsStore.save({
      languageModel: {
        provider,
        connected: true,
        model: targetModel,
        ...(isCustom && baseUrl ? { baseUrl } : {}),
        ...(isCustom && resolvedFormat ? { customApiFormat: resolvedFormat } : {}),
        ...(typeof resolvedAcceptsImages === 'boolean'
          ? { acceptsImages: resolvedAcceptsImages }
          : {}),
        configs: nextConfigs,
        customApiEntries: nextEntries,
        learnedTextOnlyModels: nextLearned
      }
    })

    const status = this.getStatus()
    this.notify(status)

    const displayName = getLanguageProviderDisplayName(provider, nextEntries)
    return {
      ok: true,
      status,
      message: `Successfully connected to "${displayName} - ${targetModel}"`
    }
  }

  async testAndConnectGroq(
    input: ConnectGroqLanguageModelInput
  ): Promise<LanguageModelActionResult> {
    return this.testAndConnect({
      provider: 'groq',
      apiKey: input.apiKey,
      model: input.model,
      reuseSavedGroqKey: input.reuseSavedGroqKey
    })
  }

  switchProvider(provider: LanguageModelProviderId): LanguageModelActionResult {
    if (!isLanguageModelProviderId(provider)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: 'Unsupported language model provider.'
      }
    }

    const current = this.settingsStore.load().languageModel
    const nextConfigs = snapshotActiveConfig(current)
    const targetConfig = nextConfigs[provider]

    if (!targetConfig || !this.isConfigUsable(provider, targetConfig)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: 'Provider is not connected.'
      }
    }

    const targetModel = targetConfig.model.trim() || getDefaultLanguageModel(provider)
    const isCustom = isCustomProvider(provider)

    this.settingsStore.save({
      languageModel: {
        provider,
        connected: true,
        model: targetModel,
        ...(isCustom && targetConfig.baseUrl ? { baseUrl: targetConfig.baseUrl } : {}),
        ...(isCustom && targetConfig.customApiFormat
          ? { customApiFormat: targetConfig.customApiFormat }
          : {}),
        ...(typeof targetConfig.acceptsImages === 'boolean'
          ? { acceptsImages: targetConfig.acceptsImages }
          : {}),
        configs: nextConfigs,
        customApiEntries: current.customApiEntries,
        learnedTextOnlyModels: current.learnedTextOnlyModels
      }
    })

    const status = this.getStatus()
    this.notify(status)

    const displayName = getLanguageProviderDisplayName(provider, current.customApiEntries)
    return {
      ok: true,
      status,
      message: `Switched to ${displayName}`
    }
  }

  async disconnect(
    input: DisconnectLanguageModelInput
  ): Promise<LanguageModelActionResult> {
    const target = input.provider
    if (!isLanguageModelProviderId(target)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: 'Unsupported language model provider.'
      }
    }

    this.keyStore.clearKey(languageProviderKeySlot(target))
    const current = this.settingsStore.load().languageModel
    const nextConfigs = snapshotActiveConfig(current)
    let nextEntries = [...current.customApiEntries]

    if (isCustomLanguageProviderId(target)) {
      delete nextConfigs[target]
      nextEntries = nextEntries.filter((entry) => entry.id !== target)
    } else {
      const existing = nextConfigs[target]
      nextConfigs[target] = {
        ...(existing ?? {
          provider: target,
          model: getDefaultLanguageModel(target)
        }),
        provider: target,
        connected: false
      }
    }

    let nextSettings: LanguageModelSettings
    if (current.provider === target) {
      const fallback = input.fallbackProvider
      const fallbackConfig =
        fallback && fallback !== target && isLanguageModelProviderId(fallback)
          ? nextConfigs[fallback]
          : undefined

      if (fallback && fallbackConfig && this.isConfigUsable(fallback, fallbackConfig)) {
        const isFallbackCustom = isCustomProvider(fallback)
        nextSettings = {
          provider: fallback,
          connected: true,
          model: fallbackConfig.model.trim() || getDefaultLanguageModel(fallback),
          ...(isFallbackCustom && fallbackConfig.baseUrl
            ? { baseUrl: fallbackConfig.baseUrl }
            : {}),
          ...(isFallbackCustom && fallbackConfig.customApiFormat
            ? { customApiFormat: fallbackConfig.customApiFormat }
            : {}),
          ...(typeof fallbackConfig.acceptsImages === 'boolean'
            ? { acceptsImages: fallbackConfig.acceptsImages }
            : {}),
          configs: nextConfigs,
          customApiEntries: nextEntries,
          learnedTextOnlyModels: current.learnedTextOnlyModels
        }
      } else if (isCustomLanguageProviderId(target)) {
        const groqModel = nextConfigs.groq?.model || getDefaultLanguageModel('groq')
        nextSettings = {
          provider: 'groq',
          connected: false,
          model: groqModel,
          configs: nextConfigs,
          customApiEntries: nextEntries,
          learnedTextOnlyModels: current.learnedTextOnlyModels
        }
      } else {
        const existingTarget = nextConfigs[target]
        nextSettings = {
          provider: target,
          connected: false,
          model: existingTarget?.model || current.model.trim() || getDefaultLanguageModel(target),
          ...(existingTarget?.baseUrl ? { baseUrl: existingTarget.baseUrl } : {}),
          ...(existingTarget?.customApiFormat
            ? { customApiFormat: existingTarget.customApiFormat }
            : {}),
          ...(typeof existingTarget?.acceptsImages === 'boolean'
            ? { acceptsImages: existingTarget.acceptsImages }
            : {}),
          configs: nextConfigs,
          customApiEntries: nextEntries,
          learnedTextOnlyModels: current.learnedTextOnlyModels
        }
      }
    } else {
      nextSettings = {
        ...current,
        configs: nextConfigs,
        customApiEntries: nextEntries
      }
    }

    this.settingsStore.save({ languageModel: nextSettings })

    const status = this.getStatus()
    this.notify(status)

    return {
      ok: true,
      status
    }
  }

  async disconnectGroq(): Promise<LanguageModelActionResult> {
    return this.disconnect({ provider: 'groq' })
  }

  learnTextOnlyModel(provider: LanguageModelProviderId, model: string): void {
    const trimmedModel = typeof model === 'string' ? model.trim() : ''
    if (!provider || !trimmedModel || provider === 'gemini' || provider === 'anthropic') {
      return
    }
    const current = this.settingsStore.load().languageModel
    if (isLearnedTextOnly(current.learnedTextOnlyModels, provider, trimmedModel)) {
      return
    }
    const key = capabilityKey(provider, trimmedModel)
    this.settingsStore.save({
      languageModel: {
        ...current,
        learnedTextOnlyModels: {
          ...current.learnedTextOnlyModels,
          [key]: Date.now()
        }
      }
    })
    this.notify(this.getStatus())
  }

  async fetchOpenRouterModels(forceRefresh = false): Promise<FetchOpenRouterModelsResult> {
    try {
      const models = await fetchOpenRouterModelsFromApi(this.fetchImpl, { forceRefresh })
      return { ok: true, models }
    } catch (error) {
      return {
        ok: false,
        models: getCatalogModelsForProvider('openrouter'),
        error: formatProviderConnectionError(error)
      }
    }
  }

  private buildProvidersStatusMap(
    settings: LanguageModelSettings
  ): Record<string, LanguageProviderStatusEntry> {
    const map: Record<string, LanguageProviderStatusEntry> = {}

    const addEntry = (id: LanguageModelProviderId, customName?: string): void => {
      const saved =
        settings.configs[id] ??
        (settings.provider === id
          ? {
              provider: id,
              connected: settings.connected,
              model: settings.model,
              ...(settings.baseUrl ? { baseUrl: settings.baseUrl } : {}),
              ...(settings.customApiFormat
                ? { customApiFormat: settings.customApiFormat }
                : {}),
              ...(typeof settings.acceptsImages === 'boolean'
                ? { acceptsImages: settings.acceptsImages }
                : {})
            }
          : undefined)

      const storedKey = this.keyStore.getKey(languageProviderKeySlot(id))
      const isCustom = isCustomProvider(id)
      const baseUrl = saved?.baseUrl
      const connected = isCustom
        ? Boolean(saved?.connected === true && baseUrl && baseUrl.trim())
        : Boolean(saved?.connected === true && storedKey !== null)

      map[id] = {
        provider: id,
        connected,
        model: saved?.model?.trim() || getDefaultLanguageModel(id),
        maskedKey: connected && storedKey !== null ? maskApiKey(storedKey) : null,
        hasSavedKey: storedKey !== null,
        ...(baseUrl ? { baseUrl } : {}),
        ...(customName ? { customName } : {}),
        ...(saved?.customApiFormat ? { customApiFormat: saved.customApiFormat } : {}),
        ...(typeof saved?.acceptsImages === 'boolean'
          ? { acceptsImages: saved.acceptsImages }
          : {})
      }
    }

    for (const id of BUILT_IN_LANGUAGE_PROVIDER_IDS) {
      addEntry(id)
    }

    for (const entry of settings.customApiEntries) {
      addEntry(entry.id, entry.name)
    }

    if (isCustomLanguageProviderId(settings.provider) && !(settings.provider in map)) {
      addEntry(settings.provider, 'Custom API')
    }

    return map
  }

  private isConfigUsable(
    provider: LanguageModelProviderId,
    config: SavedLanguageProviderConfig
  ): boolean {
    if (config.connected !== true) return false
    if (isCustomProvider(provider)) {
      return Boolean(config.baseUrl && config.baseUrl.trim())
    }
    return this.keyStore.getKey(languageProviderKeySlot(provider)) !== null
  }

  private resolveCandidateKey(
    provider: LanguageModelProviderId,
    input: ConnectLanguageModelInput,
    current: LanguageModelSettings
  ): string {
    const isCustom = isCustomProvider(provider)
    if (input.removeApiKey === true && isCustom) {
      return ''
    }

    const explicitKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
    if (explicitKey) {
      return explicitKey
    }

    const slot = languageProviderKeySlot(provider)
    if (provider === 'groq' && input.reuseSavedGroqKey) {
      return this.keyStore.findReusableGroqKey(slot) ?? ''
    }

    const existingConfig = current.configs[provider]
    const wasConnected =
      existingConfig?.connected === true ||
      (current.provider === provider && current.connected === true)
    const savedKey = this.keyStore.getKey(slot)
    if (wasConnected && savedKey !== null) {
      return savedKey
    }

    return ''
  }

  private notify(status: LanguageModelStatus): void {
    for (const listener of this.listeners) {
      listener(status)
    }
  }
}

function isCustomProvider(provider: string): boolean {
  return provider === 'custom' || isCustomLanguageProviderId(provider)
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function snapshotActiveConfig(
  settings: LanguageModelSettings
): Record<string, SavedLanguageProviderConfig> {
  const next: Record<string, SavedLanguageProviderConfig> = { ...settings.configs }
  const active = settings.provider
  if (!(active in next) && settings.connected) {
    next[active] = {
      provider: active,
      connected: settings.connected,
      model: settings.model,
      ...(settings.baseUrl ? { baseUrl: settings.baseUrl } : {}),
      ...(settings.customApiFormat ? { customApiFormat: settings.customApiFormat } : {}),
      ...(typeof settings.acceptsImages === 'boolean'
        ? { acceptsImages: settings.acceptsImages }
        : {})
    }
  }
  return next
}

function upsertCustomApiEntry(
  entries: LanguageModelSettings['customApiEntries'],
  id: `custom_${string}`,
  name: string
): LanguageModelSettings['customApiEntries'] {
  const exists = entries.some((entry) => entry.id === id)
  if (exists) {
    return entries.map((entry) => (entry.id === id ? { ...entry, name } : { ...entry }))
  }
  return [...entries.map((entry) => ({ ...entry })), { id, name }]
}

function normalizeConnectInput(raw: unknown): ConnectLanguageModelInput {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { provider: 'groq', model: getDefaultLanguageModel('groq') }
  }
  const record = raw as Record<string, unknown>
  const provider: LanguageModelProviderId = isLanguageModelProviderId(record.provider)
    ? record.provider
    : ('invalid' as LanguageModelProviderId)
  return {
    provider,
    apiKey: typeof record.apiKey === 'string' ? record.apiKey : undefined,
    model: typeof record.model === 'string' ? record.model : '',
    baseUrl: typeof record.baseUrl === 'string' ? record.baseUrl : undefined,
    customName: typeof record.customName === 'string' ? record.customName : undefined,
    customApiFormat:
      record.customApiFormat === 'completions' || record.customApiFormat === 'responses'
        ? record.customApiFormat
        : undefined,
    acceptsImages:
      typeof record.acceptsImages === 'boolean' ? record.acceptsImages : undefined,
    removeApiKey: record.removeApiKey === true,
    reuseSavedGroqKey: record.reuseSavedGroqKey === true
  }
}

function normalizeConnectGroqInput(raw: unknown): ConnectGroqLanguageModelInput {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { model: getDefaultLanguageModel('groq') }
  }
  const record = raw as Record<string, unknown>
  return {
    apiKey: typeof record.apiKey === 'string' ? record.apiKey : undefined,
    model: typeof record.model === 'string' ? record.model : getDefaultLanguageModel('groq'),
    reuseSavedGroqKey: record.reuseSavedGroqKey === true
  }
}

function normalizeDisconnectInput(raw: unknown): DisconnectLanguageModelInput {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { provider: 'groq' }
  }
  const record = raw as Record<string, unknown>
  const provider: LanguageModelProviderId = isLanguageModelProviderId(record.provider)
    ? record.provider
    : ('invalid' as LanguageModelProviderId)
  const fallbackProvider =
    record.fallbackProvider === null
      ? null
      : isLanguageModelProviderId(record.fallbackProvider)
        ? record.fallbackProvider
        : undefined
  return { provider, fallbackProvider }
}

/** Wire Language Model IPC handlers and broadcast updates to live windows. */
export function registerLanguageModelIpc(
  ipcMain: IpcMainLike,
  service: LanguageModelService,
  getWindows: () => Array<WebContentsWindowLike | null | undefined>
): () => void {
  ipcMain.handle(IPC.languageModelGetStatus, () => service.getStatus())
  ipcMain.handle(IPC.languageModelConnect, (_event, input) =>
    service.testAndConnect(normalizeConnectInput(input))
  )
  ipcMain.handle(IPC.languageModelSwitch, (_event, provider) =>
    service.switchProvider(
      isLanguageModelProviderId(provider)
        ? provider
        : ('invalid' as LanguageModelProviderId)
    )
  )
  ipcMain.handle(IPC.languageModelDisconnect, (_event, input) =>
    service.disconnect(normalizeDisconnectInput(input))
  )
  ipcMain.handle(IPC.languageModelFetchOpenRouterModels, (_event, forceRefresh) =>
    service.fetchOpenRouterModels(forceRefresh === true)
  )
  ipcMain.handle(IPC.languageModelConnectGroq, (_event, input) =>
    service.testAndConnectGroq(normalizeConnectGroqInput(input))
  )
  ipcMain.handle(IPC.languageModelDisconnectGroq, () => service.disconnectGroq())

  return service.onChange((status) => {
    for (const win of getWindows()) {
      if (!win || win.isDestroyed() || win.webContents.isDestroyed()) continue
      win.webContents.send(IPC.languageModelChanged, status)
    }
  })
}
