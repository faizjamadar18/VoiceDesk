import { createClient } from '@supabase/supabase-js'
import { supabaseConfig } from '../../../shared/supabase-config'

const { url, publishableKey } = supabaseConfig
export const supabase = url && publishableKey
  ? createClient(url, publishableKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      }
    })
  : null

