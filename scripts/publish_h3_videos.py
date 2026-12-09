#!/usr/bin/env python3
"""Publish only completed H3 MP4 files to Nginx's public video directory."""

import os
from pathlib import Path
import re
import shutil
import time


SOURCE = Path(os.environ.get("H3_VIDEO_SOURCE_DIR", "/tmp/storage"))
PUBLIC = Path(os.environ.get("H3_PUBLIC_VIDEO_DIR", "/workspace/h3/proxy/public-videos"))
VIDEO_NAME = re.compile(r"video_gen_[0-9a-f]{32}")


def publish() -> int:
    PUBLIC.mkdir(parents=True, exist_ok=True, mode=0o755)
    published = 0
    for source in SOURCE.iterdir():
        if not VIDEO_NAME.fullmatch(source.name) or not source.is_file():
            continue
        stat = source.stat()
        if stat.st_size < 12 or time.time() - stat.st_mtime < 10:
            continue
        with source.open("rb") as video:
            video.seek(4)
            if video.read(4) != b"ftyp":
                continue
        destination = PUBLIC / f"{source.name}.mp4"
        if destination.exists() and destination.stat().st_size == stat.st_size:
            continue
        temporary = PUBLIC / f".{source.name}.{os.getpid()}.tmp"
        try:
            shutil.copyfile(source, temporary)
            os.chmod(temporary, 0o644)
            os.replace(temporary, destination)
        finally:
            temporary.unlink(missing_ok=True)
        published += 1
    return published


if __name__ == "__main__":
    count = publish()
    if count:
        print(f"Published {count} MP4 file(s).")
