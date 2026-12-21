import React from 'react'
import ReactDOM from 'react-dom/client'

async function entry() {
  if (/^\/merchant(?:\/|$)/.test(location.pathname)) {
    await import('./merchant/base.css')
    return (await import('./merchant/MerchantConsole')).MerchantConsole
  }
  await Promise.all([
    import('./styles.css'),
    import('./edition.css'),
    import('./motion.css'),
    import('./room.css'),
  ])
  return (await import('./App')).default
}

void entry().then((App) =>
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  ),
)
