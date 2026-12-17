import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * samples/*.json 파일을 정렬 순서대로 읽어 반환한다.
 */
export function loadSamples() {
  const files = readdirSync(here)
    .filter((name) => name.endsWith('.json'))
    .sort();

  return files.map((file) => {
    const raw = JSON.parse(readFileSync(join(here, file), 'utf8'));
    return {
      file,
      id: raw.id,
      name: raw.name,
      description: raw.description,
      expectedStatus: raw.expectedStatus,
      expectedCodes: raw.expectedCodes ?? [],
      input: raw.input,
    };
  });
}
