import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FFT_ANALYSIS_CONTRACT,
  fftReal,
  computeMagnitudes,
  analyzeAudio,
  bandFrames,
  energyCurve,
  detectBeats,
  audioQc,
  frequencyFingerprint,
  suggestEq,
  suggestNoiseReduction,
  getAnalysis,
  clearAnalysisCache,
  analysisCacheSize,
} from '../src/modules/fft-analysis.mjs';

const RATE = 48000;

function sine(freq, seconds, amp = 0.5, rate = RATE, phase = 0) {
  const n = Math.round(seconds * rate);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin(2 * Math.PI * freq * i / rate + phase);
  return out;
}

function withBeats(seconds, rate = RATE) {
  const out = new Float64Array(Math.round(seconds * rate));
  // 120 BPM = 0.5s 간격. 각 비트마다 저음(킥 60Hz) 0.1s + 중음(스네어 1.2kHz) 0.03s.
  for (let t = 0.25; t < seconds - 0.15; t += 0.5) {
    const kickStart = Math.round(t * rate);
    for (let i = 0; i < 0.1 * rate && kickStart + i < out.length; i++) {
      out[kickStart + i] += 0.6 * Math.sin(2 * Math.PI * 60 * i / rate);
    }
    const snareStart = kickStart + Math.round(0.1 * rate);
    for (let i = 0; i < 0.03 * rate && snareStart + i < out.length; i++) {
      out[snareStart + i] += 0.35 * Math.sin(2 * Math.PI * 1200 * i / rate);
    }
  }
  return out;
}

test('contract: PCM/타임스탬프/윈도·홉/채널 정책이 고정돼 있다', () => {
  assert.equal(FFT_ANALYSIS_CONTRACT.fftSize, 2048);
  assert.equal(FFT_ANALYSIS_CONTRACT.hopSamples, 512);
  assert.equal(FFT_ANALYSIS_CONTRACT.window, 'periodic-hann');
  assert.equal(FFT_ANALYSIS_CONTRACT.channelPolicy, 'mono-average');
  assert.deepEqual(FFT_ANALYSIS_CONTRACT.bands.low, [20, 250]);
  assert.deepEqual(FFT_ANALYSIS_CONTRACT.bands.mid, [250, 4000]);
  assert.deepEqual(FFT_ANALYSIS_CONTRACT.bands.high, [4000, 16000]);
  assert.match(FFT_ANALYSIS_CONTRACT.timestamp, /hopSamples/);
  assert.ok(Object.isFrozen(FFT_ANALYSIS_CONTRACT));
});

test('fftReal: 1kHz 사인 입력의 피크 빈이 1kHz 위치와 일치한다', () => {
  const size = 2048;
  const sig = sine(1000, size / RATE);
  const mag = computeMagnitudes(sig, size);
  let best = 0;
  for (let k = 1; k < mag.length; k++) if (mag[k] > mag[best]) best = k;
  const binHz = RATE / size;
  assert.ok(Math.abs(best * binHz - 1000) <= binHz, `peak bin ${best * binHz}Hz`);
  assert.ok(mag[best] > 10);
  assert.equal(mag.length, size / 2 + 1);
});

test('fftReal: 결정적이고 2의 거듭제곱으로 0 패딩한다', () => {
  const sig = sine(440, 0.01);
  const a = fftReal(sig, 1024);
  const b = fftReal(sig, 1024);
  assert.equal(a.size, 1024);
  assert.deepEqual(Array.from(a.re), Array.from(b.re));
  assert.deepEqual(Array.from(a.im), Array.from(b.im));
  assert.equal(fftReal(sig).size, 512);
});

test('analyzeAudio: 저음·중음·고음 대역이 입력 주파수에 따라 분리된다', () => {
  const low = analyzeAudio(sine(80, 1), { sampleRate: RATE });
  const mid = analyzeAudio(sine(1000, 1), { sampleRate: RATE });
  const high = analyzeAudio(sine(9000, 1), { sampleRate: RATE });
  const avg = (a, k) => a.frames.reduce((s, f) => s + f[k], 0) / a.frames.length;
  assert.ok(avg(low, 'low') > avg(low, 'mid') * 10, 'low band dominates 80Hz');
  assert.ok(avg(mid, 'mid') > avg(mid, 'low') * 10, 'mid band dominates 1kHz');
  assert.ok(avg(high, 'high') > avg(high, 'mid') * 10, 'high band dominates 9kHz');
});

test('analyzeAudio: 프레임 타임스탬프는 윈도우 중심 = k*hop/rate 계약을 따른다', () => {
  const a = analyzeAudio(sine(440, 0.5), { sampleRate: RATE });
  assert.equal(a.hopSamples, 512);
  assert.equal(a.hopSec, 512 / RATE);
  for (const f of a.frames) {
    assert.ok(Math.abs(f.t - f.centerSample / RATE) < 1e-12);
    assert.equal(f.centerSample, f.index * 512);
  }
  assert.equal(a.frameCount, a.frames.length);
  assert.ok(a.frameCount > 40);
});

