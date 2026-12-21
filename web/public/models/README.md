# 本地姿态模型

- 资源：MediaPipe Pose Landmarker Lite，浮点 16，版本 1。
- 来源：<https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task>
- SHA-256：`59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a`
- 用途：浏览器 CPU 姿态关键点基线，只在用户主动开启相机后加载。
- Google 官方方案文档：<https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker>。其 Models 表链接到 [Pose Landmarker Lite 模型卡](https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Lite)。
- 模型卡将许可标为 Apache-2.0，并引用上游 Google 的 `Model Card BlazePose GHUM 3D.pdf`。模型卡列出的 `pose_landmarker_lite.task` SHA-256 与本仓库文件一致。核对输出为 `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a`。
- MediaPipe Tasks Vision 包版本 `0.10.22-rc.20250304`，包元数据声明 Apache-2.0。模型权重与运行包的许可依据分别记录。
- 核对日期：2026-12-17。

模型文件较大，运行时只从本仓库静态资源加载，不请求外部 CDN。

## 本地手部定位

2026-12-18 引入 Google MediaPipe Hand Landmarker float16 v1，仅相机启动后加载。用于托腮等近景的腕点校正和手部遮挡。不可用时继续使用姿态模型。

- [原始模型](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task)
- SHA-256 fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1
- [第三方模型卡](https://huggingface.co/fastforks/mediapipe-hand) 对同一哈希前缀标注 Apache-2.0。公开分发前须复核上游权重许可。
