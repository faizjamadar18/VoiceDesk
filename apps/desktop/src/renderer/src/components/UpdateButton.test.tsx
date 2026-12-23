import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { UpdateState } from '../../../shared/update'
import { UpdateButtonView } from './UpdateButton'

function render(state: UpdateState, placement: 'sidebar' | 'settings' | 'troubleshoot' = 'sidebar') {
  return renderToStaticMarkup(
    <UpdateButtonView placement={placement} state={state} onAction={() => {}} />
  )
}

it('shows the sidebar action only for an update and reflects download and install phases', () => {
  expect(render({ phase: 'current' })).toBe('')
  expect(render({ phase: 'available' })).toContain('aria-label="Update"')
  const downloading = render({ phase: 'downloading', percent: 28.7 })
  expect(downloading).toContain('aria-label="Downloading 28%"')
  expect(downloading).toContain('width:28%')
  expect(downloading).toContain('disabled=""')
  expect(render({ phase: 'downloading', percent: 100 })).toContain('Preparing…')
  expect(render({ phase: 'ready' })).toContain('Restart and install')
})

it('keeps manual checks in settings and hides the troubleshooting card until needed', () => {
  expect(render({ phase: 'idle' }, 'settings')).toContain('Check updates')
  expect(render({ phase: 'check-error' }, 'settings')).toContain('Please try again.')
  expect(render({ phase: 'download-error' }, 'settings')).toContain('Click Update to retry.')
  expect(render({ phase: 'idle' }, 'troubleshoot')).toBe('')
  expect(render({ phase: 'available' }, 'troubleshoot')).toContain('Update available')
})
