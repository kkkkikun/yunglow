export type StageResetMode = 'exit' | 'next-customer'

export type StageResetDeps = {
  /** 同步清理当前顾客状态并锁定画面；由调用方按模式决定是否退出大屏。 */
  begin: (mode: StageResetMode) => void
  /** 撤销旧体验会话。 */
  revoke: () => Promise<void>
  /** 加载新体验（服务端建立新会话并刷新目录）。 */
  load: () => Promise<void>
  /** 清理成功后解锁并提示。 */
  complete: (mode: StageResetMode) => void
  /** 任一步失败时保持锁定，由调用方展示重试入口。 */
  fail: () => void
}

/**
 * 现场会话重置编排：先撤销旧会话再加载新会话，全部成功才解锁。
 * 结束单次体验（next-customer）与退出大屏（exit）共用同一路径，
 * 避免结束体验只关页面而残留上一位顾客的选择与会话。
 */
export async function performStageReset(
  mode: StageResetMode,
  deps: StageResetDeps,
): Promise<boolean> {
  deps.begin(mode)
  try {
    await deps.revoke()
    await deps.load()
    deps.complete(mode)
    return true
  } catch {
    deps.fail()
    return false
  }
}
