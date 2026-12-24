import type { CSSProperties, JSX } from 'react'
import anthropicLogo from '../../assets/model-logos/anthropic.svg'
import assemblyaiLogo from '../../assets/model-logos/assemblyai.png'
import awsLogo from '../../assets/model-logos/aws.svg'
import azureLogo from '../../assets/model-logos/azure.svg'
import cartesiaLogo from '../../assets/model-logos/cartesia.svg'
import cerebrasLogo from '../../assets/model-logos/cerebras.svg'
import cohereLogo from '../../assets/model-logos/cohere.svg'
import computerUseLogo from '../../assets/model-logos/computer-use.svg'
import customServerLogo from '../../assets/model-logos/custom-server.svg'
import deepgramLogo from '../../assets/model-logos/deepgram.svg'
import deepseekLogo from '../../assets/model-logos/deepseek.svg'
import elevenlabsLogo from '../../assets/model-logos/elevenlabs.svg'
import githubLogo from '../../assets/model-logos/github.svg'
import gmailLogo from '../../assets/model-logos/gmail.svg'
import googleLogo from '../../assets/model-logos/google.svg'
import groqLogo from '../../assets/model-logos/groq.svg'
import mistralLogo from '../../assets/model-logos/mistral.svg'
import nvidiaLogo from '../../assets/model-logos/nvidia.svg'
import openaiLogo from '../../assets/model-logos/openai.svg'
import openrouterLogo from '../../assets/model-logos/openrouter.svg'
import sarvamLogo from '../../assets/model-logos/sarvam.svg'
import sonioxLogo from '../../assets/model-logos/soniox.png'
import speechmaticsLogo from '../../assets/model-logos/speechmatics.svg'
import vercelLogo from '../../assets/model-logos/vercel.svg'
import xaiLogo from '../../assets/model-logos/xai.svg'

export type ProviderLogoKey =
  | 'openai'
  | 'anthropic'
  | 'groq'
  | 'google'
  | 'gemini'
  | 'deepseek'
  | 'openrouter'
  | 'azure'
  | 'microsoft'
  | 'cerebras'
  | 'sarvam'
  | 'mistral'
  | 'bedrock'
  | 'aws'
  | 'custom'
  | 'custom-server'
  | 'deepgram'
  | 'elevenlabs'
  | 'assemblyai'
  | 'xai'
  | 'cartesia'
  | 'soniox'
  | 'speechmatics'
  | 'nvidia'
  | 'cohere'
  | 'vercel'
  | 'github'
  | 'gmail'
  | 'computer-use'

export interface ProviderLogoMeta {
  key: ProviderLogoKey
  label: string
  src: string
  filename: string
  darkInvert?: boolean
  darkInvertHue?: boolean
  fullBleed?: boolean
}

const OPENAI_META: ProviderLogoMeta = {
  key: 'openai',
  label: 'OpenAI',
  src: openaiLogo,
  filename: 'openai.svg',
  darkInvert: true
}

const ANTHROPIC_META: ProviderLogoMeta = {
  key: 'anthropic',
  label: 'Anthropic',
  src: anthropicLogo,
  filename: 'anthropic.svg',
  darkInvert: true
}

const GROQ_META: ProviderLogoMeta = {
  key: 'groq',
  label: 'Groq',
  src: groqLogo,
  filename: 'groq.svg',
  fullBleed: true
}

const GOOGLE_META: ProviderLogoMeta = {
  key: 'google',
  label: 'Google',
  src: googleLogo,
  filename: 'google.svg'
}

const DEEPSEEK_META: ProviderLogoMeta = {
  key: 'deepseek',
  label: 'DeepSeek',
  src: deepseekLogo,
  filename: 'deepseek.svg'
}

const OPENROUTER_META: ProviderLogoMeta = {
  key: 'openrouter',
  label: 'OpenRouter',
  src: openrouterLogo,
  filename: 'openrouter.svg',
  fullBleed: true
}

const AZURE_META: ProviderLogoMeta = {
  key: 'azure',
  label: 'Azure',
  src: azureLogo,
  filename: 'azure.svg'
}

