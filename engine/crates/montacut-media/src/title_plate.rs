//! PT01 데이터 기반 웨딩 타이틀 레이어 — 몬타컷 독자 구현.
//!
//! 개념 수준 일반 원리(프레임 번호 입력으로 화면이 결정되는 데이터 템플릿,
//! 미리보기와 출력이 같은 계산 경로를 공유)만 참고했고, 명칭·스키마·평가기·
//! 래스터라이저는 몬타컷 레시피 체계에 맞춰 새로 설계했다.
//!
//! 단일 계산 경로:
//! `Frame Evaluator -> DrawList -> Rasterizer -> RGBA`
//!
//! - 프레임 번호와 fps(유리수)만으로 결정된다. 이전 프레임 상태·시스템 시간·난수 없음.
//! - 활성 구간은 반열린 구간 `[start_frame, start_frame + duration_frames)`.
//! - 폰트는 번들 `Noto Serif KR` 절대 경로 바인딩. 폴백 시 오류(무음 대체 금지).
//! - 미리보기(`desktop` 컴포지터)와 FFmpeg 출력(`montacut-media::render`)이
//!   동일한 `render_title_plate_frame()` RGBA를 사용한다.

use crate::font_resolve::{self, ResolvedFont};
use montacut_ir::time::Fps;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashSet;

pub const TITLE_PLATE_SCHEMA: &str = "montacut-titleplate/0.1.0";
pub const TITLE_PLATE_SIDECAR_SCHEMA: &str = "montacut-titleplate-sidecar/0.1.0";
pub const TITLE_PLATE_KIND: &str = "montacut.titleplate";
pub const TITLE_PLATE_TEMPLATE_ID: &str = "wedding.title.classic.v1";
pub const TITLE_PLATE_FONT_FAMILY: &str = "Noto Serif KR";
pub const TITLE_PLATE_RENDER_SCHEMA: &str = "montacut-titleplate-render/0.1.0";

pub const DEFAULT_CANVAS_WIDTH: u32 = 1920;
pub const DEFAULT_CANVAS_HEIGHT: u32 = 1080;
pub const DEFAULT_FONT_SIZE_PX: f64 = 72.0;
pub const DEFAULT_START_FRAME: i64 = 0;
pub const DEFAULT_DURATION_FRAMES: i64 = 150;
pub const DEFAULT_FADE_IN_FRAMES: i64 = 15;
pub const DEFAULT_FADE_OUT_FRAMES: i64 = 15;
pub const DEFAULT_MOVE_FROM_Y_PX: f64 = 24.0;
pub const DEFAULT_MOVE_OUT_Y_PX: f64 = 0.0;
pub const MAX_START_FRAME: i64 = 1_000_000_000;
pub const MAX_DURATION_FRAMES: i64 = 1024;
pub const DEFAULT_COLOR: &str = "#ffffff";

pub const SUPPORTED_LANGUAGES: [&str; 3] = ["ko", "en", "ja"];

/// 언어별 줄바꿈·폰트·세이프존·가독성 규칙(데이터로 분리).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateLanguageRules {
    pub language: String,
    pub label: String,
    pub separator: String,
    pub safe_zone_percent: i32,
    pub min_font_px_landscape: f64,
    pub min_font_px_portrait: f64,
    pub min_date_font_px_portrait: f64,
    pub min_contrast_ratio: f64,
    pub line_break_rule: String,
    pub font_family: String,
    pub writing_modes: Vec<String>,
    pub leading_forbidden: Vec<String>,
    pub trailing_forbidden: Vec<String>,
    pub labels: TitlePlateLanguageLabels,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateLanguageLabels {
    pub groom: String,
    pub bride: String,
    pub date: String,
    pub template_name: String,
}

pub fn language_rules(language: &str) -> Option<TitlePlateLanguageRules> {
    match language {
        "ko" => Some(TitlePlateLanguageRules {
            language: "ko".into(),
            label: "한국어".into(),
            separator: " · ".into(),
            safe_zone_percent: 15,
            min_font_px_landscape: 24.0,
            min_font_px_portrait: 36.0,
            min_date_font_px_portrait: 28.0,
            min_contrast_ratio: 4.5,
            line_break_rule: "eojeol_keep_particle".into(),
            font_family: TITLE_PLATE_FONT_FAMILY.into(),
            writing_modes: vec!["horizontal".into()],
            leading_forbidden: vec![
                "·".into(), ",".into(), ".".into(), "!".into(), "?".into(), ":".into(),
                ";".into(), ")".into(), "]".into(), "}".into(), "、".into(), "。".into(),
                "・".into(), "）".into(), "」".into(), "』".into(),
            ],
            trailing_forbidden: vec![
                "(".into(), "[".into(), "{".into(), "「".into(), "『".into(), "（".into(),
            ],
            labels: TitlePlateLanguageLabels {
                groom: "신랑".into(),
                bride: "신부".into(),
                date: "날짜".into(),
                template_name: "웨딩 타이틀 · 클래식".into(),
            },
        }),
        "en" => Some(TitlePlateLanguageRules {
            language: "en".into(),
            label: "English".into(),
            separator: " & ".into(),
            safe_zone_percent: 10,
            min_font_px_landscape: 20.0,
            min_font_px_portrait: 30.0,
            min_date_font_px_portrait: 22.0,
            min_contrast_ratio: 4.5,
            line_break_rule: "word".into(),
            font_family: TITLE_PLATE_FONT_FAMILY.into(),
            writing_modes: vec!["horizontal".into()],
            leading_forbidden: vec![
                ",".into(), ".".into(), "!".into(), "?".into(), ":".into(), ";".into(),
                ")".into(), "]".into(), "}".into(),
            ],
            trailing_forbidden: vec![
                "(".into(), "[".into(), "{".into(),
            ],
            labels: TitlePlateLanguageLabels {
                groom: "Groom".into(),
                bride: "Bride".into(),
                date: "Date".into(),
                template_name: "Wedding Title · Classic".into(),
            },
        }),
        "ja" => Some(TitlePlateLanguageRules {
            language: "ja".into(),
            label: "日本語".into(),
            separator: " · ".into(),
            safe_zone_percent: 12,
            min_font_px_landscape: 22.0,
            min_font_px_portrait: 34.0,
            min_date_font_px_portrait: 24.0,
            min_contrast_ratio: 4.5,
            line_break_rule: "kinsoku".into(),
            font_family: TITLE_PLATE_FONT_FAMILY.into(),
            writing_modes: vec!["horizontal".into(), "vertical".into()],
            leading_forbidden: vec![
                "、".into(), "。".into(), "，".into(), "．".into(), "・".into(), "：".into(),
                "；".into(), "？".into(), "！".into(), "）".into(), "」".into(), "』".into(),
                "】".into(), "ー".into(), "ぁ".into(), "ぃ".into(), "ぅ".into(), "ぇ".into(),
                "ぉ".into(), "っ".into(), "ゃ".into(), "ゅ".into(), "ょ".into(), "ん".into(),
            ],
            trailing_forbidden: vec![
                "（".into(), "「".into(), "『".into(), "【".into(),
            ],
            labels: TitlePlateLanguageLabels {
                groom: "新郎".into(),
                bride: "新婦".into(),
                date: "日付".into(),
                template_name: "ウェディングタイトル · クラシック".into(),
            },
        }),
        _ => None,
    }
}

