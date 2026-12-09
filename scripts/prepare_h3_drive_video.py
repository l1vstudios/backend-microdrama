#!/usr/bin/env python3
"""Expose one completed H3 MP4 to Vast Cloud Copy and save its final frame."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys


VIDEO_ID = re.compile(r"video_gen_[0-9a-f]{32}\Z")
SOURCE = Path(os.environ.get("H3_VIDEO_SOURCE_DIR", "/tmp/storage"))
READY = Path(os.environ.get("H3_DRIVE_READY_DIR", "/workspace/h3/proxy/drive-ready"))
FRAMES = Path(os.environ.get("H3_END_FRAME_DIR", "/workspace/h3/proxy/endframes"))


def prepare(video_id: str, clip_seconds: int = 0, resolution: str = "720p", crf: int = 18) -> dict:
    if not VIDEO_ID.fullmatch(video_id):
        raise ValueError("Invalid H3 video ID")
    if resolution not in ("720p", "1080p") or crf not in (18, 20, 23):
        raise ValueError("Invalid H3 export settings")
    if clip_seconds not in (0, 2):
        raise ValueError("Only a 2-second trim is supported")
    source = SOURCE / video_id
    if not source.is_file() or source.stat().st_size < 12:
        raise FileNotFoundError(f"Completed MP4 is not on GPU storage: {video_id}")
    with source.open("rb") as video:
        video.seek(4)
        if video.read(4) != b"ftyp":
            raise ValueError(f"GPU file is not an MP4: {video_id}")
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
         "-of", "csv=p=0", str(source)], capture_output=True, text=True, timeout=30, check=False,
    )
    expected_size = (1088, 1920) if resolution == "1080p" else (768, 1344)
    if probe.returncode or probe.stdout.strip() != f"{expected_size[0]},{expected_size[1]}":
        raise ValueError(f"H3 MP4 dimensions do not match direct {resolution} job: {probe.stdout.strip()}")

    ready_dir = READY / video_id
    ready_dir.mkdir(parents=True, exist_ok=True, mode=0o755)
    ready_file = ready_dir / f"{video_id}.mp4"
    if clip_seconds == 2:
        if not ready_file.exists():
            temporary_video = ready_dir / f".{video_id}.{os.getpid()}.mp4"
            try:
                result = subprocess.run(
                    ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(source),
                     "-t", "2",
                     "-c:v", "libx264", "-preset", "fast", "-crf", str(crf),
                     "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k",
                     "-movflags", "+faststart", str(temporary_video)],
                    stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=600, check=False,
                )
                if result.returncode or not temporary_video.is_file() or temporary_video.stat().st_size < 12:
                    raise ValueError(f"Could not export H3 MP4: {result.stderr.decode(errors='replace')[-300:]}")
                os.chmod(temporary_video, 0o644)
                os.replace(temporary_video, ready_file)
            finally:
                temporary_video.unlink(missing_ok=True)
    else:
        if not ready_file.exists():
            os.link(source, ready_file)
        elif not os.path.samefile(source, ready_file):
            raise ValueError(f"Drive staging file differs from H3 output: {video_id}")

    FRAMES.mkdir(parents=True, exist_ok=True, mode=0o755)
    frame = FRAMES / f"{video_id}.jpg"
    frame_error = None
    if not frame.is_file() or frame.stat().st_size < 100:
        temporary = FRAMES / f".{video_id}.{os.getpid()}.jpg"
        try:
            result = subprocess.run(
                ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(ready_file),
                 "-fps_mode", "passthrough", "-q:v", "3", "-update", "1", str(temporary)],
                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=90, check=False,
            )
            if result.returncode or not temporary.is_file() or temporary.stat().st_size < 100:
                frame_error = (result.stderr.decode(errors="replace") or "ffmpeg produced no frame")[-300:]
            else:
                os.chmod(temporary, 0o644)
                os.replace(temporary, frame)
        except (OSError, subprocess.TimeoutExpired) as error:
            frame_error = str(error)[-300:]
        finally:
            temporary.unlink(missing_ok=True)
    return {
        "id": video_id,
        "resolution": resolution,
        "width": expected_size[0],
        "height": expected_size[1],
        "size": ready_file.stat().st_size,
        "ready_dir": str(ready_dir),
        "frame_path": str(frame) if frame.is_file() else None,
        "frame_error": frame_error,
    }


if __name__ == "__main__":
    try:
        print(json.dumps(prepare(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 0,
                                 sys.argv[3] if len(sys.argv) > 3 else "720p",
                                 int(sys.argv[4]) if len(sys.argv) > 4 else 18)))
    except (IndexError, OSError, ValueError, subprocess.TimeoutExpired) as error:
        print(json.dumps({"error": str(error)}))
        sys.exit(1)
