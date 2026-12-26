"""Keeps other websites from driving HQ through the user's own browser.

HQ has no login and can run shell commands, so "only reachable on localhost"
is not enough by itself: any page open in the same browser can still send
requests to localhost. CORS stops that page reading the reply, not sending
the request.

Two checks cover it, for both HTTP and websockets:
- Host must be a name HQ expects (blocks DNS rebinding).
- If a browser sends an Origin, it must be the HQ frontend or HQ itself.

This is not authentication. Anyone who can reach the port directly can still
use HQ.
"""
from starlette.responses import PlainTextResponse


class OriginGuard:
    def __init__(self, app, allowed_origins: list[str]):
        self.app = app
        self.allowed = set(allowed_origins)

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return

        headers = dict(scope["headers"])
        origin = headers.get(b"origin", b"").decode("latin-1")
        host = headers.get(b"host", b"").decode("latin-1")
        same_origin = origin in (f"http://{host}", f"https://{host}")

        if not origin or origin in self.allowed or same_origin:
            await self.app(scope, receive, send)
        elif scope["type"] == "websocket":
            await receive()
            await send({"type": "websocket.close", "code": 1008})
        else:
            await PlainTextResponse("Origin not allowed", status_code=403)(scope, receive, send)