test('analyzeAudio: 채널 정책 mono/left/right 완전 채널 무음 차이를 반영한다', () => {
  const left = sine(1000, 0.2, 0.5);
  const right = new Float64Array(left.length);
  const stereo = [{ samples: left }, { samples: right }];
  const mono = analyzeAudio(stereo, { sampleRate: RATE, channelPolicy: 'mono' });
  const l = analyzeAudio(stereo, { sampleRate: RATE, channelPolicy: 'left' });
  const r = analyzeAudio(stereo, { sampleRate: RATE, channelPolicy: 'right' });
  const peak = (a) => Math.max(...a.frames.map((f) => f.peak));
  assert.ok(peak(mono) > 0.2 && peak(l) > 0.4 && peak(r) === 0);
  const empt = analyzeAudio(new Float64Array(0), { sampleRate: RATE });
  assert.equal(empt.frameCount, 0);
});

test('analyzeAudio: Int16 PCM 입력을 정규화해 같은 결과를 낸다', () => {
  const f = sine(1000, 0.2, 0.5);
  const i16 = Int16Array.from(f, (v) => Math.round(v * 32767));
  const a = analyzeAudio(f, { sampleRate: RATE });
  const b = analyzeAudio(i16, { sampleRate: RATE });
  assert.ok(Math.abs(Math.max(...a.frames.map((x) => x.peak)) - Math.max(...b.frames.map((x) => x.peak))) < 0.01);
});

test('analyzeAudio: 같은 입력 = 같은 캐시 키, 다른 내용 = 다른 키', () => {
  clearAnalysisCache();
  const s = sine(440, 0.3);
  const k1 = analyzeAudio(s, { sampleRate: RATE }).cacheKey;
  const k2 = analyzeAudio(s, { sampleRate: RATE }).cacheKey;
  const k3 = analyzeAudio(sine(880, 0.3), { sampleRate: RATE }).cacheKey;
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
});

test('getAnalysis: 공유 캐시가 같은 객체를 돌려주고 clear 로 비워진다', () => {
  clearAnalysisCache();
  const s = sine(440, 0.2);
  const a = getAnalysis('asset_1', s, { sampleRate: RATE });
  const b = getAnalysis('asset_1', s, { sampleRate: RATE });
  assert.equal(a, b);
  assert.equal(analysisCacheSize(), 1);
  assert.equal(a.assetId, 'asset_1');
  const c = getAnalysis('asset_2', s, { sampleRate: RATE });
  assert.notEqual(a, c);
  assert.equal(analysisCacheSize(), 2);
  clearAnalysisCache();
  assert.equal(analysisCacheSize(), 0);
});

test('bandFrames: 비주얼라이저 공통 뷰(저/중/고 3-band 시계열)를 만든다', () => {
  const a = analyzeAudio(withBeats(2), { sampleRate: RATE });
  const bf = bandFrames(a);
  assert.equal(bf.length, a.frames.length);
  assert.deepEqual(Object.keys(bf[0]), ['t', 'low', 'mid', 'high']);
  assert.ok(bf.some((f) => f.low > 0));
});

test('energyCurve: windowSec 단위로 평균 에너지를 묶고 시간이 단조 증가한다', () => {
  const a = analyzeAudio(withBeats(2), { sampleRate: RATE });
  const curve = energyCurve(a, { windowSec: 0.25 });
  assert.ok(curve.length > 1);
  for (let i = 1; i < curve.length; i++) assert.ok(curve[i].t > curve[i - 1].t);
  assert.ok(curve.every((p) => p.rms >= 0 && p.low >= 0 && p.mid >= 0 && p.high >= 0));
  // 비트가 있는 구간은 에너지가 뚜렷하게 크다(에너지 곡선이 비트를 따라간다).
  assert.ok(Math.max(...curve.map((p) => p.low)) > Math.max(...curve.map((p) => p.rms)));
});

test('detectBeats: 120BPM 합성 신호에서 킥(저음)·스네어(고음) 대역을 분리 검출한다', () => {
  const a = analyzeAudio(withBeats(4), { sampleRate: RATE });
  const res = detectBeats(a);
  assert.ok(res.lowBeats.length >= 5, `low beats ${res.lowBeats.length}`);
  assert.ok(res.highBeats.length >= 5, `high beats ${res.highBeats.length}`);
  assert.ok(res.lowBeats.every((b) => b.band === 'low'));
  assert.ok(res.highBeats.every((b) => b.band === 'high'));
  assert.ok(res.lowBeats.every((b) => b.time >= 0 && b.time <= 4));
  assert.ok(Math.abs(res.bpm - 120) <= 6, `bpm ${res.bpm}`);
  // 킥은 0.25s(근처)에서, 스네어는 킥보다 뒤에서
  assert.ok(Math.abs(res.lowBeats[0].time - 0.25) < 0.15, `first kick ${res.lowBeats[0].time}`);
  assert.ok(res.highBeats[0].time > res.lowBeats[0].time);
  // 병합 목록은 시간 순 정렬
  for (let i = 1; i < res.beats.length; i++) assert.ok(res.beats[i].time >= res.beats[i - 1].time);
  assert.equal(res.beats.length, res.lowBeats.length + res.highBeats.length);
});

