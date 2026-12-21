"""本机 GPU 高清试穿工作进程。人物照片只在当前请求内存中处理。"""

from __future__ import annotations

from contextlib import asynccontextmanager
from io import BytesIO
import os
from pathlib import Path
import secrets
from threading import Lock

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from PIL import Image, UnidentifiedImageError

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_GARMENT = ROOT / "output/imagegen/yiwu-11-vton-reference-candidate-v2.png"
GARMENT_PATH = Path(os.environ.get("YUNGLOW_GARMENT_IMAGE", str(DEFAULT_GARMENT)))
WEIGHTS_DIR = Path(os.environ.get("YUNGLOW_VTON_WEIGHTS_DIR", str(ROOT / "var/fashn-vton-1.5")))
MAX_IMAGE_BYTES = 12 * 1024 * 1024
MAX_IMAGE_EDGE = 4096
VTON_TIMESTEPS = max(10, min(50, int(os.environ.get("YUNGLOW_VTON_TIMESTEPS", "20"))))
WORKER_TOKEN_ENV = "YUNGLOW_TRYON_WORKER_TOKEN"
WORKER_TOKEN_HEADER = "x-yunglow-worker-token"


def token_valid(provided: str | None, expected: str | None) -> bool:
    return bool(expected) and secrets.compare_digest(provided or "", expected)


def require_worker_token(request: Request) -> None:
    """推理端点访问控制：未配置令牌时关闭入口，令牌不匹配时拒绝。"""
    expected = os.environ.get(WORKER_TOKEN_ENV)
    if not expected:
        raise HTTPException(status_code=503, detail="WORKER_NOT_CONFIGURED")
    if not token_valid(request.headers.get(WORKER_TOKEN_HEADER), expected):
        raise HTTPException(status_code=401, detail="WORKER_UNAUTHORIZED")
REQUIRED_WEIGHTS = (
    WEIGHTS_DIR / "model.safetensors",
    WEIGHTS_DIR / "dwpose/yolox_l.onnx",
    WEIGHTS_DIR / "dwpose/dw-ll_ucoco_384.onnx",
)

pipeline = None
pipeline_lock = Lock()
inference_lock = Lock()


def load_pipeline():
    global pipeline
    if pipeline is not None:
        return pipeline
    with pipeline_lock:
        if pipeline is None:
            if not WEIGHTS_DIR.is_dir():
                raise RuntimeError("VTON_WEIGHTS_NOT_INSTALLED")
            import torch

            if not torch.cuda.is_available():
                raise RuntimeError("CUDA_NOT_AVAILABLE")
            from fashn_human_parser import FashnHumanParser
            from fashn_vton import TryOnPipeline
            from fashn_vton.dwpose import DWposeDetector

            class StorePipeline(TryOnPipeline):
                def _setup_pose_model(self):
                    self.pose_model = DWposeDetector(
                        checkpoints_dir=os.path.join(self.weights_dir, "dwpose"),
                        device="cpu",
                    )

                def _setup_hp_model(self):
                    self.hp_model = FashnHumanParser(device="cpu")

            pipeline = StorePipeline(weights_dir=str(WEIGHTS_DIR), device="cuda")
    return pipeline


def decode_person(payload: bytes) -> Image.Image:
    try:
        with Image.open(BytesIO(payload)) as source:
            if source.width < 128 or source.height < 128:
                raise HTTPException(status_code=422, detail="IMAGE_TOO_SMALL")
            if max(source.size) > MAX_IMAGE_EDGE:
                raise HTTPException(status_code=422, detail="IMAGE_TOO_LARGE")
            source.verify()
        with Image.open(BytesIO(payload)) as source:
            return source.convert("RGB")
    except UnidentifiedImageError as error:
        raise HTTPException(status_code=415, detail="UNSUPPORTED_IMAGE") from error
    except OSError as error:
        raise HTTPException(status_code=415, detail="INVALID_IMAGE") from error


def generate(person_payload: bytes) -> bytes:
    model = load_pipeline()
    if not GARMENT_PATH.is_file():
        raise RuntimeError("GARMENT_REFERENCE_NOT_FOUND")
    person = decode_person(person_payload)
    try:
        with Image.open(GARMENT_PATH) as garment_source:
            garment = garment_source.convert("RGB")
        try:
            with inference_lock:
                result = model(
                    person_image=person,
                    garment_image=garment,
                    category="tops",
                    garment_photo_type="flat-lay",
                    num_timesteps=VTON_TIMESTEPS,
                )
            if not result.images:
                raise RuntimeError("VTON_EMPTY_RESULT")
            output = BytesIO()
            result.images[0].save(output, format="PNG", optimize=True)
            return output.getvalue()
        finally:
            garment.close()
    finally:
        person.close()


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    global pipeline
    if pipeline is not None:
        close = getattr(pipeline, "close", None)
        if callable(close):
            close()
        pipeline = None


app = FastAPI(title="YUNGLOW 本机高清试穿", lifespan=lifespan)


@app.get("/tryon-worker/health")
def health() -> dict[str, object]:
    import torch

    weights_ready = all(path.is_file() for path in REQUIRED_WEIGHTS)
    cuda_available = torch.cuda.is_available()
    return {
        "status": "ready" if weights_ready and GARMENT_PATH.is_file() and cuda_available else "setup_required",
        "model_loaded": pipeline is not None,
        "garment_ready": GARMENT_PATH.is_file(),
        "weights_ready": weights_ready,
        "cuda_available": cuda_available,
        "gpu": torch.cuda.get_device_name(0) if cuda_available else None,
    }


@app.post("/tryon-worker/v1/try-on")
async def try_on(request: Request) -> Response:
    require_worker_token(request)
    content_type = request.headers.get("content-type", "").split(";", 1)[0].lower()
    if content_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise HTTPException(status_code=415, detail="UNSUPPORTED_IMAGE")
    payload_buffer = bytearray()
    async for chunk in request.stream():
        payload_buffer.extend(chunk)
        if len(payload_buffer) > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=413, detail="IMAGE_TOO_LARGE")
    payload = bytes(payload_buffer)
    del payload_buffer
    if not payload:
        raise HTTPException(status_code=422, detail="EMPTY_IMAGE")
    if len(payload) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="IMAGE_TOO_LARGE")
    try:
        result = await run_in_threadpool(generate, payload)
    except HTTPException:
        raise
    except RuntimeError as error:
        code = str(error)
        if code in {
            "VTON_WEIGHTS_NOT_INSTALLED",
            "GARMENT_REFERENCE_NOT_FOUND",
            "CUDA_NOT_AVAILABLE",
        }:
            raise HTTPException(status_code=503, detail=code) from error
        import logging

        logging.getLogger("yunglow.tryon").exception("本机静态试穿推理失败")
        raise HTTPException(status_code=503, detail="VTON_INFERENCE_FAILED") from error
    except Exception as error:
        import logging

        logging.getLogger("yunglow.tryon").exception("本机静态试穿推理失败")
        raise HTTPException(status_code=503, detail="VTON_INFERENCE_FAILED") from error
    finally:
        del payload
    return Response(
        content=result,
        media_type="image/png",
        headers={"Cache-Control": "no-store, private", "Pragma": "no-cache"},
    )
