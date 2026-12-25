#!/usr/bin/env python3
import json, os, re, subprocess, sys, time, urllib.request, hashlib, pathlib
ROOT = pathlib.Path.home()/"cb-work/mv-real-walkthrough-20261226"
BIN = pathlib.Path.home()/"cb-work/gpt-fast-integrate-20261226/dist/mac/Montacut.app/Contents/MacOS/montacut_desktop"
EV = ROOT/"evidence"; EV.mkdir(parents=True, exist_ok=True)
results = {"main": "b3cae7af65c03083b41d8cf84d7334f206e9b981", "steps": {}, "checks": {}}
def sha(p): return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
def check(name, ok, detail=None):
    results["checks"][name] = bool(ok)
    if detail is not None: results["steps"][name] = detail
    print(("PASS " if ok else "FAIL ") + name, flush=True)
    return ok

# adapt project asset path to mac2 media copy
proj = json.loads((ROOT/"project.json").read_text())
for a in proj["assets"]:
    if a["asset_id"] == "ast_momi_scene01":
        a["rel_path"] = "scene01.mp4"
(ROOT/"project.json").write_text(json.dumps(proj, ensure_ascii=False, indent=2))
for d in ["store","cache","out","cwd"]:
    (ROOT/d).mkdir(exist_ok=True)

env = dict(os.environ)
env["PATH"] = "/opt/homebrew/bin:" + env.get("PATH","")
env["MONTACUT_FFMPEG_BIN"] = "/opt/homebrew/bin/ffmpeg"
env["MONTACUT_FFPROBE_BIN"] = "/opt/homebrew/bin/ffprobe"
env["MONTACUT_RUNTIME_CACHE"] = str(ROOT/"cache/runtime")
env["MONTACUT_U05_CACHE"] = str(ROOT/"cache/runtime/u05")

def start(tag):
    log = open(EV/f"server-{tag}.log","wb")
    args = [str(BIN),"--headless-server","--project",str(ROOT/"project.json"),
            "--store-dir",str(ROOT/"store"),"--media-root",str(ROOT/"media"),
            "--cache-dir",str(ROOT/"cache"),"--out-dir",str(ROOT/"out"),"--surface","embedded"]
    p = subprocess.Popen(args, cwd=str(ROOT/"cwd"), env=env, stdout=log, stderr=subprocess.STDOUT)
    base = None
    for _ in range(200):
        time.sleep(0.25)
        txt = (EV/f"server-{tag}.log").read_text(errors="ignore")
        m = re.search(r"MONTACUT_HEADLESS_SERVER_READY (http://[^\s]+)", txt)
        if m: base = m.group(1).rstrip("/"); break
        if p.poll() is not None: break
    if not base:
        raise RuntimeError(f"server {tag} not ready rc={p.poll()} log="+(EV/f"server-{tag}.log").read_text(errors="ignore")[-2000:])
    return p, base

def req(base, method, path, body=None, raw=False):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(base+path, data=data, method=method,
        headers={"Content-Type":"application/json"} if data else {})
    try:
        with urllib.request.urlopen(r, timeout=300) as resp:
            b = resp.read(); status = resp.status
    except urllib.error.HTTPError as e:
        b = e.read(); status = e.code
    if raw: return status, b
    try: return status, json.loads(b)
    except Exception: return status, b.decode(errors="ignore")

def boot(base):
    s, j = req(base,"GET","/api/bootstrap"); assert s==200, (s,j); return j
def clips(j): return [(c["clip_id"],c["track_id"],c["tl_range"]["start"]["num"],c["tl_range"]["end"]["num"]) for c in j["project"]["timeline"]["clips"]]

