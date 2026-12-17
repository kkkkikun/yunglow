# 本地姿态模型

- 资源：MediaPipe Pose Landmarker Lite，浮点 16，版本 1。
- 来源：<https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task>
- SHA-256：`59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a`
- 用途：浏览器 CPU 姿态关键点基线，只在用户主动开启相机后加载。
- 模型方案说明：<https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker>
- MediaPipe Tasks Vision 包版本 `0.10.22-rc.20250304`，包元数据声明 Apache-2.0。模型文件由 Google 官方存储提供；打包前应继续核对该模型权重是否有独立许可或附加使用条件。

模型文件较大，运行时只从本仓库静态资源加载，不请求外部 CDN。
