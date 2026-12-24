import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const MEDIA = path.join(OUT, 'media');
const SRC = '/Volumes/montacut-vol/approved-copies/htp-full-song';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const FFPROBE = '/opt/homebrew/bin/ffprobe';
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const relHome = (p) => (p.startsWith(process.env.HOME) ? '~' + p.slice(process.env.HOME.length) : p);

fs.mkdirSync(MEDIA, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'htp_full_ingest_manifest.json'), 'utf8'));
const byId = Object.fromEntries(manifest.assets.map((a) => [a.asset_id, a]));
const htpProject = JSON.parse(fs.readFileSync('/Volumes/montacut-vol/u05-cache-v20/htp-approved-copy/htp_project.json', 'utf8'));
const ordered = htpProject.assets.filter((a) => a.media_kind === 'video' && byId[a.asset_id]);
const chosen = [];
let frames = 0;
for (const a of ordered) {
  chosen.push(a);
  frames += a.duration.num;
  if (frames >= 3000) break;
}
const masterSrc = path.join(SRC, 'audio/Hold_That_Pose_Original_Mix.wav');
const masterOut = path.join(MEDIA, 'master.wav');
execFileSync(FFMPEG, ['-y', '-v', 'error', '-ss', '0', '-t', '124', '-i', masterSrc, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', masterOut]);
const probeOut = path.join(MEDIA, 'probe.wav');
execFileSync(FFMPEG, ['-y', '-v', 'error', '-ss', '60', '-t', '12', '-i', masterOut, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', probeOut]);

const listPath = path.join(MEDIA, 'concat.txt');
fs.writeFileSync(listPath, chosen.map((a) => `file '${path.join(SRC, byId[a.asset_id].rel_path).replace(/'/g, "'\\''")}'`).join('\n') + '\n');
const videoOut = path.join(MEDIA, 'main_video.mp4');
execFileSync(FFMPEG, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', listPath, '-vf', 'scale=320:180,fps=24,tpad=stop_mode=clone:stop_duration=1', '-frames:v', '2976', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', videoOut], { timeout: 300000 });
fs.rmSync(listPath);

const importSrc = path.join(SRC, byId['htp_s1_c15'].rel_path);
const importOut = path.join(MEDIA, 'import_real.mp4');
execFileSync(FFMPEG, ['-y', '-v', 'error', '-i', importSrc, '-t', '4', '-vf', 'scale=320:180,fps=24', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', importOut]);

const probeMeta = (f) => JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', f], { encoding: 'utf8' }));
const meta = {
  generatedAt: new Date().toISOString(),
  source: {
    root: relHome(SRC),
    master: { path: relHome(masterSrc), sha256: sha256(masterSrc), duration: Number(probeMeta(masterSrc).format.duration) },
    videoClips: chosen.map((a) => ({
      assetId: a.asset_id,
      relPath: byId[a.asset_id].rel_path,
      frames: a.duration.num,
      seconds: +(a.duration.num / 24).toFixed(6),
      sha256: sha256(path.join(SRC, byId[a.asset_id].rel_path)),
    })),
    importClip: { assetId: 'htp_s1_c15', relPath: byId['htp_s1_c15'].rel_path, sha256: sha256(importSrc) },
    selectedFrames: frames,
    selectedSeconds: +(frames / 24).toFixed(6),
  },
  derived: {
    master: { file: 'master.wav', sha256: sha256(masterOut), probe: probeMeta(masterOut).format.duration, streams: probeMeta(masterOut).streams.map((s) => ({ codec: s.codec_name, sample_rate: s.sample_rate, channels: s.channels })) },
    probe: { file: 'probe.wav', sha256: sha256(probeOut), probe: probeMeta(probeOut).format.duration, offsetSeconds: 60, lengthSeconds: 12 },
    mainVideo: { file: 'main_video.mp4', sha256: sha256(videoOut), probe: probeMeta(videoOut).format.duration, streams: probeMeta(videoOut).streams.map((s) => ({ codec: s.codec_name, width: s.width, height: s.height, r_frame_rate: s.r_frame_rate, nb_frames: s.nb_frames })) },
    importVideo: { file: 'import_real.mp4', sha256: sha256(importOut), probe: probeMeta(importOut).format.duration, streams: probeMeta(importOut).streams.map((s) => ({ codec: s.codec_name, width: s.width, height: s.height, r_frame_rate: s.r_frame_rate })) },
  },
};
fs.writeFileSync(path.join(MEDIA, 'source-hashes.json'), JSON.stringify(meta, null, 2));
console.log(JSON.stringify({ master: meta.derived.master, probe: meta.derived.probe, mainVideo: meta.derived.mainVideo, importVideo: meta.derived.importVideo, chosen: chosen.length, selectedSeconds: meta.source.selectedSeconds }, null, 2));
