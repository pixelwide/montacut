#!/usr/bin/env node
// Generates synthetic QC fixtures (clean + each AI-video failure mode) with ffmpeg.
// Output dir defaults to fixtures/qc (committed as small mp4s) — media is generated, never copied raw.
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.argv[2] ?? 'fixtures/qc';
mkdirSync(OUT, { recursive: true });
const F = (name) => join(OUT, name);
const ff = (...args) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: 'inherit' });
const W = 320, H = 180, FPS = 24, DUR = 2;
const base = ['-f', 'lavfi', '-i', `smptebars=size=${W}x${H}:rate=${FPS}:duration=${DUR}`];

const fixtures = {
  // clean: sharp bars + steady motion + tone
  'clean.mp4': () => ff(...base, '-f', 'lavfi', '-i', `sine=f=440:d=${DUR}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', F('clean.mp4')),
  // black frame: solid black, silent
  'black_frame.mp4': () => ff('-f', 'lavfi', '-i', `color=c=black:size=${W}x${H}:rate=${FPS}:duration=${DUR}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('black_frame.mp4')),
  // overexposed: white wash
  'overexposed.mp4': () => ff('-f', 'lavfi', '-i', `color=c=white:size=${W}x${H}:rate=${FPS}:duration=${DUR}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('overexposed.mp4')),
  // shake: bars translated by a sawtooth every frame
  'shake.mp4': () => ff(...base, '-vf', `crop=280:${H}:x='mod(n*14,40)':y=0,scale=${W}:${H}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('shake.mp4')),
  // freeze: one still image repeated
  'freeze.mp4': () => ff(...base, '-vf', `fps=${FPS},tpad=stop_mode=clone:stop_duration=${DUR}`, '-frames:v', String(FPS * DUR), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('freeze.mp4')),
  // ai_face_melt: heavy gaussian blur (smeared face / mush)
  'ai_face_melt.mp4': () => ff(...base, '-vf', 'gblur=sigma=9', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('ai_face_melt.mp4')),
  // ai_text_garble: blocky glyph-like squares (noisy hard-edged blocks)
  'ai_text_garble.mp4': () => ff(...base, '-vf', "crop=200:120:60:30,scale=40:24:flags=neighbor,scale=320:180:flags=neighbor,noise=alls=12:allf=t", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('ai_text_garble.mp4')),
  // ai_background_melt: warping, edge-incoherent background (rotate + strong noise per frame)
  'ai_background_melt.mp4': () => ff(...base, '-vf', "rotate='0.4*sin(n*2)':fillcolor=gray,noise=alls=22:allf=t,gblur=sigma=1.2", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('ai_background_melt.mp4')),
  // ai_finger: many small skin-colored blobs (8 finger-like strips)
  'ai_finger.mp4': () => ff('-f', 'lavfi', '-i', `color=c=0x202020:size=${W}x${H}:rate=${FPS}:duration=${DUR}`,
    '-vf', "drawbox=x=40:y=60:w=14:h=70:color=0xE0AC69:t=fill,drawbox=x=70:y=60:w=14:h=70:color=0xE0AC69:t=fill,drawbox=x=100:y=60:w=14:h=70:color=0xE0AC69:t=fill,drawbox=x=130:y=60:w=14:h=70:color=0xE0AC69:t=fill,drawbox=x=160:y=60:w=14:h=70:color=0xE0AC69:t=fill,drawbox=x=190:y=60:w=14:h=70:color=0xE0AC69:t=fill,drawbox=x=220:y=60:w=14:h=70:color=0xE0AC69:t=fill,drawbox=x=250:y=60:w=14:h=70:color=0xE0AC69:t=fill",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('ai_finger.mp4')),
  // ai_consistency: scene changes every ~0.25s (face/wardrobe pop) + big skin box presence flips
  'ai_consistency.mp4': () => ff('-f', 'lavfi', '-i', `testsrc2=size=${W}x${H}:rate=${FPS}:duration=${DUR}`,
    '-vf', "drawbox=x=120:y=40:w=80:h=90:color=0xE0AC69:t=fill:enable='lt(mod(n,8),4)',drawbox=x=120:y=40:w=80:h=90:color=0x30a010:t=fill:enable='gte(mod(n,8),4)'",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('ai_consistency.mp4')),
  // ai_lipsync: silence (no audio => lipsync unmeasurable) and a tone-only clip with no motion
  'ai_lipsync.mp4': () => ff(...base, '-f', 'lavfi', '-i', `sine=f=440:d=${DUR}`, '-vf', 'fps=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', F('ai_lipsync.mp4')),
  // ai_object_vanish: object appears then disappears mid-clip, other cut to empty
  'ai_object_vanish.mp4': () => ff('-f', 'lavfi', '-i', `color=c=0x1a1a1a:size=${W}x${H}:rate=${FPS}:duration=${DUR}`,
    '-vf', "drawbox=x=100:y=50:w=80:h=80:color=0xE0AC69:t=fill:enable='lt(t,1.2)'",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', F('ai_object_vanish.mp4')),
  // audio: loud clipped audio
  'audio_clip.mp4': () => ff(...base, '-f', 'lavfi', '-i', 'sine=f=440:d=2,volume=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', F('audio_clip.mp4')),
  // audio: near-silent
  'audio_quiet.mp4': () => ff(...base, '-f', 'lavfi', '-i', 'sine=f=440:d=2,volume=0.004', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', F('audio_quiet.mp4')),
};

const want = process.argv[3] ? new Set(process.argv[3].split(',')) : null;
for (const [name, gen] of Object.entries(fixtures)) {
  if (want && !want.has(name.replace('.mp4', ''))) continue;
  gen();
  console.log('generated', name);
}
