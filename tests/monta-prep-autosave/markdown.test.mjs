import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRecoveryPlan } from '../../src/modules/monta-prep-autosave/scripts/autosave/planner.mjs';
import { renderMarkdown } from '../../src/modules/monta-prep-autosave/scripts/autosave/markdown.mjs';
import { snap, at } from '../../src/modules/monta-prep-autosave/helpers/fixtures.mjs';

function render(input) {
  return renderMarkdown(buildRecoveryPlan(input));
}

test('마크다운에 제목과 전체 상태가 포함된다', () => {
  const md = render({ snapshots: [snap()] });
  assert.match(md, /^# 몬타컷 자동저장 복구 계획 요약/);
  assert.match(md, /전체 상태: \*\*통과\*\*/);
});

test('마크다운에 추천 스냅샷 정보가 포함된다', () => {
  const md = render({
    snapshots: [snap({ id: 'recommended-1', projectRevision: 7 })],
  });
  assert.match(md, /recommended-1/);
  assert.match(md, /리비전 7/);
});

test('마크다운에 필수 섹션이 모두 있다', () => {
  const md = render({ snapshots: [snap()] });
  for (const header of [
    '## 복구 후보 순위',
    '## 제외된 스냅샷',
    '## 경고 및 이상 징후',
    '## 수동 저장 비교',
    '## 보관 정책',
    '### 유지',
    '### 삭제 후보',
    '## 스냅샷별 분류',
  ]) {
    assert.ok(md.includes(header), `누락된 섹션: ${header}`);
  }
});

test('빈 목록은 후보 없음과 알림을 표시한다', () => {
  const md = render({ snapshots: [] });
  assert.match(md, /복구 가능한 정상 후보가 없습니다/);
  assert.match(md, /빈_목록/);
  assert.match(md, /유지할 스냅샷이 없습니다/);
  assert.match(md, /삭제 후보가 없습니다/);
  assert.match(md, /분류할 스냅샷이 없습니다/);
});

test('표 셀의 파이프 문자를 이스케이프한다', () => {
  const md = render({
    snapshots: [snap({ id: 'a|b' })],
  });
  assert.ok(md.includes('a\\|b'));
});

test('제외된 스냅샷과 사유 코드가 표시된다', () => {
  const md = render({
    snapshots: [
      snap({ id: 'ok' }),
      snap({ id: 'bad', createdAt: at(10), checksumMatches: false }),
    ],
  });
  assert.match(md, /bad/);
  assert.match(md, /체크섬_불일치/);
  assert.match(md, /## 제외된 스냅샷[\s\S]*체크섬_불일치/);
});

test('경고 목록에 수동 저장 경고가 표시된다', () => {
  const md = render({
    lastManualSaveRevision: 10,
    snapshots: [snap({ id: 'old', projectRevision: 3 })],
  });
  assert.match(md, /수동저장보다_오래됨/);
  assert.match(md, /수동 저장이 추천 후보보다 최신: 예/);
});

test('보관 정책 유지·삭제 후보가 마크다운에 표시된다', () => {
  const md = render({
    policy: { keepRecent: 1, minIntervalMinutes: 30 },
    snapshots: [
      snap({ id: 'keep-me', createdAt: at(0) }),
      snap({ id: 'delete-me', createdAt: at(10) }),
    ],
  });
  assert.match(md, /최근 1개 유지, 최소 간격 30분/);
  assert.match(md, /### 유지[\s\S]*keep-me/);
  assert.match(md, /### 삭제 후보[\s\S]*delete-me/);
});

test('후보 표에 순위와 스냅샷 정보가 표시된다', () => {
  const md = render({
    snapshots: [
      snap({ id: 'first', createdAt: at(20), projectRevision: 2 }),
      snap({ id: 'second', createdAt: at(10), projectRevision: 1 }),
    ],
  });
  const candidateSection = md.split('## 복구 후보 순위')[1].split('## 제외된 스냅샷')[0];
  assert.match(candidateSection, /\| 1 \| first \|/);
  assert.match(candidateSection, /\| 2 \| second \|/);
  assert.match(candidateSection, /최신_정상본/);
  assert.match(candidateSection, /차순위_정상본/);
});

test('스냅샷별 분류 표에 상태가 표시된다', () => {
  const md = render({
    snapshots: [
      snap({ id: 'good' }),
      snap({ id: 'bad', createdAt: at(10), schemaVersion: 99 }),
    ],
  });
  const section = md.split('## 스냅샷별 분류')[1];
  assert.match(section, /good/);
  assert.match(section, /통과/);
  assert.match(section, /bad/);
  assert.match(section, /오류/);
  assert.match(section, /스키마_비호환/);
});

test('경고가 없으면 경고 없음 문구를 출력한다', () => {
  const md = render({ snapshots: [snap()] });
  assert.match(md, /경고가 없습니다/);
  assert.match(md, /제외된 스냅샷이 없습니다/);
  assert.match(md, /삭제 후보가 없습니다/);
});

test('마크다운 출력은 개행으로 끝난다', () => {
  const md = render({ snapshots: [snap()] });
  assert.ok(md.endsWith('\n'));
});
