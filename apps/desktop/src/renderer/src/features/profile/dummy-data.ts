import type { HelpCenterItem, SettingsTabId, ShortcutCardData, UserProfileData } from './types'

export const INITIAL_USER_PROFILE: UserProfileData = {
  firstName: 'Faiz',
  lastName: '',
  email: 'faiz@voicedesk.app',
  avatarInitial: 'F'
}

export const SETTINGS_TABS: Array<{ id: SettingsTabId; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'subscription', label: 'Subscription' },
  { id: 'account', label: 'Account' }
]

export const SHORTCUTS_DATA: ShortcutCardData[] = [
  {
    id: 'agent-mode',
    title: 'Agent Mode',
    description: 'Ask AI to do things in Slack, Gmail, and more',
    keys: [
      { main: 'Alt', sub: 'alt' },
      { main: 'Ctrl', sub: 'control' }
    ],
    changeable: true
  },
  {
    id: 'dictation-mode',
    title: 'Dictation Mode',
    description: 'Hold to dictate',
    keys: [
      { main: 'Ctrl', sub: 'control' },
      { main: '⇧', sub: 'shift' }
    ],
    changeable: true
  },
  {
    id: 'hands-free-dictation',
    title: 'Hands-Free Dictation',
    description: 'Use either option to start and stop without holding a key',
    hasDoubleTap: true,
    doubleTapSubtitle: 'Uses your Dictation shortcut',
    doubleTapKeys: [
      { main: 'Ctrl', sub: 'control' },
      { main: '⇧', sub: 'shift' }
    ],
    doubleTapEnabled: false,
    hasPressOnce: true,
    pressOnceKeys: [
      { main: 'Ctrl', sub: 'control' },
      { main: '⇧', sub: 'shift' },
      { main: 'space', sub: 'space' }
    ],
    changeable: true
  },
  {
    id: 'hands-free-agent',
    title: 'Hands-Free Agent',
    description: 'Double-tap your Agent shortcut to speak without holding a key',
    hasDoubleTap: true,
    doubleTapSubtitle: 'Uses your Agent shortcut',
    doubleTapKeys: [
      { main: 'Alt', sub: 'alt' },
      { main: 'Ctrl', sub: 'control' }
    ],
    doubleTapEnabled: false
  }
]

export const HELP_CENTER_ITEMS: HelpCenterItem[] = [
  {
    id: 'linkedin',
    title: 'Connect on LinkedIn',
    description: 'Product updates and insights',
    actionType: 'linkedin',
    url: 'https://www.linkedin.com/in/faizjamadar/'
  },
  {
    id: 'twitter',
    title: 'Follow on X',
    description: 'Short updates and announcements',
    actionType: 'twitter',
    url: 'https://x.com/faizjamadar18'
  },
  {
    id: 'email',
    title: 'Email Support',
    description: 'faizjamadar18@gmail.com',
    actionType: 'email',
    email: 'faizjamadar18@gmail.com'
  }
]

