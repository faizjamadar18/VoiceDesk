declare global {
  interface ImportMetaEnv {
    readonly VITE_SUPABASE_URL?: string
    readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string
    readonly VITE_SUPABASE_ANON_KEY?: string
  }
}

// Only public build-time values belong in the desktop app.
export const supabaseConfig = {
  url: import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '') ?? '',
  publishableKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() || ''
}
