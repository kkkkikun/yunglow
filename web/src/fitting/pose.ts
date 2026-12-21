import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'

export async function localTracker(mode: 'IMAGE' | 'VIDEO', signal: AbortSignal) {
  const runtime = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
  signal.throwIfAborted()
  const model = await PoseLandmarker.createFromOptions(runtime, {
    baseOptions: { modelAssetPath: '/models/pose_landmarker_lite.task', delegate: 'CPU' },
    runningMode: mode,
    numPoses: 1,
  })
  if (signal.aborted) {
    model.close()
    signal.throwIfAborted()
  }
  return model
}
