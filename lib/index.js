/**
 * dsh-voice-announce — speaks a short phrase when a DSH agent finishes a task,
 * needs the user's approval, or gets interrupted.
 *
 * It is a host plugin: one `session/event` listener watches the durable session
 * log, so every trigger is a fact the harness already committed, not a heuristic.
 *
 * @module dsh-voice-announce
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createAnnouncer } from './speech.js';
import { describeQuietHours, isQuietHours } from './schedule.js';
import {
  DEFAULT_PHRASES,
  TURN_END_KINDS,
  assistantText,
  describeTool,
  shorten,
} from './phrases.js';

export const name = 'voice-announce';

/** Where the cleaned pet sprites live (the directory beside `lib/`). */
const SPRITE_DIR = fileURLToPath(new URL('../sprites/', import.meta.url));

/** Pet state -> the GIF that shows it. */
const SPRITES = {
  idle: 'closing_eyes.gif',
  talking: 'talking.gif',
  alert: 'raising_a_fin_into_a_guarded_alert_stance.gif',
  happy: 'jumping_up_happily_with_cheering_fins.gif',
  sleep: 'curled_up_sleeping.gif',
};

export const DEFAULTS = {
  enabled: true,
  /** Edge TTS voice short name; see `lib/cli.js voices` for the full list. */
  voice: 'zh-CN-XiaoxiaoNeural',
  rate: '+0%',
  pitch: '+0Hz',
  volume: '+0%',
  /** Announce a completed turn (including the model's last sentence when `preview`). */
  onDone: true,
  /** Announce a cancelled or interrupted turn. */
  onInterrupted: true,
  /** Announce a turn that failed. */
  onError: true,
  /** Announce a tool call waiting for the user's approval. */
  onApproval: true,
  /** Announce `ask_user_question` calls waiting for an answer. */
  onQuestion: true,
  /** Speak the first characters of the final reply after the done phrase. */
  preview: false,
  /** Character budget for that preview. */
  previewChars: 40,
  /** Only announce top-level agents; subagents stay silent. */
  onlyRootSessions: true,
  /** Speak one phrase when the plugin loads, useful for verifying the setup. */
  announceOnLoad: false,
  /** Pre-synthesize the fixed phrases so announcements start instantly. */
  warmup: true,
  /** Optional JSONL log of every announcement attempt. */
  logFile: '',
  /** Log what would be said without synthesizing or playing anything. */
  dryRun: false,
  /** Ignore the same phrase repeated within this window (milliseconds). */
  dedupeMs: 1500,
  /** How many times one phrase is said, for a finished/interrupted turn. */
  repeatDone: 3,
  /** How many times one phrase is said, for a request that needs the user. */
  repeatAttention: 3,
  /** Silence between repetitions, in milliseconds. */
  repeatGapMs: 350,
  /**
   * While a request still needs the user, repeat the reminder every N minutes.
   * `0` turns the reminder off.
   */
  reminderIntervalMin: 10,
  /** Repetitions inside one reminder (defaults to `repeatAttention`). */
  reminderRepeat: 3,
  /** Stop reminding after this many reminders; `0` keeps reminding until handled. */
  maxReminders: 0,
  /** Remind about an interrupted turn until the session runs again. */
  nagOnInterrupted: true,
  /** Remind about a failed, blocked or output-truncated turn until the session runs again. */
  nagOnError: true,
  /** Sleep window start, local hour (0–24, fractions allowed). Equal ends disable it. */
  quietFromHour: 21,
  /** Sleep window end, local hour (0–24, fractions allowed). */
  quietToHour: 9,
  /** Show the whale desktop pet in the Web GUI. */
  petEnabled: true,
  /** Rendered size of the pet in the Web GUI, in pixels. */
  petSize: 150,
  /** Spoken phrases; each falls back to the built-in default when empty. */
  phrases: {},
};

