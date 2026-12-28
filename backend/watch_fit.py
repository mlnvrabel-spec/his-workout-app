"""Short-lived, single-process Push A transfer. No Garmin credentials here."""

import asyncio
from secrets import compare_digest, randbelow
from time import monotonic

from fastapi import Request, Response

MAX_BYTES = 16 * 1024
LIFETIME = 600


def _crc(data):
    crc = 0
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ (0xA001 if crc & 1 else 0)
    return crc


def _push_a(data):
    # Only the dashboard's fixed FIT header, file_id and strength workout layout.
    # This gate is deliberately narrower than a general-purpose FIT importer.
    if (len(data) < 100 or data[0] != 14 or data[8:12] != b".FIT"
            or int.from_bytes(data[4:8], "little") != len(data) - 16
            or _crc(data[:14]) or _crc(data[14:])):
        return False
    offset = 14
    steps = 0
    names = 0
    while offset < len(data) - 2:
        if data[offset:offset+3] != b"\x40\0\0" or offset + 6 >= len(data) - 2:
            return False
        message = int.from_bytes(data[offset+3:offset+5], "little")
        count = data[offset+5]
        start = offset + 6 + 3 * count
        if start >= len(data) - 2 or data[start] != 0:
            return False
        fields = {}
        pos = start + 1
        for i in range(offset+6, start, 3):
            key, size = data[i:i+2]
            fields[key] = data[pos:pos+size]
            pos += size
        if pos > len(data) - 2 or len(fields) != count:
            return False
        if offset == 14:
            if message != 0 or fields.get(0) != b"\x05":  # File type workout
                return False
        elif not steps:
            steps = int.from_bytes(fields.get(6, b""), "little")
            if (message != 26 or fields.get(4) != b"\x0a" or fields.get(11) != b"\x14"
                    or fields.get(8) != b"Push A KG\0" or not 1 <= steps <= 50):
                return False
            remaining = steps
        elif remaining:
            if message != 27 or fields.get(254) != (steps - remaining).to_bytes(2, "little"):
                return False
            remaining -= 1
        elif message == 264:
            names += 1
        else:
            return False
        offset = pos
    return steps > 0 and remaining == 0 and names > 0


def add_watch_transfer(app, denied):
    # Single owner, one pending workout. Both handlers run on the same event
    # loop and never await between checking a transfer and using it.
    pending = None
    expiry = None

    def forget():
        nonlocal pending
        pending = None

    @app.post("/watch/push-a.fit")
    async def upload(request: Request):
        nonlocal pending, expiry
        if error := denied(request):
            return error
        if request.headers.get("content-type") != "application/octet-stream":
            return Response(status_code=415)
        data = bytearray()
        async for part in request.stream():
            if len(data) + len(part) > MAX_BYTES:
                return Response(status_code=413)
            data.extend(part)
        if not _push_a(data):
            return Response(status_code=422)
        code = f"{randbelow(100_000_000):08d}"
        if expiry:
            expiry.cancel()
        pending = {"auth": ("Bearer " + code).encode(), "data": bytes(data),
                   "until": monotonic() + LIFETIME, "failures": 0}
        expiry = asyncio.get_running_loop().call_later(LIFETIME, forget)
        return {"code": code, "expiresIn": LIFETIME}

    @app.get("/watch/push-a.fit")
    async def download(request: Request):
        auth = request.headers.get("authorization", "").encode()
        if pending and monotonic() >= pending["until"]:
            forget()
        if not pending or not compare_digest(auth, pending["auth"]):
            if pending and auth.startswith(b"Bearer ") and len(auth) == 15 and auth[7:].isdigit():
                pending["failures"] += 1
                if pending["failures"] >= 5:
                    forget()
            return Response(status_code=401)
        # A dropped Bluetooth connection can retry without minting another FIT ID.
        return Response(pending["data"], media_type="application/octet-stream", headers={
            "Content-Disposition": 'attachment; filename="Push-A-KG.fit"',
            "X-Content-Type-Options": "nosniff",
        })
