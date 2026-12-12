import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Notice } from '../components/bits'
import { MarketError } from '../../shared/market/alpaca'
import { useMarket } from '../state/market'

export function Welcome() {
  const { connect, useDemo, hasKey } = useMarket()
  const go = useNavigate()
  const [id, setId] = useState('')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const onConnect = async (e: FormEvent) => {
    e.preventDefault()
    const key = { id: id.trim(), secret: secret.trim() }
    if (!key.id || !key.secret) return setError('Paste both the key and the secret.')
    if (!key.id.startsWith('PK')) return setError('This does not look like a paper-account key. Those start with PK. Please do not use a key from a real-money account here.')
    if (!/^[\x21-\x7e]+$/.test(key.id + key.secret)) return setError('This has characters that a key cannot contain. Copy both parts again from Alpaca.')
    setBusy(true); setError(null)
    try { await connect(key); void go('/') } catch (x) {
      setError(x instanceof MarketError && x.status === 401 ? 'Alpaca did not accept this key. Check that you copied both parts.' : x instanceof Error ? x.message : 'Could not connect.')
    } finally { setBusy(false) }
  }

  return (
    <div className="narrow">
      <h1>Crash-test your ideas before you use real money</h1>
      <p className="lead">You get $100,000 of imaginary money. Buy stocks and funds, then watch what happens.</p>
      <section className="choice">
        <h2>Try the demo</h2>
        <p>Made-up companies with simulated prices. Works at any hour, with nothing to set up.</p>
        <button type="button" className="primary" onClick={() => { useDemo(); void go('/') }}>Open the demo</button>
      </section>
      <section className="choice">
        <h2>Use real prices</h2>
        <p>Real stocks and ETFs, using your own free data key from Alpaca.</p>
        <ol className="steps">
          <li>Open <a href="https://app.alpaca.markets/signup" target="_blank" rel="noreferrer">Alpaca’s sign-up page</a> and create a free account with your email. You do not need to add money or open a live account.</li>
          <li>In the dashboard, make sure <b>Paper</b> is selected, then generate API keys.</li>
          <li>Paste both parts below.</li>
        </ol>
        <form onSubmit={onConnect} className="key-form">
          <label>Key <input value={id} onChange={(e) => setId(e.target.value)} autoComplete="off" spellCheck={false} placeholder="PK…" /></label>
          <label>Secret <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" /></label>
          {error && <Notice kind="error">{error}</Notice>}
          <button className="primary" type="submit" disabled={busy}>{busy ? 'Checking…' : hasKey ? 'Replace my key' : 'Connect'}</button>
        </form>
        <p className="fine">The key is saved only in this browser and sent only to Alpaca. This site reads prices and never places orders there. Remove the key at any time from the profile icon. Avoid doing this on a shared computer.</p>
      </section>
    </div>
  )
}