const CEREBRAS_META: ProviderLogoMeta = {
  key: 'cerebras',
  label: 'Cerebras',
  src: cerebrasLogo,
  filename: 'cerebras.svg',
  fullBleed: true
}

const SARVAM_META: ProviderLogoMeta = {
  key: 'sarvam',
  label: 'Sarvam',
  src: sarvamLogo,
  filename: 'sarvam.svg',
  darkInvert: true
}

const MISTRAL_META: ProviderLogoMeta = {
  key: 'mistral',
  label: 'Mistral',
  src: mistralLogo,
  filename: 'mistral.svg'
}

const AWS_META: ProviderLogoMeta = {
  key: 'aws',
  label: 'AWS Bedrock',
  src: awsLogo,
  filename: 'aws.svg',
  darkInvertHue: true
}

const CUSTOM_SERVER_META: ProviderLogoMeta = {
  key: 'custom-server',
  label: 'Custom Server',
  src: customServerLogo,
  filename: 'custom-server.svg',
  darkInvert: true
}

const DEEPGRAM_META: ProviderLogoMeta = {
  key: 'deepgram',
  label: 'Deepgram',
  src: deepgramLogo,
  filename: 'deepgram.svg',
  darkInvert: true
}

const ELEVENLABS_META: ProviderLogoMeta = {
  key: 'elevenlabs',
  label: 'ElevenLabs',
  src: elevenlabsLogo,
  filename: 'elevenlabs.svg',
  darkInvert: true
}

const ASSEMBLYAI_META: ProviderLogoMeta = {
  key: 'assemblyai',
  label: 'AssemblyAI',
  src: assemblyaiLogo,
  filename: 'assemblyai.png'
}

const XAI_META: ProviderLogoMeta = {
  key: 'xai',
  label: 'xAI',
  src: xaiLogo,
  filename: 'xai.svg',
  fullBleed: true
}

const CARTESIA_META: ProviderLogoMeta = {
  key: 'cartesia',
  label: 'Cartesia',
  src: cartesiaLogo,
  filename: 'cartesia.svg',
  fullBleed: true
}

const SONIOX_META: ProviderLogoMeta = {
  key: 'soniox',
  label: 'Soniox',
  src: sonioxLogo,
  filename: 'soniox.png'
}

const SPEECHMATICS_META: ProviderLogoMeta = {
  key: 'speechmatics',
  label: 'Speechmatics',
  src: speechmaticsLogo,
  filename: 'speechmatics.svg',
  fullBleed: true
}

const NVIDIA_META: ProviderLogoMeta = {
  key: 'nvidia',
  label: 'NVIDIA',
  src: nvidiaLogo,
  filename: 'nvidia.svg',
  darkInvert: true
}

const COHERE_META: ProviderLogoMeta = {
  key: 'cohere',
  label: 'Cohere',
  src: cohereLogo,
  filename: 'cohere.svg'
}

const VERCEL_META: ProviderLogoMeta = {
  key: 'vercel',
  label: 'Vercel',
  src: vercelLogo,
  filename: 'vercel.svg',
  darkInvert: true
}

const GITHUB_META: ProviderLogoMeta = {
  key: 'github',
  label: 'GitHub',
  src: githubLogo,
  filename: 'github.svg',
  darkInvert: true
}

const GMAIL_META: ProviderLogoMeta = {
  key: 'gmail',
  label: 'Gmail',
  src: gmailLogo,
  filename: 'gmail.svg'
}

const COMPUTER_USE_META: ProviderLogoMeta = {
  key: 'computer-use',
  label: 'Computer Use',
  src: computerUseLogo,
  filename: 'computer-use.svg',
  darkInvert: true
}

