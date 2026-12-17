// 태그/텍스트 정규화 유틸리티 (무의존성 Node ESM)

const COMPAT_INITIAL = {
  'ㄱ': 0x1100, 'ㄲ': 0x1101, 'ㄴ': 0x1102, 'ㄷ': 0x1103, 'ㄸ': 0x1104,
  'ㄹ': 0x1105, 'ㅁ': 0x1106, 'ㅂ': 0x1107, 'ㅃ': 0x1108, 'ㅅ': 0x1109,
  'ㅆ': 0x110a, 'ㅇ': 0x110b, 'ㅈ': 0x110c, 'ㅉ': 0x110d, 'ㅊ': 0x110e,
  'ㅋ': 0x110f, 'ㅌ': 0x1110, 'ㅍ': 0x1111, 'ㅎ': 0x1112,
};

const COMPAT_MEDIAL = {
  'ㅏ': 0x1161, 'ㅐ': 0x1162, 'ㅑ': 0x1163, 'ㅒ': 0x1164, 'ㅓ': 0x1165,
  'ㅔ': 0x1166, 'ㅕ': 0x1167, 'ㅖ': 0x1168, 'ㅗ': 0x1169, 'ㅘ': 0x116a,
  'ㅙ': 0x116b, 'ㅚ': 0x116c, 'ㅛ': 0x116d, 'ㅜ': 0x116e, 'ㅝ': 0x116f,
  'ㅞ': 0x1170, 'ㅟ': 0x1171, 'ㅠ': 0x1172, 'ㅡ': 0x1173, 'ㅢ': 0x1174,
  'ㅣ': 0x1175,
};

// 종성 전용 매핑 (초성/중성과 같은 코드가 아닌 경우 포함)
const COMPAT_FINAL = {
  'ㄱ': 0x11a8, 'ㄲ': 0x11a9, 'ㄴ': 0x11ab, 'ㄷ': 0x11ae, 'ㄹ': 0x11af,
  'ㅁ': 0x11b7, 'ㅂ': 0x11b8, 'ㅅ': 0x11ba, 'ㅆ': 0x11bb, 'ㅇ': 0x11bc,
  'ㅈ': 0x11bd, 'ㅊ': 0x11be, 'ㅋ': 0x11bf, 'ㅌ': 0x11c0, 'ㅍ': 0x11c1,
  'ㅎ': 0x11c2,
};

/**
 * 호환 자모(ㄱ, ㅏ 등)로 분리 입력된 한글을 조합 가능한 자모열로 변환한다.
 * 이후 String.prototype.normalize('NFC')가 음절로 합성한다.
 */
export function composeHangulJamo(input) {
  const text = String(input ?? '');
  let out = '';
  // state: 'none' | 'L' | 'LV' | 'LVT'
  let state = 'none';

  const flush = () => {
    state = 'none';
  };

  const chars = [...text];
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const next = chars[i + 1];
    const initial = COMPAT_INITIAL[ch];
    const medial = COMPAT_MEDIAL[ch];
    const final = COMPAT_FINAL[ch];

    if (medial !== undefined) {
      if (state === 'L') {
        out += String.fromCodePoint(medial);
        state = 'LV';
      } else {
        flush();
        out += String.fromCodePoint(medial);
      }
      continue;
    }

    if (initial !== undefined) {
      const nextIsMedial = next !== undefined && COMPAT_MEDIAL[next] !== undefined;
      if (state === 'LV' && final !== undefined && !nextIsMedial) {
        out += String.fromCodePoint(final);
        state = 'LVT';
      } else {
        flush();
        out += String.fromCodePoint(initial);
        state = 'L';
      }
      continue;
    }

    flush();
    out += ch;
  }

  return out.normalize('NFC');
}

/**
 * 일반 텍스트 정규화: NFC, 소문자, 연속 공백 축소, 앞뒤 공백 제거.
 */
export function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 태그 정규화: 자모 조합 + 텍스트 정규화 + 선행 '#' 제거.
 */
export function normalizeTag(value) {
  if (typeof value !== 'string') return '';
  let tag = composeHangulJamo(value.normalize('NFC'));
  tag = normalizeText(tag);
  tag = tag.replace(/^#+\s*/, '');
  tag = tag.replace(/\s+/g, ' ').trim();
  return tag;
}

/**
 * 태그 배열 정규화: 빈 값/비문자열 제거, 정규화 후 중복 제거(순서 유지).
 */
export function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of tags) {
    const tag = normalizeTag(raw);
    if (!tag) continue;
    if (seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out;
}

export function normalizeColorLabel(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}
