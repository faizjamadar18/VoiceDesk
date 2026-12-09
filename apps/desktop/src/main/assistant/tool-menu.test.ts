import { describe, expect, it } from 'vitest'
import { LOOK_AT_SCREEN_SPEC } from './planner'
import {
  buildToolMenu,
  categoryLabelFor,
  estimateTokens
} from './tool-menu'
import type { ToolSpec } from './types'

function spec(
  name: string,
  category?: string,
  categoryLabel?: string
): ToolSpec {
  return {
    name,
    description: `${name} tool`,
    parameters: { type: 'object', properties: {}, required: [] },
    risk: 'read',
    requiresConfirmation: false,
    ...(category === undefined ? {} : { category }),
    ...(categoryLabel === undefined ? {} : { categoryLabel })
  }
}

describe('buildToolMenu', () => {
  it('hides categories with no tools', () => {
    const menu = buildToolMenu([spec('open_app', 'apps')])

    expect(menu.map((entry) => entry.id)).toEqual(['apps', 'chat'])
  })

  it('skips specs with no category instead of inventing a group', () => {
    const menu = buildToolMenu([spec('mystery_tool')])

    expect(menu.map((entry) => entry.id)).toEqual(['chat'])
  })

  it('has a fixed entry and description for every built-in category', () => {
    const specs = [
      spec('open_app', 'apps'),
      spec('type_text', 'writing'),
      spec('search_files', 'local_files'),
      spec('web_search', 'information'),
      spec('create_reminder', 'reminders'),
      LOOK_AT_SCREEN_SPEC,
      spec('gmail_send', 'gmail'),
      spec('calendar_create', 'calendar'),
      spec('drive_find', 'drive'),
      spec('notion_search', 'notion'),
      spec('slack_send', 'slack')
    ]

    const menu = buildToolMenu(specs)

    expect(menu.map((entry) => entry.id)).toEqual([
      'apps',
      'writing',
      'local_files',
      'information',
      'reminders',
      'screen',
      'gmail',
      'calendar',
      'drive',
      'notion',
      'slack',
      'chat'
    ])
    expect(
      Object.fromEntries(menu.map((entry) => [entry.id, entry.description]))
    ).toEqual({
      apps: 'open an installed application.',
      writing:
        'type text, edit a selection, draft a reply in the active app, or create a prompt.',
      local_files: 'find, create, or delete files and folders on this computer.',
      information: 'web search, weather, current time and date.',
      reminders: 'local reminders, scheduled items, and notification actions.',
      screen: 'answer a question about what is visible on screen.',
      gmail: 'read, search, send, reply to, or draft email.',
      calendar: 'create, move, cancel, or list calendar events.',
      drive: 'find or read files in Google Drive.',
      notion: 'read, search, or create Notion pages and databases.',
      slack: 'read or send Slack messages.',
      chat: 'answer a question without using a tool.'
    })
    expect(menu.at(-1)?.tools).toEqual([])
  })

  it('adds one entry per connected service and only the connected ones', () => {
    const menu = buildToolMenu([
      spec('gmail_read', 'gmail'),
      spec('gmail_send', 'gmail'),
      spec('drive_find', 'drive')
    ])

    expect(menu.map((entry) => entry.id)).toEqual(['gmail', 'drive', 'chat'])
    expect(menu[0].tools.map((tool) => tool.name)).toEqual([
      'gmail_read',
      'gmail_send'
    ])
  })

  it('adds one entry per MCP server, labelled with the server name', () => {
    const menu = buildToolMenu([
      spec('notion_search', 'mcp:notion', 'Notion'),
      spec('notion_read', 'mcp:notion', 'Notion'),
      spec('gh_issue', 'mcp:github', 'GitHub')
    ])

    expect(menu.map((entry) => entry.id)).toEqual([
      'mcp:github',
      'mcp:notion',
      'chat'
    ])
    expect(menu[1].description).toContain('Notion')
    expect(menu[1].description).toContain('notion_search')
    expect(menu[0].description).toContain('GitHub')
    expect(menu[0].description).toContain('gh_issue')
  })

  it('lists at most three MCP tool names in the description', () => {
    const menu = buildToolMenu([
      spec('one', 'mcp:server', 'Server'),
      spec('two', 'mcp:server', 'Server'),
      spec('three', 'mcp:server', 'Server'),
      spec('four', 'mcp:server', 'Server')
    ])

    const description = menu[0].description
    expect(description).toContain('one')
    expect(description).toContain('three')
    expect(description).not.toContain('four')
  })

  it('includes look_at_screen under the screen category', () => {
    const menu = buildToolMenu([LOOK_AT_SCREEN_SPEC])

    const screen = menu.find((entry) => entry.id === 'screen')
    expect(screen?.tools.map((tool) => tool.name)).toEqual(['look_at_screen'])
  })

  it('does not cap the number of tools per category', () => {
    const many = Array.from({ length: 40 }, (_, index) =>
      spec(`app_tool_${index}`, 'apps')
    )

    const menu = buildToolMenu(many)

    expect(menu[0].tools).toHaveLength(40)
  })

  it('omits chat only when asked and there are no tools', () => {
    expect(buildToolMenu([], { chat: false })).toEqual([])
    expect(buildToolMenu([spec('open_app', 'apps')], { chat: false }).map(
      (entry) => entry.id
    )).toEqual(['apps', 'chat'])
  })
})

describe('categoryLabelFor', () => {
  it('maps every built-in category to a short progress label', () => {
    expect(categoryLabelFor('apps')).toBe('Opening app')
    expect(categoryLabelFor('writing')).toBe('Writing')
    expect(categoryLabelFor('local_files')).toBe('Files')
    expect(categoryLabelFor('information')).toBe('Looking it up')
    expect(categoryLabelFor('reminders')).toBe('Reminders')
    expect(categoryLabelFor('screen')).toBe('Reading screen')
    expect(categoryLabelFor('gmail')).toBe('Gmail')
    expect(categoryLabelFor('calendar')).toBe('Calendar')
    expect(categoryLabelFor('drive')).toBe('Drive')
    expect(categoryLabelFor('notion')).toBe('Notion')
    expect(categoryLabelFor('slack')).toBe('Slack')
    expect(categoryLabelFor('chat')).toBe('Thinking')
  })
})

describe('estimateTokens', () => {
  it('estimates one token per four characters, rounded up', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('abcd')).toBe(1)
    expect(estimateTokens('abcde')).toBe(2)
    expect(estimateTokens('a'.repeat(401))).toBe(101)
  })
})
