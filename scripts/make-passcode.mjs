// Makes the two owner settings for Netlify. The passcode itself is never saved.
import { randomBytes, scryptSync } from 'node:crypto'
import { createInterface } from 'node:readline/promises'

const rl = createInterface({ input: process.stdin, output: process.stdout })
const passcode = await rl.question('Choose an owner passcode (12 characters or more): ')
rl.close()
if (passcode.length < 12) { console.error('Too short. Use at least 12 characters, such as four random words.'); process.exit(1) }
const salt = randomBytes(16)
console.log(`\nAdd these two to Netlify, under Project configuration > Environment variables:\n
OWNER_PASSCODE_HASH=${salt.toString('hex')}:${scryptSync(passcode, salt, 32).toString('hex')}
SESSION_SECRET=${randomBytes(32).toString('hex')}\n`)
