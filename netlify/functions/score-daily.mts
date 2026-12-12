import type { Config } from '@netlify/functions'
import { depsFromEnv } from '../../server/env'
import { scoreOpenRuns } from '../../server/runs'

const deps = depsFromEnv((n) => process.env[n])
export default async () => {
  const changed = await scoreOpenRuns(deps.db(), deps.market, Date.now(), 1000)
  console.log(`Scored ${changed} prediction runs`)
}

// 22:30 UTC is 17:30 or 18:30 in New York, after the market closes in winter and in summer.
export const config: Config = { schedule: '30 22 * * 1-5' }
