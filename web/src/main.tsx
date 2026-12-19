import React from 'react'
import ReactDOM from 'react-dom/client'

void (async () => {
  // 按入口加载样式，避免橱窗的全局规则覆盖后台与定制表单。
  const merchant = /^\/merchant(?:\/|$)/.test(location.pathname)
  const studio = location.pathname === '/studio'
  if (merchant || studio) await import('./styles.css')
  const RootApp = merchant
    ? (await import('./merchant/MerchantConsole')).MerchantConsole
    : studio
      ? (await import('./App')).default
      : (await import('./Storefront')).default
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <RootApp />
    </React.StrictMode>,
  )
})()
