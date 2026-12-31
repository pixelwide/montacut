//! Offscreen acceptance using the same Surface handlers as the editing window.
use crate::preview::engine_media::export_job::ExportProgress;
use crate::{MainWindow, Surface, install_surface, preview, render};
use serde_json::{Value, json};
use slint::{
    ComponentHandle, SharedString,
    platform::{Key, WindowEvent},
};
use std::{cell::RefCell, collections::BTreeMap, path::Path, rc::Rc};
type Result<T> = std::result::Result<T, String>;
type State = Rc<RefCell<Surface>>;
type Clips = BTreeMap<String, (u64, u64, u64, u64)>;
fn require(ok: bool, message: &str) -> Result<()> {
    if ok { Ok(()) } else { Err(message.into()) }
}
fn rows(st: &State) -> Result<Vec<Value>> {
    st.borrow().session.as_ref().ok_or("session")?.rows()
}
fn clips(st: &State) -> Result<Clips> {
    rows(st)?
        .iter()
        .filter(|r| r["kind"] == "clips")
        .map(|r| {
            let n = |key: &str| r[key].as_u64().ok_or_else(|| format!("clip {key}"));
            Ok((
                r["id"].as_str().ok_or("clip id")?.into(),
                (
                    n("startFrame")?,
                    n("durationFrames")?,
                    n("sourceStart")?,
                    n("sourceEnd")?,
                ),
            ))
        })
        .collect()
}
fn videos(st: &State) -> Result<Vec<Value>> {
    Ok(preview::engine_media::video_rows(&rows(st)?)
        .into_iter()
        .cloned()
        .collect())
}
fn hash(st: &State) -> Result<String> {
    st.borrow().session.as_ref().ok_or("session")?.hash()
}
fn dirty(st: &State) -> Result<bool> {
    rows(st)?
        .iter()
        .find(|r| r["kind"] == "project")
        .and_then(|r| r["dirty"].as_bool())
        .ok_or("dirty".into())
}
pub(crate) fn okay(w: &MainWindow) -> Result<()> {
    wait_for_surface(w, ExportProgress::default)
}

pub(crate) fn wait_for_surface(w: &MainWindow, progress: impl Fn() -> ExportProgress) -> Result<()> {
    use std::time::{Duration, Instant};
    let begin = Instant::now();
    let generation = w.get_requested_generation();
    let mut last = ExportProgress::default();
    let mut since = Duration::ZERO;
    let pending = || {
        w.get_failure().is_empty()
            && (w.get_displayed_generation() < generation || w.get_export_busy())
    };
    while pending() {
        w.invoke_poll_workers();
        slint::platform::update_timers_and_animations();
        if !pending() {
            break;
        }
        let elapsed = begin.elapsed();
        if surface_stalled(elapsed, progress(), &mut last, &mut since) {
            return Err(format!("async surface stalled: progress={last:?}, busy={}, generation={}/{generation}",
                w.get_export_busy(), w.get_displayed_generation()));
        }
        std::thread::sleep(Duration::from_millis(2));
    }
    require(
        w.get_failure().is_empty(),
        &format!("callback failed: {}", w.get_failure()),
    )
}
fn action(w: &MainWindow, i: i32) -> Result<()> {
    w.invoke_action(i);
    okay(w)
}
fn select(w: &MainWindow, id: &str) -> Result<()> {
    w.invoke_select_clip(id.into());
    okay(w)
}
fn seek(w: &MainWindow, frame: u64) -> Result<()> {
    w.invoke_seek_fraction(frame as f32 / (w.get_tick_seconds() * 300.));
    okay(w)
}
fn dispatch(w: &MainWindow, text: SharedString) {
    w.window()
        .dispatch_event(WindowEvent::KeyPressed { text: text.clone() });
    w.window().dispatch_event(WindowEvent::KeyReleased { text });
}
fn key(w: &MainWindow, text: SharedString, control: bool, shift: bool) {
    if control {
        w.window().dispatch_event(WindowEvent::KeyPressed {
            text: Key::Control.into(),
        });
    }
    if shift {
        w.window().dispatch_event(WindowEvent::KeyPressed {
            text: Key::Shift.into(),
        });
    }
    dispatch(w, text);
    if shift {
        w.window().dispatch_event(WindowEvent::KeyReleased {
            text: Key::Shift.into(),
        });
    }
    if control {
        w.window().dispatch_event(WindowEvent::KeyReleased {
            text: Key::Control.into(),
        });
    }
}
fn hotkey(w: &MainWindow, text: &str, shift: bool) -> Result<()> {
    key(w, text.into(), true, shift);
    okay(w)
}
fn unchanged_sources(before: &Clips, after: &Clips, excluded: &[&str]) -> Result<()> {
    for (id, (_, duration, lo, hi)) in before {
        if excluded.contains(&id.as_str()) {
            continue;
        }
        let (_, d, l, h) = after.get(id).ok_or("unselected clip disappeared")?;
        require(
            (duration, lo, hi) == (d, l, h),
            "unselected clip source changed",
        )?;
    }
    Ok(())
}
fn drag(w: &MainWindow, st: &State, id: &str, delta: i64) -> Result<()> {
    let before = clips(st)?;
    let mut expected = before.clone();
    expected.get_mut(id).ok_or("drag clip")?.0 = before[id]
        .0
        .checked_add_signed(delta)
        .ok_or("drag target")?;
    w.invoke_move_clip(
        id.into(),
        (delta as f64 / (w.get_tick_seconds() as f64 * 300.)) as f32,
    );
    okay(w)?;
    require(
        clips(st)? == expected,
        "drag missed requested frame or changed another clip tuple",
    )
}

