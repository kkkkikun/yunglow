/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_USE_MOCK?: string
  readonly VITE_DEMO_ORDERS?: string
  readonly VITE_MOBILE_URL?: string
  readonly VITE_FITTING_RENDER_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