p, base = start("main")
results["base"] = base
try:
    j = boot(base)
    check("bootstrap", len(j["project"]["assets"])==1 and len(clips(j))==1,
          {"assets":len(j["project"]["assets"]),"clips":clips(j),"rev":j["project"]["current_rev"]})
    s, r = req(base,"POST","/api/media/import",{"paths":[str(ROOT/"media/scene02.mp4")]})
    j = boot(base)
    check("import_scene02", s==200 and len(j["project"]["assets"])==2,
          {"status":s,"asset_ids":[a["asset_id"] for a in j["project"]["assets"]]})
    s, r = req(base,"POST","/api/media/import",{"paths":[str(ROOT/"media/master.wav")]})
    j = boot(base)
    master_asset = [a for a in j["project"]["assets"] if a["media_kind"]=="audio"]
    check("import_master", s==200 and len(j["project"]["assets"])==3 and master_asset,
          {"status":s,"asset_ids":[a["asset_id"] for a in j["project"]["assets"]]})
    # preview frame
    s, b = req(base,"GET","/api/preview/frame.png?timeline_frame=30&show_safe_area=false&show_timecode=false&show_subtitles=false",raw=True)
    (EV/"preview-frame30.png").write_bytes(b)
    check("preview_frame30", s==200 and b[:8]==bytes.fromhex("89504e470d0a1a0a") and len(b)>10000,
          {"status":s,"bytes":len(b),"sha256":hashlib.sha256(b).hexdigest()})
    # playback (before master insert, embedded/guide audio path)
    s, r = req(base,"POST","/api/detached/playback",{"action":"play","start_frame":0})
    time.sleep(1.2)
    s2, st = req(base,"GET","/api/detached/playback_status")
    req(base,"POST","/api/detached/playback",{"action":"stop"})
    check("playback", s==200 and st.get("running") is True, {"play_status":s,"status":st})
    # seek + range split edit
    s, r = req(base,"POST","/api/session/intent",{"seek_frame":30})
    check("seek30", s==200, {"status":s})
    s, r = req(base,"POST","/api/range/edit",{"start_frame":30,"end_frame":31,"operations":[{"op":"split"}]})
    j = boot(base); cl = clips(j)
    check("range_split", s==200 and len(cl)==3, {"status":s,"clips":cl,"resp_head":str(r)[:500]})
    # insert master clip 0-900 on trk_a_master
    aid = master_asset[0]["asset_id"]
    cmd = {"InsertClip":{"track_id":"trk_a_master",
        "at_time":{"num":0,"timebase":30,"rate_den":1},"asset_id":aid,
        "src_range":{"start":{"num":0,"timebase":30,"rate_den":1},"end":{"num":900,"timebase":30,"rate_den":1}},
        "new_clip_id":"clp_master","role_hint":"master_audio","ripple_override":None}}
    s, r = req(base,"POST","/api/session/edit",cmd)
    j = boot(base); cl = clips(j)
    check("insert_master", s==200 and any(c[0]=="clp_master" for c in cl),
          {"status":s,"clips":cl,"resp_head":str(r)[:500]})
    # playback with master
    s, r = req(base,"POST","/api/detached/playback",{"action":"play","start_frame":0})
    time.sleep(1.5)
    s2, st = req(base,"GET","/api/detached/playback_status")
    req(base,"POST","/api/detached/playback",{"action":"stop"})
    aud = st.get("audio") or {}
    check("playback_master", s==200 and st.get("running") is True and (aud.get("pcm_rms") or 0)>0,
          {"status":st})
    # sound align analyze on first split clip
    s, r = req(base,"POST","/api/sound_align/analyze",{"clip_ids":["clp_momi_scene01"],"main_track_index":0})
    plan = r.get("plan") if isinstance(r,dict) else None
    assigns = (plan or {}).get("assignments") or (r.get("assignments") if isinstance(r,dict) else None) or []
    # plan may be nested differently; search
    if not assigns and isinstance(r,dict):
        for v in r.values():
            if isinstance(v,dict) and v.get("assignments"): assigns=v["assignments"]; plan=v; break
    detail = {"status":s,"assignments":assigns,"unplaced":(plan or {}).get("unplaced") if plan else None,
              "keys":list(r.keys()) if isinstance(r,dict) else str(r)[:300]}
    check("sound_align", s==200 and len(assigns)>=1 and assigns[0].get("score",0)>0.9, detail)
    # render: out_dir must live inside cache/render workspace; try out/renders first, fallback parse error
    outdir = ROOT/"cache/runtime/desktop/u07_out/renders/render-real1"
    s, r = req(base,"POST","/api/render/local",{"out_dir":str(outdir),"preset":"veryfast",
        "compare_mode":"sw-bitexact","dual_verify":False,"verify_replay":False,"compare_preview":False})
    if not (isinstance(r,dict) and r.get("ok")):
        m = re.search(r"must live inside cache/render workspace \(([^)]+)\)", str(r))
        if m:
            outdir = pathlib.Path(m.group(1))/"render-real1"
            s, r = req(base,"POST","/api/render/local",{"out_dir":str(outdir),"preset":"veryfast",
                "compare_mode":"sw-bitexact","dual_verify":False,"verify_replay":False,"compare_preview":False})
    mp4 = r.get("run_a_mp4") if isinstance(r,dict) else None
    check("render_mp4", s==200 and isinstance(r,dict) and r.get("ok") and mp4 and pathlib.Path(mp4).exists(),
          {"status":s,"ok":r.get("ok") if isinstance(r,dict) else None,"mp4":mp4,
           "elapsed_ms":r.get("elapsed_ms") if isinstance(r,dict) else None,
           "error":r.get("error") if isinstance(r,dict) else str(r)[:500]})
    if mp4 and pathlib.Path(mp4).exists():
        results["mp4"] = mp4; results["mp4_sha256"] = sha(mp4); results["mp4_bytes"] = pathlib.Path(mp4).stat().st_size
        probe = subprocess.run(["/opt/homebrew/bin/ffprobe","-v","error","-show_entries",
            "format=duration,size","-show_entries","stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate",
            "-of","json",mp4],capture_output=True,text=True)
        results["ffprobe"] = json.loads(probe.stdout) if probe.returncode==0 else probe.stderr
        dec = subprocess.run(["/opt/homebrew/bin/ffmpeg","-v","error","-i",mp4,"-f","null","-"],
                             capture_output=True,text=True)
        check("external_decode", dec.returncode==0, {"rc":dec.returncode,"stderr":dec.stderr[:500],"ffprobe":results["ffprobe"]})
        # extract frame as external-play evidence
        fr = EV/"output-frame-2s.png"
        subprocess.run(["/opt/homebrew/bin/ffmpeg","-y","-v","error","-ss","2","-i",mp4,"-frames:v","1",str(fr)],check=False)
        check("output_frame", fr.exists() and fr.stat().st_size>10000, {"bytes":fr.stat().st_size if fr.exists() else 0})
    # save
    s, r = req(base,"POST","/api/project/save",{})
    j = boot(base)
    saved = {"rev":j["project"]["current_rev"],"assets":len(j["project"]["assets"]),"clips":clips(j)}
    check("save", s==200 and r.get("ok"), {"status":s,"resp":r,"saved_state":saved})
    results["saved_state"] = saved
