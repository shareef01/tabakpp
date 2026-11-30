import React from 'react'
import ReactDOM from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import { firebaseConfigError } from './firebase.js'
import App from './App.jsx'
// Self-hosted Inter (Latin + Latin-Extended subsets only) — avoids emitting 40+
// unused Cyrillic/Greek/Vietnamese font assets while keeping zero external font requests.
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/latin-700.css'
import '@fontsource/inter/latin-900.css'
import '@fontsource/inter/latin-ext-400.css'
import '@fontsource/inter/latin-ext-500.css'
import '@fontsource/inter/latin-ext-600.css'
import '@fontsource/inter/latin-ext-700.css'
import '@fontsource/inter/latin-ext-900.css'
import './index.css'

// Installable shell cache only — Firebase Auth/Firestore stay NetworkOnly in the SW.
registerSW({ immediate: true })

const root = document.getElementById('root')

if (firebaseConfigError) {
  const wrapper = document.createElement('div')
  wrapper.style.cssText =
    'min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.75rem;padding:2rem;text-align:center;background:#000;color:#fff;font-family:Inter,system-ui,sans-serif'

  const heading = document.createElement('h1')
  heading.style.cssText = 'margin:0;font-size:1.375rem;font-weight:700;letter-spacing:-0.02em'
  heading.textContent = 'Configuration required'

  const message = document.createElement('p')
  message.style.cssText = 'margin:0;max-width:28rem;color:rgba(255,255,255,0.68);font-size:0.875rem;line-height:1.55'
  message.textContent = String(firebaseConfigError)

  wrapper.append(heading, message)
  root.replaceChildren(wrapper)
} else {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  )
}
