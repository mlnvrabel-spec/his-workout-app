"""Short-lived, single-process workout transfer. No Garmin credentials here."""

import asyncio
from secrets import compare_digest, randbelow
from time import monotonic

from fastapi import Request, Response

MAX_BYTES = 16 * 1024
LIFETIME = 600
LEGACY = "/watch/push-a.fit"
WORKOUTS = {
    b"Push A KG\0": "Push-A-KG.fit",
    b"Pull A KG\0": "Pull-A-KG.fit",
    b"Push B KG\0": "Push-B-KG.fit",
    b"Pull B KG\0": "Pull-B-KG.fit",
}


def _crc(data):
    crc = 0
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ (0xA001 if crc & 1 else 0)
    return crc


def _workout_filename(data):
    # Only the dashboard's fixed FIT header, file_id and strength workout layout.
    # This gate is deliberately narrower than a general-purpose FIT importer.
    if (len(data) < 100 or data[0] != 14 or data[8:12] != b".FIT"
            or int.from_bytes(data[4:8], "little") != len(data) - 16
            or _crc(data[:14]) or _crc(data[14:])):
        return None
    offset = 14
    steps = 0
    names = 0
    filename = None
    while offset < len(data) - 2:
        if data[offset:offset+3] != b"\x40\0\0" or offset + 6 >= len(data) - 2:
            return None
        message = int.from_bytes(data[offset+3:offset+5], "little")
        count = data[offset+5]
        start = offset + 6 + 3 * count
        if start >= len(data) - 2 or data[start] != 0:
            return None
        fields = {}
        pos = start + 1
        for i in range(offset+6, start, 3):
            key, size = data[i:i+2]
            fields[key] = data[pos:pos+size]
            pos += size
        if pos > len(data) - 2 or len(fields) != count:
            return None
        if offset == 14:
            if message != 0 or fields.get(0) != b"\x05":  # File type workout
                return None
        elif not steps:
            filename = WORKOUTS.get(bytes(fields.get(8, b"")))
            steps = int.from_bytes(fields.get(6, b""), "little")
            if (message != 26 or fields.get(4) != b"\x0a" or fields.get(11) != b"\x14"
                    or not filename or not 1 <= steps <= 50):
                return None
            remaining = steps
        elif remaining:
            if message != 27 or fields.get(254) != (steps - remaining).to_bytes(2, "little"):
                return None
            remaining -= 1
        elif message == 264:
            names += 1
        else:
            return None
        offset = pos
    return filename if steps and remaining == 0 and names else None


def add_watch_transfer(app, denied):
    # Single owner, one pending workout. Both handlers run on the same event
    # loop and never await between checking a transfer and using it.
    pending = None
    expiry = None

    def forget():
        nonlocal pending
        pending = None

    @app.post(LEGACY)
    @app.post("/watch/workout.fit")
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
        filename = _workout_filename(data)
        if not filename or (request.url.path == LEGACY and filename != "Push-A-KG.fit"):
            return Response(status_code=422)
        code = f"{randbelow(100_000_000):08d}"
        if expiry:
            expiry.cancel()
        pending = {"auth": ("Bearer " + code).encode(), "data": bytes(data), "filename": filename,
                   "until": monotonic() + LIFETIME, "failures": 0}
        expiry = asyncio.get_running_loop().call_later(LIFETIME, forget)
        return {"code": code, "expiresIn": LIFETIME}

    @app.get(LEGACY)
    @app.get("/watch/workout.fit")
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
        # Connect IQ can save the FIT before the companion sees its title.
        filename = pending["filename"]
        if request.url.path == LEGACY and filename != "Push-A-KG.fit":
            return Response(status_code=404)
        # A dropped Bluetooth connection can retry without minting another FIT ID.
        return Response(pending["data"], media_type="application/octet-stream", headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
        })
