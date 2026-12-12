import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import '@fontsource/barlow/latin-400.css'
import '@fontsource/barlow/latin-500.css'
import '@fontsource/barlow/latin-600.css'
import '@fontsource/barlow/latin-700.css'
import '@fontsource/barlow-semi-condensed/latin-600.css'
import './styles.css'
import { App } from './App'
import { MarketProvider } from './state/market'

createRoot(document.getElementById('root')!).render(
  <StrictMode><BrowserRouter><MarketProvider><App /></MarketProvider></BrowserRouter></StrictMode>,
)
