import { describe, expect, it } from 'vitest'
import { canSelectPhoto, canSubmitPhotoTryOn } from './photoTryOnGate'

describe('高清照片试穿门控', () => {
  it('未选择照片时不能发送，即使已勾选同意', () => {
    expect(canSubmitPhotoTryOn({ hasPhoto: false, consentChecked: true, busy: false })).toBe(
      false,
    )
  })

  it('已选照片但未单独同意时不能发送', () => {
    expect(canSubmitPhotoTryOn({ hasPhoto: true, consentChecked: false, busy: false })).toBe(
      false,
    )
  })

  it('已选照片且单独同意后才允许发送', () => {
    expect(canSubmitPhotoTryOn({ hasPhoto: true, consentChecked: true, busy: false })).toBe(
      true,
    )
  })

  it('生成进行中不能重复发送', () => {
    expect(canSubmitPhotoTryOn({ hasPhoto: true, consentChecked: true, busy: true })).toBe(
      false,
    )
  })

  it('相机运行中且未生成时可选片，未运行时不可选', () => {
    expect(canSelectPhoto({ cameraRunning: true, busy: false })).toBe(true)
    expect(canSelectPhoto({ cameraRunning: false, busy: false })).toBe(false)
    expect(canSelectPhoto({ cameraRunning: true, busy: true })).toBe(false)
  })
})