fn audio_edits(w: &MainWindow, st: &State) -> Result<()> {
    let audio = rows(st)?
        .iter()
        .find(|r| {
            r["kind"] == "clips" && preview::engine_media::reference(r, "tracks") == Some("a")
        })
        .and_then(|r| r["id"].as_str())
        .ok_or("audio clip")?
        .to_owned();
    select(w, &audio)?;
    let initial = clips(st)?;
    require(
        initial[&audio].1 > 1,
        "audio needs at least two frames for trim",
    )?;
    drag(w, st, &audio, 7)?;
    hotkey(w, "z", false)?;
    require(clips(st)? == initial, "audio drag undo")?;

    // A real follower on A1 makes same-track ripple observable while video
    // clips later in time must keep their complete tuples.
    let follower = {
        let mut state = st.borrow_mut();
        let session = state.session.as_mut().ok_or("session")?;
        let id = session.unique_id("clips", "p0-audio-follower")?;
        session.command(
            "clip.duplicate",
            json!({"clipId":audio,"newClipId":id,
            "startFrame":initial[&audio].0 + initial[&audio].1 + 7}),
        )?;
        id
    };
    for (edge, delta) in [("start", 1), ("end", -1)] {
        let before = clips(st)?;
        w.invoke_trim_clip(
            audio.as_str().into(),
            edge.into(),
            delta as f32 / (w.get_tick_seconds() * 300.),
        );
        okay(w)?;
        let mut expected = before.clone();
        let target = expected.get_mut(&audio).ok_or("audio tuple")?;
        target.1 -= 1;
        if edge == "start" {
            target.2 += 1;
        } else {
            target.3 -= 1;
        }
        expected.get_mut(&follower).ok_or("follower tuple")?.0 -= 1;
        require(
            clips(st)? == expected,
            "audio trim crossed tracks or missed A1 ripple",
        )?;
        hotkey(w, "z", false)?;
        require(clips(st)? == before, "audio trim undo")?;
    }
    hotkey(w, "z", false)?;
    require(clips(st)? == initial, "audio follower undo")
}

fn checkpoint(st: &State, name: &str) -> Result<Value> {
    let rows = rows(st)?;
    Ok(
        json!({"phase":name,"revision":rows[2]["revision"],"clips":clips(st)?.len(),"dirty":dirty(st)?,
        "media":rows.iter().filter(|r| r["kind"] == "media").count()}),
    )
}

