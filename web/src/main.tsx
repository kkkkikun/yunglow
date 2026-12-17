import React from 'react'
import ReactDOM from 'react-dom/client'
import './styles.css'

void (async () => {
  const isMerchantRoute = /^\/merchant(?:\/|$)/.test(window.location.pathname)
  const RootApp = isMerchantRoute
    ? (await import('./merchant/MerchantConsole')).MerchantConsole
    : (await import('./App')).default

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <RootApp />
    </React.StrictMode>,
  )
})()
