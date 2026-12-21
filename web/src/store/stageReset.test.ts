import { describe, expect, it, vi } from 'vitest'
import { performStageReset, type StageResetDeps } from './stageReset'

function deps(overrides: Partial<StageResetDeps> = {}): StageResetDeps {
  return {
    begin: vi.fn(),
    revoke: vi.fn().mockResolvedValue(undefined),
    load: vi.fn().mockResolvedValue(undefined),
    complete: vi.fn(),
    fail: vi.fn(),
    ...overrides,
  }
}

describe('现场会话重置编排', () => {
  it('结束体验时先撤销旧会话再加载新会话，全部成功才完成清场', async () => {
    const calls: string[] = []
    const d = deps({
      revoke: vi.fn(async () => {
        calls.push('revoke')
      }),
      load: vi.fn(async () => {
        calls.push('load')
      }),
      complete: vi.fn(() => {
        calls.push('complete')
      }),
    })

    await expect(performStageReset('next-customer', d)).resolves.toBe(true)
    expect(d.begin).toHaveBeenCalledWith('next-customer')
    expect(calls).toEqual(['revoke', 'load', 'complete'])
    expect(d.fail).not.toHaveBeenCalled()
  })

  it('退出大屏与结束体验使用相同撤销顺序，仅模式参数不同', async () => {
    const d = deps()
    await expect(performStageReset('exit', d)).resolves.toBe(true)
    expect(d.begin).toHaveBeenCalledWith('exit')
    expect(d.complete).toHaveBeenCalledWith('exit')
  })

  it('撤销失败时不加载新会话、保持锁定并报告失败', async () => {
    const d = deps({ revoke: vi.fn().mockRejectedValue(new Error('网络中断')) })
    await expect(performStageReset('next-customer', d)).resolves.toBe(false)
    expect(d.load).not.toHaveBeenCalled()
    expect(d.complete).not.toHaveBeenCalled()
    expect(d.fail).toHaveBeenCalledOnce()
  })

  it('新会话加载失败时同样保持锁定，不把半成品状态交给下一位顾客', async () => {
    const d = deps({ load: vi.fn().mockRejectedValue(new Error('加载失败')) })
    await expect(performStageReset('next-customer', d)).resolves.toBe(false)
    expect(d.revoke).toHaveBeenCalledOnce()
    expect(d.complete).not.toHaveBeenCalled()
    expect(d.fail).toHaveBeenCalledOnce()
  })
})
