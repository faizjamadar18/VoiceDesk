import { describe, expect, it } from 'vitest'
import { DEFAULT_DICTATION_SETTINGS, getStructureForPreset } from '../../shared/dictation'
import { polishTranscript } from './polish'
import { resolveWritingContextForSettings } from './window-context'

describe('Other writing destination', () => {
  const settings = {
    ...DEFAULT_DICTATION_SETTINGS,
    writingContexts: DEFAULT_DICTATION_SETTINGS.writingContexts.map(context => ({
      ...context,
      structure: context.type === 'other' ? getStructureForPreset('excited') : context.structure,
      assignedApps: context.type === 'work_chat' ? ['Slack'] : []
    }))
  }

  it('does not mistake a file title for a pinned chat app', () => {
    const info = { appName: 'Visual Studio Code', windowTitle: 'Slack integration - Visual Studio Code' }
    expect(resolveWritingContextForSettings(info, settings).type).toBe('other')
  })

  it('does not infer email from the topic of an AI conversation', () => {
    const info = { appName: 'ChatGPT', windowTitle: 'Gmail drafts' }
    expect(resolveWritingContextForSettings(info, settings).type).toBe('other')
  })

  it('uses Other for an unpinned AI app with a missing bundle ID', () => {
    const info = { appName: 'ChatGPT', bundleId: null }
    expect(resolveWritingContextForSettings(info, settings).type).toBe('other')
  })

  it('ignores the Other preset when polishing is off', () => {
    const text = 'this is exactly what I said!'
    expect(polishTranscript(text, {
      contextType: 'other',
      structure: getStructureForPreset('formal'),
      style: 'none'
    })).toBe(text)
  })

  it('honors an explicit app pin over the default destination', () => {
    const pinned = {
      ...settings,
      writingContexts: settings.writingContexts.map(context =>
        context.type === 'personal_chat' ? { ...context, assignedApps: ['ChatGPT'] } : context
      )
    }
    expect(resolveWritingContextForSettings({ appName: 'ChatGPT' }, pinned).type).toBe('personal_chat')
  })

  it('uses the selected Other preset for unknown and unavailable windows', () => {
    for (const info of [{ appName: 'Example Editor' }, null]) {
      expect(resolveWritingContextForSettings(info, settings)).toEqual({
        type: 'other',
        structure: getStructureForPreset('excited')
      })
    }
  })

  it('recognizes a Gmail URL inside a browser', () => {
    const info = { appName: 'Google Chrome', url: 'https://mail.google.com/mail/u/0/' }
    expect(resolveWritingContextForSettings(info, settings).type).toBe('email')
  })

  it('falls back to Formal when the Other context is absent', () => {
    const missing = {
      ...settings,
      writingContexts: settings.writingContexts.filter(context => context.type !== 'other')
    }
    expect(resolveWritingContextForSettings(null, missing).structure).toEqual(getStructureForPreset('formal'))
  })

  it('keeps the final period on Casual prose outside chat apps', () => {
    expect(polishTranscript('The room is ready.', {
      contextType: 'other',
      structure: getStructureForPreset('casual'),
      style: 'light'
    })).toBe('The room is ready.')
  })
})