test('detectBeats: 무음 입력에서는 비트가 없다', () => {
  const a = analyzeAudio(new Float64Array(RATE), { sampleRate: RATE });
  const res = detectBeats(a);
  assert.equal(res.beats.length, 0);
  assert.equal(res.bpm, 0);
});

test('audioQc: 클리핑·노이즈 플로어·험을 계측한다', () => {
  const clipped = new Float64Array(RATE);
  for (let i = 0; i < clipped.length; i++) clipped[i] = Math.sin(2 * Math.PI * 100 * i / RATE) * 1.0;
  const qc = audioQc(analyzeAudio(clipped, { sampleRate: RATE }));
  assert.ok(qc.noiseFloorDb > -60);
  assert.ok(typeof qc.peakFrameDb === 'number');
  assert.ok(typeof qc.humDb === 'number');
  assert.ok(Array.isArray(qc.issues));
  // 강하게 클립된 신호: peak 1.0 프레임들은 클립 후보
  assert.ok(qc.clippingFrames.length > 0);
  assert.ok(qc.clipping);
  assert.ok(qc.issues.some((i) => i.code === 'CLIPPING'));
});

test('audioQc: 조용한 순수 사인(노이즈 없음)은 클릭·클리핑 없음', () => {
  const qc = audioQc(analyzeAudio(sine(1000, 1, 0.2), { sampleRate: RATE }));
  assert.equal(qc.clipping, false);
  assert.equal(qc.clicks.length, 0);
  assert.ok(qc.noiseFloorDb < 0);
});

test('frequencyFingerprint: 결정적 해시와 균등 대역 뷰를 만든다', () => {
  const a = analyzeAudio(sine(1000, 2), { sampleRate: RATE });
  const b = analyzeAudio(sine(1000, 2), { sampleRate: RATE });
  const fp = frequencyFingerprint(a);
  assert.equal(fp.hash, frequencyFingerprint(b).hash);
  assert.ok(fp.bands.length >= 1 && fp.bands.length <= 16);
  assert.ok(fp.bands.every((row) => row.length === 3));
  assert.notEqual(fp.hash, frequencyFingerprint(analyzeAudio(sine(9000, 2), { sampleRate: RATE })).hash);
});

test('suggestEq: 대역 균형 차이에 따라 dB 게인을 제안한다(±9dB 제한)', () => {
  const lowHeavy = suggestEq(analyzeAudio(sine(60, 1), { sampleRate: RATE }));
  assert.ok(lowHeavy.mid > 0, 'low-heavy signal gets mid boost');
  assert.ok(lowHeavy.high > 0, 'low-heavy signal gets high boost');
  assert.ok(lowHeavy.low < 0, 'low-heavy signal gets low cut');
  const midHeavy = suggestEq(analyzeAudio(sine(1000, 1), { sampleRate: RATE }));
  assert.ok(midHeavy.mid < 0, 'mid-heavy signal gets mid cut');
  assert.ok(midHeavy.low > 0);
  assert.ok(Math.abs(lowHeavy.low) <= 9 && Math.abs(lowHeavy.mid) <= 9 && Math.abs(lowHeavy.high) <= 9);
  const empty = suggestEq(analyzeAudio(new Float64Array(0), { sampleRate: RATE }));
  assert.deepEqual({ low: empty.low, mid: empty.mid, high: empty.high }, { low: 0, mid: 0, high: 0 });
});

test('suggestNoiseReduction: 노이즈 플로어 기반 강도를 0..1 로 돌려준다', () => {
  const clean = suggestNoiseReduction(analyzeAudio(sine(1000, 1, 0.5), { sampleRate: RATE }));
  assert.ok(clean.strength >= 0 && clean.strength <= 1);
  assert.ok(['noise-floor', 'clean'].includes(clean.reason));
  const noisy = new Float64Array(RATE);
  for (let i = 0; i < noisy.length; i++) noisy[i] = 0.001 * Math.sin(2 * Math.PI * 1000 * i / RATE);
  const s = suggestNoiseReduction(analyzeAudio(noisy, { sampleRate: RATE }), { humHz: 60 });
  assert.ok(s.strength >= 0 && s.strength <= 1);
  assert.ok(s.noiseFloorDb < 0);
});

test('analyzeAudio: 같은 입력은 완전히 같은 프레임을 만든다(결정적)', () => {
  const s = withBeats(1);
  const a = analyzeAudio(s, { sampleRate: RATE });
  const b = analyzeAudio(s, { sampleRate: RATE });
  assert.deepEqual(a.frames, b.frames);
});
