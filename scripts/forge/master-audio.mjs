import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--master') out.master = true;
    else if (a.startsWith('--') && argv[i + 1]) out[a.slice(2)] = argv[++i];
  }
  return out;
}

function readForgeConfig() {
  const p = path.join(ROOT, 'forge.config.json');
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : { providers: { voice: 'edge-tts' } };
}

function masterWithFfmpeg(inFile, outFile) {
  fs.mkdirSync(path.dirname(path.resolve(ROOT, outFile)), { recursive: true });
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i', inFile,
      '-ac', '1',
      '-ar', '44100',
      '-af', 'loudnorm=I=-13.5:TP=-1.5:LRA=9',
      '-c:a', 'libmp3lame',
      '-b:a', '128k',
      outFile,
    ],
    { stdio: 'inherit' }
  );
  console.log(`✅ Mastered audio (-13.5 LUFS, 44.1kHz mono 128kbps): ${outFile}`);
}

function main() {
  const flags = parseFlags(process.argv.slice(2));
  if (flags.master) {
    if (!flags.input || !flags.output) {
      console.error('Usage: npm run forge:voice -- --master --input <raw.m4a> --output <out.mp3>');
      process.exit(1);
    }
    masterWithFfmpeg(flags.input, flags.output);
    return;
  }

  const text = flags.text;
  const out = flags.out || flags.output;
  if (!text || !out) {
    console.error('Usage: npm run forge:voice -- --text "出招！" --out <out.mp3> [--provider edge-tts]');
    process.exit(1);
  }

  const cfg = readForgeConfig();
  const provider = flags.provider ?? cfg.providers?.voice ?? 'edge-tts';
  console.log(`🎙️  Voice Forge — provider=${provider}, out=${out}`);

  if (provider === 'edge-tts') {
    const check = spawnSync('which', ['edge-tts'], { stdio: 'ignore' });
    if (check.status === 0) {
      const voiceName = flags.voice || 'zh-TW-YunJheNeural';
      fs.mkdirSync(path.dirname(path.resolve(ROOT, out)), { recursive: true });
      execFileSync('edge-tts', ['--voice', voiceName, '--text', text, '--write-media', out], { stdio: 'inherit' });
      console.log(`✅ Generated via edge-tts: ${out}`);
      return;
    }
    console.log('ℹ️  Install free CLI: pip3 install edge-tts');
    console.log(`   Then run: edge-tts --voice zh-TW-YunJheNeural --text "${text}" --write-media "${out}"`);
    return;
  }

  if (provider === 'recording') {
    console.log(`ℹ️  Record "${text}" on your phone, save to raw-photos/voice.m4a, then run:`);
    console.log(`   npm run forge:voice -- --master --input raw-photos/voice.m4a --output "${out}"`);
    return;
  }

  console.log(`ℹ️  Provider "${provider}" configured. Ensure the corresponding API key is set in .env.local (see docs/SETUP_AI_PROVIDERS.md).`);
  console.log(`   Free instant fallback: npm run forge:voice -- --provider edge-tts --text "${text}" --out "${out}"`);
}

main();