fn default_template_id() -> String {
    TITLE_PLATE_TEMPLATE_ID.into()
}
fn default_name() -> String {
    "웨딩 타이틀".into()
}
fn default_true() -> bool {
    true
}
fn default_language() -> String {
    "ko".into()
}
fn default_font_size() -> f64 {
    DEFAULT_FONT_SIZE_PX
}
fn default_color() -> String {
    DEFAULT_COLOR.into()
}
fn default_contrast_background() -> String {
    "#000000".into()
}
fn default_pos_x() -> f64 {
    0.5
}
fn default_pos_y() -> f64 {
    0.66
}
fn default_start_frame() -> i64 {
    DEFAULT_START_FRAME
}
fn default_duration_frames() -> i64 {
    DEFAULT_DURATION_FRAMES
}
fn default_fade_in_frames() -> i64 {
    DEFAULT_FADE_IN_FRAMES
}
fn default_fade_out_frames() -> i64 {
    DEFAULT_FADE_OUT_FRAMES
}
fn default_move_from_y() -> f64 {
    DEFAULT_MOVE_FROM_Y_PX
}
fn default_easing() -> String {
    "ease_out_quad".into()
}
fn default_shadow_alpha() -> u8 {
    115
}
fn default_shadow_blur() -> f64 {
    8.0
}
fn default_shadow_offset_y() -> f64 {
    2.0
}
fn default_outline_width() -> f64 {
    0.8
}
fn default_outline_alpha() -> u8 {
    56
}
fn default_outline_color() -> String {
    "#000000".into()
}
fn default_scrim_alpha() -> u8 {
    160
}
fn default_scrim_padding() -> f64 {
    18.0
}
fn default_scrim_radius() -> f64 {
    16.0
}
fn default_line_spacing_ratio() -> f64 {
    0.22
}
fn default_copy_checker() -> String {
    "montacut.ko.copy_review.v1".into()
}
fn default_copy_status() -> String {
    "not_run".into()
}
fn default_lyrics_language() -> String {
    "ko".into()
}
fn default_highlight() -> String {
    "syllable".into()
}
fn default_true_hooks() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateFields {
    #[serde(default, alias = "groom_name")]
    pub groom_name: String,
    #[serde(default, alias = "bride_name")]
    pub bride_name: String,
    #[serde(default)]
    pub date: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlatePosition {
    #[serde(default = "default_pos_x")]
    pub x: f64,
    #[serde(default = "default_pos_y")]
    pub y: f64,
}

impl Default for TitlePlatePosition {
    fn default() -> Self {
        Self {
            x: default_pos_x(),
            y: default_pos_y(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateStyle {
    #[serde(default = "default_font_size", alias = "font_size_px")]
    pub font_size_px: f64,
    #[serde(default = "default_color")]
    pub color: String,
    #[serde(default = "default_contrast_background", alias = "contrast_background_hex")]
    pub contrast_background_hex: String,
    #[serde(default)]
    pub position: TitlePlatePosition,
    #[serde(default = "default_line_spacing_ratio")]
    pub line_spacing_ratio: f64,
    #[serde(default = "default_shadow_alpha")]
    pub shadow_alpha: u8,
    #[serde(default = "default_shadow_blur")]
    pub shadow_blur_px: f64,
    #[serde(default = "default_shadow_offset_y")]
    pub shadow_offset_y_px: f64,
    #[serde(default = "default_outline_width")]
    pub outline_width_px: f64,
    #[serde(default = "default_outline_alpha")]
    pub outline_alpha: u8,
    #[serde(default = "default_outline_color")]
    pub outline_color: String,
    #[serde(default = "default_scrim_alpha", alias = "backdrop_scrim_alpha")]
    pub backdrop_scrim_alpha: u8,
    #[serde(default = "default_scrim_padding", alias = "backdrop_scrim_padding_px")]
    pub backdrop_scrim_padding_px: f64,
    #[serde(default = "default_scrim_radius", alias = "backdrop_scrim_radius_px")]
    pub backdrop_scrim_radius_px: f64,
}

impl Default for TitlePlateStyle {
    fn default() -> Self {
        Self {
            font_size_px: default_font_size(),
            color: default_color(),
            contrast_background_hex: default_contrast_background(),
            position: TitlePlatePosition::default(),
            line_spacing_ratio: default_line_spacing_ratio(),
            shadow_alpha: default_shadow_alpha(),
            shadow_blur_px: default_shadow_blur(),
            shadow_offset_y_px: default_shadow_offset_y(),
            outline_width_px: default_outline_width(),
            outline_alpha: default_outline_alpha(),
            outline_color: default_outline_color(),
            backdrop_scrim_alpha: default_scrim_alpha(),
            backdrop_scrim_padding_px: default_scrim_padding(),
            backdrop_scrim_radius_px: default_scrim_radius(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateAnimation {
    #[serde(default = "default_start_frame", alias = "start_frame")]
    pub start_frame: i64,
    #[serde(default = "default_duration_frames", alias = "duration_frames")]
    pub duration_frames: i64,
    #[serde(default = "default_fade_in_frames", alias = "fade_in_frames")]
    pub fade_in_frames: i64,
    #[serde(default = "default_fade_out_frames", alias = "fade_out_frames")]
    pub fade_out_frames: i64,
    #[serde(default = "default_move_from_y", alias = "move_from_y_px")]
    pub move_from_y_px: f64,
    #[serde(default, alias = "move_out_y_px")]
    pub move_out_y_px: f64,
    #[serde(default = "default_easing")]
    pub easing: String,
}

impl Default for TitlePlateAnimation {
    fn default() -> Self {
        Self {
            start_frame: default_start_frame(),
            duration_frames: default_duration_frames(),
            fade_in_frames: default_fade_in_frames(),
            fade_out_frames: default_fade_out_frames(),
            move_from_y_px: default_move_from_y(),
            move_out_y_px: DEFAULT_MOVE_OUT_Y_PX,
            easing: default_easing(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateBeatSlot {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub bpm: Option<f64>,
    #[serde(default, alias = "offset_frames")]
    pub offset_frames: i64,
    #[serde(default)]
    pub markers: Vec<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateSyllable {
    #[serde(default)]
    pub text: String,
    #[serde(default, alias = "start_frame")]
    pub start_frame: i64,
    #[serde(default, alias = "end_frame")]
    pub end_frame: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateLyricsSlot {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_lyrics_language")]
    pub language: String,
    #[serde(default)]
    pub syllables: Vec<TitlePlateSyllable>,
    #[serde(default = "default_highlight")]
    pub highlight: String,
}

impl Default for TitlePlateLyricsSlot {
    fn default() -> Self {
        Self {
            enabled: false,
            language: default_lyrics_language(),
            syllables: Vec::new(),
            highlight: default_highlight(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateSyncSlots {
    #[serde(default)]
    pub beat: TitlePlateBeatSlot,
    #[serde(default)]
    pub lyrics: TitlePlateLyricsSlot,
}

impl Default for TitlePlateSyncSlots {
    fn default() -> Self {
        Self {
            beat: TitlePlateBeatSlot::default(),
            lyrics: TitlePlateLyricsSlot::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateCopyReviewHook {
    #[serde(default = "default_true_hooks")]
    pub enabled: bool,
    #[serde(default = "default_copy_checker")]
    pub checker: String,
    #[serde(default = "default_copy_status")]
    pub status: String,
    #[serde(default)]
    pub notes: String,
}

impl Default for TitlePlateCopyReviewHook {
    fn default() -> Self {
        Self {
            enabled: true,
            checker: default_copy_checker(),
            status: default_copy_status(),
            notes: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateProductionContext {
    #[serde(default, alias = "cut_state")]
    pub cut_state: Option<String>,
    #[serde(default)]
    pub approval: Option<String>,
    #[serde(default, alias = "subtitle_copy")]
    pub subtitle_copy: Option<String>,
    #[serde(default, alias = "project_id")]
    pub project_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateHooks {
    #[serde(default)]
    pub copy_review: TitlePlateCopyReviewHook,
    #[serde(default)]
    pub sync: TitlePlateSyncSlots,
    #[serde(default)]
    pub production: TitlePlateProductionContext,
}

impl Default for TitlePlateHooks {
    fn default() -> Self {
        Self {
            copy_review: TitlePlateCopyReviewHook::default(),
            sync: TitlePlateSyncSlots::default(),
            production: TitlePlateProductionContext::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlatePlate {
    #[serde(default)]
    pub id: String,
    #[serde(default = "default_template_id", alias = "template_id")]
    pub template_id: String,
    #[serde(default = "default_name")]
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default)]
    pub fields: TitlePlateFields,
    #[serde(default)]
    pub style: TitlePlateStyle,
    #[serde(default)]
    pub animation: TitlePlateAnimation,
    #[serde(default)]
    pub hooks: TitlePlateHooks,
    #[serde(default)]
    pub revision: u32,
    #[serde(default)]
    pub source: String,
}

impl Default for TitlePlatePlate {
    fn default() -> Self {
        Self {
            id: String::new(),
            template_id: default_template_id(),
            name: default_name(),
            enabled: true,
            language: default_language(),
            fields: TitlePlateFields::default(),
            style: TitlePlateStyle::default(),
            animation: TitlePlateAnimation::default(),
            hooks: TitlePlateHooks::default(),
            revision: 0,
            source: String::new(),
        }
    }
}

impl TitlePlatePlate {
    /// Fills omitted optional fields with template defaults while preserving
    /// explicit user values. Unknown template ids are kept so validation reports them.
    pub fn normalized(mut self) -> Self {
        if self.template_id.trim().is_empty() {
            self.template_id = TITLE_PLATE_TEMPLATE_ID.into();
        }
        if self.name.trim().is_empty() {
            self.name = default_name();
        }
        if self.language.trim().is_empty() {
            self.language = default_language();
        }
        self
    }

    pub fn animation_end_frame_exclusive(&self) -> i64 {
        self.animation
            .start_frame
            .saturating_add(self.animation.duration_frames.max(0))
    }
}

/// Deterministic DrawList op (already laid out; rasterizer does not re-wrap).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateDrawOp {
    pub text: String,
    pub role: String,
    pub x_px: f64,
    pub baseline_y_px: f64,
    pub font_size_px: f64,
    pub color: [u8; 3],
    pub alpha: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateRasterStyle {
    pub shadow_alpha: u8,
    pub shadow_blur_px: f64,
    pub shadow_offset_y_px: f64,
    pub outline_width_px: f64,
    pub outline_alpha: u8,
    pub outline_color: [u8; 3],
    pub scrim_alpha: u8,
    pub scrim_padding_px: f64,
    pub scrim_radius_px: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateBox {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateDrawList {
    pub schema: String,
    pub template_id: String,
    pub frame: i64,
    pub fps_num: u32,
    pub fps_den: u32,
    pub width: u32,
    pub height: u32,
    pub active: bool,
    pub alpha: u8,
    pub offset_y_micro: i64,
    pub language: String,
    pub lines: Vec<String>,
    pub ops: Vec<TitlePlateDrawOp>,
    #[serde(rename = "box")]
    pub bbox: TitlePlateBox,
    pub style: TitlePlateRasterStyle,
    pub safe_zone_percent: i32,
}

impl TitlePlateDrawList {
    pub fn draw_list_hash(&self) -> String {
        let bytes = serde_json::to_vec(self).unwrap_or_default();
        sha256_hex(&bytes)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateFrame {
    pub schema: String,
    pub template_id: String,
    pub frame: i64,
    pub fps_num: u32,
    pub fps_den: u32,
    pub width: u32,
    pub height: u32,
    pub active: bool,
    pub alpha: u8,
    pub offset_y_micro: i64,
    pub offset_y_px: f64,
    pub rgba_sha256: String,
    pub draw_list_hash: String,
    pub png_sha256: String,
    #[serde(rename = "box")]
    pub bbox: TitlePlateBox,
    pub lines: Vec<String>,
    pub font_id: String,
    pub font_path: String,
    pub font_sha256: String,
    #[serde(skip)]
    pub rgba: Vec<u8>,
    #[serde(skip)]
    pub png_bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateFrameHash {
    pub frame: i64,
    pub active: bool,
    pub alpha: u8,
    pub offset_y_px: f64,
    pub rgba_sha256: String,
    pub draw_list_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateValidationIssue {
    pub severity: String, // error | warning
    pub code: String,
    pub message: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateValidationCheck {
    pub id: String,
    pub passed: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateValidationReport {
    pub valid: bool,
    pub template_id: String,
    pub language: String,
    pub canvas: [u32; 2],
    pub orientation: String,
    pub font_id: String,
    pub font_path: String,
    pub font_sha256: String,
    pub lines: Vec<String>,
    #[serde(rename = "box")]
    pub bbox: TitlePlateBox,
    pub safe_zone: TitlePlateBox,
    pub safe_zone_percent: i32,
    pub contrast_ratio: f64,
    pub contrast_background: String,
    pub min_font_px: f64,
    pub font_size_px: f64,
    pub errors: Vec<TitlePlateValidationIssue>,
    pub warnings: Vec<TitlePlateValidationIssue>,
    pub checks: Vec<TitlePlateValidationCheck>,
    pub copy_review: Value,
    pub sync_contract: Value,
    pub production: Value,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    let digest = h.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

pub fn parse_hex_color(raw: &str) -> Option<[u8; 3]> {
    let s = raw.trim().trim_start_matches('#');
    if s.len() != 6 && s.len() != 8 {
        return None;
    }
    if !s.is_ascii() || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let parse = |i: usize| u8::from_str_radix(&s[i..i + 2], 16).ok();
    Some([parse(0)?, parse(2)?, parse(4)?])
}

fn relative_luminance(rgb: [u8; 3]) -> f64 {
    fn channel(c: u8) -> f64 {
        let s = c as f64 / 255.0;
        if s <= 0.04045 {
            s / 12.92
        } else {
            ((s + 0.055) / 1.055).powf(2.4)
        }
    }
    0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])
}

pub fn contrast_ratio(a: [u8; 3], b: [u8; 3]) -> f64 {
    let la = relative_luminance(a);
    let lb = relative_luminance(b);
    let (hi, lo) = if la >= lb { (la, lb) } else { (lb, la) };
    (hi + 0.05) / (lo + 0.05)
}

pub fn resolve_title_plate_font() -> Result<ResolvedFont, String> {
    static CACHE: std::sync::OnceLock<Result<ResolvedFont, String>> = std::sync::OnceLock::new();
    CACHE
        .get_or_init(|| {
            let target_os = std::env::consts::OS;
            let font = font_resolve::resolve_wedding_font_family(TITLE_PLATE_FONT_FAMILY, target_os)
                .map_err(|e| format!("title plate font binding failed: {e}"))?;
            if !std::path::Path::new(&font.font_path).is_absolute() {
                return Err(format!(
                    "title plate font '{}' did not resolve to an absolute path: {}",
                    TITLE_PLATE_FONT_FAMILY, font.font_path
                ));
            }
            if !std::path::Path::new(&font.font_path).is_file() {
                return Err(format!(
                    "title plate font '{}' file missing: {}",
                    TITLE_PLATE_FONT_FAMILY, font.font_path
                ));
            }
            if std::path::Path::new(&font.font_path).file_name().and_then(|n| n.to_str())
                != Some(font_resolve::BUNDLED_NOTO_SERIF_KR_FILE)
            {
                return Err(format!(
                    "title plate font '{}' must bind bundled {} (got {})",
                    TITLE_PLATE_FONT_FAMILY,
                    font_resolve::BUNDLED_NOTO_SERIF_KR_FILE,
                    font.font_path
                ));
            }
            Ok(font)
        })
        .clone()
}

#[derive(Debug, Clone, Copy)]
struct TextMetrics {
    width: f64,
    ascent: f64,
    descent: f64,
}

#[cfg(target_os = "macos")]
mod ct {
    use super::{HashSet, TextMetrics};
    use std::ffi::c_void;
    use std::ptr;

    type CFIndex = isize;
    type CFAllocatorRef = *const c_void;
    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFURLRef = *const c_void;
    type CFArrayRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFMutableDictionaryRef = *mut c_void;
    type CFAttributedStringRef = *const c_void;
    type CTFontDescriptorRef = *const c_void;
    type CTFontRef = *const c_void;
    type CTLineRef = *const c_void;
    type CGColorSpaceRef = *const c_void;
    type CGContextRef = *const c_void;
    type CGColorRef = *const c_void;
    type CGPathRef = *const c_void;

    #[repr(C)]
    struct CGSize {
        width: f64,
        height: f64,
    }

    #[repr(C)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[repr(C)]
    struct CGRect {
        origin: CGPoint,
        size: CGSize,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGAffineTransform {
        a: f64,
        b: f64,
        c: f64,
        d: f64,
        tx: f64,
        ty: f64,
    }

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const K_CG_IMAGE_ALPHA_PREMULTIPLIED_LAST: u32 = 1;
    const K_CG_TEXT_FILL: i32 = 0;
    const K_CG_TEXT_STROKE: i32 = 1;

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;
        static kCFBooleanTrue: CFTypeRef;

        fn CFRelease(cf: CFTypeRef);
        fn CFStringCreateWithBytes(
            alloc: CFAllocatorRef,
            bytes: *const u8,
            num_bytes: CFIndex,
            encoding: u32,
            is_external_representation: u8,
        ) -> CFStringRef;
        fn CFURLCreateFromFileSystemRepresentation(
            alloc: CFAllocatorRef,
            buffer: *const u8,
            buf_len: CFIndex,
            is_directory: u8,
        ) -> CFURLRef;
        fn CFArrayGetCount(the_array: CFArrayRef) -> CFIndex;
        fn CFArrayGetValueAtIndex(the_array: CFArrayRef, idx: CFIndex) -> *const c_void;
        fn CFDictionaryCreateMutable(
            allocator: CFAllocatorRef,
            capacity: CFIndex,
            key_callbacks: *const c_void,
            value_callbacks: *const c_void,
        ) -> CFMutableDictionaryRef;
        fn CFDictionarySetValue(
            the_dict: CFMutableDictionaryRef,
            key: *const c_void,
            value: *const c_void,
        );
        fn CFAttributedStringCreate(
            alloc: CFAllocatorRef,
            str_: CFStringRef,
            attributes: CFDictionaryRef,
        ) -> CFAttributedStringRef;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGColorSpaceCreateDeviceRGB() -> CGColorSpaceRef;
        fn CGColorSpaceRelease(space: CGColorSpaceRef);
        fn CGBitmapContextCreate(
            data: *mut u8,
            width: usize,
            height: usize,
            bits_per_component: usize,
            bytes_per_row: usize,
            space: CGColorSpaceRef,
            bitmap_info: u32,
        ) -> CGContextRef;
        fn CGContextRelease(c: CGContextRef);
        fn CGContextSetTextMatrix(c: CGContextRef, t: CGAffineTransform);
        fn CGContextSetTextPosition(c: CGContextRef, x: f64, y: f64);
        fn CGContextSetRGBFillColor(c: CGContextRef, r: f64, g: f64, b: f64, a: f64);
        fn CGContextSetRGBStrokeColor(c: CGContextRef, r: f64, g: f64, b: f64, a: f64);
        fn CGContextSetLineWidth(c: CGContextRef, width: f64);
        fn CGContextSetTextDrawingMode(c: CGContextRef, mode: i32);
        fn CGContextSetShadowWithColor(
            c: CGContextRef,
            offset: CGSize,
            blur: f64,
            color: CGColorRef,
        );
        fn CGColorCreateGenericRGB(r: f64, g: f64, b: f64, a: f64) -> CGColorRef;
        fn CGPathCreateWithRoundedRect(
            rect: CGRect,
            corner_width: f64,
            corner_height: f64,
            transform: *const CGAffineTransform,
        ) -> CGPathRef;
        fn CGContextAddPath(c: CGContextRef, path: CGPathRef);
        fn CGContextFillPath(c: CGContextRef);
    }

    #[link(name = "CoreText", kind = "framework")]
    unsafe extern "C" {
        static kCTFontAttributeName: CFStringRef;
        static kCTForegroundColorFromContextAttributeName: CFStringRef;

        fn CTFontManagerCreateFontDescriptorsFromURL(file_url: CFURLRef) -> CFArrayRef;
        fn CTFontCreateWithFontDescriptor(
            descriptor: CTFontDescriptorRef,
            size: f64,
            matrix: *const CGAffineTransform,
        ) -> CTFontRef;
        fn CTFontGetGlyphsForCharacters(
            font: CTFontRef,
            characters: *const u16,
            glyphs: *mut u16,
            count: CFIndex,
        ) -> u8;
        fn CTLineCreateWithAttributedString(attr_string: CFAttributedStringRef) -> CTLineRef;
        fn CTLineGetTypographicBounds(
            line: CTLineRef,
            ascent: *mut f64,
            descent: *mut f64,
            leading: *mut f64,
        ) -> f64;
        fn CTLineDraw(line: CTLineRef, context: CGContextRef);
    }

    pub(super) struct CfOwned(CFTypeRef);
    impl Drop for CfOwned {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    unsafe fn make_cf_string(s: &str) -> Result<CfOwned, String> {
        let cf = unsafe {
            CFStringCreateWithBytes(
                ptr::null(),
                s.as_ptr(),
                s.len() as CFIndex,
                K_CF_STRING_ENCODING_UTF8,
                0,
            )
        };
        if cf.is_null() {
            return Err("title plate CFStringCreateWithBytes failed".into());
        }
        Ok(CfOwned(cf))
    }

    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};

    fn font_cache() -> &'static Mutex<HashMap<(String, u64), usize>> {
        static CACHE: OnceLock<Mutex<HashMap<(String, u64), usize>>> = OnceLock::new();
        CACHE.get_or_init(|| Mutex::new(HashMap::new()))
    }

    fn metrics_cache() -> &'static Mutex<HashMap<(String, String, u64), TextMetrics>> {
        static CACHE: OnceLock<Mutex<HashMap<(String, String, u64), TextMetrics>>> = OnceLock::new();
        CACHE.get_or_init(|| Mutex::new(HashMap::new()))
    }

    /// Cached CoreText font handle. The handle is immutable and kept for process
    /// lifetime; cache key includes absolute font path and exact pixel size bits.
    unsafe fn cached_font_ptr(font_path: &str, size_px: f64) -> Result<CTFontRef, String> {
        let key = (font_path.to_string(), size_px.to_bits());
        if let Ok(guard) = font_cache().lock()
            && let Some(ptr) = guard.get(&key)
        {
            return Ok(*ptr as CTFontRef);
        }
        if !std::path::Path::new(font_path).is_file() {
            return Err(format!("title plate font file missing: {font_path}"));
        }
        let url = unsafe {
            CFURLCreateFromFileSystemRepresentation(
                ptr::null(),
                font_path.as_ptr(),
                font_path.len() as CFIndex,
                0,
            )
        };
        if url.is_null() {
            return Err(format!("title plate font URL failed: {font_path}"));
        }
        let url_guard = CfOwned(url);
        let descs = unsafe { CTFontManagerCreateFontDescriptorsFromURL(url) };
        if descs.is_null() {
            return Err(format!("title plate font descriptors failed: {font_path}"));
        }
        let descs_guard = CfOwned(descs);
        let count = unsafe { CFArrayGetCount(descs) };
        if count <= 0 {
            return Err(format!("title plate font has no descriptors: {font_path}"));
        }
        let desc = unsafe { CFArrayGetValueAtIndex(descs, 0) };
        let font = unsafe { CTFontCreateWithFontDescriptor(desc, size_px, ptr::null()) };
        if font.is_null() {
            return Err(format!("title plate CTFont create failed: {font_path}"));
        }
        // Retain font beyond descriptor guards: CTFontCreateWithFontDescriptor returns +1.
        drop(descs_guard);
        drop(url_guard);
        if let Ok(mut guard) = font_cache().lock() {
            guard.insert(key, font as usize);
        } else {
            unsafe { CFRelease(font) };
        }
        Ok(font)
    }

    pub(super) struct CachedFont(CTFontRef);
    impl CachedFont {
        pub(super) fn new(font_path: &str, size_px: f64) -> Result<Self, String> {
            Ok(Self(unsafe { cached_font_ptr(font_path, size_px)? }))
        }
        pub(super) fn raw(&self) -> CTFontRef {
            self.0
        }
    }

    unsafe fn make_attrs(font: CTFontRef) -> Result<CfOwned, String> {
        let dict = unsafe {
            CFDictionaryCreateMutable(
                ptr::null(),
                2,
                &kCFTypeDictionaryKeyCallBacks as *const c_void,
                &kCFTypeDictionaryValueCallBacks as *const c_void,
            )
        };
        if dict.is_null() {
            return Err("title plate CFDictionaryCreateMutable failed".into());
        }
        unsafe {
            CFDictionarySetValue(dict, kCTFontAttributeName, font);
            CFDictionarySetValue(
                dict,
                kCTForegroundColorFromContextAttributeName,
                kCFBooleanTrue,
            );
        }
        Ok(CfOwned(dict as CFTypeRef))
    }

    unsafe fn make_line(
        s: &str,
        attrs: CFDictionaryRef,
    ) -> Result<(CfOwned, f64, f64, f64), String> {
        let cf_str = unsafe { make_cf_string(s)? };
        let attr_str = unsafe { CFAttributedStringCreate(ptr::null(), cf_str.0, attrs) };
        if attr_str.is_null() {
            return Err("title plate CFAttributedStringCreate failed".into());
        }
        let _attr_guard = CfOwned(attr_str);
        let line = unsafe { CTLineCreateWithAttributedString(attr_str) };
        if line.is_null() {
            return Err("title plate CTLineCreateWithAttributedString failed".into());
        }
        let mut ascent = 0.0f64;
        let mut descent = 0.0f64;
        let mut leading = 0.0f64;
        let width =
            unsafe { CTLineGetTypographicBounds(line, &mut ascent, &mut descent, &mut leading) };
        Ok((CfOwned(line), width, ascent, descent))
    }

    pub(super) fn measure_text(
        text: &str,
        font_path: &str,
        size_px: f64,
    ) -> Result<TextMetrics, String> {
        unsafe {
            let key = (font_path.to_string(), text.to_string(), size_px.to_bits());
            if let Ok(guard) = metrics_cache().lock()
                && let Some(m) = guard.get(&key)
            {
                return Ok(*m);
            }
            let font = CachedFont::new(font_path, size_px)?;
            let attrs = make_attrs(font.raw())?;
            let (line, width, ascent, descent) = make_line(text, attrs.0)?;
            let _line = line;
            let metrics = TextMetrics {
                width,
                ascent: ascent.max(size_px * 0.78),
                descent: descent.abs().max(size_px * 0.20),
            };
            if let Ok(mut guard) = metrics_cache().lock() {
                guard.insert(key, metrics);
            }
            Ok(metrics)
        }
    }

    pub(super) fn missing_glyphs(text: &str, font_path: &str, size_px: f64) -> Result<Vec<char>, String> {
        unsafe {
            let font = CachedFont::new(font_path, size_px)?;
            let mut missing = Vec::new();
            let mut seen = HashSet::new();
            for ch in text.chars() {
                if ch.is_whitespace() || ch.is_control() || !seen.insert(ch) {
                    continue;
                }
                let mut buf = [0u16; 2];
                let units = ch.encode_utf16(&mut buf);
                let mut glyphs = [0u16; 2];
                let ok = CTFontGetGlyphsForCharacters(
                        font.raw(),
                        units.as_ptr(),
                        glyphs.as_mut_ptr(),
                        units.len() as CFIndex,
                    );
                if ok == 0 || glyphs[0] == 0 {
                    missing.push(ch);
                }
            }
            Ok(missing)
        }
    }

    pub(super) struct RasterOp<'a> {
        pub text: &'a str,
        pub x_px: f64,
        pub baseline_y_px: f64,
        pub font_size_px: f64,
        pub color: [u8; 3],
        pub alpha: u8,
    }

    fn draw_global_alpha(ops: &[RasterOp<'_>]) -> u8 {
        ops.first().map(|op| op.alpha).unwrap_or(0)
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn rasterize_ops(
        width: u32,
        height: u32,
        ops: &[RasterOp<'_>],
        font_path: &str,
        shadow_alpha: u8,
        shadow_blur_px: f64,
        shadow_offset_y_px: f64,
        outline_width_px: f64,
        outline_alpha: u8,
        outline_color: [u8; 3],
        scrim_rect: Option<([f64; 4], f64)>,
        scrim_alpha: u8,
    ) -> Result<Vec<u8>, String> {
        let mut rgba = vec![0u8; (width as usize) * (height as usize) * 4];
        if ops.is_empty() {
            return Ok(rgba);
        }
        unsafe {
            let cs = CGColorSpaceCreateDeviceRGB();
            if cs.is_null() {
                return Err("title plate CGColorSpaceCreateDeviceRGB failed".into());
            }
            struct CsGuard(CGColorSpaceRef);
            impl Drop for CsGuard {
                fn drop(&mut self) {
                    unsafe { CGColorSpaceRelease(self.0) };
                }
            }
            let _cs_guard = CsGuard(cs);
            let ctx = CGBitmapContextCreate(
                rgba.as_mut_ptr(),
                width as usize,
                height as usize,
                8,
                (width as usize) * 4,
                cs,
                K_CG_IMAGE_ALPHA_PREMULTIPLIED_LAST,
            );
            if ctx.is_null() {
                return Err("title plate CGBitmapContextCreate failed".into());
            }
            struct CtxGuard(CGContextRef);
            impl Drop for CtxGuard {
                fn drop(&mut self) {
                    unsafe { CGContextRelease(self.0) };
                }
            }
            let _ctx_guard = CtxGuard(ctx);
            CGContextSetTextMatrix(
                ctx,
                CGAffineTransform {
                    a: 1.0,
                    b: 0.0,
                    c: 0.0,
                    d: 1.0,
                    tx: 0.0,
                    ty: 0.0,
                },
            );

            // Contrast protection scrim: soft dark rounded plate behind the
            // title block so bright backgrounds never wash out the lettering.
            if scrim_alpha > 0
                && let Some(([sx, sy, sw, sh], radius)) = scrim_rect
                && sw > 1.0
                && sh > 1.0
            {
                let r = radius.clamp(0.0, sw.min(sh) / 2.0);
                let path = CGPathCreateWithRoundedRect(
                    CGRect {
                        origin: CGPoint {
                            x: sx,
                            y: height as f64 - (sy + sh),
                        },
                        size: CGSize {
                            width: sw,
                            height: sh,
                        },
                    },
                    r,
                    r,
                    ptr::null(),
                );
                if !path.is_null() {
                    let a = (scrim_alpha as f64 / 255.0) * (draw_global_alpha(ops) as f64 / 255.0);
                    CGContextSetRGBFillColor(ctx, 0.0, 0.0, 0.0, a);
                    CGContextAddPath(ctx, path);
                    CGContextFillPath(ctx);
                    CFRelease(path);
                }
            }

            for op in ops {
                if op.alpha == 0 || op.text.is_empty() {
                    continue;
                }
                let font = CachedFont::new(font_path, op.font_size_px)?;
                let attrs = make_attrs(font.raw())?;
                let (line, _w, _asc, _desc) = make_line(op.text, attrs.0)?;
                let cg_y = height as f64 - op.baseline_y_px;
                let a = op.alpha as f64 / 255.0;
                let shadow_color = if shadow_alpha > 0 {
                    let c = CGColorCreateGenericRGB(
                        0.0,
                        0.0,
                        0.0,
                        (shadow_alpha as f64 / 255.0) * a,
                    );
                    if !c.is_null() {
                        CGContextSetShadowWithColor(
                            ctx,
                            CGSize {
                                width: 0.0,
                                height: -shadow_offset_y_px,
                            },
                            shadow_blur_px.clamp(0.0, 24.0),
                            c,
                        );
                    }
                    c
                } else {
                    ptr::null()
                };

                if outline_width_px > 0.0 {
                    CGContextSetRGBStrokeColor(
                        ctx,
                        outline_color[0] as f64 / 255.0,
                        outline_color[1] as f64 / 255.0,
                        outline_color[2] as f64 / 255.0,
                        (outline_alpha as f64 / 255.0) * a,
                    );
                    CGContextSetLineWidth(ctx, outline_width_px);
                    CGContextSetTextDrawingMode(ctx, K_CG_TEXT_STROKE);
                    CGContextSetTextPosition(ctx, op.x_px, cg_y);
                    CTLineDraw(line.0, ctx);
                }

                CGContextSetRGBFillColor(
                    ctx,
                    op.color[0] as f64 / 255.0,
                    op.color[1] as f64 / 255.0,
                    op.color[2] as f64 / 255.0,
                    a,
                );
                CGContextSetTextDrawingMode(ctx, K_CG_TEXT_FILL);
                CGContextSetTextPosition(ctx, op.x_px, cg_y);
                CTLineDraw(line.0, ctx);

                if !shadow_color.is_null() {
                    CGContextSetShadowWithColor(
                        ctx,
                        CGSize {
                            width: 0.0,
                            height: 0.0,
                        },
                        0.0,
                        ptr::null(),
                    );
                    CFRelease(shadow_color);
                }
            }
            drop(_ctx_guard);
        }
        // Convert premultiplied RGBA from CoreGraphics to straight RGBA.
        for px in rgba.chunks_exact_mut(4) {
            let a = px[3];
            if a > 0 && a < 255 {
                let a16 = a as u16;
                px[0] = ((px[0] as u16 * 255) / a16).min(255) as u8;
                px[1] = ((px[1] as u16 * 255) / a16).min(255) as u8;
                px[2] = ((px[2] as u16 * 255) / a16).min(255) as u8;
            }
        }
        Ok(rgba)
    }
}

fn measure_text(text: &str, font_path: &str, size_px: f64) -> Result<TextMetrics, String> {
    #[cfg(target_os = "macos")]
    {
        ct::measure_text(text, font_path, size_px)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = font_path;
        Ok(TextMetrics {
            width: text.chars().count() as f64 * size_px * 0.55,
            ascent: size_px * 0.80,
            descent: size_px * 0.20,
        })
    }
}

fn missing_glyphs(text: &str, font_path: &str, size_px: f64) -> Result<Vec<char>, String> {
    #[cfg(target_os = "macos")]
    {
        ct::missing_glyphs(text, font_path, size_px)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (text, font_path, size_px);
        Ok(Vec::new())
    }
}

fn split_whitespace_tokens(input: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for ch in input.chars() {
        if ch.is_whitespace() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(ch);
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn starts_with_forbidden(token: &str, rules: &TitlePlateLanguageRules) -> bool {
    token
        .chars()
        .next()
        .is_some_and(|c| rules.leading_forbidden.iter().any(|f| f.starts_with(c)))
}

fn ends_with_forbidden(token: &str, rules: &TitlePlateLanguageRules) -> bool {
    token
        .chars()
        .last()
        .is_some_and(|c| rules.trailing_forbidden.iter().any(|f| f.ends_with(c)))
}

fn is_ko_suffix(rest: &str) -> bool {
    const SUFFIXES: &[&str] = &[
        "에게서", "으로부터", "에서는", "에서도", "에게", "에서", "으로", "까지", "부터",
        "보다", "처럼", "같이", "이다", "입니다", "하며", "하고", "해서", "지만", "는데",
        "니까", "면서", "으니", "어서", "아서", "이", "가", "은", "는", "을", "를", "에",
        "로", "와", "과", "의", "도", "만", "게", "지", "며", "고", "서", "면", "다",
        "요", "죠", "네", "야", "아",
    ];
    !rest.is_empty()
        && rest.chars().count() <= 4
        && SUFFIXES.contains(&rest)
}

/// 어절 단위 줄바꿈 + 조사·어미 보존 + 한/일 금칙 처리.
/// 공백으로 나뉜 어절은 원칙적으로 쪼개지 않는다. 한 어절이 최대 폭보다
/// 넓을 때만 글자 단위로 폴백한다.
/// 커플명처럼 언어 구분자(ko/ja ` · `, en ` & `)가 포함된 제목은 한 줄 폭을
/// 넘으면 그리디 어절 분할보다 구분자 분할을 최우선으로 적용해 신랑/신부 이름을
/// 각각 의미 단위 행으로 나눈다. 한 사람 이름은 그 이름 자체가 한 줄 폭을
/// 넘을 때만 추가로 분할한다.
fn wrap_title_text(
    text: &str,
    max_width: f64,
    rules: &TitlePlateLanguageRules,
    measure: &mut dyn FnMut(&str) -> f64,
) -> Vec<String> {
    wrap_title_text_inner(text, max_width, rules, measure, true)
}

fn wrap_title_text_inner(
    text: &str,
    max_width: f64,
    rules: &TitlePlateLanguageRules,
    measure: &mut dyn FnMut(&str) -> f64,
    allow_couple_split: bool,
) -> Vec<String> {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    if allow_couple_split
        && !normalized.contains('\n')
        && !normalized.trim().is_empty()
        && let Some((groom, bride)) = normalized.split_once(rules.separator.as_str())
    {
        let groom = groom.trim();
        let bride = bride.trim();
        if !groom.is_empty() && !bride.is_empty() && measure(normalized.trim()) > max_width {
            // 신랑/신부가 서로 다른 행으로 나뉠 때는 구분자(`·`)를 행 끝에 남기지
            // 않는다(행말 고아 방지). 한 줄에 함께 들어갈 때만 구분자를 유지한다.
            let mut lines = wrap_title_text_inner(groom, max_width, rules, measure, false);
            let bride_lines = wrap_title_text_inner(bride, max_width, rules, measure, false);
            lines.extend(bride_lines);
            return lines;
        }
        if groom.is_empty() && !bride.is_empty() {
            return wrap_title_text_inner(bride, max_width, rules, measure, false);
        }
        if bride.is_empty() && !groom.is_empty() {
            return wrap_title_text_inner(groom, max_width, rules, measure, false);
        }
    }
    let mut lines: Vec<String> = Vec::new();
    for raw_para in normalized.split('\n') {
        if raw_para.trim().is_empty() {
            continue;
        }
        let mut tokens = split_whitespace_tokens(raw_para);
        if tokens.is_empty() {
            continue;
        }
        // Kinsoku: leading-forbidden token attaches to previous token; trailing-forbidden
        // token attaches to next token.
        let mut merged: Vec<String> = Vec::new();
        for token in tokens.drain(..) {
            if let Some(last) = merged.last_mut() {
                if starts_with_forbidden(&token, rules) || ends_with_forbidden(last, rules) {
                    last.push(' ');
                    last.push_str(&token);
                    continue;
                }
            }
            merged.push(token);
        }
        let mut current = String::new();
        for token in merged {
            let candidate = if current.is_empty() {
                token.clone()
            } else {
                format!("{current} {token}")
            };
            if measure(&candidate) <= max_width {
                current = candidate;
                continue;
            }
            if !current.is_empty() {
                lines.push(current.trim_end().to_string());
            }
            if measure(&token) <= max_width {
                current = token;
            } else {
                // Single eojeol wider than the safe width: character fallback.
                // Apply leading/trailing forbidden rules (Japanese kinsoku) and
                // keep Korean particles/endings attached when breaking near the
                // end of an eojeol (no line starts with a bare particle/ending).
                current.clear();
                let is_leading_forbidden = |ch: char| {
                    rules.leading_forbidden.iter().any(|f| f.starts_with(ch))
                };
                let is_trailing_forbidden = |ch: char| {
                    rules.trailing_forbidden.iter().any(|f| f.ends_with(ch))
                };
                let chars: Vec<char> = token.chars().collect();
                let mut ci = 0usize;
                while ci < chars.len() {
                    let ch = chars[ci];
                    let cand = format!("{current}{ch}");
                    if current.is_empty() || measure(&cand) <= max_width {
                        current.push(ch);
                        ci += 1;
                        continue;
                    }
                    if is_leading_forbidden(ch) {
                        // Move the previous char with the forbidden leading char so
                        // the line stays within the safe width (no hanging overflow).
                        let mut cur_chars: Vec<char> = current.chars().collect();
                        if cur_chars.len() > 1 {
                            let last_ch = cur_chars.pop().unwrap_or(ch);
                            current = cur_chars.into_iter().collect();
                            lines.push(current.trim_end().to_string());
                            current = format!("{last_ch}{ch}");
                        } else {
                            current.push(ch);
                        }
                        ci += 1;
                        continue;
                    }
                    if rules.language == "ko" {
                        let rest: String = chars[ci..].iter().collect();
                        if is_ko_suffix(&rest) {
                            let mut cur_chars: Vec<char> = current.chars().collect();
                            if cur_chars.len() > 1
                                && measure(&format!("{current}{rest}")) > max_width
                            {
                                let last_ch = cur_chars.pop().unwrap_or(' ');
                                current = cur_chars.into_iter().collect();
                                lines.push(current.trim_end().to_string());
                                current = format!("{last_ch}{rest}");
                            } else {
                                current.push_str(&rest);
                            }
                            break;
                        }
                    }
                    if current.chars().last().is_some_and(is_trailing_forbidden) {
                        let mut chars_cur: Vec<char> = current.chars().collect();
                        let last_ch = chars_cur.pop().unwrap_or(ch);
                        let head: String = chars_cur.into_iter().collect();
                        if !head.trim().is_empty() {
                            lines.push(head.trim_end().to_string());
                        }
                        current = format!("{last_ch}{ch}");
                    } else {
                        lines.push(current.trim_end().to_string());
                        current = ch.to_string();
                    }
                    ci += 1;
                }
            }
        }
        if !current.trim().is_empty() {
            lines.push(current.trim_end().to_string());
        }
    }
    let sep = rules.separator.trim();
    if !sep.is_empty() {
        lines = lines
            .into_iter()
            .filter_map(|line| {
                let mut l = line.trim().to_string();
                while l.ends_with(sep) {
                    l.truncate(l.len() - sep.len());
                    l = l.trim_end().to_string();
                }
                while l.starts_with(sep) {
                    l = l[sep.len()..].trim_start().to_string();
                }
                if l.is_empty() { None } else { Some(l) }
            })
            .collect();
    }
    lines
}

fn default_rule_for(plate: &TitlePlatePlate) -> TitlePlateLanguageRules {
    language_rules(&plate.language).unwrap_or_else(|| language_rules("ko").unwrap())
}

pub fn title_text_for(plate: &TitlePlatePlate) -> String {
    let rules = default_rule_for(plate);
    format!(
        "{}{}{}",
        plate.fields.groom_name.trim(),
        rules.separator,
        plate.fields.bride_name.trim()
    )
}

fn compute_alpha_and_offset(plate: &TitlePlatePlate, frame: i64) -> Option<(u8, i64)> {
    let anim = &plate.animation;
    if anim.duration_frames <= 0 {
        return None;
    }
    let start = anim.start_frame;
    let end = start.saturating_add(anim.duration_frames);
    if frame < start || frame >= end {
        return None;
    }
    let local = frame - start;
    let dur = anim.duration_frames;
    let fade_in = anim.fade_in_frames.max(0);
    let fade_out = anim.fade_out_frames.max(0);
    let mut alpha: u32 = 255;
    if fade_in > 0 && local < fade_in {
        alpha = ((local.max(0) as u128 * 255) / fade_in as u128) as u32;
    }
    if fade_out > 0 && local >= dur - fade_out {
        let remaining = dur - local; // 1..=fade_out
        let out_alpha = (((remaining - 1).max(0) as u128 * 255) / fade_out as u128) as u32;
        alpha = alpha.min(out_alpha);
    }
    let alpha = alpha.clamp(0, 255) as u8;

    let mut offset_micro: i64 = 0;
    if fade_in > 0 && local < fade_in {
        let p_micro = (local.max(0) as i128 * 1_000_000 / fade_in as i128) as i64;
        let eased = match anim.easing.as_str() {
            "linear" => p_micro,
            _ => {
                // ease_out_quad in integer micro units: 1 - (1 - p)^2
                let q = 1_000_000 - p_micro;
                1_000_000 - (q * q / 1_000_000)
            }
        };
        let remaining = (1_000_000 - eased).clamp(0, 1_000_000);
        offset_micro = (anim.move_from_y_px * 1_000_000.0) as i64 * remaining / 1_000_000;
    } else if fade_out > 0 && local >= dur - fade_out {
        let step = local - (dur - fade_out) + 1;
        let p_micro = (step.max(0) as i128 * 1_000_000 / fade_out as i128).min(1_000_000) as i64;
        offset_micro = (anim.move_out_y_px * 1_000_000.0) as i64 * p_micro / 1_000_000;
    }
    Some((alpha, offset_micro))
}

/// Frame Evaluator: frame number + rational fps -> DrawList (pure, deterministic).
pub fn evaluate_title_plate_frame(
    plate: &TitlePlatePlate,
    frame: i64,
    width: u32,
    height: u32,
    fps: Fps,
) -> Result<TitlePlateDrawList, String> {
    if width == 0 || height == 0 {
        return Err("title plate canvas dimensions must be non-zero".into());
    }
    let plate = plate.clone().normalized();
    let rules = language_rules(&plate.language)
        .ok_or_else(|| format!("unsupported title plate language '{}'", plate.language))?;
    let font = resolve_title_plate_font()?;
    let color = parse_hex_color(&plate.style.color)
        .ok_or_else(|| format!("invalid title plate color '{}'", plate.style.color))?;
    let outline_color = parse_hex_color(&plate.style.outline_color).unwrap_or([0, 0, 0]);
    let (active, alpha, offset_micro) = match compute_alpha_and_offset(&plate, frame) {
        Some((a, o)) => (true, a, o),
        None => (false, 0, 0),
    };
    let offset_px = offset_micro as f64 / 1_000_000.0;
    let font_size = plate.style.font_size_px.max(1.0);
    let date_font_size = (font_size * 0.52).round().max(1.0);
    let safe_w = width as f64 * (1.0 - 2.0 * rules.safe_zone_percent as f64 / 100.0);
    let max_text_width = safe_w.max(16.0);

    let mut lines: Vec<String> = Vec::new();
    let mut ops: Vec<TitlePlateDrawOp> = Vec::new();
    let names_text = title_text_for(&plate);
    let name_lines = wrap_title_text(&names_text, max_text_width, &rules, &mut |cand| {
        measure_text(cand, &font.font_path, font_size)
            .map(|m| m.width)
            .unwrap_or(0.0)
    });
    let date_text = plate.fields.date.trim().to_string();
    let date_lines = if date_text.is_empty() {
        Vec::new()
    } else {
        wrap_title_text(&date_text, max_text_width, &rules, &mut |cand| {
            measure_text(cand, &font.font_path, date_font_size)
                .map(|m| m.width)
                .unwrap_or(0.0)
        })
    };

    let line_spacing = font_size * plate.style.line_spacing_ratio.max(0.0);
    let date_gap = font_size * 0.35;
    let mut measured: Vec<(String, f64, TextMetrics, &'static str)> = Vec::new();
    for line in &name_lines {
        let m = measure_text(line, &font.font_path, font_size)?;
        measured.push((line.clone(), font_size, m, "names"));
    }
    for line in &date_lines {
        let m = measure_text(line, &font.font_path, date_font_size)?;
        measured.push((line.clone(), date_font_size, m, "date"));
    }

    let total_h: f64 = measured
        .iter()
        .enumerate()
        .map(|(i, (_, _, m, _))| {
            let mut h = m.ascent + m.descent;
            if i + 1 < measured.len() {
                let next_is_date = measured[i + 1].3 == "date";
                h += if next_is_date { date_gap } else { line_spacing };
            }
            h
        })
        .sum();
    let max_w = measured
        .iter()
        .map(|(_, _, m, _)| m.width)
        .fold(0.0f64, f64::max);
    let center_x = plate.style.position.x * width as f64;
    let center_y = plate.style.position.y * height as f64 + offset_px;
    let block_left = center_x - max_w / 2.0;
    let block_top = center_y - total_h / 2.0;

    let mut cursor_y = block_top;
    let mut min_x = f64::MAX;
    let mut min_y = f64::MAX;
    let mut max_x = f64::MIN;
    let mut max_y = f64::MIN;
    for (i, (line, size, m, role)) in measured.iter().enumerate() {
        let line_x = center_x - m.width / 2.0;
        let baseline = cursor_y + m.ascent;
        lines.push(line.clone());
        ops.push(TitlePlateDrawOp {
            text: line.clone(),
            role: (*role).to_string(),
            x_px: line_x,
            baseline_y_px: baseline,
            font_size_px: *size,
            color,
            alpha,
        });
        min_x = min_x.min(line_x);
        max_x = max_x.max(line_x + m.width);
        min_y = min_y.min(cursor_y);
        max_y = max_y.max(cursor_y + m.ascent + m.descent);
        cursor_y += m.ascent + m.descent;
        if i + 1 < measured.len() {
            let next_is_date = measured[i + 1].3 == "date";
            cursor_y += if next_is_date { date_gap } else { line_spacing };
        }
    }
    let bbox = if ops.is_empty() {
        TitlePlateBox {
            x: center_x.round() as i32,
            y: center_y.round() as i32,
            w: 0,
            h: 0,
        }
    } else {
        TitlePlateBox {
            x: min_x.floor() as i32,
            y: min_y.floor() as i32,
            w: (max_x - min_x).ceil().max(0.0) as i32,
            h: (max_y - min_y).ceil().max(0.0) as i32,
        }
    };
    let _ = block_left;

    Ok(TitlePlateDrawList {
        schema: TITLE_PLATE_SCHEMA.into(),
        template_id: plate.template_id.clone(),
        frame,
        fps_num: fps.num.max(1),
        fps_den: fps.den.max(1),
        width,
        height,
        active,
        alpha,
        offset_y_micro: offset_micro,
        language: plate.language.clone(),
        lines,
        ops,
        bbox,
        style: TitlePlateRasterStyle {
            shadow_alpha: plate.style.shadow_alpha,
            shadow_blur_px: plate.style.shadow_blur_px,
            shadow_offset_y_px: plate.style.shadow_offset_y_px,
            outline_width_px: plate.style.outline_width_px,
            outline_alpha: plate.style.outline_alpha,
            outline_color,
            scrim_alpha: plate.style.backdrop_scrim_alpha,
            scrim_padding_px: plate.style.backdrop_scrim_padding_px,
            scrim_radius_px: plate.style.backdrop_scrim_radius_px,
        },
        safe_zone_percent: rules.safe_zone_percent,
    })
}

/// Rasterizer: DrawList -> straight RGBA (deterministic).
pub fn rasterize_title_plate_draw_list(draw: &TitlePlateDrawList) -> Result<Vec<u8>, String> {
    let width = draw.width;
    let height = draw.height;
    if width == 0 || height == 0 {
        return Err("title plate canvas dimensions must be non-zero".into());
    }
    if !draw.active || draw.alpha == 0 || draw.ops.is_empty() {
        return Ok(vec![0u8; (width as usize) * (height as usize) * 4]);
    }
    let font = resolve_title_plate_font()?;
    #[cfg(target_os = "macos")]
    {
        let ops: Vec<ct::RasterOp<'_>> = draw
            .ops
            .iter()
            .map(|op| ct::RasterOp {
                text: op.text.as_str(),
                x_px: op.x_px,
                baseline_y_px: op.baseline_y_px,
                font_size_px: op.font_size_px,
                color: op.color,
                alpha: op.alpha,
            })
            .collect();
        let scrim_rect = if draw.style.scrim_alpha > 0 && draw.bbox.w > 0 && draw.bbox.h > 0 {
            let pad = draw.style.scrim_padding_px.max(0.0);
            let sx = (draw.bbox.x as f64 - pad).max(0.0);
            let sy = (draw.bbox.y as f64 - pad).max(0.0);
            let sw = (draw.bbox.w as f64 + pad * 2.0).min(width as f64 - sx);
            let sh = (draw.bbox.h as f64 + pad * 2.0).min(height as f64 - sy);
            Some(([sx, sy, sw, sh], draw.style.scrim_radius_px))
        } else {
            None
        };
        ct::rasterize_ops(
            width,
            height,
            &ops,
            &font.font_path,
            draw.style.shadow_alpha,
            draw.style.shadow_blur_px,
            draw.style.shadow_offset_y_px,
            draw.style.outline_width_px,
            draw.style.outline_alpha,
            draw.style.outline_color,
            scrim_rect,
            draw.style.scrim_alpha,
        )
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (width, height);
        // Never silently substitute a bitmap/block font: title plates require the
        // bundled Noto Serif KR rasterized through CoreText.
        Err("title plate rasterizer requires macOS CoreText; refusing silent bitmap fallback".into())
    }
}

/// Shared preview/output entry point without PNG encoding: frame -> DrawList -> RGBA.
/// This is the exact function used by both the preview compositor and FFmpeg output.
pub fn render_title_plate_frame_rgba(
    plate: &TitlePlatePlate,
    frame: i64,
    width: u32,
    height: u32,
    fps: Fps,
) -> Result<TitlePlateFrame, String> {
    let draw = evaluate_title_plate_frame(plate, frame, width, height, fps)?;
    let rgba = rasterize_title_plate_draw_list(&draw)?;
    let font = resolve_title_plate_font()?;
    let rgba_sha256 = sha256_hex(&rgba);
    Ok(TitlePlateFrame {
        schema: TITLE_PLATE_SCHEMA.into(),
        template_id: draw.template_id.clone(),
        frame,
        fps_num: draw.fps_num,
        fps_den: draw.fps_den,
        width,
        height,
        active: draw.active,
        alpha: draw.alpha,
        offset_y_micro: draw.offset_y_micro,
        offset_y_px: draw.offset_y_micro as f64 / 1_000_000.0,
        rgba_sha256,
        draw_list_hash: draw.draw_list_hash(),
        png_sha256: String::new(),
        bbox: draw.bbox,
        lines: draw.lines.clone(),
        font_id: font.font_id,
        font_path: font.font_path,
        font_sha256: font.font_sha256,
        rgba,
        png_bytes: Vec::new(),
    })
}

/// Same shared RGBA path plus lossless PNG bytes (used by preview/API responses).
pub fn render_title_plate_frame(
    plate: &TitlePlatePlate,
    frame: i64,
    width: u32,
    height: u32,
    fps: Fps,
) -> Result<TitlePlateFrame, String> {
    let mut frame = render_title_plate_frame_rgba(plate, frame, width, height, fps)?;
    let png_bytes = crate::subtitle_png::encode_rgba_png(width, height, &frame.rgba)?;
    frame.png_sha256 = sha256_hex(&png_bytes);
    frame.png_bytes = png_bytes;
    Ok(frame)
}

pub fn frame_hash_only(frame: &TitlePlateFrame) -> TitlePlateFrameHash {
    TitlePlateFrameHash {
        frame: frame.frame,
        active: frame.active,
        alpha: frame.alpha,
        offset_y_px: frame.offset_y_px,
        rgba_sha256: frame.rgba_sha256.clone(),
        draw_list_hash: frame.draw_list_hash.clone(),
    }
}

/// Deterministic Korean copy-review hook (번역투·AI 말투 휴리스틱).
/// 실제 승인은 `hooks.copyReview.status = "approved"` 로 기록한다.
pub fn ko_copy_lint(text: &str) -> Vec<String> {
    const AI_PHRASES: [&str; 14] = [
        "특별한 순간",
        "소중한 기억",
        "잊지 못할",
        "완벽한 하루",
        "함께하는 순간",
        "어우러진",
        "빛나는 순간",
        "행복한 시작",
        "평생을 함께",
        "가장 아름다운",
        "우리의 이야기",
        "새로운 시작",
        "영원히 기억",
        "함께 만들어",
    ];
    let mut issues = Vec::new();
    for p in AI_PHRASES {
        if text.contains(p) {
            issues.push(format!("AI 말투 후보: '{p}'"));
        }
    }
    if text.contains("되어지") || text.contains("에 의해") {
        issues.push("번역투 후보: 피동 표현".into());
    }
    issues
}

pub fn validate_title_plate(
    plate: &TitlePlatePlate,
    width: u32,
    height: u32,
    background_hex: Option<&str>,
) -> TitlePlateValidationReport {
    let plate = plate.clone().normalized();
    let mut errors: Vec<TitlePlateValidationIssue> = Vec::new();
    let mut warnings: Vec<TitlePlateValidationIssue> = Vec::new();
    let mut checks: Vec<TitlePlateValidationCheck> = Vec::new();
    let push_check = |checks: &mut Vec<TitlePlateValidationCheck>, id: &str, passed: bool, detail: String| {
        checks.push(TitlePlateValidationCheck {
            id: id.into(),
            passed,
            detail,
        });
    };
    let mut err = |code: &str, message: String, path: &str| {
        errors.push(TitlePlateValidationIssue {
            severity: "error".into(),
            code: code.into(),
            message,
            path: path.into(),
        });
    };
    let mut warn = |code: &str, message: String, path: &str| {
        warnings.push(TitlePlateValidationIssue {
            severity: "warning".into(),
            code: code.into(),
            message,
            path: path.into(),
        });
    };

    if width == 0 || height == 0 {
        err(
            "TITLEPLATE_CANVAS_INVALID",
            "canvas width/height must be non-zero".into(),
            "$.canvas",
        );
    }
    let orientation = if height > width { "portrait" } else { "landscape" };

    if plate.template_id != TITLE_PLATE_TEMPLATE_ID {
        err(
            "TITLEPLATE_TEMPLATE_UNSUPPORTED",
            format!(
                "unsupported template id '{}' (expected {})",
                plate.template_id, TITLE_PLATE_TEMPLATE_ID
            ),
            "$.templateId",
        );
    }
    push_check(
        &mut checks,
        "template",
        plate.template_id == TITLE_PLATE_TEMPLATE_ID,
        plate.template_id.clone(),
    );

    let rules = match language_rules(&plate.language) {
        Some(r) => {
            push_check(&mut checks, "language", true, plate.language.clone());
            r
        }
        None => {
            err(
                "TITLEPLATE_LANGUAGE_UNSUPPORTED",
                format!("unsupported language '{}' (expected ko|en|ja)", plate.language),
                "$.language",
            );
            push_check(&mut checks, "language", false, plate.language.clone());
            language_rules("ko").unwrap()
        }
    };

    let groom = plate.fields.groom_name.trim();
    let bride = plate.fields.bride_name.trim();
    let date = plate.fields.date.trim();
    for (field, value, path) in [
        ("groomName", groom, "$.fields.groomName"),
        ("brideName", bride, "$.fields.brideName"),
        ("date", date, "$.fields.date"),
    ] {
        if value.is_empty() {
            err(
                "TITLEPLATE_FIELD_REQUIRED",
                format!("field '{field}' is required"),
                path,
            );
        } else if value.chars().count() > 80 {
            err(
                "TITLEPLATE_FIELD_TOO_LONG",
                format!("field '{field}' must be <= 80 characters"),
                path,
            );
        } else if value.chars().any(|c| c.is_control()) {
            err(
                "TITLEPLATE_FIELD_CONTROL_CHAR",
                format!("field '{field}' contains control characters"),
                path,
            );
        }
    }
    push_check(
        &mut checks,
        "fields",
        !groom.is_empty() && !bride.is_empty() && !date.is_empty(),
        format!("groom={groom} bride={bride} date={date}"),
    );

    let font_size = plate.style.font_size_px;
    if !(8.0..=240.0).contains(&font_size) || !font_size.is_finite() {
        err(
            "TITLEPLATE_FONT_SIZE_RANGE",
            format!("fontSizePx must be 8..=240, got {font_size}"),
            "$.style.fontSizePx",
        );
    }
    let color = match parse_hex_color(&plate.style.color) {
        Some(c) => {
            push_check(&mut checks, "color", true, plate.style.color.clone());
            c
        }
        None => {
            err(
                "TITLEPLATE_COLOR_INVALID",
                format!("invalid color '{}' (expected #rrggbb)", plate.style.color),
                "$.style.color",
            );
            push_check(&mut checks, "color", false, plate.style.color.clone());
            [255, 255, 255]
        }
    };
    if !plate.style.position.x.is_finite()
        || !plate.style.position.y.is_finite()
        || !(0.0..=1.0).contains(&plate.style.position.x)
        || !(0.0..=1.0).contains(&plate.style.position.y)
    {
        err(
            "TITLEPLATE_POSITION_RANGE",
            format!(
                "position x/y must be 0..=1, got ({}, {})",
                plate.style.position.x, plate.style.position.y
            ),
            "$.style.position",
        );
    }
    let anim = &plate.animation;
    if anim.start_frame < 0 {
        err(
            "TITLEPLATE_START_FRAME_INVALID",
            format!("startFrame must be >= 0, got {}", anim.start_frame),
            "$.animation.startFrame",
        );
    }
    if anim.duration_frames <= 0 {
        err(
            "TITLEPLATE_DURATION_INVALID",
            format!("durationFrames must be > 0, got {}", anim.duration_frames),
            "$.animation.durationFrames",
        );
    }
    if anim.fade_in_frames < 0 || anim.fade_out_frames < 0 {
        err(
            "TITLEPLATE_FADE_INVALID",
            "fadeInFrames/fadeOutFrames must be >= 0".into(),
            "$.animation",
        );
    }
    if anim.start_frame > MAX_START_FRAME {
        err(
            "TITLEPLATE_START_FRAME_RANGE",
            format!("startFrame must be <= {MAX_START_FRAME}, got {}", anim.start_frame),
            "$.animation.startFrame",
        );
    }
    if anim.duration_frames > MAX_DURATION_FRAMES {
        err(
            "TITLEPLATE_DURATION_RANGE",
            format!("durationFrames must be <= {MAX_DURATION_FRAMES}, got {}", anim.duration_frames),
            "$.animation.durationFrames",
        );
    }
    let fade_sum = anim.fade_in_frames.saturating_add(anim.fade_out_frames);
    if fade_sum > anim.duration_frames.max(0) {
        err(
            "TITLEPLATE_FADE_EXCEEDS_DURATION",
            format!(
                "fadeInFrames + fadeOutFrames ({fade_sum}) must be <= durationFrames ({})",
                anim.duration_frames
            ),
            "$.animation",
        );
    }
    if anim.duration_frames > 0 && anim.duration_frames <= MAX_DURATION_FRAMES {
        let start = anim.start_frame;
        let end = start.saturating_add(anim.duration_frames);
        let has_visible = (start..end)
            .any(|f| compute_alpha_and_offset(&plate, f).is_some_and(|(a, _)| a > 0));
        if !has_visible {
            err(
                "TITLEPLATE_NO_VISIBLE_FRAME",
                "animation has no frame with alpha > 0 (fade frames cover the whole duration)".into(),
                "$.animation",
            );
        }
    }
    if !anim.move_from_y_px.is_finite() || !anim.move_out_y_px.is_finite() {
        err(
            "TITLEPLATE_MOVE_INVALID",
            "moveFromYPx/moveOutYPx must be finite".into(),
            "$.animation",
        );
    }
    if !matches!(anim.easing.as_str(), "linear" | "ease_out_quad") {
        err(
            "TITLEPLATE_EASING_UNSUPPORTED",
            format!("unsupported easing '{}'", anim.easing),
            "$.animation.easing",
        );
    }
    push_check(
        &mut checks,
        "animation",
        anim.start_frame >= 0
            && anim.start_frame <= MAX_START_FRAME
            && anim.duration_frames > 0
            && anim.duration_frames <= MAX_DURATION_FRAMES
            && anim.fade_in_frames >= 0
            && anim.fade_out_frames >= 0
            && anim.fade_in_frames.saturating_add(anim.fade_out_frames) <= anim.duration_frames.max(0),
        format!(
            "start={} duration={} fadeIn={} fadeOut={} moveFrom={} moveOut={}",
            anim.start_frame,
            anim.duration_frames,
            anim.fade_in_frames,
            anim.fade_out_frames,
            anim.move_from_y_px,
            anim.move_out_y_px
        ),
    );

    // Font absolute binding (hard error, no silent fallback).
    let font = match resolve_title_plate_font() {
        Ok(f) => {
            push_check(
                &mut checks,
                "fontBinding",
                true,
                format!("{} @ {}", f.font_id, f.font_path),
            );
            Some(f)
        }
        Err(e) => {
            err("TITLEPLATE_FONT_BINDING", e.clone(), "$.font");
            push_check(&mut checks, "fontBinding", false, e);
            None
        }
    };

    let mut lines = Vec::new();
    let mut bbox = TitlePlateBox {
        x: 0,
        y: 0,
        w: 0,
        h: 0,
    };
    let mut missing_glyphs_all: Vec<char> = Vec::new();
    if width > 0 && height > 0 {
        let fps = Fps { num: 30, den: 1 };
        let dur = anim.duration_frames.max(1);
        let sample_frames = [
            anim.start_frame,
            anim.start_frame.saturating_add(anim.fade_in_frames.clamp(0, dur - 1)),
            anim.start_frame.saturating_add(dur / 2),
            anim.start_frame.saturating_add(dur - 1),
        ];
        let mut union: Option<TitlePlateBox> = None;
        for frame in sample_frames {
            match evaluate_title_plate_frame(&plate, frame, width, height, fps) {
                Ok(draw) => {
                    if lines.is_empty() {
                        lines = draw.lines.clone();
                    }
                    union = Some(match union {
                        None => draw.bbox.clone(),
                        Some(prev) => {
                            let x0 = prev.x.min(draw.bbox.x);
                            let y0 = prev.y.min(draw.bbox.y);
                            let x1 = (prev.x + prev.w).max(draw.bbox.x + draw.bbox.w);
                            let y1 = (prev.y + prev.h).max(draw.bbox.y + draw.bbox.h);
                            TitlePlateBox {
                                x: x0,
                                y: y0,
                                w: (x1 - x0).max(0),
                                h: (y1 - y0).max(0),
                            }
                        }
                    });
                }
                Err(e) => err("TITLEPLATE_LAYOUT", e, "$.fields"),
            }
        }
        if let Some(u) = union {
            bbox = u;
        }
        if let Some(f) = &font {
            let text = format!(
                "{}\n{}",
                title_text_for(&plate),
                plate.fields.date.trim()
            );
            match missing_glyphs(&text, &f.font_path, font_size) {
                Ok(m) => missing_glyphs_all = m,
                Err(e) => err("TITLEPLATE_GLYPH_CHECK", e, "$.fields"),
            }
        }
    }
    if !missing_glyphs_all.is_empty() {
        let list: String = missing_glyphs_all.iter().collect();
        err(
            "TITLEPLATE_MISSING_GLYPH",
            format!("missing glyphs in bound font: {list}"),
            "$.fields",
        );
    }
    push_check(
        &mut checks,
        "glyphs",
        missing_glyphs_all.is_empty(),
        format!("missing={}", missing_glyphs_all.len()),
    );
    push_check(
        &mut checks,
        "lineBreak",
        !lines.is_empty(),
        format!(
            "rule={} lines={} ({})",
            rules.line_break_rule,
            lines.len(),
            lines.join(" | ")
        ),
    );

    let pct = rules.safe_zone_percent;
    let safe_x = (width as i32 * pct) / 100;
    let safe_y = (height as i32 * pct) / 100;
    let safe = TitlePlateBox {
        x: safe_x,
        y: safe_y,
        w: (width as i32 - safe_x * 2).max(0),
        h: (height as i32 - safe_y * 2).max(0),
    };
    let glyph_margin = (plate.style.outline_width_px.max(0.0)
        + plate.style.shadow_blur_px.max(0.0)
        + plate.style.shadow_offset_y_px.abs())
    .ceil() as i32;
    let padded_x = bbox.x - glyph_margin;
    let padded_y = bbox.y - glyph_margin;
    let padded_w = bbox.w + glyph_margin * 2;
    let padded_h = bbox.h + glyph_margin * 2;
    let inside_safe = bbox.w == 0
        || (padded_x >= safe.x - 1
            && padded_y >= safe.y - 1
            && padded_x + padded_w <= safe.x + safe.w + 1
            && padded_y + padded_h <= safe.y + safe.h + 1);
    if !inside_safe {
        err(
            "TITLEPLATE_SAFE_ZONE",
            format!(
                "title box ({},{},{},{}) + glyph margin {glyph_margin}px is outside {}% safe zone ({},{},{},{})",
                bbox.x, bbox.y, bbox.w, bbox.h, pct, safe.x, safe.y, safe.w, safe.h
            ),
            "$.style.position",
        );
    }
    push_check(
        &mut checks,
        "safeZone",
        inside_safe,
        format!(
            "safe={}% box=({},{},{},{}) safeBox=({},{},{},{})",
            pct, bbox.x, bbox.y, bbox.w, bbox.h, safe.x, safe.y, safe.w, safe.h
        ),
    );

    let min_font = if orientation == "portrait" {
        rules.min_font_px_portrait
    } else {
        rules.min_font_px_landscape
    };
    if font_size < min_font {
        err(
            "TITLEPLATE_MIN_FONT_SIZE",
            format!(
                "fontSizePx {font_size} is below {orientation} minimum {min_font} for {}",
                rules.language
            ),
            "$.style.fontSizePx",
        );
    }
    let date_font = (font_size * 0.52).round();
    if orientation == "portrait" && date_font < rules.min_date_font_px_portrait {
        err(
            "TITLEPLATE_DATE_FONT_SMALL",
            format!(
                "date font {date_font}px is below portrait minimum {}px",
                rules.min_date_font_px_portrait
            ),
            "$.style.fontSizePx",
        );
    }
    push_check(
        &mut checks,
        "minFontSize",
        font_size >= min_font,
        format!("font={font_size}px min={min_font}px orientation={orientation}"),
    );

    let bg_hex = background_hex
        .map(str::to_string)
        .unwrap_or_else(|| plate.style.contrast_background_hex.clone());
    let bg_rgb = match parse_hex_color(&bg_hex) {
        Some(c) => c,
        None => {
            err(
                "TITLEPLATE_BACKGROUND_INVALID",
                format!("invalid contrast background '{}' (expected #rrggbb)", bg_hex),
                "$.style.contrastBackgroundHex",
            );
            [0, 0, 0]
        }
    };
    let ratio = contrast_ratio(color, bg_rgb);
    let contrast_ok = ratio + 1e-9 >= rules.min_contrast_ratio;
    if !contrast_ok {
        err(
            "TITLEPLATE_CONTRAST_LOW",
            format!(
                "contrast ratio {:.2} is below {:.2} against {}",
                ratio, rules.min_contrast_ratio, bg_hex
            ),
            "$.style.color",
        );
    }
    if background_hex.is_none()
        && bg_hex.eq_ignore_ascii_case("#000000")
        && plate.style.backdrop_scrim_alpha < 64
    {
        warn(
            "TITLEPLATE_CONTRAST_BACKGROUND_ASSUMED",
            "contrast was checked against assumed #000000; pass backgroundHex with the actual frame background for a strict check".into(),
            "$.style.color",
        );
    }
    push_check(
        &mut checks,
        "contrast",
        contrast_ok,
        format!(
            "ratio={:.2} min={:.2} bg={bg_hex}",
            ratio, rules.min_contrast_ratio
        ),
    );

    // Korean copy review hook (input-stage lint; warning only).
    let copy_text = format!("{} {} {}", groom, bride, date);
    let copy_issues = if plate.language == "ko" && plate.hooks.copy_review.enabled {
        ko_copy_lint(&copy_text)
    } else {
        Vec::new()
    };
    if !copy_issues.is_empty()
        && plate.hooks.copy_review.status != "approved"
        && plate.hooks.copy_review.status != "not_required"
    {
        warn(
            "TITLEPLATE_KO_COPY_REVIEW",
            format!(
                "한국어 문안 검수 후보: {} (status={})",
                copy_issues.join("; "),
                plate.hooks.copy_review.status
            ),
            "$.hooks.copyReview",
        );
    }
    let copy_review = json!({
        "enabled": plate.hooks.copy_review.enabled,
        "checker": plate.hooks.copy_review.checker,
        "status": plate.hooks.copy_review.status,
        "issues": copy_issues,
        "approved": plate.hooks.copy_review.status == "approved" || copy_issues.is_empty(),
    });

    // Sync slots contract validation (data contract for PT01; driving follows).
    let sync = &plate.hooks.sync;
    if sync.beat.enabled {
        if let Some(bpm) = sync.beat.bpm
            && (!bpm.is_finite() || bpm <= 0.0)
        {
            err(
                "TITLEPLATE_SYNC_BEAT_INVALID",
                "beat.bpm must be > 0".into(),
                "$.hooks.sync.beat.bpm",
            );
        }
        for w in sync.beat.markers.windows(2) {
            if w[1] < w[0] {
                err(
                    "TITLEPLATE_SYNC_BEAT_ORDER",
                    "beat.markers must be non-decreasing".into(),
                    "$.hooks.sync.beat.markers",
                );
                break;
            }
        }
    }
    if sync.lyrics.enabled {
        if !SUPPORTED_LANGUAGES.contains(&sync.lyrics.language.as_str()) {
            err(
                "TITLEPLATE_SYNC_LYRICS_LANGUAGE",
                format!("unsupported lyrics language '{}'", sync.lyrics.language),
                "$.hooks.sync.lyrics.language",
            );
        }
        for (i, s) in sync.lyrics.syllables.iter().enumerate() {
            if s.end_frame <= s.start_frame || s.start_frame < 0 {
                err(
                    "TITLEPLATE_SYNC_LYRICS_RANGE",
                    format!("syllable[{i}] requires 0 <= startFrame < endFrame"),
                    "$.hooks.sync.lyrics.syllables",
                );
            }
        }
    }
    let sync_contract = json!({
        "beat": sync.beat,
        "lyrics": sync.lyrics,
        "drivingEnabled": false,
        "note": "PT01 data contract only; frame driving follows in the next slice",
    });

    let production = serde_json::to_value(&plate.hooks.production).unwrap_or(Value::Null);

    let valid = errors.is_empty();
    TitlePlateValidationReport {
        valid,
        template_id: plate.template_id.clone(),
        language: plate.language.clone(),
        canvas: [width, height],
        orientation: orientation.into(),
        font_id: font.as_ref().map(|f| f.font_id.clone()).unwrap_or_default(),
        font_path: font.as_ref().map(|f| f.font_path.clone()).unwrap_or_default(),
        font_sha256: font.as_ref().map(|f| f.font_sha256.clone()).unwrap_or_default(),
        lines,
        bbox: bbox,
        safe_zone: safe,
        safe_zone_percent: pct,
        contrast_ratio: ratio,
        contrast_background: bg_hex.clone(),
        min_font_px: min_font,
        font_size_px: font_size,
        errors,
        warnings,
        checks,
        copy_review,
        sync_contract,
        production,
    }
}

pub fn template_catalog() -> Vec<Value> {
    vec![describe_template(TITLE_PLATE_TEMPLATE_ID).unwrap_or(Value::Null)]
}

pub fn describe_template(template_id: &str) -> Option<Value> {
    if template_id.trim() != TITLE_PLATE_TEMPLATE_ID {
        return None;
    }
    let packs: Vec<Value> = SUPPORTED_LANGUAGES
        .iter()
        .filter_map(|lang| language_rules(lang))
        .map(|r| serde_json::to_value(r).unwrap_or(Value::Null))
        .collect();
    let default_plate = TitlePlatePlate {
        id: "wedding-title-classic".into(),
        fields: TitlePlateFields {
            groom_name: "민준".into(),
            bride_name: "서연".into(),
            date: "2027-05-22".into(),
        },
        ..TitlePlatePlate::default()
    };
    Some(json!({
        "id": TITLE_PLATE_TEMPLATE_ID,
        "name": "웨딩 타이틀 · 클래식",
        "nameEn": "Wedding Title · Classic",
        "nameJa": "ウェディングタイトル · クラシック",
        "family": "wedding.title",
        "version": 1,
        "schema": TITLE_PLATE_SCHEMA,
        "provenance": {
            "concept": "frame-deterministic data template (concept-level general principle only)",
            "implementation": "Montacut original: Frame Evaluator -> DrawList -> Rasterizer -> RGBA",
            "externalCodeCopied": false
        },
        "renderer": {
            "evaluator": "montacut.frame_evaluator.v1",
            "pipeline": ["FrameEvaluator", "DrawList", "Rasterizer", "RGBA"],
            "previewOutputParity": "shared-rgba-overlay",
            "timeModel": "frame-index, rational fps, half-open [startFrame, startFrame+durationFrames)",
            "forbiddenDependencies": ["previousFrameState", "systemClock", "randomness"],
            "fontBinding": {
                "family": TITLE_PLATE_FONT_FAMILY,
                "mode": "absolute-bundled-file",
                "fallback": "error"
            }
        },
        "fields": [
            {"name": "groomName", "type": "string", "required": true, "maxLength": 80,
             "labels": {"ko": "신랑 이름", "en": "Groom name", "ja": "新郎の名前"}},
            {"name": "brideName", "type": "string", "required": true, "maxLength": 80,
             "labels": {"ko": "신부 이름", "en": "Bride name", "ja": "新婦の名前"}},
            {"name": "date", "type": "string", "required": true, "maxLength": 80,
             "labels": {"ko": "날짜", "en": "Date", "ja": "日付"}}
        ],
        "style": {
            "fontSizePx": {"default": DEFAULT_FONT_SIZE_PX, "min": 8, "max": 240},
            "color": {"default": DEFAULT_COLOR, "format": "#rrggbb"},
            "position": {"x": {"default": 0.5, "min": 0, "max": 1}, "y": {"default": 0.66, "min": 0, "max": 1}},
            "shadowAlpha": {"default": 115},
            "outlineWidthPx": {"default": 0.8},
            "backdropScrimAlpha": {"default": 160},
            "backdropScrimPaddingPx": {"default": 18},
            "backdropScrimRadiusPx": {"default": 16}
        },
        "animation": {
            "startFrame": {"default": DEFAULT_START_FRAME, "min": 0},
            "durationFrames": {"default": DEFAULT_DURATION_FRAMES, "min": 1},
            "fadeInFrames": {"default": DEFAULT_FADE_IN_FRAMES, "min": 0},
            "fadeOutFrames": {"default": DEFAULT_FADE_OUT_FRAMES, "min": 0},
            "moveFromYPx": {"default": DEFAULT_MOVE_FROM_Y_PX},
            "moveOutYPx": {"default": DEFAULT_MOVE_OUT_Y_PX},
            "easing": {"default": "ease_out_quad", "values": ["linear", "ease_out_quad"]},
            "interval": "half-open [startFrame, startFrame + durationFrames)"
        },
        "languagePacks": packs,
        "syncSlots": {
            "beat": {"enabled": false, "bpm": null, "offsetFrames": 0, "markers": []},
            "lyrics": {"enabled": false, "language": "ko", "highlight": "syllable", "syllables": []},
            "note": "PT01 data contract only; beat/lyrics driving follows"
        },
        "hooks": {
            "copyReview": {"enabled": true, "checker": "montacut.ko.copy_review.v1", "status": "not_run"},
            "productionBinding": {
                "cutState": "workflow.cut.state",
                "approval": "workflow.deliver.done",
                "subtitleCopy": "wedding.subtitle.text"
            }
        },
        "defaults": default_plate,
        "commands": {
            "api": {
                "state": "GET /api/titleplate/state",
                "action": "POST /api/titleplate/action",
                "recipe": "POST /api/titleplate/recipe"
            },
            "mcpTool": "montacut.titleplate",
            "actions": ["list", "describe", "validate", "create", "update", "remove", "activate", "preview", "hashes", "render", "save", "reopen"]
        }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_plate() -> TitlePlatePlate {
        TitlePlatePlate {
            id: "pt_test".into(),
            name: "테스트".into(),
            fields: TitlePlateFields {
                groom_name: "김민준".into(),
                bride_name: "이서연".into(),
                date: "2027-05-22".into(),
            },
            ..TitlePlatePlate::default()
        }
    }

    #[test]
    fn frame_interval_is_half_open_and_deterministic() {
        let plate = sample_plate();
        let fps = Fps { num: 30, den: 1 };
        let f0 = render_title_plate_frame(&plate, 0, 640, 360, fps).unwrap();
        assert!(f0.active);
        assert_eq!(f0.alpha, 0);
        let f7 = render_title_plate_frame(&plate, 7, 640, 360, fps).unwrap();
        let f7b = render_title_plate_frame(&plate, 7, 640, 360, fps).unwrap();
        assert_eq!(f7.alpha, 119);
        assert_eq!(f7.rgba_sha256, f7b.rgba_sha256);
        assert_eq!(f7.draw_list_hash, f7b.draw_list_hash);
        let f14 = render_title_plate_frame(&plate, 14, 640, 360, fps).unwrap();
        assert_eq!(f14.alpha, 238);
        let f15 = render_title_plate_frame(&plate, 15, 640, 360, fps).unwrap();
        assert_eq!(f15.alpha, 255);
        assert_eq!(f15.offset_y_micro, 0);
        let f134 = render_title_plate_frame(&plate, 134, 640, 360, fps).unwrap();
        assert_eq!(f134.alpha, 255);
        let f135 = render_title_plate_frame(&plate, 135, 640, 360, fps).unwrap();
        assert_eq!(f135.alpha, 238);
        let f149 = render_title_plate_frame(&plate, 149, 640, 360, fps).unwrap();
        assert_eq!(f149.alpha, 0);
        let f150 = render_title_plate_frame(&plate, 150, 640, 360, fps).unwrap();
        assert!(!f150.active);
        assert_eq!(f150.alpha, 0);
    }

    #[test]
    fn korean_eojeol_wrap_keeps_particle_and_names_intact() {
        let rules = language_rules("ko").unwrap();
        let mut measure = |s: &str| s.chars().count() as f64 * 10.0;
        let lines = wrap_title_text(
            "김민준 · 이서연",
            80.0,
            &rules,
            &mut measure,
        );
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0], "김민준");
        assert_eq!(lines[1], "이서연");
        assert!(lines.iter().all(|l| !l.starts_with('·') && !l.ends_with('·')), "{lines:?}");
        let lines2 = wrap_title_text("김민준이 이서연에게", 60.0, &rules, &mut measure);
        assert!(lines2.iter().any(|l| l.contains("김민준이") || l == "김민준이"));
        for l in &lines2 {
            assert!(!l.starts_with("이서연에게") || l == "이서연에게");
        }
    }

    #[test]
    fn couple_names_split_at_separator_before_breaking_names() {
        let rules = language_rules("ko").unwrap();
        let mut measure = |s: &str| s.chars().count() as f64 * 10.0;
        let full = "알렉산더 콘스탄틴 김민준 · 세라 엘리자베스 박이서연";
        let lines = wrap_title_text(full, 200.0, &rules, &mut measure);
        assert_eq!(lines.len(), 2, "{lines:?}");
        assert!(lines[0].contains("알렉산더") && lines[0].contains("김민준"), "{lines:?}");
        assert!(!lines[0].contains("세라"), "{lines:?}");
        assert!(lines[1].contains("세라") && lines[1].contains("박이서연"), "{lines:?}");
        assert!(!lines[1].contains("알렉산더"), "{lines:?}");
        assert!(lines.iter().all(|l| !l.ends_with('·') && !l.starts_with('·')), "{lines:?}");
        // A single name wider than a line may split; the other name stays intact.
        let long_name = "가나다라마바사아자차카타파하에게";
        let text = format!("{long_name} · 이서연");
        let lines2 = wrap_title_text(&text, 100.0, &rules, &mut measure);
        assert!(lines2.len() >= 3, "{lines2:?}");
        assert_eq!(lines2.last().map(String::as_str), Some("이서연"), "{lines2:?}");
        assert!(lines2.iter().all(|l| !l.contains("이서연") || l == "이서연"), "{lines2:?}");
    }

    #[test]
    fn validate_passes_default_and_fails_safe_zone_or_contrast() {
        let plate = sample_plate();
        let rep = validate_title_plate(&plate, 1920, 1080, None);
        assert!(rep.valid, "errors: {:?}", rep.errors);
        assert_eq!(rep.safe_zone_percent, 15);
        assert!(rep.contrast_ratio > 20.0);
        assert!(rep.font_path.ends_with("NotoSerifKR-Medium.ttf"));
        assert!(std::path::Path::new(&rep.font_path).is_absolute());
        assert!((plate.style.position.y - 0.66).abs() < 1e-9);
        assert!(plate.style.backdrop_scrim_alpha >= 64);
        assert!(!rep.warnings.iter().any(|w| w.code == "TITLEPLATE_CONTRAST_BACKGROUND_ASSUMED"));

        let mut bad = plate.clone();
        bad.style.color = "#101010".into();
        let rep = validate_title_plate(&bad, 1920, 1080, Some("#000000"));
        assert!(!rep.valid);
        assert!(rep.errors.iter().any(|e| e.code == "TITLEPLATE_CONTRAST_LOW"));

        let mut out = plate.clone();
        out.style.position.x = 0.01;
        out.style.position.y = 0.01;
        let rep = validate_title_plate(&out, 1920, 1080, None);
        assert!(!rep.valid);
        assert!(rep.errors.iter().any(|e| e.code == "TITLEPLATE_SAFE_ZONE"));
    }

    #[test]
    fn portrait_korean_min_size_and_safe_zone_enforced() {
        let mut plate = sample_plate();
        plate.style.font_size_px = 30.0;
        let rep = validate_title_plate(&plate, 1080, 1920, None);
        assert!(!rep.valid);
        assert!(rep.errors.iter().any(|e| e.code == "TITLEPLATE_MIN_FONT_SIZE"));
        plate.style.font_size_px = 64.0;
        let rep = validate_title_plate(&plate, 1080, 1920, None);
        assert!(rep.valid, "{:?}", rep.errors);
    }

    #[test]
    fn long_korean_eojeol_keeps_particle_at_break_boundary() {
        let rules = language_rules("ko").unwrap();
        let mut measure = |s: &str| s.chars().count() as f64 * 10.0;
        let lines = wrap_title_text("가나다라마바사아자차카타파하에게", 150.0, &rules, &mut measure);
        assert_eq!(lines.len(), 2);
        assert!(lines[1].ends_with("에게"));
        assert!(lines.iter().all(|l| l.chars().count() * 10 <= 150));
    }

    #[test]
    fn contrast_uses_saved_background_hex_when_not_overridden() {
        let mut plate = sample_plate();
        plate.style.color = "#000000".into();
        plate.style.contrast_background_hex = "#ffffff".into();
        let rep = validate_title_plate(&plate, 1920, 1080, None);
        assert!(rep.valid, "{:?}", rep.errors);
        assert_eq!(rep.contrast_background, "#ffffff");
        let rep_black = validate_title_plate(&plate, 1920, 1080, Some("#000000"));
        assert!(!rep_black.valid);
    }

    #[test]
    fn japanese_kinsoku_applies_to_character_fallback() {
        let rules = language_rules("ja").unwrap();
        let mut measure = |s: &str| s.chars().count() as f64 * 10.0;
        let lines = wrap_title_text("あいうえお、かきくけこ", 50.0, &rules, &mut measure);
        assert!(lines.iter().all(|l| !l.starts_with('、')), "{lines:?}");
        assert!(lines.iter().all(|l| l.chars().count() <= 5), "{lines:?}");
        assert_eq!(lines.concat(), "あいうえお、かきくけこ");
        let lines2 = wrap_title_text("あいうえ（かきくけこ", 50.0, &rules, &mut measure);
        assert!(lines2.iter().all(|l| !l.ends_with('（')), "{lines2:?}");
        assert_eq!(lines2.concat(), "あいうえ（かきくけこ");
    }

    #[test]
    fn huge_start_frame_does_not_panic_and_is_rejected_by_range() {
        let mut plate = sample_plate();
        plate.animation.start_frame = i64::MAX;
        let rep = validate_title_plate(&plate, 1920, 1080, None);
        assert!(!rep.valid);
        assert!(rep.errors.iter().any(|e| e.code == "TITLEPLATE_START_FRAME_RANGE"));
        let frame = render_title_plate_frame_rgba(&plate, i64::MAX, 640, 360, Fps { num: 30, den: 1 }).unwrap();
        assert!(!frame.active);
    }

    #[test]
    fn duration_range_is_bounded() {
        let mut plate = sample_plate();
        plate.animation.duration_frames = MAX_DURATION_FRAMES + 1;
        plate.animation.fade_out_frames = 15;
        let rep = validate_title_plate(&plate, 1920, 1080, None);
        assert!(!rep.valid);
        assert!(rep.errors.iter().any(|e| e.code == "TITLEPLATE_DURATION_RANGE"));
    }

    #[test]
    fn fade_covering_whole_duration_is_rejected_and_invalid_background_errors() {
        let mut plate = sample_plate();
        plate.animation.duration_frames = 2;
        plate.animation.fade_in_frames = 1;
        plate.animation.fade_out_frames = 1;
        let rep = validate_title_plate(&plate, 1920, 1080, None);
        assert!(!rep.valid);
        assert!(rep.errors.iter().any(|e| e.code == "TITLEPLATE_NO_VISIBLE_FRAME"));
        let plate2 = sample_plate();
        let rep2 = validate_title_plate(&plate2, 1920, 1080, Some("not-a-color"));
        assert!(!rep2.valid);
        assert!(rep2.errors.iter().any(|e| e.code == "TITLEPLATE_BACKGROUND_INVALID"));
    }

    #[test]
    fn moving_title_outside_safe_zone_is_rejected() {
        let mut plate = sample_plate();
        plate.animation.fade_out_frames = 15;
        plate.animation.move_out_y_px = 420.0;
        let rep = validate_title_plate(&plate, 1920, 1080, None);
        assert!(!rep.valid);
        assert!(rep.errors.iter().any(|e| e.code == "TITLEPLATE_SAFE_ZONE"));
    }

    #[test]
    fn portrait_date_font_minimum_is_enforced_as_error() {
        let mut plate = sample_plate();
        plate.style.font_size_px = 50.0;
        let rep = validate_title_plate(&plate, 1080, 1920, None);
        assert!(!rep.valid);
        assert!(rep.errors.iter().any(|e| e.code == "TITLEPLATE_DATE_FONT_SMALL"));
        plate.style.font_size_px = 60.0;
        let rep = validate_title_plate(&plate, 1080, 1920, None);
        assert!(rep.valid, "{:?}", rep.errors);
    }

    #[test]
    fn language_switch_changes_data_only() {
        let mut plate = sample_plate();
        let ko = validate_title_plate(&plate, 1920, 1080, None);
        plate.language = "en".into();
        let en = validate_title_plate(&plate, 1920, 1080, None);
        plate.language = "ja".into();
        let ja = validate_title_plate(&plate, 1920, 1080, None);
        assert_eq!(ko.safe_zone_percent, 15);
        assert_eq!(en.safe_zone_percent, 10);
        assert_eq!(ja.safe_zone_percent, 12);
        assert!(ko.valid && en.valid && ja.valid);
    }

    #[test]
    fn describe_has_no_remotion_api_names() {
        let d = describe_template(TITLE_PLATE_TEMPLATE_ID).unwrap();
        let text = serde_json::to_string(&d).unwrap().to_lowercase();
        assert!(!text.contains("remotion"));
        assert!(text.contains("wedding.title.classic.v1"));
    }
}
