import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProviderLogo } from './ProviderLogos'

function renderLogo(props: Parameters<typeof ProviderLogo>[0]): string {
  return renderToStaticMarkup(<ProviderLogo {...props} />)
}

describe('ProviderLogo modal rendering', () => {
  it('wraps dark-invert modal logos in .mgr-expand-logo-area with filter only on the img', () => {
    const html = renderLogo({
      provider: 'openai',
      variant: 'modal',
      isDarkMode: true,
      alt: 'OpenAI'
    })

    expect(html).toMatch(
      /^<span class="mgr-expand-logo-area"><img [^>]*class="mgr-expand-logo vx-logo-dark-invert"[^>]*style="filter:invert\(1\) brightness\(1\.1\)"[^>]*\/><\/span>$/
    )
    expect(html).not.toMatch(/^<span[^>]*style="[^"]*filter:/)
  })

  it('wraps hue-inverted modal logos (aws) in .mgr-expand-logo-area with filter only on the img', () => {
    const html = renderLogo({
      provider: 'aws',
      variant: 'modal',
      isDarkMode: true,
      alt: 'AWS Bedrock'
    })

    expect(html).toMatch(
      /^<span class="mgr-expand-logo-area"><img [^>]*class="mgr-expand-logo vx-logo-dark-invert-hue"[^>]*style="filter:invert\(1\) hue-rotate\(180deg\)"[^>]*\/><\/span>$/
    )
  })

  it('keeps filter none on the inner img in light mode modals', () => {
    const html = renderLogo({
      provider: 'deepgram',
      variant: 'modal',
      isDarkMode: false,
      alt: 'Deepgram'
    })

    expect(html).toMatch(
      /^<span class="mgr-expand-logo-area"><img [^>]*class="mgr-expand-logo vx-logo-dark-invert"[^>]*style="filter:none"[^>]*\/><\/span>$/
    )
  })

  it('wraps unknown provider fallback in .mgr-expand-logo-area for modal variant', () => {
    const html = renderLogo({
      provider: 'unknown-provider',
      variant: 'modal',
      fallbackLabel: 'Acme'
    })

    expect(html).toBe(
      '<span class="mgr-expand-logo-area" aria-hidden="true"><span class="mgr-expand-logo-fallback">A</span></span>'
    )
  })

  it('applies vx-logo-full-bleed for fullBleed providers in modal variant', () => {
    for (const provider of ['groq', 'openrouter', 'xai', 'cartesia', 'cerebras', 'speechmatics']) {
      const html = renderLogo({
        provider,
        variant: 'modal',
        isDarkMode: true
      })

      expect(html, `expected ${provider} to use fullBleed in modal`).toContain(
        'vx-logo-full-bleed'
      )
      expect(html, `expected ${provider} to be wrapped in .mgr-expand-logo-area`).toMatch(
        /<span class="mgr-expand-logo-area"><img [^>]*vx-logo-full-bleed[^>]*\/><\/span>$/
      )
    }
  })

  it('does not invert xai badge in dark mode across modal and card variants', () => {
    for (const variant of ['modal', 'card'] as const) {
      for (const provider of ['xai', 'aurora-xai']) {
        const html = renderLogo({
          provider,
          variant,
          isDarkMode: true,
          alt: 'xAI'
        })

        expect(html, `${provider} (${variant}) should not have vx-logo-dark-invert`).not.toContain(
          'vx-logo-dark-invert'
        )
        expect(html, `${provider} (${variant}) should not have invert filter`).not.toContain(
          'invert('
        )
      }
    }
  })
})
