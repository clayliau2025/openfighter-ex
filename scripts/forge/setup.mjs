import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const ROOT = process.cwd();

const VRAM_PRESETS = {
  console_mobile: { preset: 'console_mobile', vramBudgetMB: 112, enforcement: 'error', maxResidentFighters: 2, maxResidentStages: 1, maxResidentAssists: 2, vfxOutSize: 192 },
  desktop_hd: { preset: 'desktop_hd', vramBudgetMB: 512, enforcement: 'warn', maxResidentFighters: 6, maxResidentStages: 3, maxResidentAssists: 7, vfxOutSize: 256 },
  unlimited: { preset: 'unlimited', vramBudgetMB: null, enforcement: 'off', maxResidentFighters: 99, maxResidentStages: 99, maxResidentAssists: 99, vfxOutSize: 256 },
};

function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--defaults') out.defaults = true;
    else if (a.startsWith('--') && argv[i + 1] && !argv[i + 1].startsWith('--')) {
      out[a.slice(2)] = argv[++i];
    }
  }
  return out;
}

async function askChoice(rl, question, options, fallback) {
  console.log(`\n${question}`);
  options.forEach((opt, idx) => {
    const mark = opt.value === fallback ? ' (預設)' : '';
    console.log(`  [${idx + 1}] ${opt.label}${mark}`);
  });
  const ans = (await rl.question(`請輸入編號或名稱 [${fallback}]: `)).trim();
  if (!ans) return fallback;
  const num = Number(ans);
  if (Number.isInteger(num) && num >= 1 && num <= options.length) {
    return options[num - 1].value;
  }
  const hit = options.find((o) => o.value === ans);
  return hit ? hit.value : fallback;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const nonInteractive = Boolean(flags.defaults || !process.stdin.isTTY);

  const forgePath = path.join(ROOT, 'forge.config.json');
  const gamePath = path.join(ROOT, 'game.config.json');
  const curForge = fs.existsSync(forgePath)
    ? JSON.parse(fs.readFileSync(forgePath, 'utf8'))
    : {
        configVersion: 1,
        agentPlatform: 'antigravity',
        visibility: 'private',
        locale: 'zh-TW',
        providers: {
          image: 'agent-native',
          voice: 'edge-tts',
          bgm: 'builtin-cc0',
          video: 'ffmpeg-capture',
          deploy: 'none',
        },
      };

  let agentPlatform = flags.agent ?? curForge.agentPlatform ?? 'antigravity';
  let visibility = flags.visibility ?? curForge.visibility ?? 'private';
  let vram = flags.vram ?? 'console_mobile';
  let imageProvider = flags.image ?? curForge.providers?.image ?? 'agent-native';
  let voiceProvider = flags.voice ?? curForge.providers?.voice ?? 'edge-tts';
  let bgmProvider = flags.bgm ?? curForge.providers?.bgm ?? 'builtin-cc0';
  let videoProvider = flags.video ?? curForge.providers?.video ?? 'ffmpeg-capture';
  let deployProvider = flags.deploy ?? curForge.providers?.deploy ?? (visibility === 'public' ? 'gh-pages-public' : 'none');

  if (!nonInteractive) {
    const rl = readline.createInterface({ input, output });
    try {
      console.log('\n🎮 歡迎使用 OpenFighter EX 互動設定精靈\n');
      agentPlatform = await askChoice(rl, '1) 你主要使用哪個 AI 工具？', [
        { value: 'antigravity', label: 'Antigravity' },
        { value: 'codex', label: 'Codex' },
        { value: 'claude', label: 'Claude Code' },
        { value: 'muse', label: 'Muse' },
      ], agentPlatform);
      visibility = await askChoice(rl, '2) 你想做哪種遊戲？', [
        { value: 'private', label: '只在自己的電腦玩' },
        { value: 'public', label: '公開分享（MIT 乾淨模式）' },
      ], visibility);
      vram = await askChoice(rl, '3) 效能與 VRAM 預設目標？', [
        { value: 'console_mobile', label: 'Xbox / 手機省記憶體 (112 MB)' },
        { value: 'desktop_hd', label: '一般桌機高畫質 (512 MB)' },
        { value: 'unlimited', label: '無上限預載 (高階 PC)' },
      ], vram);
      imageProvider = await askChoice(rl, '4) 生圖 Provider 偏好？', [
        { value: 'agent-native', label: 'AI 代理原生生圖（免額外 Key）' },
        { value: 'gemini', label: 'Gemini Image API' },
        { value: 'openai', label: 'OpenAI Image API' },
        { value: 'fal', label: 'Fal.ai' },
        { value: 'comfyui-local', label: 'ComfyUI 本機離線（免費）' },
        { value: 'manual', label: '手動匯入 PNG（免費）' },
      ], imageProvider);
      voiceProvider = await askChoice(rl, '5) 配音 Provider 偏好？', [
        { value: 'edge-tts', label: 'edge-tts（免費零金鑰）' },
        { value: 'recording', label: '手機錄音自動母帶化（免費）' },
        { value: 'gemini-tts', label: 'Gemini TTS API' },
        { value: 'openai-tts', label: 'OpenAI TTS API' },
        { value: 'elevenlabs', label: 'ElevenLabs API' },
      ], voiceProvider);
      bgmProvider = await askChoice(rl, '6) 音樂 Provider 偏好？', [
        { value: 'builtin-cc0', label: '內建原創合成 / CC0（免費）' },
        { value: 'custom-mp3', label: '自備 CC0 / 原創 MP3' },
        { value: 'lyria', label: 'Gemini / Lyria' },
        { value: 'suno-import', label: '匯入已授權 MP3（請確認授權）' },
      ], bgmProvider);
      videoProvider = await askChoice(rl, '7) 預告影片 Provider 偏好？', [
        { value: 'ffmpeg-capture', label: '本機實機錄製剪輯（免費 0 元）' },
        { value: 'gemini-veo', label: 'Gemini Veo API' },
        { value: 'sora', label: 'Sora API' },
        { value: 'fal-video', label: 'Fal Video API' },
        { value: 'manual', label: '手動剪輯' },
      ], videoProvider);
      deployProvider = visibility === 'public' ? 'gh-pages-public' : 'none';
    } finally {
      rl.close();
    }
  }

  const nextForge = {
    configVersion: 1,
    agentPlatform,
    visibility,
    locale: curForge.locale ?? 'zh-TW',
    providers: {
      image: imageProvider,
      voice: voiceProvider,
      bgm: bgmProvider,
      video: videoProvider,
      deploy: deployProvider,
    },
  };
  fs.writeFileSync(forgePath, JSON.stringify(nextForge, null, 2) + '\n', 'utf8');
  console.log(`\n✅ 已寫入 forge.config.json (agent=${agentPlatform}, visibility=${visibility})`);

  if (fs.existsSync(gamePath)) {
    const gc = JSON.parse(fs.readFileSync(gamePath, 'utf8'));
    if (VRAM_PRESETS[vram]) gc.performance = { ...VRAM_PRESETS[vram] };
    fs.writeFileSync(gamePath, JSON.stringify(gc, null, 2) + '\n', 'utf8');
    console.log(`✅ 已更新 game.config.json (preset=${gc.performance.preset})`);
  }

  const envExample = path.join(ROOT, '.env.example');
  const envLocal = path.join(ROOT, '.env.local');
  if (fs.existsSync(envExample) && !fs.existsSync(envLocal)) {
    fs.copyFileSync(envExample, envLocal);
    console.log('✅ 已建立 .env.local 範本（已加入 .gitignore，不會被 commit）');
  }

  console.log('ℹ️  API 金鑰申請說明與免費替代方案請參閱 docs/SETUP_AI_PROVIDERS.md');

  spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'forge', 'agent-sync.mjs')], { cwd: ROOT, stdio: 'inherit' });
  spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'forge', 'doctor.mjs')], { cwd: ROOT, stdio: 'inherit' });
}

main();
