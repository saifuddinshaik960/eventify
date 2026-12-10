import http from 'node:http';
import { Duplex } from 'node:stream';

/**
 * Creates an in-process HTTP requester backed by Express's `app.handle(...)`
 * so tests run reliably without binding TCP sockets.
 */
export function createRawRequester(app) {
  return async function req(
    urlPath,
    { method = 'GET', headers = {}, rawBody, token, body } = {}
  ) {
    const payload =
      rawBody !== undefined
        ? rawBody
        : body !== undefined
          ? JSON.stringify(body)
          : undefined;

    const socket = new Duplex({
      read() {},
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    socket.remoteAddress = '127.0.0.1';

    const incoming = new http.IncomingMessage(socket);
    incoming.method = method;
    incoming.url = urlPath;
    incoming.headers = {
      host: 'localhost',
      ...(body !== undefined && rawBody === undefined
        ? { 'content-type': 'application/json' }
        : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
      ...(payload !== undefined
        ? { 'content-length': String(Buffer.byteLength(payload)) }
        : {}),
    };
    if (payload !== undefined) incoming.push(payload);
    incoming.push(null);

    const res = new http.ServerResponse(incoming);
    const chunks = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    const finished = new Promise((resolve) => {
      res.write = (chunk, encoding, cb) => {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
        }
        return origWrite(chunk, encoding, cb);
      };
      res.end = (chunk, encoding, cb) => {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
        }
        const ret = origEnd(chunk, encoding, cb);
        resolve();
        return ret;
      };
    });

    app.handle(incoming, res, (err) => {
      if (err) {
        res.statusCode = err.status || 500;
        res.end(JSON.stringify({ error: err.message }));
      }
    });

    await finished;
    const text = Buffer.concat(chunks).toString('utf8');
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }

    return { status: res.statusCode, headers: res.getHeaders(), json, text };
  };
}