pub fn run(args: &[String]) -> Result<Value> {
    if args.len() != 7 {
        return Err("usage: --p0-check A.mp4 B.mp4 C.mp4 AUDIO PROJECT1.json PROJECT2.json".into());
    }
    let inputs = args[1..5]
        .iter()
        .map(|s| {
            Path::new(s)
                .canonicalize()
                .map_err(|_| "input unavailable".into())
        })
        .collect::<Result<Vec<_>>>()?;
    let destinations = args[5..7]
        .iter()
        .map(|s| {
            let p = Path::new(s);
            require(p.is_absolute(), "project destinations must be absolute")?;
            let parent = p
                .parent()
                .ok_or("project parent")?
                .canonicalize()
                .map_err(|_| "project parent unavailable")?;
            Ok(parent.join(p.file_name().ok_or("project filename")?))
        })
        .collect::<Result<Vec<_>>>()?;
    require(
        destinations[0] != destinations[1],
        "two distinct project paths required",
    )?;
    for destination in &destinations {
        require(
            !inputs.contains(destination),
            "project destination must differ from inputs",
        )?;
        if let Ok(meta) = destination.metadata() {
            use std::os::unix::fs::MetadataExt;
            for source in inputs
                .iter()
                .chain(destinations.iter().filter(|p| *p != destination))
            {
                if let Ok(other) = source.metadata() {
                    require(
                        (meta.dev(), meta.ino()) != (other.dev(), other.ino()),
                        "project/input aliases are not allowed",
                    )?;
                }
            }
        }
    }
    let mut canvas = render::Canvas::new()?;
    let w = canvas.window().clone_strong();
    let st = install_surface(&w);
    // Explicit transport selection; this check requires no POSIX shared memory or display.
    st.borrow_mut().f0 = true;
    canvas.draw()?;
    w.set_source(inputs[0].to_string_lossy().as_ref().into());
    w.set_project(destinations[0].to_string_lossy().as_ref().into());
    action(&w, 0)?;
    let imported = clips(&st)?;
    require(
        imported.len() == 1 && imported.values().next().unwrap().1 >= 90,
        "A needs at least 90 frames",
    )?;
    let identity = (
        rows(&st)?[1]["sessionId"].clone(),
        rows(&st)?[1]["sessionGeneration"].clone(),
    );
    seek(&w, 37)?;
    require(st.borrow().frame == 37, "frame-accurate seek")?;
    key(&w, "s".into(), false, false);
    okay(&w)?;
    let split = clips(&st)?;
    require(
        split.len() == 2 && split.values().any(|c| c.0 == 37 && c.2 == 37),
        "exact split frame",
    )?;
    require(
        st.borrow()
            .selected_clip_id
            .as_ref()
            .is_some_and(|id| split.get(id).is_some_and(|c| c.0 == 37)),
        "right split selection",
    )?;
    w.set_source(inputs[1].to_string_lossy().as_ref().into());
    action(&w, 0)?;
    let appended = clips(&st)?;
    w.set_sound(inputs[3].to_string_lossy().as_ref().into());
    action(&w, 3)?;
    require(w.get_sound().is_empty(), "sound input not cleared after use")?;
    let audio = clips(&st)?;
    require(audio.len() == 4, "audio added")?;
    require(
        (
            rows(&st)?[1]["sessionId"].clone(),
            rows(&st)?[1]["sessionGeneration"].clone(),
        ) == identity,
        "append/place replaced engine session",
    )?;
    hotkey(&w, "z", false)?;
    require(clips(&st)? == appended, "undo audio batch")?;
    hotkey(&w, "z", false)?;
    require(clips(&st)? == split, "undo appended media batch")?;
    require(
        rows(&st)?.iter().filter(|r| r["kind"] == "media").count() == 1,
        "undo must remove registered media",
    )?;
    hotkey(&w, "z", false)?;
    require(
        clips(&st)? == imported,
        "undo split across media registration",
    )?;
    require(
        st.borrow().selected_clip_id.is_none(),
        "removed right split selection must clear",
    )?;
    for _ in 0..3 {
        hotkey(&w, "z", true)?;
    }
    require(
        clips(&st)? == audio && st.borrow().selected_clip_id.is_none(),
        "redo all without automatic selection",
    )?;
    hotkey(&w, "s", false)?;
    require(!dirty(&st)?, "save must clear engine dirty")?;
    let saved_hash = hash(&st)?;
    let file1 = std::fs::read(&destinations[0]).map_err(|_| "saved project 1")?;
    let mut phases = vec![checkpoint(&st, "saved")?];
    let middle = videos(&st)?[1]["id"]
        .as_str()
        .ok_or("middle id")?
        .to_owned();
    select(&w, &middle)?;
    key(&w, "[".into(), false, false);
    okay(&w)?;
    require(dirty(&st)?, "edit must become dirty")?;
    hotkey(&w, "z", false)?;
    require(
        !dirty(&st)? && clips(&st)? == audio,
        "undo must return to engine save point",
    )?;
    w.set_project(destinations[1].to_string_lossy().as_ref().into());
    hotkey(&w, "s", false)?;
    require(
        !dirty(&st)? && std::fs::read(&destinations[0]).map_err(|_| "original")? == file1,
        "save-as changed original",
    )?;
    let file2 = std::fs::read(&destinations[1]).map_err(|_| "saved project 2")?;
    for (path, bytes) in destinations.iter().zip([&file1, &file2]) {
        w.set_project(path.to_string_lossy().as_ref().into());
        action(&w, 6)?;
        require(
            !dirty(&st)? && hash(&st)? == saved_hash && clips(&st)? == audio,
            "reopen hash/clip mismatch",
        )?;
        require(
            std::fs::read(path).map_err(|_| "reopened bytes")? == *bytes,
            "reopen changed file",
        )?;
    }
    // Same-path save after restore must target the actual engine-opened project, not its scratch input.
    select(&w, &middle)?;
    key(&w, "[".into(), false, false);
    okay(&w)?;
    let saved_edit = clips(&st)?;
    hotkey(&w, "s", false)?;
    require(
        !dirty(&st)? && std::fs::read(&destinations[1]).map_err(|_| "same-path save")? != file2,
        "restored save wrote scratch file",
    )?;
    action(&w, 6)?;
    require(
        clips(&st)? == saved_edit && !dirty(&st)?,
        "same-path saved edit was not restored",
    )?;
    w.set_source(inputs[2].to_string_lossy().as_ref().into());
    action(&w, 0)?;
    phases.push(checkpoint(&st, "reopened-and-appended-C")?);
    audio_edits(&w, &st)?;
    let v = videos(&st)?;
    let middle = v[1]["id"].as_str().ok_or("middle")?.to_owned();
    select(&w, &middle)?;
    let before = clips(&st)?;
    w.invoke_trim_clip(
        middle.as_str().into(),
        "end".into(),
        -2. / (w.get_tick_seconds() * 300.),
    );
    okay(&w)?;
    let after = clips(&st)?;
    unchanged_sources(&before, &after, &[&middle])?;
    let target = before[&middle];
    for (id, b) in &before {
        let expected = if id == &middle {
            (b.0, b.1 - 2, b.2, b.3 - 2)
        } else if videos(&st)?.iter().any(|c| c["id"] == *id) && b.0 >= target.0 + target.1 {
            (b.0 - 2, b.1, b.2, b.3)
        } else {
            *b
        };
        require(
            after.get(id) == Some(&expected),
            "ripple trim changed wrong clip tuple",
        )?;
    }
    // A first clip can be split while a different middle clip remains selected.
    let first = videos(&st)?[0]["id"].as_str().ok_or("first")?.to_owned();
    let before = clips(&st)?;
    let cut = before[&first].0 + before[&first].1 / 2;
    seek(&w, cut)?;
    key(&w, "s".into(), false, false);
    okay(&w)?;
    let after = clips(&st)?;
    for (id, tuple) in &before {
        if id != &first {
            require(
                after.get(id) == Some(tuple),
                "first split changed unselected clip",
            )?;
        }
    }
    require(
        after[&first].1 == cut - before[&first].0,
        "first split used wrong frame",
    )?;
    let v = videos(&st)?;
    let last = v.last().ok_or("last")?["id"]
        .as_str()
        .ok_or("last id")?
        .to_owned();
    select(&w, &last)?;
    let before = clips(&st)?;
    // A same-order move must still change the exact start, preserving every
    // other tuple; a second move deliberately overlaps the first clip.
    drag(&w, &st, &last, 7)?;
    hotkey(&w, "z", false)?;
    require(clips(&st)? == before, "video drag undo")?;
    let target_frame = before[&first].0 + before[&first].1 / 2;
    drag(&w, &st, &last, target_frame as i64 - before[&last].0 as i64)?;
    hotkey(&w, "z", false)?;
    require(clips(&st)? == before, "overlapping drag undo")?;
    let before_rows = rows(&st)?;
    drag(&w, &st, &last, 0)?;
    require(
        rows(&st)? == before_rows,
        "zero drag changed revision/history",
    )?;
    w.invoke_move_clip(
        last.as_str().into(),
        (-(before[&last].0 as f64) - 1.) as f32 / (w.get_tick_seconds() * 300.),
    );
    require(
        !w.get_failure().is_empty() && rows(&st)? == before_rows,
        "negative drag did not reject atomically",
    )?;
    let v = videos(&st)?;
    let removed = v[v.len() / 2]["id"].as_str().ok_or("delete id")?.to_owned();
    select(&w, &removed)?;
    let before = clips(&st)?;
    key(&w, Key::Delete.into(), false, false);
    okay(&w)?;
    let deleted = clips(&st)?;
    let removed_tuple = before[&removed];
    require(
        !deleted.contains_key(&removed) && st.borrow().selected_clip_id.is_none(),
        "delete/selection",
    )?;
    unchanged_sources(&before, &deleted, &[&removed])?;
    for (id, tuple) in &deleted {
        let b = before[id];
        let is_video = videos(&st)?.iter().any(|c| c["id"] == *id);
        let expected = if is_video && b.0 >= removed_tuple.0 + removed_tuple.1 {
            (b.0 - removed_tuple.1, b.1, b.2, b.3)
        } else {
            b
        };
        require(*tuple == expected, "delete ripple changed wrong clip tuple")?;
    }
    hotkey(&w, "z", false)?;
    require(
        clips(&st)? == before && st.borrow().selected_clip_id.is_none(),
        "delete undo/selection",
    )?;
    hotkey(&w, "y", false)?;
    require(clips(&st)? == deleted, "delete redo")?;
    // Boundary and invalid trims must leave every semantic row unchanged.
    seek(&w, 0)?;
    let before_rows = rows(&st)?;
    let before_hash = hash(&st)?;
    key(&w, "s".into(), false, false);
    require(
        !w.get_failure().is_empty() && rows(&st)? == before_rows && hash(&st)? == before_hash,
        "boundary split did not reject atomically",
    )?;
    let first = videos(&st)?[0]["id"].as_str().ok_or("first")?.to_owned();
    select(&w, &first)?;
    let before_rows = rows(&st)?;
    w.invoke_trim_clip(first.as_str().into(), "start".into(), -1000.);
    require(
        !w.get_failure().is_empty() && rows(&st)? == before_rows,
        "invalid source trim changed state",
    )?;
    // Lift preserves exact positions and yields black video in the resulting gap.
    let v = videos(&st)?;
    let lifted = v[1]["id"].as_str().ok_or("lift")?.to_owned();
    select(&w, &lifted)?;
    let before = clips(&st)?;
    key(&w, Key::Delete.into(), false, true);
    okay(&w)?;
    let lifted_rows = clips(&st)?;
    for (id, tuple) in &before {
        if id != &lifted {
            require(
                lifted_rows.get(id) == Some(tuple),
                "lift moved another clip",
            )?;
        }
    }
    let gap_frame = before[&lifted].0;
    let after_gap = videos(&st)?
        .into_iter()
        .find(|c| {
            c["startFrame"]
                .as_u64()
                .is_some_and(|at| at >= before[&lifted].0 + before[&lifted].1)
        })
        .and_then(|c| c["id"].as_str().map(str::to_owned))
        .ok_or("clip after lifted gap")?;
    drag(&w, &st, &after_gap, 7)?;
    let gap = st
        .borrow_mut()
        .session
        .as_mut()
        .unwrap()
        .media_frame(gap_frame, true)?;
    require(
        gap.pixels
            .as_bytes()
            .chunks_exact(4)
            .all(|p| p == [0, 0, 0, 255]),
        "lift gap did not render black",
    )?;
    hotkey(&w, "z", false)?;
    require(clips(&st)? == lifted_rows, "gap drag undo")?;
    hotkey(&w, "z", false)?;
    require(clips(&st)? == before, "lift undo")?;
    phases.push(checkpoint(&st, "free-edit-complete")?);
    // Clicking the seek-seconds LineEdit (the only text input; there are no
    // path fields anymore) and typing S/Space/Delete must not edit.
    canvas.draw()?;
    let before = rows(&st)?;
    use slint::{LogicalPosition, platform::PointerEventButton};
    for pressed in [true, false] {
        let position = LogicalPosition::new(w.get_seconds_center(), w.get_seconds_center_y());
        w.window().dispatch_event(if pressed {
            WindowEvent::PointerPressed {
                position,
                button: PointerEventButton::Left,
            }
        } else {
            WindowEvent::PointerReleased {
                position,
                button: PointerEventButton::Left,
            }
        });
    }
    let input_before = w.get_seconds();
    dispatch(&w, "s".into());
    dispatch(&w, " ".into());
    dispatch(&w, Key::Backspace.into());
    require(
        rows(&st)? == before && w.get_seconds() != input_before,
        "LineEdit input triggered editor shortcut",
    )?;
    require(
        std::fs::read(&destinations[0]).map_err(|_| "original project")? == file1,
        "original changed during second project edits",
    )?;
    let report = json!({"ok":true,"mode":"p0","offscreen":true,"transport":"F0","screenCapture":false,
        "speakerOutput":false,"sameSessionHistory":true,"frameAccurateSplit":37,"engineDirtySaveUndo":true,
        "saveAsOriginalPreserved":true,"reopenHashesAndClips":true,"arbitraryClipEdits":true,
        "unselectedClipTuplesVerified":true,"boundaryRejectedUnchanged":true,"lineEditFocusProtected":true,
        "liftBlackGap":true,"phases":phases});
    if let Some(s) = st.borrow_mut().session.take() {
        s.close()?;
    }
    Ok(report)
}

