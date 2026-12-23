/**
 * Speech output for the plugin: synthesize a short phrase with Edge TTS, then
 * play it on the host's default sound device.
 *
 * Design notes:
 *  - utterances are serialized, so two announcements never overlap;
 *  - identical phrases are synthesized once and cached on disk;
 *  - playback is fire-and-forget from the caller's perspective: every failure is
 *    logged and swallowed so a dead network or a missing audio device can never
 *    break the agent run that triggered the announcement.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { synthesize, OUTPUT_MP3 } from './edge-tts.js';

const CACHE_LIMIT = 48;

/** Public PowerShell script: play one MP3 through winmm's MCI interface. */
function mciScript(file, alias) {
  return `
$ErrorActionPreference = 'SilentlyContinue'
$sig = @'
[DllImport("winmm.dll", CharSet=CharSet.Unicode)]
public static extern int mciSendStringW(string cmd, System.Text.StringBuilder ret, int retLen, System.IntPtr cb);
'@
Add-Type -Namespace DshVoice -Name Mci -MemberDefinition $sig | Out-Null
$sb = New-Object System.Text.StringBuilder 256
$alias = '${alias}'
$open = [DshVoice.Mci]::mciSendStringW('open "' + '${file.replace(/'/g, "''")}' + '" type mpegvideo alias ' + $alias, $sb, 256, [IntPtr]::Zero)
if ($open -ne 0) {
  $open = [DshVoice.Mci]::mciSendStringW('open "' + '${file.replace(/'/g, "''")}' + '" alias ' + $alias, $sb, 256, [IntPtr]::Zero)
}
if ($open -eq 0) {
  [void][DshVoice.Mci]::mciSendStringW('play ' + $alias + ' wait', $null, 0, [IntPtr]::Zero)
  [void][DshVoice.Mci]::mciSendStringW('close ' + $alias, $null, 0, [IntPtr]::Zero)
}
`;
}

/** The command that plays one audio file on this platform, or null. */
function playerFor(file) {
  if (process.platform === 'win32') {
    const script = mciScript(file, `dshv${process.pid}`);
    return {
      command: 'powershell.exe',
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
    };
  }
  if (process.platform === 'darwin') return { command: 'afplay', args: [file] };
  return { command: 'ffplay', args: ['-nodisp', '-autoexit', '-loglevel', 'quiet', file] };
}

/**
 * Build the announcer used by the plugin.
 * @param {object} ctx cordis context (used for logging only).
 * @param {object} options resolved options.
 * @param {string} options.voice Edge TTS voice short name.
 * @param {string} [options.rate] prosody rate.
 * @param {string} [options.pitch] prosody pitch.
 * @param {string} [options.volume] prosody volume.
 * @param {number} [options.timeoutMs] synthesis deadline.
 * @param {number} [options.dedupeMs] identical-phrase suppression window.
 * @param {number} [options.repeatGapMs] silence between repetitions of one phrase.
 * @param {Function} [options.onEvent] receives `{ phase, text, detail }` records for logging.
 */
