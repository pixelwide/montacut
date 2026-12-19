// export-snapshot-edit-lock/project-shape.mjs
// 몬타컷 프로젝트(JSON)와 일반 프로젝트 픽스처에서 비교 대상 컬렉션을 추출한다.
// 내부 공용 헬퍼(배럴 비공개).

export function isExportSnapshotPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function asExportSnapshotArray(value) {
  return Array.isArray(value) ? value : null;
}

export function getExportSnapshotProjectId(project) {
  if (!isExportSnapshotPlainObject(project)) return null;
  if (typeof project.project_id === 'string' && project.project_id.trim()) return project.project_id;
  if (typeof project.id === 'string' && project.id.trim()) return project.id;
  return null;
}

export function getExportSnapshotProjectRevision(project) {
  if (!isExportSnapshotPlainObject(project)) return null;
  const rev = project.current_rev ?? project.rev;
  return typeof rev === 'number' && Number.isFinite(rev) ? rev : null;
}

export function extractExportSnapshotProjectShape(project) {
  const timeline = isExportSnapshotPlainObject(project?.timeline) ? project.timeline : null;
  const clips = asExportSnapshotArray(timeline?.clips) ?? asExportSnapshotArray(project?.clips) ?? [];
  const tracks = asExportSnapshotArray(timeline?.tracks) ?? asExportSnapshotArray(project?.tracks) ?? [];
  const subtitles =
    asExportSnapshotArray(timeline?.subtitles) ?? asExportSnapshotArray(project?.subtitles) ?? [];
  const assets =
    asExportSnapshotArray(project?.assets) ?? asExportSnapshotArray(project?.media) ?? [];
  const locks =
    asExportSnapshotArray(project?.lock_table) ?? asExportSnapshotArray(project?.locks) ?? [];
  const sequence = isExportSnapshotPlainObject(timeline?.sequence)
    ? timeline.sequence
    : isExportSnapshotPlainObject(project?.sequence)
      ? project.sequence
      : null;
  const markers = isExportSnapshotPlainObject(timeline?.markers)
    ? timeline.markers
    : isExportSnapshotPlainObject(project?.markers) || Array.isArray(project?.markers)
      ? project.markers
      : null;
  return { timeline, clips, tracks, subtitles, assets, locks, sequence, markers };
}

export function countExportSnapshotMarkers(markers) {
  if (Array.isArray(markers)) return markers.length;
  if (!isExportSnapshotPlainObject(markers)) return 0;
  let total = 0;
  for (const value of Object.values(markers)) {
    if (Array.isArray(value)) total += value.length;
  }
  return total;
}

export function countExportSnapshotMarkerGroups(markers) {
  if (Array.isArray(markers)) return markers.length > 0 ? 1 : 0;
  if (!isExportSnapshotPlainObject(markers)) return 0;
  return Object.values(markers).filter((value) => Array.isArray(value)).length;
}

export function computeExportSnapshotDurationFrames(clips) {
  let maxEnd = 0;
  for (const clip of clips) {
    if (!isExportSnapshotPlainObject(clip)) continue;
    const end = clip.tl_range?.end;
    let value = 0;
    if (typeof end === 'number') value = end;
    else if (isExportSnapshotPlainObject(end) && typeof end.num === 'number') value = end.num;
    else if (typeof clip.endFrame === 'number') value = clip.endFrame;
    else if (typeof clip.end_frame === 'number') value = clip.end_frame;
    if (Number.isFinite(value) && value > maxEnd) maxEnd = value;
  }
  return maxEnd;
}
