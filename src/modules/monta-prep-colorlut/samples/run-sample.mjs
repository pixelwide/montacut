import { readFileSync } from 'node:fs';
import { inspectClips } from '../scripts/color/lut-index.mjs';

const sampleUrl = new URL('./clips.json', import.meta.url);
const clips = JSON.parse(readFileSync(sampleUrl, 'utf8'));
const report = inspectClips(clips);

process.stdout.write(`${report.markdown}\n`);
