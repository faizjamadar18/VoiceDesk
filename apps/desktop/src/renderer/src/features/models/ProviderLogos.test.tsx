import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  ActiveCheckTag,
  CloseXIcon,
  CudaMonitorIcon,
  DownloadIcon,
  GearIcon,
  LockProTag,
  PlusBoxIcon,
  PROVIDER_LOGO_META,
  ProviderLogo,
  resolveProviderLogoMeta,
  StopSquareIcon,
  TrashIcon,
  WarnTriangleIcon,
  type ProviderLogoKey
} from './ProviderLogos'

const REQUIRED_PROVIDERS: ProviderLogoKey[] = [
  'openai',
  'anthropic',
  'groq',
  'google',
  'gemini',
  'deepseek',
  'openrouter',
  'azure',
  'microsoft',
  'cerebras',
  'sarvam',
  'mistral',
  'bedrock',
  'aws',
  'custom',
  'custom-server',
  'deepgram',
  'elevenlabs',
  'assemblyai',
  'xai',
  'cartesia',
  'soniox',
  'speechmatics',
  'nvidia',
  'cohere'
]

const DARK_INVERT_KEYS: ProviderLogoKey[] = [
  'openai',
  'xai',
  'anthropic',
  'custom-server',
  'nvidia',
  'deepgram',
  'elevenlabs',
  'sarvam',
  'vercel',
  'github',
  'computer-use'
]

describe('ProviderLogos', () => {
  it('resolves and renders all required provider logos including PNGs and SVGs', () => {
    for (const key of REQUIRED_PROVIDERS) {
      const meta = PROVIDER_LOGO_META[key]
      expect(meta).toBeDefined()
      expect(meta.src.length).toBeGreaterThan(0)

      const html = renderToStaticMarkup(<ProviderLogo provider={key} alt={meta.label} />)
      expect(html).toContain('<img')
      expect(html).toContain(`data-provider-logo="${meta.filename}"`)
      expect(html).toContain('mgr-list-card-logo')
    }
  })

  it('applies dark-mode filter classes for monochrome and AWS logos', () => {
    for (const key of DARK_INVERT_KEYS) {
      const html = renderToStaticMarkup(<ProviderLogo provider={key} variant="modal" />)
      expect(html).toContain('vx-logo-dark-invert')
      expect(html).not.toContain('vx-logo-dark-invert-hue')
      expect(html).toContain('mgr-expand-logo')
    }

    const awsHtml = renderToStaticMarkup(<ProviderLogo provider="aws" />)
    expect(awsHtml).toContain('vx-logo-dark-invert-hue')

    const bedrockHtml = renderToStaticMarkup(<ProviderLogo provider="bedrock" />)
    expect(bedrockHtml).toContain('vx-logo-dark-invert-hue')

    const groqHtml = renderToStaticMarkup(<ProviderLogo provider="groq" />)
    expect(groqHtml).not.toContain('vx-logo-dark-invert')
  })

  it('renders fallback initial when given an unknown provider key', () => {
    const html = renderToStaticMarkup(<ProviderLogo provider="unknown-provider" />)
    expect(html).toContain('mgr-list-card-logo-fallback')
    expect(html).toContain('>U<')
  })

  it('renders UI micro-icons and tags', () => {
    const html = renderToStaticMarkup(
      <div>
        <ActiveCheckTag />
        <GearIcon />
        <TrashIcon />
        <DownloadIcon />
        <StopSquareIcon />
        <PlusBoxIcon />
        <LockProTag />
        <WarnTriangleIcon />
        <CudaMonitorIcon />
        <CloseXIcon />
      </div>
    )
    expect(html).toContain('vx-tag mgr-tag-active')
    expect(html).toContain('aria-label="Active"')
    expect(html).toContain('vx-pro-tag')
    expect(html).toContain('>Pro<')
    expect(html).toContain('viewBox="0 0 10 10"')
  })

  it('does not resolve removed parakeet-phonon-2 model id', () => {
    expect(resolveProviderLogoMeta('parakeet-phonon-2')).toBeNull()
  })
})
