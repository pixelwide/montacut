import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectTimeline } from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-inspect.mjs';
import { renderMarkdown } from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-report.mjs';
import { runSampleFile } from '../../src/modules/monta-prep-exportpreset/scripts/export/preset-cli.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src/modules/monta-prep-exportpreset');
const samplesDir = path.join(root, 'samples');

async function loadSample(file) {
  const raw = await readFile(path.join(samplesDir, file), 'utf8');
  return JSON.parse(raw);
}

function byName(plan) {
  return Object.fromEntries(plan.presets.map((preset) => [preset.name, preset]));
}

function codes(preset) {
  return preset.issues.map((issue) => issue.code);
}

test('합성 샘플 3건이 존재하고 필수 입력 구조를 갖춘다', async () => {
  const files = (await readdir(samplesDir)).filter((name) => name.endsWith('.json')).sort();
  assert.deepEqual(files, [
    '01-shorts-normal.json',
    '02-incompatible-overflow.json',
    '03-hdr-master.json',
  ]);
  for (const file of files) {
    const sample = await loadSample(file);
    assert.equal(typeof sample.name, 'string');
    assert.ok(sample.timeline);
    assert.ok(sample.policy);
    assert.ok(Array.isArray(sample.presets));
    assert.ok(sample.presets.length >= 2);
  }
});

test('샘플 1(쇼츠 정상): 모든 프리셋이 오류/경고 없이 정상이다', async () => {
  const sample = await loadSample('01-shorts-normal.json');
  const plan = inspectTimeline(sample);
  assert.equal(plan.summary.total, 2);
  assert.equal(plan.summary.ok, 2);
  assert.equal(plan.summary.warning, 0);
  assert.equal(plan.summary.error, 0);
  assert.equal(plan.summary.allReady, true);
  for (const preset of plan.presets) {
    assert.equal(preset.status, 'ok');
    assert.equal(preset.issues.length, 0);
    assert.equal(preset.output.width, 1080);
    assert.equal(preset.output.height, 1920);
    assert.equal(preset.output.fps, 30);
    assert.equal(preset.output.evenAligned, true);
    assert.ok(preset.estimate.headroomBytes < preset.platform.maxSizeBytes);
  }
});

test('샘플 2(코덱 비호환+상한 초과): 오류와 경고가 의도대로 분류된다', async () => {
  const sample = await loadSample('02-incompatible-overflow.json');
  const plan = inspectTimeline(sample);
  const presets = byName(plan);

  const webmH264 = presets['webm-h264-720p'];
  assert.equal(webmH264.status, 'error');
  assert.ok(codes(webmH264).includes('container_video_codec_incompatible'));
  assert.ok(codes(webmH264).includes('upload_duration_exceeded'));
  assert.ok(codes(webmH264).includes('resolution_exceeds_cap'));
  assert.ok(codes(webmH264).includes('fps_cap_exceeded'));
  assert.ok(codes(webmH264).includes('audio_sample_rate_resample_required'));
  assert.equal(webmH264.output.width, 1280);
  assert.equal(webmH264.output.height, 720);
  assert.equal(webmH264.output.fps, 30);

  const mp4Prores = presets['mp4-prores-1080p'];
  assert.equal(mp4Prores.status, 'error');
  assert.ok(codes(mp4Prores).includes('container_video_codec_incompatible'));
  assert.ok(codes(mp4Prores).includes('resolution_exceeds_cap'));
  assert.ok(codes(mp4Prores).includes('fps_cap_exceeded'));
  assert.equal(mp4Prores.output.width, 1920);
  assert.equal(mp4Prores.output.height, 1080);

  const webmAv1 = presets['webm-av1-1080p'];
  assert.equal(webmAv1.status, 'warning');
  assert.equal(webmAv1.ready, true);
  assert.equal(webmAv1.errorCount, 0);
  assert.ok(codes(webmAv1).includes('resolution_exceeds_cap'));
  assert.ok(codes(webmAv1).includes('fps_cap_exceeded'));
  assert.ok(codes(webmAv1).includes('audio_sample_rate_resample_required'));
});

test('샘플 3(HDR 마스터): HDR 유지와 SDR 톤매핑 경고를 구분한다', async () => {
  const sample = await loadSample('03-hdr-master.json');
  const plan = inspectTimeline(sample);
  const presets = byName(plan);

  const master = presets['master-prores-mov'];
  assert.equal(master.status, 'ok');
  assert.equal(master.issues.length, 0);
  assert.equal(master.output.hdr, true);
  assert.equal(master.output.hdrToSdrTonemap, false);
  assert.equal(master.bitrate.audioSelection, 'pcm-uncompressed');
  assert.equal(master.bitrate.audioKbps, 1536);
  assert.equal(master.output.width, 3840);
  assert.equal(master.output.height, 2160);

  const youtubeHdr = presets['youtube-4k-hdr'];
  assert.equal(youtubeHdr.status, 'ok');
  assert.equal(youtubeHdr.output.hdr, true);
  assert.equal(youtubeHdr.output.hdrToSdrTonemap, false);

  const sdrWeb = presets['sdr-web-av1'];
  assert.equal(sdrWeb.status, 'warning');
  assert.equal(sdrWeb.ready, true);
  assert.ok(codes(sdrWeb).includes('hdr_to_sdr_tonemap_required'));
  assert.ok(codes(sdrWeb).includes('resolution_exceeds_cap'));
  assert.equal(sdrWeb.output.hdrToSdrTonemap, true);
  assert.equal(sdrWeb.output.hdr, false);
  assert.equal(sdrWeb.output.width, 1920);
  assert.equal(sdrWeb.output.height, 1080);
  assert.equal(sdrWeb.output.fps, 24);
});

test('샘플 3건 모두 요약 카운트가 실제 프리셋 상태와 일치한다', async () => {
  for (const file of [
    '01-shorts-normal.json',
    '02-incompatible-overflow.json',
    '03-hdr-master.json',
  ]) {
    const sample = await loadSample(file);
    const plan = inspectTimeline(sample);
    const statuses = plan.presets.map((preset) => preset.status);
    assert.equal(plan.summary.total, plan.presets.length);
    assert.equal(plan.summary.ok, statuses.filter((s) => s === 'ok').length);
    assert.equal(plan.summary.warning, statuses.filter((s) => s === 'warning').length);
    assert.equal(plan.summary.error, statuses.filter((s) => s === 'error').length);
    assert.equal(plan.summary.ready + plan.summary.blocked, plan.summary.total);
  }
});

test('CLI 실행: 샘플에서 계획 JSON과 마크다운 요약 파일을 생성한다', async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), 'montaexport-test-'));
  const inputPath = path.join(samplesDir, '01-shorts-normal.json');
  const { plan, planPath, mdPath } = await runSampleFile(inputPath, outDir);
  const planJson = JSON.parse(await readFile(planPath, 'utf8'));
  const md = await readFile(mdPath, 'utf8');
  assert.deepEqual(planJson, JSON.parse(JSON.stringify(plan)));
  assert.ok(md.includes('# 몬타컷 내보내기 검사 요약'));
  assert.ok(md.includes('youtube-shorts-vertical'));
  assert.ok(md.includes('## 프리셋 비교표'));
  assert.equal(md, renderMarkdown(plan));
});
