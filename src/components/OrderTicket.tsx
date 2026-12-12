import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { currentOrNextSession } from '../../shared/calendar'
import { MICRO, availableCents, availableMicro, placeOrder, quoteOrder, type Order, type OrderRequest } from '../../shared/trading/ledger'
import { dateTimeET, money, price as fmtPrice, readAmount, shares } from '../lib/format'
import { useBook, writeBook } from '../state/book'
import { useMarket, useMarketStatus, useQuotes } from '../state/market'
import { Notice, Tabs } from './bits'
import { Term } from './Term'

export function OrderTicket({ symbol }: { symbol: string }) {
  const { market } = useMarket()
  const quote = useQuotes([symbol])[symbol]
  const { open, answered } = useMarketStatus()
  const book = useBook()
  const [side, setSide] = useState<'buy' | 'sell'>('buy')
  const [by, setBy] = useState<'dollars' | 'shares'>('dollars')
  const [text, setText] = useState('')
  const [review, setReview] = useState<OrderRequest | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Order | null>(null)
  const confirm = useRef<HTMLButtonElement>(null)
  // The second click of a double-click must not press whatever appears under the mouse next.
  const settledAt = useRef(0)
  const justSettled = () => Date.now() - settledAt.current < 500
  useEffect(() => { if (review) confirm.current?.focus() }, [review])

  const noPrice = !quote && answered(symbol)
  const cash = availableCents(book)
  const owned = quote ? availableMicro(book, symbol, quote.price) : 0
  const amount = readAmount(text, by)
  const req: OrderRequest | null = 'error' in amount ? null : { symbol, side, by, amount: amount.value }
  const q = req && quote ? quoteOrder(book, req, quote.price) : null
  const change = <T,>(f: (v: T) => void) => (v: T) => { f(v); setReview(null); setError(null); setDone(null) }

  const onReview = (e: FormEvent) => {
    e.preventDefault()
    if (justSettled()) return
    setDone(null)
    if ('error' in amount) return setError(amount.error)
    if (!req || !q) return setError(noPrice ? `There is no price for ${symbol} right now, so it cannot be traded.` : 'Wait for the price to load.')
    if ('error' in q) return setError(q.error)
    setError(null); setReview(req)
  }

  const onConfirm = async () => {
    if (!review) return
    setBusy(true); setError(null)
    try {
      const [fresh, isOpen] = await Promise.all([market.quotes([symbol]), market.isOpen()])
      const now = fresh[symbol]
      if (!now) throw new Error('There is no price for this symbol right now.')
      let order: Order | undefined
      writeBook(market.mode, (b) => { const r = placeOrder(b, review, now, isOpen, Date.now()); order = r.order; return r.book })
      settledAt.current = Date.now()
      setDone(order!); setText(''); setReview(null)
    } catch (e) { setError(e instanceof Error ? e.message : 'The order could not be placed.') } finally { setBusy(false) }
  }

  const ok = q && !('error' in q) ? q : null
  // Mistakes are pointed out while typing, unless the amount is only half typed.
  const typing = 'error' in amount ? (amount.unfinished ? null : amount.error) : q && 'error' in q ? q.error : null
  const problem = typing ?? error
  const reviewing = review && ok
  const word = side === 'buy' ? 'Buy' : 'Sell'
  const fill = done && book.ledger.find((e) => (e.type === 'buy' || e.type === 'sell') && e.orderId === done.id)
  const opens = () => dateTimeET(currentOrNextSession(market.calendar, Date.now()).open)

  return (
    <section className="ticket" aria-label={`Trade ${symbol}`} onClickCapture={(e) => { if (justSettled() && (e.target as Element).closest('a')) { e.preventDefault(); e.stopPropagation() } }}>
      <Tabs label="Buy or sell" value={side} onChange={change(setSide)} options={[['buy', 'Buy'], ['sell', 'Sell']]} />
      <form onSubmit={onReview}>
        <div className="field-row">
          <label htmlFor="amount">Amount</label>
          <Tabs label="Amount in" value={by} onChange={change((v: 'dollars' | 'shares') => { setBy(v); setText('') })} options={[['dollars', 'Dollars'], ['shares', 'Shares']]} />
        </div>
        <div className="amount">
          {by === 'dollars' && <span aria-hidden="true">$</span>}
          <input id="amount" inputMode="decimal" autoComplete="off" placeholder="0" aria-invalid={!!typing} aria-describedby={problem ? 'amount-problem' : undefined} value={text} onChange={(e) => change(setText)(e.target.value)} />
        </div>
        {side === 'buy' && by === 'dollars' && (
          <div className="chips">{[500, 1000, 5000].map((n) => <button type="button" key={n} onClick={() => change(setText)(n.toLocaleString('en-US'))}>${n.toLocaleString('en-US')}</button>)}</div>
        )}
        {side === 'sell' && owned > 0 && <div className="chips"><button type="button" onClick={() => { setBy('shares'); change(setText)(String(owned / MICRO)) }}>All {shares(owned)} shares</button></div>}
        <dl className="facts">
          <div><dt>Price</dt><dd>{quote ? fmtPrice(quote.price) : '–'}</dd></div>
          <div><dt>{by === 'dollars' ? 'About' : side === 'buy' ? 'Costs about' : 'Brings in about'}</dt><dd>{ok ? (by === 'dollars' ? `${shares(ok.micro)} shares` : money(ok.cents)) : '–'}</dd></div>
          {side === 'buy'
            ? <div><dt><Term k="cash">Cash</Term> after</dt><dd>{money(ok ? cash - ok.cents : cash)}</dd></div>
            : <div><dt>You can sell</dt><dd>{shares(owned)} shares</dd></div>}
        </dl>
        {problem && <div id="amount-problem"><Notice kind="error">{problem}{problem.includes('enough cash') && <> Use a smaller amount, or add money from the profile icon.</>}</Notice></div>}
        {!reviewing && <button className="primary wide" type="submit">Review order</button>}
      </form>
      {reviewing && (
        <div className="review">
          <p>
            {open === false
              ? <>The market is closed. This order will wait and fill at the opening price, around {opens()}.</>
              : <>{word} {review.by === 'dollars' ? money(review.amount) : `${shares(review.amount)} shares`} of {symbol} at about {quote && fmtPrice(quote.price)}. This is a <Term k="market">market order</Term>, so the final price may differ slightly.</>}
          </p>
          <button ref={confirm} className="primary wide" type="button" disabled={busy} onClick={onConfirm}>{busy ? 'Placing…' : open === false ? `Place waiting ${side} order` : `${word} ${symbol}`}</button>
          <button className="quiet wide" type="button" onClick={() => setReview(null)}>Back</button>
        </div>
      )}
      {done && (
        done.status === 'rejected' ? <Notice kind="error">The order did not go through. {done.reason}</Notice>
        : fill && 'micro' in fill ? <Notice>{done.side === 'buy' ? 'Bought' : 'Sold'} {shares(fill.micro)} shares at {fmtPrice(fill.price)} for {money(fill.cents)}. <Link to="/portfolio">See portfolio</Link></Notice>
        : <Notice>Your order is waiting for the market to open. <Link to="/portfolio?tab=activity">See or cancel it</Link></Notice>
      )}
      <p className="fine">Imaginary money. No real order is sent anywhere.</p>
    </section>
  )
}
