// Use the leased IPv4 address directly for normal HTTP reverse-proxy requests.
// The caller supplies the validated, unexpired NATMap IPv4 endpoint from D1.
const MAX_HEADER_BYTES = 64 * 1024;
const MAX_UNKNOWN_BODY = 1024 * 1024;
const ORIGIN_TIMEOUT_MS = 20000;
const encoder = new TextEncoder();

export function shouldUseHttpSocket(request, origin, env) {
  // Older managers may deploy this template without a transport variable.
  return env.NATMAP_WEB_MODE === "proxy" && origin.protocol === "http:" &&
    env.NATMAP_HTTP_TRANSPORT !== "fetch" && !request.headers.has("Upgrade");
}

function removeConnectionHeaders(headers) {
  const tokens = (headers.get("Connection") || "").split(",");
  for (const token of tokens) {
    const name = token.trim();
    if (name) headers.delete(name);
  }
  for (const name of [
    "Connection", "Keep-Alive", "Proxy-Authenticate", "Proxy-Authorization",
    "Proxy-Connection", "TE", "Trailer", "Transfer-Encoding", "Upgrade", "Expect",
  ]) headers.delete(name);
}

async function requestBody(request) {
  if (!request.body) return { length: 0, stream: null };
  const size = request.headers.get("Content-Length");
  if (size !== null && /^\d+$/.test(size) && Number.isSafeInteger(Number(size))) {
    return { length: Number(size), stream: request.body };
  }
  // HTTP/1.0 needs a known length. Only buffer requests without a declared size.
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return { length, stream: new Blob(chunks).stream() };
      length += value.byteLength;
      if (length > MAX_UNKNOWN_BODY) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

async function sendRequest(socket, request, url, headers, body) {
  removeConnectionHeaders(headers);
  headers.set("Host", url.host);
  headers.set("Connection", "close");
  headers.set("Accept-Encoding", "identity");
  headers.delete("Content-Length");
  if (body.stream || ["POST", "PUT", "PATCH"].includes(request.method)) {
    headers.set("Content-Length", String(body.length));
  }
  const lines = [`${request.method} ${url.pathname}${url.search} HTTP/1.0`];
  for (const [name, value] of headers) {
    if (name.startsWith("cf-") || name === "cdn-loop") continue;
    lines.push(`${name}: ${value}`);
  }
  const writer = socket.writable.getWriter();
  try {
    await writer.write(encoder.encode(lines.join("\r\n") + "\r\n\r\n"));
  } finally {
    writer.releaseLock();
  }
  if (body.stream) await body.stream.pipeTo(socket.writable, { preventClose: true });
}

async function readResponseHead(reader) {
  const bytes = new Uint8Array(MAX_HEADER_BYTES);
  let used = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) throw new Error("Missing HTTP response");
    for (let i = 0; i < value.length; i++) {
      if (used === bytes.length) throw new Error("HTTP headers too large");
      bytes[used++] = value[i];
      if (used < 4 || bytes[used - 1] !== 10 || bytes[used - 2] !== 13 ||
          bytes[used - 3] !== 10 || bytes[used - 4] !== 13) continue;
      const lines = new TextDecoder().decode(bytes.subarray(0, used - 4)).split("\r\n");
      const statusLine = /^HTTP\/1\.[01] ([2-5]\d{2})(?: |$)/.exec(lines.shift());
      if (!statusLine) throw new Error("Invalid HTTP status");
      const headers = new Headers();
      for (const line of lines) {
        const colon = line.indexOf(":");
        if (colon < 1) throw new Error("Invalid HTTP header");
        headers.append(line.slice(0, colon), line.slice(colon + 1).trim());
      }
      // One HTTP/1.0 exchange per connection, with a length or an EOF-framed response.
      if (headers.has("Transfer-Encoding")) throw new Error("Unexpected HTTP/1.0 transfer coding");
      removeConnectionHeaders(headers);
      return { status: Number(statusLine[1]), headers, firstBytes: value.subarray(i + 1) };
    }
  }
}

function responseBody(reader, firstBytes, close) {
  return new ReadableStream({
    start(controller) {
      if (firstBytes.length) controller.enqueue(firstBytes);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          await close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        controller.error(error);
        await close();
      }
    },
    cancel: close,
  });
}

export async function fetchHttpOrigin(request, url, headers, connect) {
  const body = await requestBody(request);
  if (!body) return new Response("请求正文过大，请提供 Content-Length。", { status: 413 });
  const socket = connect({ hostname: url.hostname, port: Number(url.port || 80) });
  const close = () => socket.close().catch(() => {});
  const timer = setTimeout(close, ORIGIN_TIMEOUT_MS);
  socket.closed.catch(() => {});
  try {
    await socket.opened;
    await sendRequest(socket, request, url, headers, body);
    const reader = socket.readable.getReader();
    const head = await readResponseHead(reader);
    if (request.method === "HEAD" || [204, 205, 304].includes(head.status)) {
      await close();
      return new Response(null, head);
    }
    return new Response(responseBody(reader, head.firstBytes, close), head);
  } catch (error) {
    await close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