finally:
    try: req(base,"POST","/api/quit",{})
    except Exception: pass
    time.sleep(1)
    if p.poll() is None: p.terminate()
    try: p.wait(timeout=10)
    except Exception: p.kill()

# restart / resume
p2, base2 = start("resume")
try:
    j = boot(base2)
    resumed = {"rev":j["project"]["current_rev"],"assets":len(j["project"]["assets"]),"clips":clips(j)}
    check("resume", resumed==results.get("saved_state"), {"resumed":resumed,"saved":results.get("saved_state")})
    s, b = req(base2,"GET","/api/preview/frame.png?timeline_frame=30&show_safe_area=false&show_timecode=false&show_subtitles=false",raw=True)
    (EV/"preview-resumed-frame30.png").write_bytes(b)
    check("resume_preview", s==200 and len(b)>10000, {"status":s,"bytes":len(b)})
finally:
    try: req(base2,"POST","/api/quit",{})
    except Exception: pass
    time.sleep(1)
    if p2.poll() is None: p2.terminate()
    try: p2.wait(timeout=10)
    except Exception: p2.kill()

results["media_sha256"] = {n: sha(ROOT/"media"/n) for n in ["scene01.mp4","scene02.mp4","master.wav"]}
results["binary_sha256"] = sha(BIN)
results["all_pass"] = all(results["checks"].values()) and len(results["checks"])>=10
(EV/"verification.json").write_text(json.dumps(results,ensure_ascii=False,indent=2))
print(json.dumps({"all_pass":results["all_pass"],"checks":results["checks"]},ensure_ascii=False))
sys.exit(0 if results["all_pass"] else 1)