export const PROVIDER_LOGO_META: Record<ProviderLogoKey, ProviderLogoMeta> = {
  openai: OPENAI_META,
  anthropic: ANTHROPIC_META,
  groq: GROQ_META,
  google: GOOGLE_META,
  gemini: { ...GOOGLE_META, key: 'gemini' },
  deepseek: DEEPSEEK_META,
  openrouter: OPENROUTER_META,
  azure: AZURE_META,
  microsoft: { ...AZURE_META, key: 'microsoft', label: 'Microsoft Azure' },
  cerebras: CEREBRAS_META,
  sarvam: SARVAM_META,
  mistral: MISTRAL_META,
  bedrock: { ...AWS_META, key: 'bedrock' },
  aws: AWS_META,
  custom: { ...CUSTOM_SERVER_META, key: 'custom', label: 'Custom API' },
  'custom-server': CUSTOM_SERVER_META,
  deepgram: DEEPGRAM_META,
  elevenlabs: ELEVENLABS_META,
  assemblyai: ASSEMBLYAI_META,
  xai: XAI_META,
  cartesia: CARTESIA_META,
  soniox: SONIOX_META,
  speechmatics: SPEECHMATICS_META,
  nvidia: NVIDIA_META,
  cohere: COHERE_META,
  vercel: VERCEL_META,
  github: GITHUB_META,
  gmail: GMAIL_META,
  'computer-use': COMPUTER_USE_META
}

const SPEECH_MODEL_TO_LOGO_KEY: Record<string, ProviderLogoKey> = {
  tiny: 'openai',
  'tiny.en': 'openai',
  base: 'openai',
  'base.en': 'openai',
  small: 'openai',
  'small.en': 'openai',
  medium: 'openai',
  'medium.en': 'openai',
  'large-v3': 'openai',
  'large-v3-turbo': 'openai',
  'parakeet-tdt-0.6b': 'nvidia',
  'parakeet-tdt-0.6b-v2': 'nvidia',
  'parakeet-ultra': 'nvidia',
  'parakeet-tdt-0.6b-ja': 'nvidia',
  'parakeet-ctc-0.6b-zh-cn': 'nvidia',
  'nemotron-streaming-en': 'nvidia',
  'nemotron-streaming-multilingual': 'nvidia',
  'cohere-transcribe': 'cohere',
  'whisper-large-v3-turbo-groq': 'groq',
  'whisper-large-v3-groq': 'groq',
  'nova-2-deepgram': 'deepgram',
  'nova-3-deepgram': 'deepgram',
  'scribe-v2-elevenlabs': 'elevenlabs',
  'universal-assemblyai': 'assemblyai',
  'voxtral-mini-mistral': 'mistral',
  'stt-rt-soniox': 'soniox',
  'aurora-xai': 'xai',
  'ink-2-cartesia': 'cartesia',
  'saaras-v3-sarvam': 'sarvam',
  speechmatics: 'speechmatics',
  'openai-transcribe': 'openai',
  'gemini-transcribe': 'google',
  'openrouter-transcribe': 'openrouter',
  'mai-transcribe-azure': 'azure',
  'custom-server': 'custom-server'
}

export function resolveProviderLogoMeta(providerOrModelId: string): ProviderLogoMeta | null {
  const normalized = providerOrModelId.trim().toLowerCase()
  if (!normalized) return null

  if (normalized in PROVIDER_LOGO_META) {
    return PROVIDER_LOGO_META[normalized as ProviderLogoKey]
  }

  if (normalized in SPEECH_MODEL_TO_LOGO_KEY) {
    return PROVIDER_LOGO_META[SPEECH_MODEL_TO_LOGO_KEY[normalized]]
  }

  return null
}

export interface ProviderLogoProps {
  provider: string
  variant?: 'card' | 'modal' | 'raw'
  inactive?: boolean
  isDarkMode?: boolean
  alt?: string
  fallbackLabel?: string
  className?: string
  style?: CSSProperties
  size?: number
}

