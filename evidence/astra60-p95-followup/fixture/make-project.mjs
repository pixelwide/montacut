import fs from 'node:fs';
import crypto from 'node:crypto';
const tpl = JSON.parse(fs.readFileSync('/Users/gudossi/cb-work/monta-astra49-acceptance/evidence/fixtures/project-main-with-align.json','utf8'));
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const t = (n, tb=24) => ({ num: n, timebase: tb, rate_den: 1 });
const baseVideo = tpl.assets.find(a => a.asset_id === 'ast_v_00');
const assetById = Object.fromEntries(tpl.assets.map(a => [a.asset_id, a]));
const red = { ...baseVideo, asset_id:'ast_red', rel_path:'src/red_440.mp4', content_sha256:sha('media/src/red_440.mp4'), role:'drama', sub_role:null, source_part_id:'astra51', stream_timebase:24, source_start:t(0), duration:t(150), embedded_audio_present:true, status:'online', rights_note:'synthetic-astra51' };
const blue = { ...baseVideo, asset_id:'ast_blue', rel_path:'src/blue_880.mp4', content_sha256:sha('media/src/blue_880.mp4'), role:'drama', sub_role:null, source_part_id:'astra51', stream_timebase:24, source_start:t(0), duration:t(150), embedded_audio_present:true, status:'online', rights_note:'synthetic-astra51' };
const master = { ...assetById.ast_master, role:'master_audio', sub_role:null, content_sha256:sha('media/master.wav'), duration:{ num:480000, timebase:48000, rate_den:1 }, rights_note:'p37-align-probe-trim10s' };
const guide = { ...assetById.ast_guide, role:'vocal_guide', sub_role:null, rights_note:'p37-align-probe' };
const probe = { ...assetById.ast_align_probe, role:'bgm', sub_role:null, rights_note:'p37-align-probe' };
const baseClip = tpl.timeline.clips.find(c => c.clip_id === 'clp_video');
const clip = (id, track, asset, start, end, muted=false) => ({
  ...baseClip, clip_id:id, track_id:track, asset_id:asset, role_hint: asset==='ast_red'||asset==='ast_blue' ? 'drama' : 'other', sub_role_hint:null,
  src_range:{ start:t(0), end:t(end-start) }, tl_range:{ start:t(start), end:t(end) },
  audio_link:{ ...baseClip.audio_link, linked_audio_clip_id:null, gain_milli_db:0, muted },
  origin:{ ...baseClip.origin, created_at_rev:0 }
});
const track = (id, kind, order) => ({ track_id:id, kind, order, magnetic_mode:false, muted:false, export_enabled:true, solo:false });
const project = {
  ...tpl,
  project_id:'proj_astra51_integration',
  current_rev:0, audit_seq:0, active_branch_id:null,
  assets:[red, blue, master, guide, probe],
  segment_tags:[], lock_table:[], cumulative_protected_set:{ as_of_rev:0, protected_lock_id_set:[], entries:[] },
  timeline:{
    ...tpl.timeline,
    sequence:{
      ...tpl.timeline.sequence,
      sequence_id:'seq_proj_astra51_integration',
      name:'Astra51 Integration Regression',
      width:320, height:180, aspect_ratio:'16:9',
      fps:{ num:24, den:1 },
      audio_sample_rate:48000,
      target_duration:t(180),
      output_policy:{ allowed_audio_roles:['drama','master_audio','bgm','dialogue','sfx'], embedded_audio_allowed:true }
    },
    tracks:[
      track('trk_v1','video_primary',0),
      track('trk_v2','video_overlay',1),
      track('trk_a_master','audio_master',2),
      track('trk_a_vocal_guide','audio_vocal_guide',3),
      track('trk_a_align_probe','audio_bgm',4),
    ],
    clips:[
      clip('clp_red','trk_v1','ast_red',0,150,false),
      clip('clp_blue','trk_v2','ast_blue',0,150,false),
      clip('clp_master','trk_a_master','ast_master',0,150,false),
      clip('clp_guide','trk_a_vocal_guide','ast_guide',0,120,false),
      clip('clp_align_probe','trk_a_align_probe','ast_align_probe',60,132,false),
    ]
  }
};
fs.writeFileSync('project.json', JSON.stringify(project,null,2));
console.log('assets', project.assets.map(a=>a.asset_id));
console.log('tracks', project.timeline.tracks.map(t=>t.track_id));
console.log('clips', project.timeline.clips.map(c=>c.clip_id+':'+c.tl_range.start.num+'-'+c.tl_range.end.num));
