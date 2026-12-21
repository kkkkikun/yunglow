/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_USE_MOCK?: string
  readonly VITE_ENABLE_PHOTO_TRYON?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
