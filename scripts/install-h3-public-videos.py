#!/usr/bin/env python3
"""Install the public MP4 listing without restarting the H3 worker."""

from datetime import datetime
import os
from pathlib import Path
import shutil
import subprocess

from publish_h3_videos import publish


PROXY = Path("/workspace/h3/proxy")
CONFIG = PROXY / "nginx.conf"
SNIPPET = PROXY / "h3-public-videos.nginx.conf"
CRON = Path("/etc/cron.d/h3-public-videos")
BEGIN = "        # BEGIN H3 PUBLIC VIDEOS"
END = "        # END H3 PUBLIC VIDEOS"


def install() -> None:
    count = publish()
    original = CONFIG.read_text()
    snippet = SNIPPET.read_text().rstrip() + "\n\n"
    if BEGIN in original and END in original:
        start = original.index(BEGIN)
        finish = original.index(END, start) + len(END)
        updated = original[:start] + snippet.rstrip() + original[finish:]
    else:
        needle = "        location / {"
        if original.count(needle) != 1:
            raise RuntimeError("Nginx proxy location is not unique; review configuration manually.")
        updated = original.replace(needle, snippet + needle, 1)
    backup = PROXY / f"nginx.conf.bak-{datetime.now().strftime('%Y%m%d-%H%M%S')}"
    shutil.copy2(CONFIG, backup)
    temporary = PROXY / f"nginx.conf.{os.getpid()}.tmp"
    temporary.write_text(updated)
    os.chmod(temporary, CONFIG.stat().st_mode & 0o777)
    os.replace(temporary, CONFIG)
    try:
        subprocess.run(["/usr/sbin/nginx", "-t", "-c", str(CONFIG)], check=True)
        subprocess.run(["/usr/sbin/nginx", "-s", "reload", "-c", str(CONFIG)], check=True)
    except Exception:
        shutil.copy2(backup, CONFIG)
        subprocess.run(["/usr/sbin/nginx", "-s", "reload", "-c", str(CONFIG)], check=False)
        raise
    command = "/usr/bin/python3 /workspace/h3/proxy/publish_h3_videos.py >> /var/log/h3-public-videos.log 2>&1"
    CRON.write_text(f"* * * * * root {command}\n")
    os.chmod(CRON, 0o644)
    print(f"Published {count} existing MP4 files; Nginx reloaded; cron installed; backup: {backup}")


if __name__ == "__main__":
    install()
