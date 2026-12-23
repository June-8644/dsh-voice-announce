/**
 * A minimal RFC 6455 websocket client over `node:https`, used because Node's
 * built-in `WebSocket` cannot send the request headers the Edge TTS endpoint
 * requires (Origin, Cookie, Host override, User-Agent).
 *
 * Scope: one text/binary message stream, client masking, ping/pong, close.
 */
import https from 'node:https';
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * A dedicated keep-alive agent: the handshake must not inherit a host-wide
 * (proxy or instrumented) global agent, and reusing one TLS connection makes
 * the second and later utterances noticeably faster.
 */
const directAgent = new https.Agent({ keepAlive: true, maxSockets: 4 });

function encodeFrame(opcode, payload) {
  const length = payload.length;
  let header;
  if (length < 126) {
    header = Buffer.alloc(6);
    header[1] = 0x80 | length;
  } else if (length < 65536) {
    header = Buffer.alloc(8);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(14);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  header[0] = 0x80 | opcode;
  const mask = randomBytes(4);
  mask.copy(header, header.length - 4);
  const masked = Buffer.allocUnsafe(length);
  for (let i = 0; i < length; i += 1) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, masked]);
}

/**
 * Open a masked websocket connection.
 * @param {string} url `wss://host/path?query`.
 * @param {object} [options]
 * @param {Record<string,string>} [options.headers] extra handshake headers.
 * @param {number} [options.timeoutMs] handshake deadline.
 * @returns {Promise<EventEmitter & { send(value: string|Buffer): void, close(): void }>}
 *   Emits `message` (Buffer, isBinary), `close` ({ code }) and `error`.
 */
export function connect(url, options = {}) {
  const { headers: extraHeaders = {}, timeoutMs = 15000 } = options;
  const target = new URL(url);
  const key = randomBytes(16).toString('base64');
  const headers = {
    Connection: 'Upgrade',
    Upgrade: 'websocket',
    'Sec-WebSocket-Version': '13',
    'Sec-WebSocket-Key': key,
    ...extraHeaders,
  };

  return new Promise((resolve, reject) => {
    const req = https.request({
      host: target.hostname,
      port: target.port || 443,
      path: `${target.pathname}${target.search}`,
      method: 'GET',
      headers,
      timeout: timeoutMs,
      // The caller may override `Host` (the Edge TTS endpoint expects the
      // speech host name); certificate validation must still use the real one.
      servername: target.hostname,
      agent: directAgent,
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('websocket handshake timed out'));
    });
    req.on('response', (res) => {
      reject(new Error(`websocket handshake rejected: HTTP ${res.statusCode}`));
      res.resume();
    });

    req.on('upgrade', (res, socket, head) => {
      if (res.headers['sec-websocket-accept'] !== expectedAccept(key)) {
        socket.destroy();
        reject(new Error('websocket handshake returned a bad accept key'));
        return;
      }
      resolve(wrapSocket(socket, head));
    });

    req.end();
  });
}

function expectedAccept(key) {
  return createHash('sha1').update(key + GUID).digest('base64');
}

function wrapSocket(socket, head) {
  const emitter = new EventEmitter();
  let buffer = head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
  let closed = false;

  const finish = (code) => {
    if (closed) return;
    closed = true;
    socket.destroy();
    emitter.emit('close', { code });
  };

  const handleFrames = () => {
    while (buffer.length >= 2) {
      const first = buffer[0];
      const second = buffer[1];
      const fin = (first & 0x80) !== 0;
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (buffer.length < 4) return;
        length = buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buffer.length < 10) return;
        const big = buffer.readBigUInt64BE(2);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
          finish(1009);
          return;
        }
        length = Number(big);
        offset = 10;
      }
      if (masked) offset += 4;
      if (buffer.length < offset + length) return;
      let payload = buffer.subarray(offset, offset + length);
      const rest = buffer.subarray(offset + length);
      if (masked) {
        const mask = buffer.subarray(offset - 4, offset);
        const copy = Buffer.allocUnsafe(length);
        for (let i = 0; i < length; i += 1) copy[i] = payload[i] ^ mask[i & 3];
        payload = copy;
      }
      buffer = rest;

      if (opcode === 0x8) {
        finish(1000);
        return;
      }
      if (opcode === 0x9) {
        socket.write(encodeFrame(0xa, payload));
        continue;
      }
      if (opcode === 0xa) continue;
      if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
        if (!fin) {
          // The service never fragments; treat a fragment as a protocol error.
          finish(1002);
          return;
        }
        emitter.emit('message', payload, opcode === 0x2);
      }
    }
  };

  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    handleFrames();
  });
  socket.on('close', () => finish(1006));
  socket.on('error', (error) => {
    emitter.emit('error', error);
    finish(1006);
  });

  emitter.send = (value) => {
    if (closed) return;
    const payload = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
    socket.write(encodeFrame(0x1, payload));
  };
  emitter.close = () => {
    if (closed) return;
    try {
      socket.write(encodeFrame(0x8, Buffer.alloc(0)));
    } catch {
      /* already gone */
    }
    finish(1000);
  };
  return emitter;
}
