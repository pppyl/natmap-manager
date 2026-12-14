import assert from "node:assert/strict";
import test from "node:test";
import { fetchHttpOrigin, shouldUseHttpSocket } from "./pages/public/http-origin.js";

const url = new URL("http://192.0.2.1:25880/api/example?item=1");

test("HTTP proxy defaults to the mapped IP even if an older manager omitted the variable", () => {
  const request = new Request("https://example.pages.dev/");
  const proxy = { NATMAP_WEB_MODE: "proxy" };
  assert.equal(shouldUseHttpSocket(request, url, proxy), true);
  assert.equal(shouldUseHttpSocket(request, url, { ...proxy, NATMAP_HTTP_TRANSPORT: "socket" }), true);
  assert.equal(shouldUseHttpSocket(request, url, { ...proxy, NATMAP_HTTP_TRANSPORT: "fetch" }), false);
  assert.equal(shouldUseHttpSocket(request, url, { NATMAP_WEB_MODE: "redirect" }), false);
  assert.equal(shouldUseHttpSocket(request, new URL("https://example.org/"), proxy), false);
  const upgrade = new Request(request.url, { headers: { Upgrade: "websocket" } });
  assert.equal(shouldUseHttpSocket(upgrade, url, proxy), false);
});

function originSocket(chunks) {
  const sent = [];
  return {
    opened: Promise.resolve(),
    closed: Promise.resolve(),
    closeCount: 0,
    async close() { this.closeCount++; },
    writable: new WritableStream({ write(bytes) { sent.push(Buffer.from(bytes)); } }),
    readable: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(Buffer.from(chunk));
        controller.close();
      },
    }),
    requestBytes: () => Buffer.concat(sent),
  };
}

test("uses the current IP and port for HTTP and streams a split response", async () => {
  const socket = originSocket([
    "HTTP/1.1 200 OK\r\nConnection: close\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\n\r",
    "\nfirst ", "second",
  ]);
  const request = new Request("https://example.pages.dev/api/example?item=1");
  const headers = new Headers({ "X-Forwarded-Proto": "https", "Accept-Encoding": "br" });
  const response = await fetchHttpOrigin(request, url, headers, target => {
    assert.deepEqual(target, { hostname: "192.0.2.1", port: 25880 });
    return socket;
  });
  const sent = socket.requestBytes().toString();
  assert.match(sent, /^GET \/api\/example\?item=1 HTTP\/1\.0\r\n/);
  assert.match(sent, /\r\nhost: 192\.0\.2\.1:25880\r\n/i);
  assert.match(sent, /\r\nx-forwarded-proto: https\r\n/i);
  assert.match(sent, /\r\naccept-encoding: identity\r\n/i);
  assert.equal(response.headers.has("connection"), false);
  assert.deepEqual(response.headers.getSetCookie(), ["a=1", "b=2"]);
  assert.equal(await response.text(), "first second");
  assert.equal(socket.closeCount, 1);
});

test("a JSON form is delivered once with the UTF-8 byte length", async () => {
  const body = JSON.stringify({ name: "交换机" });
  const request = new Request(url, { method: "POST", body });
  const socket = originSocket(["HTTP/1.1 204 No Content\r\n\r\n"]);
  let connections = 0;
  const response = await fetchHttpOrigin(request, url, new Headers(request.headers), () => {
    connections++;
    return socket;
  });
  const [head, sent] = socket.requestBytes().toString().split("\r\n\r\n");
  assert.equal(connections, 1);
  assert.ok(head.toLowerCase().includes("content-length: " + Buffer.byteLength(body)));
  assert.equal(sent, body);
  assert.equal(response.status, 204);
  assert.equal(response.body, null);
  assert.equal(socket.closeCount, 1);
});

test("empty and oversized origin headers release the connection", async () => {
  for (const chunks of [[], ["x".repeat(65537)]]) {
    const socket = originSocket(chunks);
    await assert.rejects(fetchHttpOrigin(new Request(url), url, new Headers(), () => socket));
    assert.equal(socket.closeCount, 1);
  }
});
