import { Pool } from 'pg'
import dotenv from 'dotenv'

dotenv.config()

// Use DATABASE_URL when configured, falling back to local development PostgreSQL credentials.
export const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL || 'postgresql://postgres:7866@localhost:5432/voicedesk'
})

export async function deleteUser(id: string): Promise<boolean> {
  const result = await pool.query('DELETE FROM users WHERE id = $1', [id])
  return (result.rowCount ?? 0) > 0
}

export async function initDb(): Promise<void> {
  const query = `
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT,
      avatar_url TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `
  await pool.query(query)
}
