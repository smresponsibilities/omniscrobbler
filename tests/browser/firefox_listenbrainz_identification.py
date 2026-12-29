"""Check the identifying header on the wire in the installed add-on, only on loopback."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

CONTACT = "https://github.com/smresponsibilities/omniscrobbler/issues"


def probe(driver, addon_origin, stamp):
    expected = f'OmniScrobbler/{stamp["version"]} ({CONTACT})'
    seen = {"options": [], "background": []}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def respond(self, record):
            context = self.path.removeprefix("/")
            if context not in seen:
                self.send_error(404)
                return
            if record:
                seen[context].append(self.headers.get("User-Agent") == expected)
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", addon_origin)
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "User-Agent")
            self.end_headers()

        def do_GET(self):
            self.respond(True)

        def do_OPTIONS(self):
            self.respond(False)

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            completed = driver.execute_async_script("""
              const [endpoint, userAgent]=arguments;
              const done = arguments[arguments.length - 1];
              const check = async (send, context) => {
                try {
                  const response = await send(endpoint + '/' + context, {
                    headers: new Headers({'User-Agent': userAgent}),
                    cache: 'no-store', credentials: 'omit', redirect: 'error',
                    signal: AbortSignal.timeout(5000),
                  });
                  return response.status === 204;
                } catch { return false; }
              };
              (async () => {
                const options = await check(fetch, 'options');
                let background = false;
                try {
                  const page = await browser.runtime.getBackgroundPage();
                  if (page) background = await check(page.fetch.bind(page), 'background');
                } catch {}
                return {options, background};
              })().then(done, () => done({options:false, background:false}));
            """, f"http://127.0.0.1:{server.server_port}", expected)
        finally:
            server.shutdown()
    contexts = {
        name: {"requestCount": len(seen[name]), "completed": completed.get(name) is True,
               "exactHeader": seen[name] == [True]}
        for name in seen
    }
    return {
        "scope": "installed-firefox-standard-fetch-header-loopback",
        "sha": stamp["sha"], "memberDigest": stamp["digest"], "version": stamp["version"],
        "browserVersion": driver.capabilities.get("browserVersion"),
        "status": "PASS" if all(row["exactHeader"] and row["completed"]
                                for row in contexts.values()) else "FAIL",
        "contexts": contexts, "realProviderRequests": 0,
    }
