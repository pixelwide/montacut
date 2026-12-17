/**
 * 정규화 계획 JSON 구조를 마크다운 검사 요약으로 렌더링한다.
 */

function escapeCell(value) {
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function signed(value, digits = 2) {
  if (!Number.isFinite(value)) return String(value);
  const rounded = Number(value.toFixed(digits));
  if (rounded === 0) return (0).toFixed(digits);
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(digits)}`;
}

function fixed(value, digits = 2) {
  return Number.isFinite(value) ? value.toFixed(digits) : String(value);
}

function statusLabel(status) {
  if (status === 'error') return 'error';
  if (status === 'warning') return 'warning';
  return 'pass';
}

function yesNo(value, yes = '예', no = '아니오') {
  return value ? yes : no;
}

/**
 * @param {object} plan createNormalizationPlan 반환값
 * @returns {string} 마크다운 요약
 */
export function renderMarkdownReport(plan) {
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.plans)) {
    throw new TypeError('plan은 createNormalizationPlan의 결과여야 합니다.');
  }

  const m = plan.measurement;
  const policy = plan.policy;
  const lines = [];

  lines.push('# 몬타컷 라우드니스 정규화 검사 요약');
  lines.push('');
  lines.push(
    `전체 상태: **${statusLabel(plan.summary.overallStatus)}** (플랫폼 ${plan.summary.platformCount}개, 오류 ${plan.summary.counts.error}건, 경고 ${plan.summary.counts.warning}건, 통과 ${plan.summary.counts.pass}건)`,
  );
  lines.push('');
  lines.push('## 입력 측정값');
  lines.push('');
  lines.push('| 항목 | 값 |');
  lines.push('| --- | ---: |');
  lines.push(`| 통합 라우드니스 | ${fixed(m.integratedLufs)} LUFS |`);
  lines.push(`| 단기 최대 라우드니스 | ${fixed(m.shortTermMaxLufs)} LUFS |`);
  lines.push(`| 순간 최대 라우드니스 | ${fixed(m.momentaryMaxLufs)} LUFS |`);
  lines.push(`| 트루피크 | ${fixed(m.truePeakDbtp)} dBTP |`);
  lines.push(`| LRA | ${fixed(m.lra)} LU |`);
  lines.push(`| 무음 비율 | ${fixed(m.silenceRatio * 100, 1)}% |`);
  lines.push('');

  lines.push('## 적용 정책');
  lines.push('');
  lines.push('| 정책 | 값 |');
  lines.push('| --- | ---: |');
  lines.push(`| 최대 게인 조정량 | ±${fixed(policy.maxGainAdjustmentDb)} dB |`);
  lines.push(`| 리미터 허용 | ${yesNo(policy.limiterAllowed)} |`);
  lines.push(`| LRA 경고 범위 | ${fixed(policy.minLraWarn)} ~ ${fixed(policy.maxLraWarn)} LU |`);
  lines.push(`| 무음 비율 경고 기준 | ${fixed(policy.silenceRatioWarn * 100, 1)}% |`);
  lines.push(`| 구간 점프 경고 기준 | ${fixed(policy.jumpThresholdDb)} dB |`);
  lines.push(`| 노이즈 플로어 상승 경고 기준 | ${fixed(policy.noiseFloorRiseWarnDb)} dB |`);
  lines.push('');

  lines.push('## 플랫폼 비교표');
  lines.push('');
  lines.push(
    '| 플랫폼 | 목표 LUFS | 허용 오차 | 편차 dB | 권장 게인 dB | 예상 통합 LUFS | 예상 트루피크 dBTP | 리미터 | 상태 |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |');
  for (const item of plan.plans) {
    const limiterCell = item.limiter.required
      ? item.limiter.allowed
        ? `필요 (${fixed(item.limiter.reductionDb)} dB)`
        : `필요하지만 불가 (${fixed(item.limiter.reductionDb)} dB)`
      : '불필요';
    lines.push(
      `| ${escapeCell(item.platform.name)} | ${fixed(item.platform.targetLufs)} | ±${fixed(item.platform.toleranceLufs)} | ${signed(item.deviationDb)} | ${signed(item.recommendedGainDb)} | ${fixed(item.projected.integratedLufs)} | ${fixed(item.projected.truePeakDbtp)} | ${escapeCell(limiterCell)} | ${statusLabel(item.status)} |`,
    );
  }
  lines.push('');

  lines.push('## 플랫폼별 상세');
  for (const item of plan.plans) {
    lines.push('');
    lines.push(`### ${escapeCell(item.platform.name)} (${statusLabel(item.status)})`);
    lines.push('');
    lines.push(
      `- 목표: ${fixed(item.platform.targetLufs)} LUFS (±${fixed(item.platform.toleranceLufs)}), 트루피크 상한 ${fixed(item.platform.truePeakLimitDbtp)} dBTP`,
    );
    lines.push(`- 편차: ${signed(item.deviationDb)} dB`);
    lines.push(`- 권장 게인: ${signed(item.recommendedGainDb)} dB${item.gainLimited ? ' (최대 조정량으로 제한됨)' : ''}`);
    lines.push(`- 게인 후 잔여 편차: ${signed(item.residualDeviationDb)} dB`);
    lines.push(
      `- 예상 측정값: 통합 ${fixed(item.projected.integratedLufs)} LUFS, 트루피크 ${fixed(item.projected.truePeakDbtp)} dBTP (리미터 후 ${fixed(item.projected.truePeakAfterLimiterDbtp)} dBTP), 단기 최대 ${fixed(item.projected.shortTermMaxLufs)} LUFS, 순간 최대 ${fixed(item.projected.momentaryMaxLufs)} LUFS, LRA ${fixed(item.projected.lra)} LU`,
    );
    lines.push(
      `- 리미터: ${item.limiter.required ? '필요' : '불필요'} (허용: ${yesNo(item.limiter.allowed)}, 감쇠량 ${fixed(item.limiter.reductionDb)} dB)`,
    );
    lines.push(`- 클리핑 위험: ${yesNo(item.clippingRisk)}`);
    lines.push(`- 판정 집계: 오류 ${item.counts.error} / 경고 ${item.counts.warning} / 통과 ${item.counts.pass}`);
    lines.push('');
    for (const entry of item.findings) {
      lines.push(`- [${entry.severity}] \`${entry.code}\` ${entry.message}`);
    }
  }
  lines.push('');

  return lines.join('\n');
}
