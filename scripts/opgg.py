"""Small client for OP.GG's official MCP server (the data door OP.GG opens for apps).

Only the Python standard library is used. Calls are made one at a time with a
short pause so the server is not hammered.
"""
import json
import time
import urllib.error
import urllib.request

ENDPOINT = "https://mcp-api.op.gg/mcp"
CLIENT_APP = "lab-tft-guide/1.0"


class OpggError(RuntimeError):
    pass


class Opgg:
    def __init__(self, timeout=90, pause=0.4):
        self.timeout = timeout
        self.pause = pause
        self.sid = None
        self._next_id = 0
        self._start()

    # -- low level -------------------------------------------------------
    def _id(self):
        self._next_id += 1
        return self._next_id

    def _post(self, payload, want_reply=True):
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "User-Agent": CLIENT_APP,
        }
        if self.sid:
            headers["mcp-session-id"] = self.sid
        req = urllib.request.Request(
            ENDPOINT, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST"
        )
        with urllib.request.urlopen(req, timeout=self.timeout) as resp:
            sid = resp.headers.get("mcp-session-id")
            if sid:
                self.sid = sid
            ctype = resp.headers.get("Content-Type", "")
            body = resp.read().decode("utf-8")
        if not want_reply:
            return None
        if "text/event-stream" in ctype:
            msgs = []
            for line in body.splitlines():
                if line.startswith("data:") and line[5:].strip():
                    msg = json.loads(line[5:].strip())
                    if msg.get("id") == payload.get("id"):
                        msgs.append(msg)
            if not msgs:
                raise OpggError("no reply found in event stream")
            return msgs[-1]
        return json.loads(body)

    def _start(self):
        self.sid = None
        reply = self._post({
            "jsonrpc": "2.0", "id": self._id(), "method": "initialize",
            "params": {
                "protocolVersion": "2025-03-26",
                "capabilities": {},
                "clientInfo": {"name": "lab-tft-guide", "version": "1.0"},
            },
        })
        if "error" in reply:
            raise OpggError(f"initialize failed: {reply['error']}")
        self._post({"jsonrpc": "2.0", "method": "notifications/initialized"}, want_reply=False)

    def _request(self, method, params=None, retries=3):
        for attempt in range(retries + 1):
            try:
                reply = self._post({"jsonrpc": "2.0", "id": self._id(), "method": method,
                                    "params": params or {}})
                if "error" in reply:
                    raise OpggError(f"{method}: {reply['error']}")
                time.sleep(self.pause)
                return reply["result"]
            except (urllib.error.URLError, TimeoutError, ConnectionError, OpggError,
                    json.JSONDecodeError, KeyError) as exc:
                if attempt == retries:
                    raise
                time.sleep(3 * (2 ** attempt))
                # an expired session answers 400/404: open a new one
                if isinstance(exc, urllib.error.HTTPError) and exc.code in (400, 404):
                    self._start()

    # -- public ----------------------------------------------------------
    def list_tools(self):
        result = self._request("tools/list")
        return {t["name"]: t for t in result["tools"]}

    def read_resource(self, uri):
        result = self._request("resources/read", {"uri": uri})
        return json.loads(result["contents"][0]["text"])

    def call(self, tool, **arguments):
        arguments.setdefault("client_app", CLIENT_APP)
        result = self._request("tools/call", {"name": tool, "arguments": arguments})
        text = result["content"][0].get("text", "")
        if result.get("isError"):
            raise OpggError(f"{tool}: {text[:300]}")
        return json.loads(text)
