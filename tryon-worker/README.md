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

门店获准后，在启动 Web 前设置 `VITE_STORE_HD=true`，从大屏进入「商品试穿与海报」并选择炭灰短袖上衣。默认不启用此代理和生成入口。启用时，Vite 将 `/tryon-worker/*` 代理到该端口。HTTPS 演示反向代理需增加：

```caddyfile
reverse_proxy /tryon-worker/* 127.0.0.1:8765
```

状态接口为 `/tryon-worker/health`。停止工作进程会释放 GPU 显存。停止门店体验会销毁页面中的照片和结果 URL。
