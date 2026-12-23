/**
 * Edge TTS synthesis: the same online service `edge-tts` uses, driven over a
 * hand-rolled websocket so the required browser headers can be sent.
 *
 * Service facts this module depends on (verified against the live endpoint):
 *  - the speech endpoint is `wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1`;
 *  - the handshake is rejected without a v2 `Sec-MS-GEC` token, an `Origin` of
 *    the Edge readaloud extension, and a `muid` cookie;
 *  - audio arrives in binary frames whose first two bytes give the header
 *    length, and one `Path:turn.end` text frame closes the utterance.
 */
import { randomUUID } from 'node:crypto';
import { connect } from './ws.js';
import {
  CHROMIUM_FULL_VERSION,
  SEC_MS_GEC_VERSION,
  TRUSTED_CLIENT_TOKEN,
  generateSecMsGecTokenV2,
} from './drm.js';

export const OUTPUT_MP3 = 'audio-24khz-48kbitrate-mono-mp3';
export const OUTPUT_WAV = 'riff-24khz-16bit-mono-pcm';

const ENDPOINT = 'wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1';
const ORIGIN = 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold';
const EDGE_MAJOR = CHROMIUM_FULL_VERSION.split('.')[0];

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/** Edge's text timestamp, e.g. `Mon Jan 01 2024 12:00:00 GMT+0000 (Coordinated Universal Time)`. */
function dateString(now = Date.now()) {
  const d = new Date(now);
  const p = (n) => String(n).padStart(2, '0');
  return (
    `${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${p(d.getUTCDate())} ${d.getUTCFullYear()} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`
  );
}

const escapeXml = (text) =>
  text.replace(/[<>&"']/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '"': return '&quot;';
      default: return '&apos;';
    }
  });

/**
 * Synthesize one utterance.
 * @param {string} text plain text to speak.
 * @param {object} [options]
 * @param {string} [options.voice] e.g. `zh-CN-XiaoxiaoNeural`.
 * @param {string} [options.lang] SSML language tag, e.g. `zh-CN`.
 * @param {string} [options.rate] prosody rate, e.g. `+0%`.
 * @param {string} [options.pitch] prosody pitch, e.g. `+0Hz`.
 * @param {string} [options.volume] prosody volume, e.g. `+0%`.
 * @param {string} [options.format] see OUTPUT_MP3 / OUTPUT_WAV.
 * @param {number} [options.timeoutMs] hard deadline for the whole utterance.
 * @returns {Promise<{ audio: Buffer, format: string, boundaries: unknown[] }>}
 */
export async function synthesize(text, options = {}) {
  const {
    voice = 'zh-CN-XiaoxiaoNeural',
    lang = 'zh-CN',
    rate = '+0%',
    pitch = '+0Hz',
    volume = '+0%',
    format = OUTPUT_MP3,
    timeoutMs = 25000,
  } = options;

  const url =
    `${ENDPOINT}?Ocp-Apim-Subscription-Key=${TRUSTED_CLIENT_TOKEN}` +
    `&Sec-MS-GEC=${generateSecMsGecTokenV2()}` +
    `&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;

  const ws = await connect(url, {
    timeoutMs,
    headers: {
      Origin: ORIGIN,
      Pragma: 'no-cache',
      'Cache-Control': 'no-cache',
      'Accept-Encoding': 'gzip, deflate, br',
      'Accept-Language': 'en-US,en;q=0.9',
      'User-Agent':
        `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ` +
        `Chrome/${EDGE_MAJOR}.0.0.0 Safari/537.36 Edg/${EDGE_MAJOR}.0.0.0`,
    },
  });

  const chunks = [];

  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => finish(new Error(`edge-tts timed out after ${timeoutMs}ms`)), timeoutMs);

    function finish(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ws.removeAllListeners();
      try {
        ws.close();
      } catch {
        /* already closed */
      }
      if (error) reject(error);
      else resolve({ audio: Buffer.concat(chunks), format, boundaries: [] });
    }

    ws.on('error', (error) => finish(error));
    ws.on('close', () => {
      if (chunks.length > 0) finish();
      else finish(new Error('edge-tts connection closed before any audio arrived'));
    });
    ws.on('message', (payload, isBinary) => {
      if (!isBinary) {
        if (payload.toString('utf8').includes('Path:turn.end')) finish();
        return;
      }
      if (payload.length < 2) return;
      const headerLength = payload.readUInt16BE(0);
      if (payload.length < 2 + headerLength) return;
      const header = payload.subarray(2, 2 + headerLength).toString('utf8');
      if (!header.includes('Path:audio')) return;
      const audio = payload.subarray(2 + headerLength);
      if (audio.length > 0) chunks.push(audio);
    });

    ws.send(
      `X-RequestId:${randomUUID().replace(/-/g, '')}\r\n` +
        'Content-Type:application/json; charset=utf-8\r\n' +
        `X-Timestamp:${dateString()}\r\n` +
        'Path:speech.config\r\n\r\n' +
        JSON.stringify({
          context: {
            synthesis: {
              audio: {
                metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
                outputFormat: format,
              },
            },
          },
        }),
    );
    ws.send(
      `X-RequestId:${randomUUID().replace(/-/g, '')}\r\n` +
        'Content-Type:application/ssml+xml\r\n' +
        `X-Timestamp:${dateString()}Z\r\n` +
        'Path:ssml\r\n\r\n' +
        `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${lang}">` +
        `<voice name="${voice}">` +
        `<prosody rate="${rate}" pitch="${pitch}" volume="${volume}">${escapeXml(text)}</prosody>` +
        '</voice></speak>',
    );
  });
}

/** The short name of every voice the service publishes. */
export async function listVoices() {
  const res = await fetch(
    `https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list` +
      `?trustedclienttoken=${TRUSTED_CLIENT_TOKEN}`,
    { signal: AbortSignal.timeout(15000) },
  );
  if (!res.ok) throw new Error(`voice list HTTP ${res.status}`);
  const all = await res.json();
  return all.map((v) => v.ShortName);
}

