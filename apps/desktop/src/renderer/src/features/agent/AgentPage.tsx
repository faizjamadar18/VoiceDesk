import { useCallback, useEffect, useRef, useState } from 'react'
import type { JSX } from 'react'
import {
  getAgentVoiceOptionById,
  getAgentVoiceSpeedPreset
} from '../../../../shared/agent-voices'
import {
  DEFAULT_NATIVE_ACTION_TOGGLES,
  isWiredNativeActionId,
  normalizeAgentMemorySettings,
  normalizeNativeActionToggles,
  type AgentMemorySettings,
  type KestrelSettings,
  type NativeActionStatus,
  type NativeActionToggles
} from '../../../../shared/types'
import { AboutYouSection } from './AboutYouSection'
import { ActionDetailModal } from './ActionDetailModal'
import { ActionsSection } from './ActionsSection'
import { AgentVoiceSection } from './AgentVoiceSection'
import { AGENT_SPEED_OPTIONS, DEFAULT_AGENT_SETTINGS } from './dummy-data'
import type {
  AgentActionId,
  AgentActionItem,
  AgentPageProps,
  AgentSettings,
  AgentSpeedPreset,
  UserProfile
} from './types'

function applyWiredActionStatuses(
  actions: AgentActionItem[],
  statuses: readonly NativeActionStatus[]
): AgentActionItem[] {
  const byId = new Map<string, NativeActionStatus>(statuses.map((s) => [s.id, s]))
  return actions.map((action) => {
    if (!isWiredNativeActionId(action.id)) return action
    const status = byId.get(action.id)
    if (!status) return action
    return {
      ...action,
      enabled: status.enabled,
      available: status.available
    }
  })
}

function applyWiredActionToggles(
  actions: AgentActionItem[],
  toggles: NativeActionToggles,
  platformSupported = true
): AgentActionItem[] {
  const normalized = normalizeNativeActionToggles(toggles)
  return actions.map((action) => {
    if (!isWiredNativeActionId(action.id)) return action
    return {
      ...action,
      enabled: Boolean(normalized[action.id]) && platformSupported,
      available: platformSupported
    }
  })
}

function extractWiredActionToggles(actions: readonly AgentActionItem[]): NativeActionToggles {
  const result: NativeActionToggles = { ...DEFAULT_NATIVE_ACTION_TOGGLES }
  for (const action of actions) {
    if (isWiredNativeActionId(action.id)) {
      result[action.id] = action.enabled
    }
  }
  return result
}

function mapAgentMemoryToState(
  prev: AgentSettings,
  memory: AgentMemorySettings,
  options: { syncProfile?: boolean } = {}
): AgentSettings {
  const normalized = normalizeAgentMemorySettings(memory)
  const syncProfile = options.syncProfile !== false
  return {
    ...prev,
    preferencesMd: normalized.preferencesMd,
    previousPreferencesMd: normalized.previousPreferencesMd,
    userProfile: {
      ...prev.userProfile,
      firstName: syncProfile ? normalized.firstName : prev.userProfile.firstName,
      lastName: syncProfile ? normalized.lastName : prev.userProfile.lastName,
      preferencesMd: normalized.preferencesMd,
      hasPreviousPreferences: normalized.previousPreferencesMd !== null
    }
  }
}