function resolveOptions(config) {
  const merged = { ...DEFAULTS, ...(config ?? {}) };
  merged.phrases = { ...DEFAULT_PHRASES, ...(config?.phrases ?? {}) };
  if (!Array.isArray(merged.logFile) && typeof merged.logFile !== 'string') merged.logFile = '';
  return merged;
}

/** Whether a live agent still owns this session at the top level. */
function isRootSession(ctx, session) {
  const agents = ctx.get('agents');
  if (!agents || typeof agents.roots !== 'function') return true;
  try {
    return agents.roots().some(
      (agent) => agent?.session?.id === session.id || agent?.id === session.id,
    );
  } catch {
    return true;
  }
}

/**
 * Register the announcement listener.
 * @param {object} ctx cordis context of the plugin fiber.
 * @param {object} [config] row configuration; see {@link DEFAULTS}.
 */
export function apply(ctx, config) {
  const options = resolveOptions(config);
  if (!options.enabled) return;

  let logStream;
  const logPath = typeof options.logFile === 'string' ? options.logFile.trim() : '';
  if (logPath.length > 0) {
    try {
      fs.mkdirSync(logPath.replace(/[\\/][^\\/]+$/, '') || '.', { recursive: true });
      logStream = fs.createWriteStream(logPath, { flags: 'a' });
    } catch {
      logStream = undefined;
    }
  }

  // ── the whale pet's state, as the Web GUI polls it ────────────────────
  const pet = { speaking: '', flashMode: '', flashText: '', flashUntil: 0, changedAt: Date.now() };
  /** Runtime mute from the pet's right-click menu (host-side, survives restarts). */
  let petMuted = false;
  const setFlash = (mode, text, ttlMs) => {
    pet.flashMode = mode;
    pet.flashText = text;
    pet.flashUntil = Date.now() + ttlMs;
    pet.changedAt = Date.now();
  };

  const record = (entry) => {
    try {
      if (entry?.phase === 'speak') {
        pet.speaking = entry.text ?? '';
        pet.changedAt = Date.now();
      } else if (entry?.phase === 'played' || entry?.phase === 'error') {
        if (pet.speaking === entry.text) {
          pet.speaking = '';
          pet.changedAt = Date.now();
        }
      }
    } catch {
      /* pet bookkeeping must never break speech */
    }
    if (!logStream) return;
    try {
      logStream.write(`${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);
    } catch {
      /* a broken log must not break speech */
    }
  };

  let lastAssistant = new Map();

  const announcer = createAnnouncer(ctx, {
    voice: options.voice,
    rate: options.rate,
    pitch: options.pitch,
    volume: options.volume,
    dedupeMs: options.dedupeMs,
    repeatGapMs: options.repeatGapMs,
    dryRun: options.dryRun === true,
    onEvent: record,
  });

  // Requests that still wait for the human, keyed by their own identity. As long
  // as one is here a reminder timer keeps nagging; the matching decision event
  // (or the turn ending) removes it.
  const waiting = new Map();
  let reminderTimer;

  const clampRepeat = (value, fallback) => {
    const repeat = Math.round(Number(value));
    return Number.isFinite(repeat) ? Math.max(1, Math.min(10, repeat)) : fallback;
  };

  const quietWindow = describeQuietHours(options.quietFromHour, options.quietToHour);
  /** True while the sleep window forbids speaking. */
  const asleep = () => isQuietHours(new Date(), options.quietFromHour, options.quietToHour);
  record({ phase: 'quiet-window', window: quietWindow });

  /** What the whale should be doing right now. */
  const petState = () => {
    const now = Date.now();
    const quiet = asleep();
    let mode = 'idle';
    let text = '';
    if (pet.speaking) {
      mode = 'talking';
      text = pet.speaking;
    } else if (quiet) {
      mode = 'sleep';
    } else if (waiting.size > 0) {
      const newest = [...waiting.values()][waiting.size - 1];
      mode = 'alert';
      text = newest?.text ?? '';
    } else if (now < pet.flashUntil) {
      mode = pet.flashMode || 'idle';
      text = pet.flashText || '';
    }
    const size = Math.max(60, Math.min(320, Number(options.petSize) || 150));
    return {
      enabled: options.petEnabled !== false,
      mode,
      text,
      quiet,
      muted: petMuted,
      size,
      sprite: path.join(SPRITE_DIR, SPRITES[mode] ?? SPRITES.idle),
      updatedAt: pet.changedAt,
    };
  };

  const stopReminderIfIdle = () => {
    if (waiting.size > 0 || reminderTimer === undefined) return;
    clearInterval(reminderTimer);
    reminderTimer = undefined;
  };

  const reminderTick = () => {
    if (waiting.size === 0) {
      stopReminderIfIdle();
      return;
    }
    // Sleep hours neither speak nor consume the reminder budget: the item is
    // still pending, so the first tick after the window opens says it.
    if (asleep()) {
      record({ phase: 'reminder-muted', pending: waiting.size, window: quietWindow });
      return;
    }
    if (petMuted) {
      record({ phase: 'reminder-muted', pending: waiting.size, muted: true });
      return;
    }
    const entries = [...waiting.values()];
    const newest = entries[entries.length - 1];
    newest.reminders += 1;
    if (options.maxReminders > 0 && newest.reminders > options.maxReminders) {
      record({ phase: 'reminder-giveup', text: newest.text, count: newest.reminders, pending: waiting.size });
      waiting.delete(newest.key);
      stopReminderIfIdle();
      return;
    }
    record({
      phase: 'reminder',
      text: newest.text,
      kind: newest.kind,
      count: newest.reminders,
      pending: waiting.size,
    });
    void announcer.say(newest.text, { repeat: clampRepeat(options.reminderRepeat ?? options.repeatAttention, 3) });
  };

  const startReminderTimer = () => {
    const minutes = Number(options.reminderIntervalMin);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    if (reminderTimer === undefined) {
      reminderTimer = setInterval(reminderTick, Math.max(1000, minutes * 60000));
      if (typeof reminderTimer.unref === 'function') reminderTimer.unref();
    }
  };

  /** Remember one thing that needs the human, and start reminding. */
  const watchForHuman = (key, sessionId, text, kind) => {
    if (waiting.has(key)) return;
    waiting.set(key, { key, sessionId, text, kind, reminders: 0, since: Date.now() });
    record({ phase: 'watch', key, kind, pending: waiting.size });
    startReminderTimer();
  };

  /** Drop one settled item (no argument: every item of one session). */
  const settled = (keyOrSessionId) => {
    for (const [key, entry] of waiting) {
      if (key === keyOrSessionId || entry.sessionId === keyOrSessionId) {
        record({ phase: 'settled', key, kind: entry.kind, reminders: entry.reminders });
        waiting.delete(key);
      }
    }
    stopReminderIfIdle();
  };

  ctx.effect(() => () => {
    if (reminderTimer !== undefined) clearInterval(reminderTimer);
    reminderTimer = undefined;
    if (petTimer !== undefined) clearInterval(petTimer);
    petTimer = undefined;
    if (petProcess !== undefined) {
      try {
        petProcess.kill();
      } catch {
        /* already gone */
      }
      petProcess = undefined;
    }
    waiting.clear();
    announcer.dispose();
    lastAssistant = new Map();
    if (logStream) logStream.end();
  });

  // ── native desktop pet (Windows): a small whale window floating over the
  //    DeepSeek Harness window's bottom-right corner ─────────────────────
  const petDir = path.join(os.tmpdir(), 'dsh-voice-announce');
  const petStateFile = path.join(petDir, 'pet-state.json');
  const petCommandFile = path.join(petDir, 'pet-command.json');
  const petMutedFile = path.join(petDir, 'pet-muted.flag');
  let petProcess;
  let petTimer;
  let lastCommandSeq = 0;
  try {
    petMuted = fs.existsSync(petMutedFile);
    if (fs.existsSync(petCommandFile)) {
      const previous = JSON.parse(fs.readFileSync(petCommandFile, 'utf8'));
      if (previous && Number.isFinite(previous.seq)) lastCommandSeq = previous.seq;
    }
  } catch {
    /* a broken command file just means no pending command */
  }

  const writePetState = () => {
    try {
      fs.mkdirSync(petDir, { recursive: true });
      const temp = `${petStateFile}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(petState()));
      fs.renameSync(temp, petStateFile);
    } catch {
      /* the pet is cosmetic: a write failure must never affect speech */
    }
  };

  const persistMuted = () => {
    try {
      if (petMuted) fs.writeFileSync(petMutedFile, '1');
      else fs.rmSync(petMutedFile, { force: true });
    } catch {
      /* best effort: the in-memory flag still works for this run */
    }
  };

  /** Consume one menu command the pet window wrote (mute / unmute / test). */
  const pollPetCommand = () => {
    try {
      if (!fs.existsSync(petCommandFile)) return;
      const command = JSON.parse(fs.readFileSync(petCommandFile, 'utf8'));
      if (!command || !Number.isFinite(command.seq) || command.seq <= lastCommandSeq) return;
      lastCommandSeq = command.seq;
      if (command.action === 'mute') {
        petMuted = true;
        persistMuted();
        record({ phase: 'pet-command', action: 'mute' });
        pet.changedAt = Date.now();
      } else if (command.action === 'unmute') {
        petMuted = false;
        persistMuted();
        record({ phase: 'pet-command', action: 'unmute' });
        pet.changedAt = Date.now();
      } else if (command.action === 'test') {
        // An explicit "试听" click always speaks, even inside the quiet window
        // or while muted: the human asked for it right now.
        record({ phase: 'pet-command', action: 'test' });
        record({ phase: 'trigger', reason: 'pet-test', text: '语音播报测试', repeat: 1 });
        void announcer.say('语音播报测试', { repeat: 1 });
      }
    } catch {
      /* a torn or malformed command is simply skipped until the next write */
    }
  };

  if (options.petEnabled !== false) {
    writePetState();
    petTimer = setInterval(() => {
      pollPetCommand();
      writePetState();
    }, 400);
    if (typeof petTimer.unref === 'function') petTimer.unref();
    if (process.platform === 'win32' && options.dryRun !== true) {
      const script = fileURLToPath(new URL('./pet-window.ps1', import.meta.url));
      try {
        petProcess = spawn(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-WindowStyle',
            'Hidden',
            '-File',
            script,
            '-StateFile',
            petStateFile,
            '-HostPid',
            String(process.pid),
            '-Size',
            String(Math.max(60, Math.min(320, Number(options.petSize) || 150))),
          ],
          { stdio: 'ignore', windowsHide: true },
        );
        petProcess.on('error', (error) => record({ phase: 'pet-error', detail: error.message }));
        record({ phase: 'pet-start', script, stateFile: petStateFile });
      } catch (error) {
        record({ phase: 'pet-error', detail: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  const say = (text, reason, repeat = 1) => {
    if (asleep()) {
      record({ phase: 'muted', reason, text, window: quietWindow });
      return;
    }
    if (petMuted) {
      record({ phase: 'muted', reason, text, muted: true });
      return;
    }
    record({ phase: 'trigger', reason, text, repeat });
    void announcer.say(text, { repeat: clampRepeat(repeat, 1) });
  };

  ctx.on('session/event', (session, event) => {
    try {
      if (!event || typeof event.type !== 'string') return;
      if (options.onlyRootSessions && !isRootSession(ctx, session)) return;

      if (event.type === 'assistant/message') {
        const text = assistantText(event.data?.message);
        if (text.length > 0) lastAssistant.set(session.id, text);
        return;
      }

      if (event.type === 'approval/decided') {
        settled(`approval:${event.data?.id}`);
        return;
      }

      if (event.type === 'tool/result') {
        const callId = event.data?.callId;
        if (callId !== undefined) settled(`question:${callId}`);
        return;
      }

      // A new turn means the human is back: stop nagging about the old ending.
      if (event.type === 'turn/start') {
        settled(session.id);
        return;
      }

      if (event.type === 'turn/end') {
        // Whatever still waited inside this turn is moot once the turn closed.
        settled(session.id);
        const reason = event.data?.reason ?? {};
        const key = TURN_END_KINDS[reason.kind];
        if (key === undefined) return;
        // A teardown-driven abort is not "your task was interrupted".
        if (reason.kind === 'aborted' && reason.reason?.kind === 'disposed') return;

        if (key === 'done' && !options.onDone) return;
        if (key === 'interrupted' && !options.onInterrupted) return;
        if ((key === 'error' || key === 'blocked' || key === 'maxTokens') && !options.onError) return;

        let text = options.phrases[key] ?? DEFAULT_PHRASES[key] ?? '';
        if (key === 'done' && options.preview) {
          const tail = shorten(lastAssistant.get(session.id) ?? '', options.previewChars);
          if (tail.length > 0) text = `${text}。${tail}`;
        }
        lastAssistant.delete(session.id);
        say(text, `turn/end:${reason.kind}`, options.repeatDone);
        // Give the whale a visible reaction after the voice has had its say.
        setFlash(key === 'done' ? 'happy' : 'alert', text, key === 'done' ? 6000 : 10000);

        // A task that stopped short of finishing still needs the human, so it
        // joins the reminder loop; its own next `turn/start` clears it.
        const shouldNag =
          (key === 'interrupted' && options.nagOnInterrupted) ||
          ((key === 'error' || key === 'blocked' || key === 'maxTokens') && options.nagOnError);
        if (shouldNag) watchForHuman(`turn:${session.id}:${key}`, session.id, text, `turn/end:${reason.kind}`);
        return;
      }

      if (event.type === 'approval/asked') {
        if (!options.onApproval) return;
        const base = options.phrases.approval ?? DEFAULT_PHRASES.approval;
        const text = `${base}：${describeTool(event.data?.toolName)}`;
        say(text, 'approval/asked', options.repeatAttention);
        watchForHuman(
          `approval:${event.data?.id ?? `${session.id}:${event.data?.toolName}`}`,
          session.id,
          text,
          'approval',
        );
        return;
      }

      if (event.type === 'tool/call' && event.data?.name === 'ask_user_question') {
        if (!options.onQuestion) return;
        const text = options.phrases.question ?? DEFAULT_PHRASES.question;
        say(text, 'ask_user_question', options.repeatAttention);
        const callId = event.data?.callId;
        if (callId !== undefined) watchForHuman(`question:${callId}`, session.id, text);
      }
    } catch (error) {
      // Observers are contained by the session anyway; log for diagnostics.
      record({ phase: 'handler-error', detail: error instanceof Error ? error.message : String(error) });
    }
  });

  if (options.announceOnLoad) {
    say(options.phrases.ready ?? DEFAULT_PHRASES.ready, 'plugin-load');
  }

  if (options.warmup) {
    const phrases = [];
    if (options.onDone) phrases.push(options.phrases.done);
    if (options.onInterrupted) phrases.push(options.phrases.interrupted);
    if (options.onError) phrases.push(options.phrases.error, options.phrases.blocked, options.phrases.maxTokens);
    if (options.onApproval) phrases.push(`${options.phrases.approval}：运行命令`);
    if (options.onQuestion) phrases.push(options.phrases.question);
    void announcer.warmup(phrases.filter(Boolean));
  }
}
