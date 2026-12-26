"""Browser-only helpers for exact Firefox extension test instrumentation."""
import json


class MainRealm:
    # Standard WebDriver BiDi, targeting only the active extension fixture document.
    def __init__(self, browser, route="/options.html#preferences"):
        import websocket
        self.socket = websocket.create_connection(
            browser.capabilities["webSocketUrl"], timeout=5, suppress_origin=True,
        )
        self.sequence = 0
        target = browser.current_url
        contexts = self.call("browsingContext.getTree", {"maxDepth": 0})["contexts"]
        located = [item["context"] for item in contexts if item["url"] == target]
        assert len(located) == 1 and target.endswith(route), contexts
        self.context = located[0]

    def call(self, method, params):
        self.sequence += 1
        self.socket.send(json.dumps({"id": self.sequence, "method": method, "params": params}))
        while True:
            reply = json.loads(self.socket.recv())
            if reply.get("id") == self.sequence:
                assert reply["type"] == "success", reply
                return reply["result"]

    def evaluate(self, expression):
        result = self.call("script.evaluate", {
            "expression": expression, "target": {"context": self.context}, "awaitPromise": True,
        })
        assert result["type"] == "success", result
        return result["result"].get("value")

    def close(self):
        self.socket.close()


