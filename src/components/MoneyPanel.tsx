import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { etDate } from '../../shared/calendar'
import { addMoney, availableCents, newBook, parseBook, position } from '../../shared/trading/ledger'
import { money, parseAmount } from '../lib/format'
import { START_CENTS, useBook, writeBook } from '../state/book'
import { useMarket } from '../state/market'
import { Notice } from './bits'
import { Term } from './Term'

const MAX = 100_000_000_000 // $1 billion

export function MoneyPanel({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { market, hasKey, useDemo, useLive, forgetKey } = useMarket()
  const book = useBook()
  const p = position(book.ledger)
  const free = availableCents(book)
  const waiting = book.orders.filter((o) => o.status === 'waiting').length
  const [add, setAdd] = useState('')
  const [fresh, setFresh] = useState((START_CENTS / 100).toLocaleString('en-US'))
  const [confirming, setConfirming] = useState<number | null>(null)
  const [note, setNote] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  useEffect(() => { ref.current?.showModal() }, [])

  const amountOf = (text: string) => {
    const c = parseAmount(text, 100)
    if (c === null) { setNote({ kind: 'error', text: 'Enter an amount above $0.' }); return null }
    if (c > MAX) { setNote({ kind: 'error', text: 'The most you can use at once is $1 billion.' }); return null }
    return c
  }
  const onAdd = (e: FormEvent) => {
    e.preventDefault()
    const c = amountOf(add)
    if (c === null) return
    writeBook(market.mode, (b) => addMoney(b, c, Date.now()))
    setAdd(''); setNote({ kind: 'info', text: `Added ${money(c)} to your cash. Your stocks are unchanged.` })
  }
  const onFresh = (e: FormEvent) => { e.preventDefault(); setNote(null); setConfirming(amountOf(fresh)) }
  const onStartOver = () => {
    const c = confirming!
    writeBook(market.mode, () => newBook(c, Date.now()))
    setConfirming(null); setNote({ kind: 'info', text: `Started over with ${money(c)}.` })
  }
  const onBackup = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(book)], { type: 'application/json' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: `dummy-stocks-${market.mode}-${etDate(Date.now())}.json` })
    a.click(); URL.revokeObjectURL(url)
  }
  const onRestore = async (file: File | undefined) => {
    if (!file) return
    try {
      const b = parseBook(await file.text())
      if (!confirm('Replace your current portfolio with this backup?')) return
      writeBook(market.mode, () => b)
      setNote({ kind: 'info', text: 'Restored your backup.' })
    } catch (e) { setNote({ kind: 'error', text: (e as Error).message }) }
  }

  return (
    <dialog ref={ref} className="drawer" aria-labelledby="money-title" onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current?.close() }}>
      <div className="drawer-in">
        <header><h2 id="money-title">Imaginary money</h2><button type="button" className="quiet" onClick={() => ref.current?.close()}>Close</button></header>
        <p className="big-num">{money(free)}</p>
        <p className="muted"><Term k="cash">Cash</Term> ready to invest{free !== p.cashCents && <>, with {money(p.cashCents - free)} set aside for waiting orders</>}</p>
        {note && <Notice kind={note.kind}>{note.text}</Notice>}

        <form className="panel-form" onSubmit={onAdd}>
          <h3>Add money</h3>
          <p>Tops up your cash. Everything you own stays as it is.</p>
          <div className="inline-field"><label htmlFor="add" className="sr">Amount to add in dollars</label>
            <div className="amount small"><span aria-hidden="true">$</span><input id="add" inputMode="decimal" autoComplete="off" placeholder="10,000" value={add} onChange={(e) => setAdd(e.target.value)} /></div>
            <button className="primary" type="submit">Add money</button></div>
        </form>

        <form className="panel-form" onSubmit={onFresh}>
          <h3>Start over</h3>
          <p>Clears every stock you own and begins again with the amount below.</p>
          {confirming === null ? (
            <div className="inline-field"><label htmlFor="fresh" className="sr">Starting amount in dollars</label>
              <div className="amount small"><span aria-hidden="true">$</span><input id="fresh" inputMode="decimal" autoComplete="off" value={fresh} onChange={(e) => setFresh(e.target.value)} /></div>
              <button className="danger" type="submit">Start over</button></div>
          ) : (
            <div className="confirm" role="alertdialog" aria-label="Confirm starting over">
              <p>This clears {p.holdings.size === 0 ? 'your history' : `${p.holdings.size} holding${p.holdings.size > 1 ? 's' : ''} (${[...p.holdings.keys()].slice(0, 5).join(', ')}${p.holdings.size > 5 ? '…' : ''}) and your history`}{waiting > 0 && `, and cancels ${waiting} waiting order${waiting > 1 ? 's' : ''}`}. It cannot be undone. Your new cash will be {money(confirming)}.</p>
              <button className="danger" type="button" onClick={onStartOver}>Clear everything and start over</button>
              <button className="quiet" type="button" onClick={() => setConfirming(null)}>Keep my portfolio</button>
            </div>
          )}
        </form>

        <section className="panel-form">
          <h3>Back up</h3>
          <p>Your portfolio is saved only in this browser. Save a file to keep it safe or move it to another device.</p>
          <div className="inline-field">
            <button type="button" className="plain" onClick={onBackup}>Save backup file</button>
            <label className="plain as-button">Restore from file<input className="sr" type="file" accept="application/json,.json" onChange={(e) => { void onRestore(e.target.files?.[0]); e.target.value = '' }} /></label>
          </div>
        </section>

        <section className="panel-form">
          <h3>Prices</h3>
          {market.mode === 'demo'
            ? <p>You are using the demo, with made-up companies and simulated prices.</p>
            : <p>You are using real prices from Alpaca. The demo has its own separate portfolio.</p>}
          <div className="inline-field">
            {market.mode === 'live' && <button type="button" className="plain" onClick={useDemo}>Switch to the demo</button>}
            {market.mode === 'demo' && hasKey && <button type="button" className="plain" onClick={useLive}>Switch to real prices</button>}
            {!hasKey && <Link className="plain as-button" to="/welcome" onClick={() => ref.current?.close()}>Connect real prices</Link>}
            {hasKey && <button type="button" className="quiet" onClick={() => { forgetKey(); setNote({ kind: 'info', text: 'Removed your key from this browser.' }) }}>Remove my key</button>}
          </div>
        </section>
      </div>
    </dialog>
  )
}
