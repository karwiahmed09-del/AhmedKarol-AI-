"""Best-effort in-process scheduler for the free single-instance MVP."""
from __future__ import annotations
import logging
import os
import threading
import time
from typing import Callable

log = logging.getLogger("bidlens.scheduler")
_started = False
_lock = threading.Lock()


def start_scheduler(job: Callable[[], dict]) -> None:
    global _started
    with _lock:
        if _started:
            return
        _started = True
    interval = max(900, int(os.getenv("TED_SYNC_INTERVAL_SECONDS", "21600")))

    def runner():
        time.sleep(30)
        while True:
            try:
                log.info("Scheduled procurement sync result (TED + World Bank): %s", job())
            except Exception:
                log.exception("Scheduled TED sync failed")
            time.sleep(interval)

    threading.Thread(target=runner, name="bidlens-ted-sync", daemon=True).start()
    log.info("Best-effort procurement scheduler started; interval_seconds=%s", interval)
