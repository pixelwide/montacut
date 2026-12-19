/**
 * 속성·설정 패널 정의.
 * 핵심 항목은 core 섹션에, 고급 항목은 defaultCollapsed: true 인 advanced 섹션에 둔다.
 * 긴 설명 문장은 label 이 아니라 tooltip(짧은 힌트)과 help(도움말 패널)로 분리한다.
 */
import { LABEL_WIDTH } from './tokens.js';

export const PANEL_IDS = Object.freeze(['property', 'settings']);

function field(id, label, control, tooltip, help, options = {}) {
  const tier = options.tier ?? 'core';
  return Object.freeze({
    id,
    label,
    control,
    unit: options.unit ?? null,
    tier,
    tooltip,
    help,
    labelWidth: options.labelWidth ?? LABEL_WIDTH.default,
  });
}

function section(id, title, tier, fields) {
  return Object.freeze({
    id,
    title,
    tier,
    defaultCollapsed: tier === 'advanced',
    fields: Object.freeze(fields),
  });
}

const PROPERTY_SECTIONS = Object.freeze([
  section('basic', '기본', 'core', [
    field('position-x', 'X', 'number', '가로 위치(px)', '클립 왼쪽 위를 기준으로 가로 위치를 픽셀 단위로 지정합니다.', {
      unit: 'px',
      labelWidth: LABEL_WIDTH.compact,
    }),
    field('position-y', 'Y', 'number', '세로 위치(px)', '클립 왼쪽 위를 기준으로 세로 위치를 픽셀 단위로 지정합니다.', {
      unit: 'px',
      labelWidth: LABEL_WIDTH.compact,
    }),
    field('width', '너비', 'number', '가로 크기(px)', '클립의 가로 크기를 픽셀 단위로 지정합니다. 비율 잠금이 켜져 있으면 높이도 함께 바뀝니다.', {
      unit: 'px',
    }),
    field('height', '높이', 'number', '세로 크기(px)', '클립의 세로 크기를 픽셀 단위로 지정합니다. 비율 잠금이 켜져 있으면 너비도 함께 바뀝니다.', {
      unit: 'px',
    }),
    field('rotation', '회전', 'number', '회전 각도(°)', '클립 중심을 기준으로 시계 방향 회전 각도를 지정합니다. 음수는 반시계 방향입니다.', {
      unit: '°',
    }),
    field('opacity', '불투명도', 'number', '불투명도(%)', '100%는 완전 불투명, 0%는 완전 투명입니다.', {
      unit: '%',
    }),
  ]),
  section('advanced', '고급 변형', 'advanced', [
    field('anchor', '앵커', 'select', '변형 기준점', '회전과 크기 변경이 적용되는 기준점을 선택합니다. 기본값은 중심입니다.', {
      tier: 'advanced',
    }),
    field('scale', '스케일', 'number', '비율 확대·축소', '가로와 세로를 같은 비율로 확대하거나 축소합니다.', {
      tier: 'advanced',
      unit: '%',
    }),
    field('skew', '기울기', 'number', '기울기 각도(°)', '클립을 가로 또는 세로 방향으로 기울입니다.', {
      tier: 'advanced',
      unit: '°',
    }),
    field('flip', '반전', 'toggle', '가로·세로 반전', '클립을 가로 또는 세로 방향으로 뒤집습니다.', {
      tier: 'advanced',
    }),
    field('blend-mode', '혼합', 'select', '혼합 모드', '아래 레이어와 합성하는 방식을 선택합니다. 기본값은 표준입니다.', {
      tier: 'advanced',
      labelWidth: LABEL_WIDTH.wide,
    }),
    field('keyframe-easing', '보간', 'select', '키프레임 보간', '키프레임 사이 값 변화에 사용할 가속 곡선을 선택합니다.', {
      tier: 'advanced',
    }),
  ]),
]);

const SETTINGS_SECTIONS = Object.freeze([
  section('general', '일반', 'core', [
    field('language', '언어', 'select', '인터페이스 언어', '앱 메뉴와 패널에 표시할 언어를 선택합니다. 변경 즉시 적용됩니다.'),
    field('theme', '테마', 'select', '화면 색상 테마', '편집 화면의 밝기 테마를 선택합니다. 시스템 설정을 따를 수도 있습니다.'),
    field('autosave', '자동 저장', 'toggle', '작업 자동 저장', '일정 간격으로 프로젝트를 자동 저장합니다. 복구 프롬프트는 다음 실행 시 표시됩니다.'),
    field('preview-quality', '미리보기', 'select', '미리보기 품질', '재생 중 미리보기 해상도를 조절합니다. 낮추면 편집이 빨라집니다.'),
  ]),
  section('advanced', '고급 설정', 'advanced', [
    field('hardware-accel', '가속', 'toggle', '하드웨어 가속', '가능하면 GPU 인코딩과 디코딩을 사용합니다. 화면이 깨지면 끄세요.', {
      tier: 'advanced',
    }),
    field('proxy-resolution', '프록시', 'select', '프록시 해상도', '편집용 프록시 미디어를 만들 때 사용할 해상도를 선택합니다.', {
      tier: 'advanced',
    }),
    field('cache-location', '캐시', 'text', '캐시 저장 위치', '미리보기와 파형 캐시를 저장할 폴더를 지정합니다.', {
      tier: 'advanced',
      labelWidth: LABEL_WIDTH.wide,
    }),
    field('timeline-unit', '눈금 단위', 'select', '타임라인 눈금', '타임라인 눈금에 표시할 시간 단위를 선택합니다.', {
      tier: 'advanced',
    }),
  ]),
]);

export const PANEL_DEFINITIONS = Object.freeze({
  property: Object.freeze({
    id: 'property',
    title: '속성',
    sections: PROPERTY_SECTIONS,
  }),
  settings: Object.freeze({
    id: 'settings',
    title: '설정',
    sections: SETTINGS_SECTIONS,
  }),
});

export function hasPanelId(panelId) {
  return typeof panelId === 'string' && Object.prototype.hasOwnProperty.call(PANEL_DEFINITIONS, panelId);
}

export function getPanelDefinition(panelId) {
  if (!hasPanelId(panelId)) {
    throw new Error(`Unknown panel id: ${panelId}`);
  }
  return PANEL_DEFINITIONS[panelId];
}

export function getSectionDefinition(panelId, sectionId) {
  const panel = getPanelDefinition(panelId);
  const found = panel.sections.find((sectionDef) => sectionDef.id === sectionId);
  if (!found) {
    throw new Error(`Unknown section id: ${sectionId} (panel: ${panelId})`);
  }
  return found;
}

export function getFieldDefinition(panelId, fieldId) {
  const panel = getPanelDefinition(panelId);
  for (const sectionDef of panel.sections) {
    const found = sectionDef.fields.find((fieldDef) => fieldDef.id === fieldId);
    if (found) return found;
  }
  throw new Error(`Unknown field id: ${fieldId} (panel: ${panelId})`);
}

export function listFieldDefinitions(panelId) {
  const panel = getPanelDefinition(panelId);
  return panel.sections.flatMap((sectionDef) =>
    sectionDef.fields.map((fieldDef) => ({ ...fieldDef, sectionId: sectionDef.id })),
  );
}
