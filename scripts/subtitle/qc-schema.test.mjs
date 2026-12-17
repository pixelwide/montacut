import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  validateInput,
  resolveSettings,
} from './qc-schema.mjs';

function validInput() {
  return {
    cues: [
      {
        id: 'cue-1',
        startMs: 0,
        endMs: 2000,
        text: '안녕하세요',
        speaker: '진행자',
      },
    ],
    settings: {
      minDurationMs: 800,
      maxCps: 17,
      minGapMs: 100,
      corrections: { 몬타켓: '몬타컷' },
      bannedPhrases: ['음...'],
      requireSpeaker: true,
    },
  };
}

test('스키마: 정상 입력은 통과한다', () => {
  const result = validateInput(validInput());
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
});

test('스키마: cues가 빈 배열이어도 통과한다', () => {
  const result = validateInput({ cues: [] });
  assert.equal(result.ok, true);
});

test('스키마: 입력이 객체가 아니면 오류', () => {
  assert.equal(validateInput(null).ok, false);
  assert.match(validateInput(null).errors[0], /JSON 객체/);
  assert.equal(validateInput([]).ok, false);
  assert.equal(validateInput('text').ok, false);
});

test('스키마: cues 누락·비배열 오류', () => {
  const missing = validateInput({});
  assert.equal(missing.ok, false);
  assert.match(missing.errors.join(' '), /cues는 배열/);

  const wrongType = validateInput({ cues: {} });
  assert.equal(wrongType.ok, false);
  assert.match(wrongType.errors.join(' '), /cues는 배열/);
});

test('스키마: 큐가 객체가 아니면 오류', () => {
  const result = validateInput({ cues: [null] });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /cues\[0\].*객체/);
});

test('스키마: 큐 id 누락·빈 문자열 오류', () => {
  const input = validInput();
  delete input.cues[0].id;
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /cues\[0\]\.id.*비어 있지 않은 문자열/);
});

test('스키마: 큐 id 공백만 있는 경우 오류', () => {
  const input = validInput();
  input.cues[0].id = '   ';
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /cues\[0\]\.id/);
});

test('스키마: 큐 id 중복 오류', () => {
  const input = validInput();
  input.cues.push({
    id: 'cue-1',
    startMs: 3000,
    endMs: 5000,
    text: '두 번째',
  });
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /cues\[1\]\.id.*중복/);
});

test('스키마: startMs 음수·문자열·NaN 오류', () => {
  for (const bad of [-1, '0', Number.NaN, Infinity, undefined]) {
    const input = validInput();
    input.cues[0].startMs = bad;
    const result = validateInput(input);
    assert.equal(result.ok, false, `startMs=${String(bad)}`);
    assert.match(result.errors.join(' '), /cues\[0\]\.startMs/);
  }
});

test('스키마: endMs 음수·문자열 오류', () => {
  for (const bad of [-10, '2000', Number.NaN, null]) {
    const input = validInput();
    input.cues[0].endMs = bad;
    const result = validateInput(input);
    assert.equal(result.ok, false, `endMs=${String(bad)}`);
    assert.match(result.errors.join(' '), /cues\[0\]\.endMs/);
  }
});

test('스키마: text가 문자열이 아니면 오류', () => {
  const input = validInput();
  input.cues[0].text = 123;
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /cues\[0\]\.text.*문자열/);
});

test('스키마: 빈 text는 스키마 통과(규칙에서 차단)', () => {
  const input = validInput();
  input.cues[0].text = '';
  assert.equal(validateInput(input).ok, true);
});

test('스키마: speaker가 문자열이 아니면 오류', () => {
  const input = validInput();
  input.cues[0].speaker = 42;
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /cues\[0\]\.speaker.*문자열/);
});

test('스키마: speaker 생략은 허용', () => {
  const input = validInput();
  delete input.cues[0].speaker;
  assert.equal(validateInput(input).ok, true);
});

test('스키마: settings가 객체가 아니면 오류', () => {
  const input = validInput();
  input.settings = 'bad';
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /settings는 객체/);
});

test('스키마: minDurationMs 음수 오류', () => {
  const input = validInput();
  input.settings.minDurationMs = -1;
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /minDurationMs/);
});

test('스키마: maxCps 0 이하·NaN 오류', () => {
  for (const bad of [0, -5, Number.NaN]) {
    const input = validInput();
    input.settings.maxCps = bad;
    const result = validateInput(input);
    assert.equal(result.ok, false, `maxCps=${String(bad)}`);
    assert.match(result.errors.join(' '), /maxCps/);
  }
});

test('스키마: minGapMs 음수 오류', () => {
  const input = validInput();
  input.settings.minGapMs = -100;
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /minGapMs/);
});

test('스키마: corrections가 객체가 아니면 오류', () => {
  const input = validInput();
  input.settings.corrections = ['몬타켓', '몬타컷'];
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /corrections/);
});

test('스키마: corrections 값이 문자열이 아니면 오류', () => {
  const input = validInput();
  input.settings.corrections = { 몬타켓: 123 };
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /corrections\["몬타켓"\]/);
});

test('스키마: bannedPhrases 비배열·빈 문자열 오류', () => {
  const input = validInput();
  input.settings.bannedPhrases = '음...';
  let result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /bannedPhrases/);

  input.settings.bannedPhrases = ['음...', '  '];
  result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /bannedPhrases\[1\]/);
});

test('스키마: requireSpeaker가 불리언이 아니면 오류', () => {
  const input = validInput();
  input.settings.requireSpeaker = 'yes';
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /requireSpeaker/);
});

test('스키마: 오류가 여러 개면 모두 수집한다', () => {
  const input = {
    cues: [{ id: '', startMs: -1, endMs: 'x', text: 5 }],
    settings: { maxCps: 0 },
  };
  const result = validateInput(input);
  assert.equal(result.ok, false);
  assert.ok(result.errors.length >= 5);
});

test('설정: resolveSettings는 기본값을 채운다', () => {
  const settings = resolveSettings();
  assert.deepEqual(settings, {
    minDurationMs: DEFAULT_SETTINGS.minDurationMs,
    maxCps: DEFAULT_SETTINGS.maxCps,
    minGapMs: DEFAULT_SETTINGS.minGapMs,
    corrections: {},
    bannedPhrases: [],
    requireSpeaker: false,
  });
});

test('설정: resolveSettings는 지정값을 유지하고 원본을 변형하지 않는다', () => {
  const source = {
    minDurationMs: 500,
    corrections: { 몬타켓: '몬타컷' },
    bannedPhrases: ['음...'],
    requireSpeaker: true,
  };
  const settings = resolveSettings(source);
  assert.equal(settings.minDurationMs, 500);
  assert.equal(settings.maxCps, DEFAULT_SETTINGS.maxCps);
  assert.equal(settings.requireSpeaker, true);
  settings.corrections.추가 = '값';
  settings.bannedPhrases.push('어...');
  assert.deepEqual(source.corrections, { 몬타켓: '몬타컷' });
  assert.deepEqual(source.bannedPhrases, ['음...']);
});
