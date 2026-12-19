#!/usr/bin/env node
// 합성 픽스처를 읽어 편집 연산을 적용한 뒤 리뷰 체크리스트를 출력한다.
import { readFileSync } from 'node:fs';
import { applyOps, createState, formatChecklist } from './anchor.mjs';

const fixturePath = process.argv[2] ?? new URL('../../fixtures/synthetic.json', import.meta.url);
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
const state = createState(fixture.clips, fixture.anchors);
applyOps(state, fixture.ops ?? []);

console.log(formatChecklist(state));
console.log('');
console.log('## 앵커 상태 요약');
for (const anchor of state.anchors.values()) {
  console.log(
    `- ${anchor.commentId} [${anchor.clipId}] status=${anchor.status}${anchor.reason ? ` (${anchor.reason})` : ''} ` +
      `source=${anchor.sourceInMs}–${anchor.sourceOutMs}ms timeline=${anchor.timelineInMs}–${anchor.timelineOutMs}ms ` +
      `resolved=${anchor.resolved}`,
  );
}
