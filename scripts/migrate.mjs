// Creates the Research tables in the Neon database named by DATABASE_URL. Safe to run again.
import { readFileSync } from 'node:fs'
import { neon } from '@neondatabase/serverless'

if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is missing from .env'); process.exit(1) }
const sql = neon(process.env.DATABASE_URL)
const statements = readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8').replace(/^\s*--.*$/gm, '').split(/;\s*$/m).map((s) => s.trim()).filter(Boolean)
for (const s of statements) { await sql.query(s); console.log('ok ', s.split('\n')[0].replace(/ \($/, '')) }
