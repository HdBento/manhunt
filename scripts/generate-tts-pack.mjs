#!/usr/bin/env node
/**
 * Idempotent Speechify TTS static voice-pack generator for Manhunt.
 *
 * Pre-generates all 33 generic announcer cues × 3 languages (fr, en, zh) × 2 genders (male, female)
 * = 198 MP3 files into `server/assets/tts-pack/<lang>/<gender>/<cueId>.mp3` plus `manifest.json`.
 *
 * SECURITY: Reads SPEECHIFY_API_KEY from `.env` / environment and NEVER prints or logs it.
 *
 * Usage:
 *   node scripts/generate-tts-pack.mjs
 *   node scripts/generate-tts-pack.mjs --force
 *   node scripts/generate-tts-pack.mjs --concurrency 4
 *   node scripts/generate-tts-pack.mjs --lang zh --gender male
 *   node scripts/generate-tts-pack.mjs --verify-only
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

import {
  DEFAULT_SPEECHIFY_API_URL,
  DEFAULT_SPEECHIFY_MODEL,
  DEFAULT_TTS_PACK_DIR,
  DEFAULT_VOICE_FEMALE,
  DEFAULT_VOICE_MALE,
  TTS_CUES,
  TTS_CUE_IDS,
  TTS_GENDERS,
  TTS_LANGS,
  TTS_LOCALE_BY_LANG,
  isValidMp3Buffer,
} from '../server/tts.js';

dotenv.config({ quiet: true });

function parseArgs(argv) {
  const opts = {
    force: false,
    dryRun: false,
    verifyOnly: false,
    concurrency: 2,
    lang: null,
    gender: null,
    outDir: DEFAULT_TTS_PACK_DIR,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--force') opts.force = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--verify-only') opts.verifyOnly = true;
    else if (a === '--concurrency') {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 1) opts.concurrency = Math.min(8, Math.floor(n));
    } else if (a === '--lang') {
      opts.lang = String(argv[++i] || '').trim().toLowerCase();
    } else if (a === '--gender') {
      opts.gender = String(argv[++i] || '').trim().toLowerCase();
    } else if (a === '--out-dir') {
      opts.outDir = path.resolve(String(argv[++i] || DEFAULT_TTS_PACK_DIR));
    } else if (a === '-h' || a === '--help') {
      console.log([
        'Usage: node scripts/generate-tts-pack.mjs [options]',
        '',
        'Options:',
        '  --force            Re-generate existing valid MP3 files',
        '  --concurrency <N>  Parallel Speechify requests (default: 2, max: 8)',
        '  --lang <fr|en|zh>  Only generate one language',
        '  --gender <m|f>     Only generate male or female',
        '  --dry-run          Show pending tasks without calling Speechify',
        '  --verify-only      Validate existing 198 MP3 files & manifest only',
        '  --out-dir <path>   Override output directory',
      ].join('\n'));
      process.exit(0);
    }
  }
  return opts;
}

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidExistingFile(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    // Real Speechify MP3s for even 1-syllable cues are >4 KB; enforce >= 512 bytes + valid MP3 header
    return buf.length >= 512 && isValidMp3Buffer(buf) ? buf : null;
  } catch {
    return null;
  }
}

async function synthesizeOne({ apiKey, apiUrl, model, text, voiceId, locale }) {
  const maxAttempts = 7;
  let lastError = 'Unknown error';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Request timed out (25s)')), 25000);
    try {
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, audio/mpeg',
        },
        body: JSON.stringify({
          input: text,
          voice_id: voiceId,
          model,
          language: locale,
          audio_format: 'mp3',
        }),
        signal: controller.signal,
      });

      if (res.status === 429 || res.status >= 500) {
        const retryAfterRaw = res.headers.get('retry-after');
        const retryAfterSec = retryAfterRaw && Number.isFinite(Number(retryAfterRaw)) ? Number(retryAfterRaw) : 0;
        const backoffMs = Math.min(30000, Math.max(retryAfterSec * 1000, 1500 * (2 ** (attempt - 1)))) + Math.floor(Math.random() * 500);
        lastError = `HTTP ${res.status}`;
        if (attempt < maxAttempts) {
          await sleep(backoffMs);
          continue;
        }
        throw new Error(`Speechify API failed after ${maxAttempts} attempts (${lastError})`);
      }

      if (!res.ok) {
        const bodySnippet = (await res.text()).slice(0, 200);
        throw new Error(`Speechify API HTTP ${res.status}: ${bodySnippet}`);
      }

      const ct = String(res.headers.get('content-type') || '').toLowerCase();
      let buf = null;
      if (ct.includes('application/json')) {
        const payload = await res.json();
        const b64 = typeof payload?.audio_data === 'string' ? payload.audio_data.trim() : '';
        if (!b64) throw new Error('Speechify JSON response missing audio_data');
        buf = Buffer.from(b64, 'base64');
      } else {
        buf = Buffer.from(await res.arrayBuffer());
      }

      if (!Buffer.isBuffer(buf) || buf.length < 512 || !isValidMp3Buffer(buf)) {
        throw new Error(`Invalid MP3 audio payload (bytes=${buf?.length ?? 0})`);
      }

      return buf;
    } catch (err) {
      lastError = err?.message || String(err);
      if (attempt < maxAttempts && !/HTTP 40[0134]/.test(lastError)) {
        await sleep(800 * (2 ** (attempt - 1)));
        continue;
      }
      throw new Error(lastError);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastError);
}

function writeAtomic(filePath, buf) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, buf, { mode: 0o644 });
  fs.renameSync(tmp, filePath);
}

function buildManifest({ outDir, model, voices }) {
  const cues = {};
  let totalFiles = 0;
  let totalBytes = 0;
  let minBytes = Infinity;
  let maxBytes = 0;
  const missing = [];
  const invalid = [];

  for (const cueId of TTS_CUE_IDS) {
    cues[cueId] = {};
    for (const lang of TTS_LANGS) {
      cues[cueId][lang] = {};
      for (const gender of TTS_GENDERS) {
        const rel = `${lang}/${gender}/${cueId}.mp3`;
        const full = path.join(outDir, lang, gender, `${cueId}.mp3`);
        if (!fs.existsSync(full)) {
          missing.push(rel);
          continue;
        }
        const buf = fs.readFileSync(full);
        if (buf.length < 512 || !isValidMp3Buffer(buf)) {
          invalid.push(`${rel} (bytes=${buf.length})`);
          continue;
        }
        const text = TTS_CUES[cueId][lang];
        const entry = {
          path: rel,
          voiceId: voices[gender],
          bytes: buf.length,
          sha256: sha256(buf),
          textSha256: sha256(text).slice(0, 16),
        };
        cues[cueId][lang][gender] = entry;
        totalFiles += 1;
        totalBytes += buf.length;
        if (buf.length < minBytes) minBytes = buf.length;
        if (buf.length > maxBytes) maxBytes = buf.length;
      }
    }
  }

  const totalExpected = TTS_CUE_IDS.length * TTS_LANGS.length * TTS_GENDERS.length;
  const manifest = {
    version: 1,
    model,
    generatedAt: new Date().toISOString(),
    langs: [...TTS_LANGS],
    genders: [...TTS_GENDERS],
    voices: { male: voices.male, female: voices.female },
    cueCount: TTS_CUE_IDS.length,
    totalExpected,
    totalFiles,
    totalBytes,
    cues,
  };

  return {
    manifest,
    stats: {
      totalExpected,
      totalFiles,
      totalBytes,
      minBytes: Number.isFinite(minBytes) ? minBytes : 0,
      maxBytes,
      missing,
      invalid,
    },
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const apiUrl = (process.env.SPEECHIFY_API_URL || DEFAULT_SPEECHIFY_API_URL).trim();
  const model = (() => {
    const raw = (process.env.SPEECHIFY_MODEL || DEFAULT_SPEECHIFY_MODEL).trim();
    return (!raw || raw.toLowerCase() === 'simba-multilingual') ? DEFAULT_SPEECHIFY_MODEL : raw;
  })();

  const voices = {
    male: (process.env.SPEECHIFY_VOICE_MALE || DEFAULT_VOICE_MALE).trim() || DEFAULT_VOICE_MALE,
    female: (process.env.SPEECHIFY_VOICE_FEMALE || DEFAULT_VOICE_FEMALE).trim() || DEFAULT_VOICE_FEMALE,
  };

  const targetLangs = opts.lang
    ? TTS_LANGS.filter((l) => l === opts.lang)
    : [...TTS_LANGS];
  const targetGenders = opts.gender
    ? TTS_GENDERS.filter((g) => g === opts.gender || g.startsWith(opts.gender))
    : [...TTS_GENDERS];

  if (targetLangs.length === 0) {
    console.error(`Invalid --lang '${opts.lang}'. Allowed: ${TTS_LANGS.join(', ')}`);
    process.exit(2);
  }
  if (targetGenders.length === 0) {
    console.error(`Invalid --gender '${opts.gender}'. Allowed: ${TTS_GENDERS.join(', ')}`);
    process.exit(2);
  }

  console.log(`[tts-pack] Output dir: ${opts.outDir}`);
  console.log(`[tts-pack] Model: ${model} | Voices: male=${voices.male}, female=${voices.female}`);

  if (opts.verifyOnly) {
    const { stats } = buildManifest({ outDir: opts.outDir, model, voices });
    const mb = (stats.totalBytes / (1024 * 1024)).toFixed(2);
    console.log(`[tts-pack] Verified: ${stats.totalFiles}/${stats.totalExpected} valid MP3 files (${mb} MB, ${stats.totalBytes} bytes, min=${stats.minBytes}B, max=${stats.maxBytes}B)`);
    if (stats.missing.length || stats.invalid.length) {
      if (stats.missing.length) console.error(`[tts-pack] Missing (${stats.missing.length}):`, stats.missing.slice(0, 10));
      if (stats.invalid.length) console.error(`[tts-pack] Invalid (${stats.invalid.length}):`, stats.invalid.slice(0, 10));
      process.exit(1);
    }
    const manifestPath = path.join(opts.outDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      console.error('[tts-pack] Missing manifest.json');
      process.exit(1);
    }
    console.log('[tts-pack] Verification PASSED.');
    return;
  }

  const jobs = [];
  let skipped = 0;
  for (const lang of targetLangs) {
    for (const gender of targetGenders) {
      for (const cueId of TTS_CUE_IDS) {
        const filePath = path.join(opts.outDir, lang, gender, `${cueId}.mp3`);
        if (!opts.force && isValidExistingFile(filePath)) {
          skipped += 1;
          continue;
        }
        jobs.push({
          cueId,
          lang,
          locale: TTS_LOCALE_BY_LANG[lang],
          gender,
          voiceId: voices[gender],
          text: TTS_CUES[cueId][lang],
          filePath,
        });
      }
    }
  }

  console.log(`[tts-pack] Plan: ${jobs.length} to generate, ${skipped} already valid (force=${opts.force}, concurrency=${opts.concurrency})`);

  if (opts.dryRun) {
    for (const j of jobs.slice(0, 15)) {
      console.log(`  [dry-run] ${j.lang}/${j.gender}/${j.cueId}.mp3 (${j.voiceId})`);
    }
    if (jobs.length > 15) console.log(`  ... and ${jobs.length - 15} more`);
    return;
  }

  if (jobs.length > 0) {
    const apiKey = String(process.env.SPEECHIFY_API_KEY || '').trim();
    if (!apiKey) {
      console.error('[tts-pack] Error: SPEECHIFY_API_KEY is missing in environment / .env.');
      console.error('[tts-pack] Run ./scripts/sync-speechify-key.sh first.');
      process.exit(1);
    }

    let cursor = 0;
    let generated = 0;
    let failed = 0;
    const failures = [];
    const startedAt = Date.now();

    async function worker() {
      while (true) {
        const idx = cursor++;
        if (idx >= jobs.length) break;
        const job = jobs[idx];
        try {
          const buf = await synthesizeOne({
            apiKey,
            apiUrl,
            model,
            text: job.text,
            voiceId: job.voiceId,
            locale: job.locale,
          });
          writeAtomic(job.filePath, buf);
          generated += 1;
          if (generated % 20 === 0 || generated === jobs.length) {
            const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
            console.log(`[tts-pack] Progress: ${generated}/${jobs.length} generated (${failed} failed, ${elapsedSec}s)`);
          }
          // Polite pacing between requests per worker
          await sleep(350);
        } catch (err) {
          failed += 1;
          const label = `${job.lang}/${job.gender}/${job.cueId}.mp3`;
          failures.push({ label, error: err?.message || String(err) });
          console.error(`[tts-pack] FAILED ${label}: ${err?.message || err}`);
        }
      }
    }

    const workerCount = Math.min(opts.concurrency, jobs.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    if (failures.length > 0) {
      console.error(`[tts-pack] ${failures.length} cue(s) failed; re-run script to retry missing files.`);
      process.exitCode = 1;
    }
  }

  const { manifest, stats } = buildManifest({ outDir: opts.outDir, model, voices });
  const manifestPath = path.join(opts.outDir, 'manifest.json');
  writeAtomic(manifestPath, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'));

  const mb = (stats.totalBytes / (1024 * 1024)).toFixed(2);
  console.log(
    `[tts-pack] Complete: ${stats.totalFiles}/${stats.totalExpected} valid MP3 files `
    + `(${mb} MB / ${stats.totalBytes} bytes, min=${stats.minBytes}B, max=${stats.maxBytes}B) -> ${manifestPath}`,
  );
  if (stats.missing.length > 0 || stats.invalid.length > 0) {
    console.error(`[tts-pack] Incomplete pack: missing=${stats.missing.length}, invalid=${stats.invalid.length}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[tts-pack] Fatal error:', err?.message || err);
  process.exit(1);
});
