#!/usr/bin/env node
/**
 * Standalone harness for the plugin's speech path — useful to check the audio
 * device, the network, and the chosen voice before wiring the plugin into a
 * profile.
 *
 *   node lib/cli.js say "任务完成" --voice zh-CN-YunxiNeural --repeat 3
 *   node lib/cli.js phrases                       # print the default phrases
 *   node lib/cli.js voices [zh-CN]                # list matching voice names
 */
import { createAnnouncer } from './speech.js';
import { DEFAULT_PHRASES } from './phrases.js';
import { listVoices } from './edge-tts.js';

const argv = process.argv.slice(2);
const command = argv[0] ?? 'say';

function flag(name, fallback) {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : argv[index + 1];
}

if (command === 'say') {
  const text = argv[1] && !argv[1].startsWith('--') ? argv[1] : '任务完成';
  const announcer = createAnnouncer(
    {},
    {
      voice: flag('voice', 'zh-CN-XiaoxiaoNeural'),
      rate: flag('rate', '+0%'),
      pitch: flag('pitch', '+0Hz'),
      volume: flag('volume', '+0%'),
      repeatGapMs: Number(flag('gap', '350')),
      onEvent: (event) => console.log(JSON.stringify(event)),
    },
  );
  await announcer.say(text, { repeat: Number(flag('repeat', '1')) });
  announcer.dispose();
} else if (command === 'phrases') {
  console.log(JSON.stringify(DEFAULT_PHRASES, null, 2));
} else if (command === 'voices') {
  const filter = argv[1] ?? '';
  const voices = await listVoices();
  for (const voice of voices.filter((name) => name.includes(filter))) console.log(voice);
} else {
  console.log('usage: cli.js say "<text>" [--voice <name>] | phrases | voices [filter]');
}