#[cfg(test)]
#[path = "p0_input_tests.rs"]
mod tests;

#[test]
fn export_progress_renews_idle_deadline_but_stalls_expire() {
    use std::time::Duration;
    let mut last = ExportProgress::default();
    let mut since = Duration::ZERO;
    for (seconds, frames) in [(1, 1), (100, 2), (151, 3), (250, 4), (390, 0)] {
        assert!(!surface_stalled(Duration::from_secs(seconds), ExportProgress::Writing(frames), &mut last, &mut since));
    }
    assert!(surface_stalled(Duration::from_secs(401), ExportProgress::Writing(4), &mut last, &mut since));
    assert_eq!(last, ExportProgress::Writing(4));
}

#[test]
fn surface_without_any_progress_expires() {
    use std::time::Duration;
    let mut last = ExportProgress::default();
    let mut since = Duration::ZERO;
    assert!(surface_stalled(Duration::from_secs(151), ExportProgress::Preparing, &mut last, &mut since));
}

fn surface_stalled(
    elapsed: std::time::Duration,
    completed: ExportProgress,
    last: &mut ExportProgress,
    since: &mut std::time::Duration,
) -> bool {
    if completed > *last {
        *last = completed;
        *since = elapsed;
    }
    elapsed - *since > std::time::Duration::from_secs(150)
}

#[test]
fn long_mix_and_verification_require_real_progress() {
    use ExportProgress::*;
    use std::time::Duration;
    let mut last = Preparing;
    let mut since = Duration::ZERO;
    for (seconds, progress) in [(100, Mixing(0)), (200, Mixing(4096)), (300, Mixing(8192)),
        (400, Writing(1)), (500, Finalizing), (600, Verifying(0)),
        (700, Verifying(1)), (800, Verifying(2))] {
        assert!(!surface_stalled(Duration::from_secs(seconds), progress, &mut last, &mut since));
        assert!(surface_stalled(Duration::from_secs(seconds + 151), progress, &mut last.clone(), &mut since.clone()));
    }
}
