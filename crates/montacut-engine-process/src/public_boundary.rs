//! Frozen compatibility surface for the isolated fixture engine.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    Default,
    Headless,
    Diagnostic,
    McpBridge,
    HttpCompatibility,
}
pub const MODES: [Mode; 5] = [
    Mode::Default,
    Mode::Headless,
    Mode::Diagnostic,
    Mode::McpBridge,
    Mode::HttpCompatibility,
];
pub const ROUTES: &[(&str, &str)] = &[
    ("POST", "/api/command/execute"),
    ("POST", "/api/command/status"),
    ("GET", "/api/bootstrap"),
    ("POST", "/api/preview/frame.png"),
    ("POST", "/api/recipe/plan"),
    ("POST", "/api/recipe/apply"),
];
pub const TOOLS: &[(&str, montacut_protocol::Scope)] = &[
    ("command.execute", montacut_protocol::Scope::ProjectEdit),
    ("command.status", montacut_protocol::Scope::ProjectRead),
];
pub const KINDS: &[&str] = &[
    "project.save",
    "track.mute",
    "track.solo",
    "track.export_enabled",
    "track.add",
    "marker.add",
    "marker.remove",
    "clip.insert",
    "clip.move",
    "clip.move_many",
    "clip.duplicate",
    "clip.split",
    "clip.trim_edge",
    "clip.delete",
    "clip.audio_mix",
    "subtitle.update",
    "effect.add",
    "effect.update",
    "effect.remove",
    "command.batch",
    "history.undo",
    "history.redo",
    "review.apply",
    "analysis.sound_alignment",
    "alignment.apply",
    "render.start",
    "job.cancel",
];
pub const DISABLED: &[(&str, &str)] = &[
    ("project.open", "fixture only via control"),
    ("project.inspect", "owner control only"),
    ("conversion.decline", "owner control only"),
    ("conversion.consent", "owner control only"),
    ("conversion.apply", "owner control only"),
    ("media.waveform", "no derived data"),
    ("media.thumbnail", "no derived data"),
    ("playback", "M09"),
    ("ui.settings", "app local"),
    ("montacut.auto_edit", "no planner"),
    ("montacut.lut", "no catalog"),
    ("montacut.titleplate", "no graphics service"),
    ("montacut.workflow", "no job service"),
];
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Surface {
    pub mode: Mode,
    pub listeners: Vec<&'static str>,
    pub routes: Vec<(&'static str, &'static str)>,
    pub tools: Vec<&'static str>,
    pub capabilities: Vec<&'static str>,
    pub kinds: Vec<&'static str>,
    pub disabled: Vec<(&'static str, &'static str)>,
}
pub fn surface(mode: Mode) -> Surface {
    let mut s = Surface {
        mode,
        listeners: vec!["control.sock", "frame.sock"],
        routes: vec![],
        tools: vec![],
        capabilities: crate::dispatcher::ENABLED.to_vec(),
        kinds: KINDS.to_vec(),
        disabled: DISABLED.to_vec(),
    };
    match mode {
        Mode::HttpCompatibility => {
            s.listeners.push("127.0.0.1:0");
            s.routes = ROUTES.to_vec()
        }
        Mode::McpBridge => s.tools = TOOLS.iter().map(|x| x.0).collect(),
        _ => (),
    }
    s
}
pub fn gate(s: &Surface) -> bool {
    let expected = surface(s.mode);
    if s.kinds
        .iter()
        .any(|k| montacut_protocol::category(k).is_err())
    {
        return false;
    }
    fn unique<T: PartialEq>(v: &[T]) -> bool {
        v.iter().enumerate().all(|(i, x)| !v[..i].contains(x))
    }
    *s == expected
        && unique(&s.listeners)
        && unique(&s.routes)
        && unique(&s.tools)
        && unique(&s.kinds)
        && unique(&s.capabilities)
        && unique(&s.disabled)
        && s.capabilities
            == [
                "session.bootstrap.v1",
                "project.save.v1",
                "session.events.v1",
                "command.execute.v1",
                "command.dedup.v1",
                "command.batch.v1",
                "history.undo_redo.v1",
                "preview.png.v1",
                "preview.shm_rgba8.v1",
                "schema.convert_copy.v1",
                "job.progress.v1",
                "job.cancel.v1",
                "analysis.sound_alignment.v1",
                "command.sound_alignment.v1",
            ]
        && s.disabled.iter().all(|(name, _)| {
            !s.tools.contains(name)
                && !s.kinds.contains(name)
                && !s.routes.iter().any(|r| r.1 == *name)
        })
}
#[test]
fn injected_surfaces() {
    for mode in MODES {
        let mut s = surface(mode);
        assert!(gate(&s));
        let mut extra = s.clone();
        extra.routes.push(("GET", "/unknown"));
        assert!(!gate(&extra));
        let mut off = s.clone();
        off.capabilities[0] = "project.save.v1";
        assert!(!gate(&off));
        s.listeners.push("127.0.0.1:0");
        assert!(!gate(&s));
        let mut s = surface(mode);
        s.tools.push("unknown");
        assert!(!gate(&s));
        s.tools[0] = "project.save";
        assert!(!gate(&s));
        let mut s = surface(mode);
        s.kinds.push(s.kinds[0]);
        assert!(!gate(&s));
    }
}