export function createAnnouncer(ctx, options = {}) {
  const {
    voice = 'zh-CN-XiaoxiaoNeural',
    rate = '+0%',
    pitch = '+0Hz',
    volume = '+0%',
    timeoutMs = 20000,
    dedupeMs = 1500,
    maxPlayMs = 45000,
    repeatGapMs = 350,
    dryRun = false,
    onEvent = () => {},
  } = options;

  const dir = path.join(os.tmpdir(), 'dsh-voice-announce');
  const cache = new Map();
  const recent = new Map();
  const children = new Set();
  let chain = Promise.resolve();
  let pending = 0;
  let disposed = false;

  const report = (phase, text, detail) => {
    try {
      onEvent({ phase, text, detail });
    } catch {
      /* logging must never break speech */
    }
  };

  async function synthesizeToFile(text) {
    const key = `${voice}|${rate}|${pitch}|${volume}|${text}`;
    const cached = cache.get(key);
    if (cached && fs.existsSync(cached)) {
      cache.delete(key);
      cache.set(key, cached);
      return cached;
    }
    const { audio } = await synthesize(text, { voice, rate, pitch, volume, format: OUTPUT_MP3, timeoutMs });
    if (audio.length === 0) throw new Error('edge-tts returned no audio');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp3`);
    fs.writeFileSync(file, audio);
    cache.set(key, file);
    while (cache.size > CACHE_LIMIT) {
      const [oldKey, oldFile] = cache.entries().next().value;
      cache.delete(oldKey);
      try {
        fs.unlinkSync(oldFile);
      } catch {
        /* already gone */
      }
    }
    return file;
  }

  function play(file) {
    const player = playerFor(file);
    if (!player) return Promise.resolve();
    return new Promise((resolve) => {
      let child;
      try {
        child = spawn(player.command, player.args, { stdio: 'ignore', windowsHide: true });
      } catch (error) {
        report('play-error', file, error.message);
        resolve();
        return;
      }
      let settled = false;
      let watchdog;
      const done = (detail) => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        children.delete(child);
        if (detail) report('play-error', file, detail);
        resolve();
      };
      children.add(child);
      // A wedged audio device must never block every later announcement.
      watchdog = setTimeout(() => {
        report('play-timeout', file);
        try {
          child.kill();
        } catch {
          /* already gone */
        }
        done();
      }, maxPlayMs);
      if (typeof watchdog.unref === 'function') watchdog.unref();
      child.on('error', (error) => done(error.message));
      child.on('exit', (code) => done(code === 0 ? undefined : `player exited ${code}`));
    });
  }

  async function speak(text, repeat) {
    const trimmed = String(text ?? '').trim();
    if (trimmed.length === 0 || disposed) return;
    const now = Date.now();
    const previous = recent.get(trimmed);
    if (previous !== undefined && now - previous < dedupeMs) {
      report('skip-dedupe', trimmed);
      return;
    }
    recent.set(trimmed, now);
    if (recent.size > 64) recent.clear();

    if (dryRun) {
      for (let i = 0; i < repeat; i += 1) report('dry-run', trimmed, `repeat ${i + 1}/${repeat}`);
      return;
    }

    let file;
    let lastError;
    for (let attempt = 0; attempt < 2 && file === undefined; attempt += 1) {
      const startedAt = Date.now();
      try {
        file = await synthesizeToFile(trimmed);
        report('speak', trimmed, `${file} (synth ${Date.now() - startedAt}ms, attempt ${attempt + 1}, ×${repeat})`);
      } catch (error) {
        lastError = error;
        report(
          'synth-error',
          trimmed,
          `attempt ${attempt + 1} after ${Date.now() - startedAt}ms: ${error instanceof Error ? error.message : String(error)}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      }
    }
    if (file === undefined) {
      report('error', trimmed, lastError instanceof Error ? lastError.message : String(lastError));
      return;
    }

    // Say it `repeat` times: the file is already on disk, so this costs nothing
    // but playback time, and the gap makes each repetition clear.
    for (let index = 0; index < repeat; index += 1) {
      if (disposed) return;
      if (index > 0) await new Promise((resolve) => setTimeout(resolve, repeatGapMs));
      await play(file);
    }
    report('played', trimmed, `×${repeat}`);
  }

  return {
    /**
     * Queue one announcement; resolves when it finished playing (or failed).
     * @param {string} text phrase to speak.
     * @param {object} [opts]
     * @param {number} [opts.repeat] how many times to say it (clamped to 1..10).
     */
    say(text, opts = {}) {
      if (disposed) return Promise.resolve();
      const repeat = Math.max(1, Math.min(10, Math.round(Number(opts.repeat) || 1)));
      if (pending > 8) {
        report('skip-busy', text);
        return Promise.resolve();
      }
      pending += 1;
      chain = chain
        .then(() => speak(text, repeat))
        .catch((error) => report('error', text, error instanceof Error ? error.message : String(error)))
        .finally(() => {
          pending -= 1;
        });
      return chain;
    },
    /**
     * Synthesize phrases ahead of time so the next announcement starts
     * immediately instead of waiting for the service.
     * @param {string[]} texts phrases to cache.
     */
    warmup(texts) {
      if (disposed || dryRun) return Promise.resolve();
      const unique = [...new Set(texts.map((text) => String(text ?? '').trim()).filter(Boolean))];
      chain = chain
        .then(async () => {
          for (const text of unique) {
            if (disposed) return;
            try {
              const startedAt = Date.now();
              await synthesizeToFile(text);
              report('warm', text, `${Date.now() - startedAt}ms`);
            } catch (error) {
              report('warm-error', text, error instanceof Error ? error.message : String(error));
            }
          }
        })
        .catch(() => {});
      return chain;
    },
    /** Release cached files and stop accepting work. */
    dispose() {
      disposed = true;
      for (const child of children) {
        try {
          child.kill();
        } catch {
          /* already gone */
        }
      }
      children.clear();
      for (const file of cache.values()) {
        try {
          fs.unlinkSync(file);
        } catch {
          /* already gone */
        }
      }
      cache.clear();
    },
  };
}
