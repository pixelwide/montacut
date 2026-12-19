import { buildTimemapPlan, createTimeMap } from './timemap.mjs';
import { renderMarkdown } from './markdown.mjs';

export * from './timemap.mjs';
export * from './markdown.mjs';

/**
 * 계획·매핑 함수 쌍·마크다운 요약을 한 번에 만든다.
 *
 * @param {Parameters<typeof buildTimemapPlan>[0]} input
 */
export function inspectTimemap(input) {
  const plan = buildTimemapPlan(input);
  const map = createTimeMap(plan);
  const markdown = renderMarkdown(plan);
  return { plan, map, markdown };
}