export function AgentPage({
  initialSettings,
  onSaveSettings,
  onToggleAction,
  onAddMemory,
  onDeleteMemory,
  onToggleMemoryCore,
  onUpdateUserProfile,
  onSavePreferences,
  onUndoPreferences,
  onSelectVoice,
  onSelectSpeed,
  onToggleVoiceConfirmation
}: AgentPageProps): JSX.Element {
  const initialPreferencesMd =
    initialSettings?.preferencesMd !== undefined
      ? initialSettings.preferencesMd
      : (initialSettings?.userProfile?.preferencesMd ??
        DEFAULT_AGENT_SETTINGS.preferencesMd)
  const initialPreviousPreferencesMd =
    initialSettings?.previousPreferencesMd !== undefined
      ? initialSettings.previousPreferencesMd
      : DEFAULT_AGENT_SETTINGS.previousPreferencesMd
  const initialHasPreviousPreferences =
    initialSettings?.userProfile?.hasPreviousPreferences ??
    initialPreviousPreferencesMd !== null

  const [settings, setSettings] = useState<AgentSettings>({
    ...DEFAULT_AGENT_SETTINGS,
    ...initialSettings,
    userProfile: {
      ...DEFAULT_AGENT_SETTINGS.userProfile,
      ...initialSettings?.userProfile,
      preferencesMd: initialPreferencesMd,
      hasPreviousPreferences: initialHasPreviousPreferences
    },
    preferencesMd: initialPreferencesMd,
    previousPreferencesMd: initialPreviousPreferencesMd,
    memories: initialSettings?.memories ?? DEFAULT_AGENT_SETTINGS.memories,
    actions: initialSettings?.actions ?? DEFAULT_AGENT_SETTINGS.actions
  })

  const [selectedActionId, setSelectedActionId] = useState<AgentActionId | null>(null)
  const [screenPermissionNeeded, setScreenPermissionNeeded] = useState(false)
  const [actionsError, setActionsError] = useState<string | null>(null)
  const disposedRef = useRef(false)
  const memoryMutationSeqRef = useRef(0)
  const actionMutationSeqRef = useRef(0)
  const remindersMutationSeqRef = useRef(0)
  const platformSupportedRef = useRef(true)
  const profileRequestSeqRef = useRef(0)
  const pendingProfileCountRef = useRef(0)
  const preferencesRequestSeqRef = useRef(0)

  useEffect(() => {
    disposedRef.current = false
    return () => {
      disposedRef.current = true
    }
  }, [])

  const refreshNativeActions = useCallback(
    async (options: { clearError?: boolean; expectedSeq?: number } = {}): Promise<boolean> => {
      const clearError = options.clearError !== false
      const kestrel = typeof window !== 'undefined' ? window.kestrel : undefined
      if (typeof kestrel?.nativeActions?.list !== 'function') {
        return false
      }
      try {
        const result = await kestrel.nativeActions.list()
        if (disposedRef.current) return false
        platformSupportedRef.current = result.platformSupported
        if (result.success && result.actions) {
          if (
            options.expectedSeq === undefined ||
            options.expectedSeq === actionMutationSeqRef.current
          ) {
            setSettings((prev) => ({
              ...prev,
              actions: applyWiredActionStatuses(prev.actions, result.actions!)
            }))
            const screenAction = result.actions.find((a) => a.id === 'insertText')
            setScreenPermissionNeeded(
              Boolean(screenAction?.enabled) &&
                Boolean(result.screenRecordingPermission) &&
                result.screenRecordingPermission !== 'granted'
            )
          }
          if (clearError) {
            setActionsError(null)
          }
          return true
        }
        if (result.error && clearError) {
          setActionsError(result.error)
        }
        return false
      } catch (err) {
        if (!disposedRef.current && clearError) {
          setActionsError(err instanceof Error ? err.message : String(err))
        }
        return false
      }
    },
    []
  )

  useEffect(() => {
    if (initialSettings !== undefined) return
    let disposed = false
    const hydrationSeq = memoryMutationSeqRef.current
    const hydrationActionSeq = actionMutationSeqRef.current
    const hydrationRemindersSeq = remindersMutationSeqRef.current
    const kestrel =
      typeof window !== 'undefined' ? window.kestrel : undefined
    const hasGetAgentMemory = typeof kestrel?.getAgentMemory === 'function'
    const hasNativeActionsList = typeof kestrel?.nativeActions?.list === 'function'
    let agentMemoryHydrated = false
    let agentMemoryFailed = false
    let fallbackMemory: AgentMemorySettings | null = null
    let nativeActionsHydrated = false
    let nativeActionsFailed = false
    let fallbackActionToggles: NativeActionToggles | null = null

    const applyMainSettings = (
      loaded: Partial<KestrelSettings> | null | undefined,
      isLiveUpdate = false
    ): void => {
      if (!loaded || disposed) return
      const memory = loaded.agentMemory
      if (memory !== undefined) {
        fallbackMemory = memory
      }
      const actionToggles = loaded.nativeActionToggles
      if (actionToggles !== undefined) {
        fallbackActionToggles = normalizeNativeActionToggles(actionToggles)
      }
      if (isLiveUpdate && actionToggles !== undefined) {
        actionMutationSeqRef.current += 1
        if (normalizeNativeActionToggles(actionToggles).insertText === false) {
          setScreenPermissionNeeded(false)
        }
      }
      const hasRemindersSetting =
        'remindersEnabled' in loaded && loaded.remindersEnabled !== undefined
      if (isLiveUpdate && hasRemindersSetting) {
        remindersMutationSeqRef.current += 1
      }

      setSettings((prev) => {
        let next: AgentSettings = {
          ...prev,
          voiceId:
            'agentVoiceId' in loaded
              ? getAgentVoiceOptionById(loaded.agentVoiceId).id
              : prev.voiceId,
          voiceSpeed:
            'agentVoiceSpeed' in loaded
              ? getAgentVoiceSpeedPreset(loaded.agentVoiceSpeed).id
              : prev.voiceSpeed,
          voiceConfirmationEnabled:
            'agentVoiceEnabled' in loaded
              ? loaded.agentVoiceEnabled !== false
              : prev.voiceConfirmationEnabled
        }

        if (
          hasRemindersSetting &&
          (isLiveUpdate || remindersMutationSeqRef.current === hydrationRemindersSeq)
        ) {
          const remindersEnabled = loaded.remindersEnabled !== false
          next = {
            ...next,
            actions: next.actions.map((a) =>
              a.id === 'reminders' ? { ...a, enabled: remindersEnabled } : a
            )
          }
        }

        if (isLiveUpdate && memory !== undefined) {
          memoryMutationSeqRef.current += 1
          next = mapAgentMemoryToState(next, memory, {
            syncProfile: pendingProfileCountRef.current === 0
          })
        } else if (
          !isLiveUpdate &&
          memory !== undefined &&
          (!hasGetAgentMemory || agentMemoryFailed) &&
          !agentMemoryHydrated &&
          memoryMutationSeqRef.current === hydrationSeq
        ) {
          agentMemoryHydrated = true
          next = mapAgentMemoryToState(next, memory)
        }

        if (isLiveUpdate && actionToggles !== undefined) {
          next = {
            ...next,
            actions: applyWiredActionToggles(
              next.actions,
              actionToggles,
              platformSupportedRef.current
            )
          }
        } else if (
          !isLiveUpdate &&
          actionToggles !== undefined &&
          (!hasNativeActionsList || nativeActionsFailed) &&
          !nativeActionsHydrated &&
          actionMutationSeqRef.current === hydrationActionSeq
        ) {
          nativeActionsHydrated = true
          next = {
            ...next,
            actions: applyWiredActionToggles(
              next.actions,
              actionToggles,
              platformSupportedRef.current
            )
          }
        }

        return next
      })
    }

    if (typeof kestrel?.getSettings === 'function') {
      void Promise.resolve(kestrel.getSettings())
        .then((loaded) => applyMainSettings(loaded, false))
        .catch(() => undefined)
    }

    if (hasNativeActionsList) {
      void refreshNativeActions({ expectedSeq: hydrationActionSeq }).then((ok) => {
        if (disposed) return
        if (ok) {
          nativeActionsHydrated = true
          return
        }
        nativeActionsFailed = true
        if (
          !nativeActionsHydrated &&
          fallbackActionToggles &&
          actionMutationSeqRef.current === hydrationActionSeq
        ) {
          nativeActionsHydrated = true
          const toggles = fallbackActionToggles
          setSettings((prev) => ({
            ...prev,
            actions: applyWiredActionToggles(prev.actions, toggles, platformSupportedRef.current)
          }))
        }
      })
    }

    if (hasGetAgentMemory) {
      void Promise.resolve(kestrel.getAgentMemory())
        .then((memory) => {
          if (disposed || !memory) return
          if (memoryMutationSeqRef.current !== hydrationSeq) return
          agentMemoryHydrated = true
          setSettings((prev) => mapAgentMemoryToState(prev, memory))
        })
        .catch(() => {
          agentMemoryFailed = true
          if (
            disposed ||
            agentMemoryHydrated ||
            !fallbackMemory ||
            memoryMutationSeqRef.current !== hydrationSeq
          ) {
            return
          }
          agentMemoryHydrated = true
          setSettings((prev) => mapAgentMemoryToState(prev, fallbackMemory!))
        })
    }

    const unsubscribe = kestrel?.onSettingsChanged?.((next) => {
      applyMainSettings(next, true)
    })

    return () => {
      disposed = true
      unsubscribe?.()
    }
  }, [initialSettings, refreshNativeActions])

  const selectedAction = selectedActionId
    ? settings.actions.find((a) => a.id === selectedActionId) ?? null
    : null

  const updateSettings = (updater: (prev: AgentSettings) => AgentSettings): void => {
    setSettings((prev) => {
      const next = updater(prev)
      onSaveSettings?.(next)
      return next
    })
  }

  const handleSavePreferences = async (preferencesMd: string): Promise<void> => {
    const seq = ++preferencesRequestSeqRef.current
    memoryMutationSeqRef.current += 1
    const kestrel = typeof window !== 'undefined' ? window.kestrel : undefined

    if (typeof kestrel?.saveAgentMemory === 'function') {
      setSettings((prev) => ({
        ...prev,
        isSavingPreferences: true
      }))
      try {
        const saved = await kestrel.saveAgentMemory(preferencesMd)
        if (!disposedRef.current && seq === preferencesRequestSeqRef.current) {
          updateSettings((prev) => ({
            ...mapAgentMemoryToState(prev, saved, {
              syncProfile: pendingProfileCountRef.current === 0
            }),
            isSavingPreferences: false
          }))
        } else if (!disposedRef.current) {
          setSettings((prev) => ({ ...prev, isSavingPreferences: false }))
        }
        await onSavePreferences?.(preferencesMd)
      } catch (err) {
        if (!disposedRef.current && seq === preferencesRequestSeqRef.current) {
          setSettings((prev) => ({ ...prev, isSavingPreferences: false }))
        }
        throw err
      }
      return
    }

    await onSavePreferences?.(preferencesMd)
    updateSettings((prev) => ({
      ...prev,
      previousPreferencesMd: prev.preferencesMd ?? '',
      preferencesMd,
      userProfile: {
        ...prev.userProfile,
        preferencesMd,
        hasPreviousPreferences: true
      }
    }))
  }

  const handleUndoPreferences = async (): Promise<void> => {
    const seq = ++preferencesRequestSeqRef.current
    memoryMutationSeqRef.current += 1
    const kestrel = typeof window !== 'undefined' ? window.kestrel : undefined

    if (typeof kestrel?.undoAgentMemory === 'function') {
      setSettings((prev) => ({
        ...prev,
        isSavingPreferences: true
      }))
      try {
        const restored = await kestrel.undoAgentMemory()
        if (!disposedRef.current && seq === preferencesRequestSeqRef.current) {
          updateSettings((prev) => ({
            ...mapAgentMemoryToState(prev, restored, {
              syncProfile: pendingProfileCountRef.current === 0
            }),
            isSavingPreferences: false
          }))
        } else if (!disposedRef.current) {
          setSettings((prev) => ({ ...prev, isSavingPreferences: false }))
        }
        await onUndoPreferences?.()
      } catch (err) {
        if (!disposedRef.current && seq === preferencesRequestSeqRef.current) {
          setSettings((prev) => ({ ...prev, isSavingPreferences: false }))
        }
        throw err
      }
      return
    }

    await onUndoPreferences?.()
    updateSettings((prev) => {
      const restored = prev.previousPreferencesMd ?? ''
      return {
        ...prev,
        preferencesMd: restored,
        previousPreferencesMd: null,
        userProfile: {
          ...prev.userProfile,
          preferencesMd: restored,
          hasPreviousPreferences: false
        }
      }
    })
  }

  const handleSelectVoice = (voiceId: string): void => {
    const normalizedVoiceId = getAgentVoiceOptionById(voiceId).id
    updateSettings((prev) => ({
      ...prev,
      voiceId: normalizedVoiceId
    }))
    void Promise.resolve(
      window.kestrel?.saveSettings?.({ agentVoiceId: normalizedVoiceId })
    ).catch(() => undefined)
    onSelectVoice?.(normalizedVoiceId)
  }

  const handleSelectSpeed = (voiceSpeed: AgentSpeedPreset): void => {
    const speedOption = AGENT_SPEED_OPTIONS.find((opt) => opt.id === voiceSpeed)
    updateSettings((prev) => ({
      ...prev,
      voiceSpeed
    }))
    if (speedOption) {
      void Promise.resolve(
        window.kestrel?.saveSettings?.({ agentVoiceSpeed: speedOption.speed })
      ).catch(() => undefined)
    }
    onSelectSpeed?.(voiceSpeed)
  }

  const handleToggleConfirmation = (voiceConfirmationEnabled: boolean): void => {
    updateSettings((prev) => ({
      ...prev,
      voiceConfirmationEnabled
    }))
    void Promise.resolve(
      window.kestrel?.saveSettings?.({ agentVoiceEnabled: voiceConfirmationEnabled })
    ).catch(() => undefined)
    onToggleVoiceConfirmation?.(voiceConfirmationEnabled)
  }

  const handleUpdateProfile = (userProfile: UserProfile): void => {
    const seq = ++profileRequestSeqRef.current
    memoryMutationSeqRef.current += 1
    const nextProfile: UserProfile = {
      ...userProfile,
      firstName: userProfile.firstName.trim(),
      lastName: userProfile.lastName.trim()
    }

    updateSettings((prev) => ({
      ...prev,
      userProfile: {
        ...prev.userProfile,
        ...nextProfile
      }
    }))
    onUpdateUserProfile?.(nextProfile)

    const kestrel = typeof window !== 'undefined' ? window.kestrel : undefined
    if (typeof kestrel?.updateAgentProfile === 'function') {
      pendingProfileCountRef.current += 1
      void Promise.resolve(
        kestrel.updateAgentProfile({
          firstName: nextProfile.firstName,
          lastName: nextProfile.lastName
        })
      )
        .then((saved) => {
          if (disposedRef.current || !saved) return
          if (seq !== profileRequestSeqRef.current) return
          const normalized = normalizeAgentMemorySettings(saved)
          setSettings((prev) => ({
            ...prev,
            userProfile: {
              ...prev.userProfile,
              firstName: normalized.firstName,
              lastName: normalized.lastName
            }
          }))
        })
        .catch(() => undefined)
        .finally(() => {
          pendingProfileCountRef.current = Math.max(
            0,
            pendingProfileCountRef.current - 1
          )
        })
    }
  }

  const handleAddMemory = (fact: string): void => {
    const newMemory = {
      id: `mem-${Date.now()}`,
      fact,
      drawnAt: new Date().toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      }),
      isCore: false
    }

    updateSettings((prev) => ({
      ...prev,
      memories: [newMemory, ...prev.memories]
    }))
    onAddMemory?.(fact)
  }

  const handleDeleteMemory = (id: string): void => {
    updateSettings((prev) => ({
      ...prev,
      memories: prev.memories.filter((m) => m.id !== id)
    }))
    onDeleteMemory?.(id)
  }

  const handleToggleMemoryCore = (id: string, isCore: boolean): void => {
    updateSettings((prev) => ({
      ...prev,
      memories: prev.memories.map((m) => (m.id === id ? { ...m, isCore } : m))
    }))
    onToggleMemoryCore?.(id, isCore)
  }

  const handleToggleAction = (actionId: AgentActionId, enabled: boolean): void => {
    if (actionId === 'reminders') {
      const seq = ++remindersMutationSeqRef.current
      const previousEnabled =
        settings.actions.find((a) => a.id === 'reminders')?.enabled ?? !enabled
      updateSettings((prev) => ({
        ...prev,
        actions: prev.actions.map((a) =>
          a.id === 'reminders' ? { ...a, enabled } : a
        )
      }))
      onToggleAction?.('reminders', enabled)

      const kestrel = typeof window !== 'undefined' ? window.kestrel : undefined
      if (typeof kestrel?.saveSettings === 'function') {
        void Promise.resolve(kestrel.saveSettings({ remindersEnabled: enabled }))
          .then(() => {
            if (!disposedRef.current && seq === remindersMutationSeqRef.current) {
              setActionsError(null)
            }
          })
          .catch((err) => {
            if (disposedRef.current) return
            setActionsError(err instanceof Error ? err.message : String(err))
            if (seq === remindersMutationSeqRef.current) {
              setSettings((prev) => ({
                ...prev,
                actions: prev.actions.map((a) =>
                  a.id === 'reminders' ? { ...a, enabled: previousEnabled } : a
                )
              }))
            }
          })
      }
      return
    }

    if (!isWiredNativeActionId(actionId)) {
      updateSettings((prev) => ({
        ...prev,
        actions: prev.actions.map((a) => (a.id === actionId ? { ...a, enabled } : a))
      }))
      onToggleAction?.(actionId, enabled)
      return
    }

    const seq = ++actionMutationSeqRef.current
    const previousEnabled =
      settings.actions.find((a) => a.id === actionId)?.enabled ?? !enabled
    const nextToggles: NativeActionToggles = {
      ...extractWiredActionToggles(settings.actions),
      [actionId]: enabled
    }

    updateSettings((prev) => ({
      ...prev,
      actions: prev.actions.map((a) => (a.id === actionId ? { ...a, enabled } : a))
    }))
    onToggleAction?.(actionId, enabled)

    if (actionId === 'insertText' && !enabled) {
      setScreenPermissionNeeded(false)
    }

    const revertAction = (): void => {
      if (disposedRef.current || seq !== actionMutationSeqRef.current) return
      setSettings((prev) => ({
        ...prev,
        actions: prev.actions.map((a) =>
          a.id === actionId ? { ...a, enabled: previousEnabled } : a
        )
      }))
    }

    const kestrel = typeof window !== 'undefined' ? window.kestrel : undefined
    if (typeof kestrel?.nativeActions?.toggle === 'function') {
      void Promise.resolve(kestrel.nativeActions.toggle(actionId, enabled))
        .then(async (result) => {
          if (disposedRef.current) return
          if (result.success && result.actions) {
            if (seq === actionMutationSeqRef.current) {
              setSettings((prev) => ({
                ...prev,
                actions: applyWiredActionStatuses(prev.actions, result.actions!)
              }))
              setActionsError(null)
              if (actionId === 'insertText' && enabled) {
                setScreenPermissionNeeded(
                  Boolean(result.screenRecordingPermission) &&
                    result.screenRecordingPermission !== 'granted'
                )
              }
            }
            return
          }
          setActionsError(
            result.error ?? 'Could not update that action. Please try again.'
          )
          const refreshed = await refreshNativeActions({
            clearError: false,
            expectedSeq: seq
          })
          if (!refreshed) {
            revertAction()
          }
        })
        .catch(async (err) => {
          if (disposedRef.current) return
          setActionsError(err instanceof Error ? err.message : String(err))
          const refreshed = await refreshNativeActions({
            clearError: false,
            expectedSeq: seq
          })
          if (!refreshed) {
            revertAction()
          }
        })
      return
    }

    if (typeof kestrel?.saveSettings === 'function') {
      void Promise.resolve(kestrel.saveSettings({ nativeActionToggles: nextToggles }))
        .then(() => {
          if (!disposedRef.current && seq === actionMutationSeqRef.current) {
            setActionsError(null)
          }
        })
        .catch((err) => {
          if (disposedRef.current) return
          setActionsError(err instanceof Error ? err.message : String(err))
          revertAction()
        })
    }
  }

  return (
    <div className="agent-page @container w-full min-w-0">
      <h1 className="agent-title">Agent</h1>

      <AgentVoiceSection
        selectedVoiceId={settings.voiceId}
        selectedSpeed={settings.voiceSpeed}
        confirmationEnabled={settings.voiceConfirmationEnabled}
        onSelectVoice={handleSelectVoice}
        onSelectSpeed={handleSelectSpeed}
        onToggleConfirmation={handleToggleConfirmation}
      />

      <AboutYouSection
        profile={settings.userProfile}
        memories={settings.memories}
        preferencesMd={settings.preferencesMd}
        previousPreferencesMd={settings.previousPreferencesMd}
        isSavingPreferences={settings.isSavingPreferences}
        onUpdateProfile={handleUpdateProfile}
        onSavePreferences={handleSavePreferences}
        onUndoPreferences={handleUndoPreferences}
        onAddMemory={handleAddMemory}
        onDeleteMemory={handleDeleteMemory}
        onToggleMemoryCore={handleToggleMemoryCore}
      />

      <ActionsSection
        actions={settings.actions}
        onToggleAction={handleToggleAction}
        onSelectAction={setSelectedActionId}
        screenPermissionNeeded={screenPermissionNeeded}
        error={actionsError}
      />

      <ActionDetailModal
        action={selectedAction}
        onClose={() => setSelectedActionId(null)}
        onToggleAction={handleToggleAction}
        screenPermissionNeeded={screenPermissionNeeded}
      />
    </div>
  )
}

export default AgentPage
