import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

const GLOSSARY = {
  share: 'One unit of ownership in a company or fund. This site lets you own part of a share, such as 0.25.',
  etf: 'A fund you buy and sell like a stock. One share holds small pieces of many companies, so one bad company hurts less.',
  volume: 'How many shares changed hands. Live volume here counts one exchange, IEX, which is only a small part of all trading.',
  range52: 'The lowest and highest prices over the past year.',
  previous: 'The last price of the trading day before. “Today’s change” is measured from it.',
  unrealised: 'What you would gain or lose if you sold now. It changes with the price until you sell.',
  realised: 'Gains and losses you have locked in by selling.',
  average: 'What you paid per share on average, across all your buys.',
  cash: 'Imaginary money you have not invested. Orders waiting for the market to open set some of it aside.',
  extended: 'A small number of trades happen before 9:30 AM and after 4 PM. Prices then can jump around, so this site does not use them for your portfolio.',
  market: 'An order that buys or sells straight away at the going price. If the market is closed, it waits for the next opening price.',
  volatility: 'How much the value usually moves up or down in one day. Bigger means a bumpier ride.',
  drawdown: 'The largest drop from a high point to a later low point.',
  beta: 'How strongly you move with the market. 1 means about the same, 0.5 about half as much, 2 about twice as much.',
  diversification: 'Spreading money across different investments. When one holding is most of your portfolio, its bad day is your bad day.',
  dividend: 'Money a company pays to its shareholders, usually every three months.',
  mae: 'How far the predictions were from the real price on average, as a percentage of the price when the prediction was made.',
  direction: 'How often the prediction was right about the price going up or down. A coin flip gets about 50%.',
  skill: 'How much smaller the errors are than if you had guessed “the price will not change”. Zero or below means the model adds nothing.',
  coverage: 'How often the real price landed between the predicted low and high.',
  rmse: 'Like average error, but large misses count for more.',
} as const

export type TermKey = keyof typeof GLOSSARY

/** A word with a plain-English explanation, shown on click. */
export function Term({ k, children }: { k: TermKey; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); setOpen(false) } }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc, true) }
  }, [open])
  return (
    <span className="term" ref={ref}>
      <button type="button" className="term-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{children}</button>
      {open && <span className="term-pop" id={id} role="note">{GLOSSARY[k]}</span>}
    </span>
  )
}
