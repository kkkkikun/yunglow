# 门店高清静态试穿工作进程

该可选进程在门店电脑本机运行 FASHN VTON 1.5。姿态检测与人体解析运行在 CPU，图像生成运行在 GPU，以控制 8 GB 显存占用。浏览器只在导购点击生成后提交一帧相机图像，工作进程以内存流接收并返回 PNG，不写入照片或结果文件。工作进程与业务 API 使用独立 Python 环境。

默认使用 20 步采样。`YUNGLOW_VTON_TIMESTEPS` 可设置 10–50 步，数值越高生成越慢，细节表现也可能变化。当前 20 步样例耗时约 29 秒，30 步约 43 秒。

## 准备模型

需要 Python 3.11 或 3.12、uv、支持 CUDA 12.6 的 NVIDIA 驱动和本地 GPU。此工作进程固定 PyTorch CUDA 12.6 轮子，模型权重和 DWPose 文件约 2 GB，首次运行还会下载人体解析权重。

```bash
cd tryon-worker
uv sync
git clone https://github.com/fashn-AI/fashn-vton-1.5.git vendor/fashn-vton-1.5
git -C vendor/fashn-vton-1.5 checkout 194a30deb69ebf9acc445a13a8695a0d85aa16ea
uv pip install --python .venv/bin/python --index-url https://download.pytorch.org/whl/cu126 --extra-index-url https://pypi.org/simple torch==2.7.1+cu126 torchvision==0.22.1+cu126
uv pip install --python .venv/bin/python onnxruntime-gpu==1.21.0
uv pip install --python .venv/bin/python --no-deps vendor/fashn-vton-1.5
uv run python vendor/fashn-vton-1.5/scripts/download_weights.py --weights-dir ../var/fashn-vton-1.5
```

上游当前没有版本标签，使用经过核对的提交号固定推理代码版本。

## 启动

从仓库根目录执行：

```bash
uv run --project tryon-worker uvicorn app:app --app-dir tryon-worker --host 127.0.0.1 --port 8765
```

本地开发时，Vite 将 `/tryon-worker/*` 代理到该端口。推理端点
`POST /tryon-worker/v1/try-on` 要求访问令牌：进程环境变量
`YUNGLOW_TRYON_WORKER_TOKEN` 未设置时工作进程拒绝推理（503），
令牌不匹配时返回 401。浏览器不持有令牌；仅 CORS 不能阻止无凭据请求。

本地开发时在两个进程使用同一个随机长令牌（仅本机环境变量，勿写进仓库）：

```bash
export YUNGLOW_TRYON_WORKER_TOKEN=<随机长令牌>
uv run --project tryon-worker uvicorn app:app --app-dir tryon-worker --host 127.0.0.1 --port 8765
# 另一个终端启动前端，Vite 代理会注入该令牌并剥离浏览器自带的同名头
YUNGLOW_TRYON_WORKER_TOKEN=<同一令牌> pnpm --dir web dev
```

HTTPS 演示反向代理需先剥离客户端传入的令牌头，再由反代注入服务端环境变量：

```caddyfile
@tryonWorker path /tryon-worker/*
reverse_proxy @tryonWorker 127.0.0.1:8765 {
	header_up -X-Yunglow-Worker-Token
	header_up X-Yunglow-Worker-Token {$YUNGLOW_TRYON_WORKER_TOKEN}
}
```

状态接口为 `/tryon-worker/health`。停止工作进程会释放 GPU 显存。停止门店体验会销毁页面中的照片和结果 URL。