export function ProviderLogo({
  provider,
  variant = 'card',
  inactive = false,
  isDarkMode,
  alt = '',
  fallbackLabel,
  className,
  style,
  size
}: ProviderLogoProps): JSX.Element {
  const meta = resolveProviderLogoMeta(provider)

  if (!meta) {
    const letter = (fallbackLabel || provider || '?').trim().charAt(0).toUpperCase() || '?'
    if (variant === 'modal') {
      return (
        <span className="mgr-expand-logo-area" aria-hidden={alt ? undefined : 'true'}>
          <span
            className={['mgr-expand-logo-fallback', className].filter(Boolean).join(' ')}
            style={style}
          >
            {letter}
          </span>
        </span>
      )
    }
    return (
      <span
        aria-hidden={alt ? undefined : 'true'}
        className={['mgr-list-card-logo-fallback', className].filter(Boolean).join(' ')}
        style={style}
      >
        {letter}
      </span>
    )
  }

  const baseClass =
    variant === 'modal'
      ? 'mgr-expand-logo'
      : variant === 'card'
        ? 'mgr-list-card-logo'
        : ''

  const filterClass = meta.darkInvert
    ? 'vx-logo-dark-invert'
    : meta.darkInvertHue
      ? 'vx-logo-dark-invert-hue'
      : ''

  const mergedClassName = [
    baseClass,
    (variant === 'card' || variant === 'modal') && meta.fullBleed ? 'vx-logo-full-bleed' : '',
    variant === 'card' && inactive ? 'mgr-list-card-logo-inactive' : '',
    filterClass,
    className
  ]
    .filter(Boolean)
    .join(' ')

  const computedFilter =
    isDarkMode === true
      ? meta.darkInvert
        ? 'invert(1) brightness(1.1)'
        : meta.darkInvertHue
          ? 'invert(1) hue-rotate(180deg)'
          : undefined
      : isDarkMode === false
        ? 'none'
        : undefined

  const mergedStyle: CSSProperties | undefined =
    size !== undefined || computedFilter !== undefined || style
      ? {
          ...(size !== undefined ? { width: size, height: size } : {}),
          ...(computedFilter !== undefined ? { filter: computedFilter } : {}),
          ...style
        }
      : undefined

  const imgNode = (
    <img
      src={meta.src}
      alt={alt}
      draggable={false}
      data-provider-logo={meta.filename}
      className={mergedClassName || undefined}
      style={mergedStyle}
    />
  )

  if (variant === 'modal') {
    return <span className="mgr-expand-logo-area">{imgNode}</span>
  }

  return imgNode
}

export interface MicroIconProps {
  size?: number
  className?: string
  title?: string
}

export function ActiveCheckTag({
  label = 'Active',
  className
}: {
  label?: string
  className?: string
}): JSX.Element {
  return (
    <span
      aria-label={label}
      className={['vx-tag mgr-tag-active', className].filter(Boolean).join(' ')}
    >
      {label}
    </span>
  )
}

export function GearIcon({ size = 14, className }: MicroIconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  )
}

export function TrashIcon({ size = 14, className }: MicroIconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  )
}

export function DownloadIcon({ size = 14, className }: MicroIconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  )
}

export function StopSquareIcon({ size = 10, className }: MicroIconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 10 10"
      aria-hidden="true"
      className={className}
    >
      <rect x="1" y="1" width="8" height="8" rx="1.5" fill="currentColor" />
    </svg>
  )
}

export function PlusBoxIcon({ size = 20, className }: MicroIconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  )
}

export function LockProTag({
  label = 'Pro',
  className
}: {
  label?: string
  className?: string
}): JSX.Element {
  return (
    <span className={['vx-pro-tag', className].filter(Boolean).join(' ')}>
      <svg
        width="10"
        height="10"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
      <span>{label}</span>
    </span>
  )
}

export function WarnTriangleIcon({ size = 16, className, title }: MicroIconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--vx-warn, #f59e0b)"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : 'true'}
      className={className}
    >
      {title ? <title>{title}</title> : null}
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  )
}

export function CudaMonitorIcon({ size = 20, className }: MicroIconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8M12 17v4" />
      <path d="M7 8h2v3H7zM11 8h2v3h-2zM15 8h2v3h-2z" />
    </svg>
  )
}

export function CloseXIcon({ size = 16, className }: MicroIconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  )
}
