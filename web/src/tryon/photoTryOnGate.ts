export type PhotoTryOnGateInput = {
  hasPhoto: boolean
  consentChecked: boolean
  busy: boolean
}

/** 高清试穿只有在已选择单张照片、单独同意且未在生成时才允许发送。 */
export function canSubmitPhotoTryOn(input: PhotoTryOnGateInput): boolean {
  return input.hasPhoto && input.consentChecked && !input.busy
}

export type PhotoSelectionGateInput = {
  cameraRunning: boolean
  busy: boolean
}

/** 选片只读取当前相机帧做预览，不发送；相机未运行或正在生成时不可选。 */
export function canSelectPhoto(input: PhotoSelectionGateInput): boolean {
  return input.cameraRunning && !input.busy
}
