import { app } from 'electron'

const SELECTED_TEXT_TOO_LONG = "Selected text is too long. Please select a smaller section (up to 100,000 characters)."
const ERROR_MESSAGES = {
  interrupted: {
    en: "The request was interrupted. Please try again.",
    ja: "リクエストが中断されました。もう一度お試しください。"
  },
  unauthenticated: {
    en: "Your session has expired. Please sign in again.",
    ja: "セッションの有効期限が切れました。再度ログインしてください。"
  },
  permissionDenied: {
    en: "You don't have permission to perform this action.",
    ja: "この操作を行う権限がありません。"
  },
  unavailable: {
    en: "The server is temporarily unavailable. Please try again.",
    ja: "サーバーが一時的に利用できません。もう一度お試しください。"
  },
  timeout: {
    en: "The request timed out. Please try again.",
    ja: "リクエストがタイムアウトしました。もう一度お試しください。"
  },
  notFound: {
    en: "The requested resource was not found.",
    ja: "リクエストされたリソースが見つかりません。"
  },
  connectionFailed: {
    en: "Unable to connect to the server. Please check your connection.",
    ja: "サーバーに接続できません。接続を確認してください。"
  },
  agentIntegrationsUnavailable: {
    en: "Agent integrations are temporarily unavailable. Please try again in a few minutes or contact support if this persists.",
    ja: "エージェントの連携機能は現在ご利用いただけません。しばらくしてからもう一度お試しいただくか、問題が続く場合はサポートまでご連絡ください。"
  },
  agentToolsLoadFailed: {
    en: "Couldn't load agent tools. Please try again in a moment.",
    ja: "エージェントツールを読み込めませんでした。しばらくしてからもう一度お試しください。"
  },
  confirmationNotDelivered: {
    en: "That action did not run because its confirmation could not be delivered. Please try again.",
    ja: "確認を送信できなかったため、操作は実行されませんでした。もう一度お試しください。"
  },
  confirmationUnknown: {
    en: "I couldn't verify whether that action completed. Check the app before trying again.",
    ja: "操作が完了したか確認できませんでした。もう一度試す前に、対象のアプリを確認してください。"
  },
  confirmationCancelled: {
    en: "That action was cancelled.",
    ja: "操作をキャンセルしました。"
  }
}

function isJapanese(): boolean {
  return app?.getLocale?.().startsWith('ja') ?? false
}

export function permissionDeniedMessage(): string {
  return ERROR_MESSAGES.permissionDenied[isJapanese() ? 'ja' : 'en']
}

export function toFriendlyError(raw: string): string {
  if (raw.includes(SELECTED_TEXT_TOO_LONG)) return SELECTED_TEXT_TOO_LONG
  const lower = raw.toLowerCase().replace(/action request failed \((\d+)\)/, 'http $1')
  const lang = isJapanese() ? "ja" : "en"
  if (lower.includes("unauthenticated") || lower.includes("http 401")) {
    return ERROR_MESSAGES.unauthenticated[lang]
  }
  if (lower.includes("permission denied") || lower.includes("http 403")) {
    return ERROR_MESSAGES.permissionDenied[lang]
  }
  if (lower.includes("unavailable") || lower.includes("http 503")) {
    return ERROR_MESSAGES.unavailable[lang]
  }
  if (lower.includes("deadline exceeded") || lower.includes("deadline_exceeded") || lower.includes("http 504") || lower.includes("timed out") || lower.includes("timeout") || lower.includes("etimedout")) {
    return ERROR_MESSAGES.timeout[lang]
  }
  if (lower.includes("not found") || lower.includes("http 404")) {
    return ERROR_MESSAGES.notFound[lang]
  }
  if (lower.includes("failed to fetch") || lower.includes("fetch failed") || lower.includes("econnrefused") || lower.includes("econnreset") || lower.includes("enotfound") || lower.includes("socket hang up") || lower.includes("network")) {
    return ERROR_MESSAGES.connectionFailed[lang]
  }
  if (lower.includes("agent integrations are temporarily unavailable")) {
    return ERROR_MESSAGES.agentIntegrationsUnavailable[lang]
  }
  if (lower.includes("couldn't load agent tools")) {
    return ERROR_MESSAGES.agentToolsLoadFailed[lang]
  }
  return ERROR_MESSAGES.interrupted[lang]
}

export function confirmationError(approved: boolean, raw: string): string {
  const lang = isJapanese() ? 'ja' : 'en'
  if (!approved) return ERROR_MESSAGES.confirmationCancelled[lang]
  // These responses come from the local service before tool dispatch.
  if (/Action request failed \(404\): (Unknown or expired plan|Unknown tool for plan)\.$/.test(raw)) {
    return ERROR_MESSAGES.confirmationNotDelivered[lang]
  }
  return ERROR_MESSAGES.confirmationUnknown[lang]
}
