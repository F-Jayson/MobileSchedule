import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/globals.css'
import { App } from './App'
import { WidgetApp } from './WidgetApp'

const isWidgetMode = window.location.hash === '#widget'

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isWidgetMode ? <WidgetApp /> : <App />}</StrictMode>,
)
