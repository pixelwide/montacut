//! 미리보기 전/후 비교 분할 (사장님 지시 2026-12-24 07:49 KST).
//!
//! 미리보기 화면 전용 기능이다. 같은 타임라인 프레임을 "효과 적용 전"과
//! "적용 후" 두 번 렌더해 한 장의 PNG로 합친다. 분할선 이전(왼쪽/위)은 적용 전,
//! 이후(오른쪽/아래)는 적용 후이며, 분할선 자체는 1~2px 강조선으로 그린다.
//!
//! 이 모듈은 `/api/preview/frame.png` 경로에서만 호출된다. MP4 출력 파이프라인
//! (`/api/render/local` → `render_host`)은 이 모듈을 사용하지 않으므로 분할이
//! 출력물에 새어 나가지 않는다.
//!
//! 출력 무반영 원칙(불변):
//! - 분할 합성 결과는 미리보기 응답 본문으로만 흘러간다. 프로젝트/세션 상태,
//!   렌더 큐, `render_host`의 프레임 공급에는 전달되지 않는다.
//! - "적용 전" 렌더는 `PreviewRenderFlags::effects_bypass`로 클립 효과 스택만
//!   건너뛴 같은 프레임이며, 이 플래그의 기본값은 항상 `false`다. 따라서 출력
//!   경로가 실수로 분할 프레임을 쓰더라도 기본 렌더는 영향받지 않는다.
//! - 분할 상태는 뷰 상태(`SessionViewIntent::SetPreviewSplit`)로만 저장되고
//!   `Project`/`Timeline` 구조에는 어떤 필드도 추가하지 않는다.

use crate::overlay::RgbaImage;
use montacut_core::command::{PreviewSplitMode, PreviewSplitState};

/// 분할선 색 (따뜻한 앰버). 어두운 프레임·밝은 프레임 모두에서 보이도록 불투명.
pub const SPLIT_LINE_RGBA: [u8; 4] = [0xf2, 0xa3, 0x3c, 0xff];
/// 분할선 두께(px). 2px 미만 캔버스에서는 1px로 줄인다.
pub const SPLIT_LINE_WIDTH: u32 = 2;

/// 분할선이 놓이는 픽셀 좌표와 두께.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SplitLine {
    pub mode: PreviewSplitMode,
    pub position: u32,
    pub width: u32,
}

/// 분할이 켜져 있으면 분할선 위치를 돌려준다. 꺼져 있으면 `None`.
pub fn split_line_for(state: PreviewSplitState, width: u32, height: u32) -> Option<SplitLine> {
    let position = state.split_pixel(width, height)?;
    let span = match state.mode {
        PreviewSplitMode::LeftRight => width,
        PreviewSplitMode::TopBottom => height,
        PreviewSplitMode::Off => return None,
    };
    let width = if span <= 2 { 1 } else { SPLIT_LINE_WIDTH };
    Some(SplitLine {
        mode: state.mode,
        position,
        width,
    })
}

/// 데이터 버퍼가 짧아도 패닉하지 않도록 4바이트 픽셀을 읽는다. 모자라면 투명 처리.
fn pixel_at(data: &[u8], index: usize) -> [u8; 4] {
    match data.get(index..index.saturating_add(4)) {
        Some(p) => [p[0], p[1], p[2], p[3]],
        None => [0, 0, 0, 0],
    }
}

/// `before`(효과 적용 전)와 `after`(효과 적용 후) 프레임을 분할 합성한다.
///
/// 두 이미지 크기가 다르면 `before` 크기를 기준으로 자르거나 늘리지 않고,
/// 겹치는 영역만 사용한다(호출자는 같은 크기를 넘기는 것이 정상 경로다).
pub fn compose_split_frame(
    before: &RgbaImage,
    after: &RgbaImage,
    state: PreviewSplitState,
) -> RgbaImage {
    let width = before.width.min(after.width);
    let height = before.height.min(after.height);
    if width == 0 || height == 0 {
        // 0픽셀 캔버스에서는 분할선을 그릴 자리가 없다.
        return RgbaImage {
            width: 0,
            height: 0,
            data: Vec::new(),
        };
    }
    if !state.mode.is_active() {
        // 분할이 꺼져 있으면 "적용 후" 프레임을 그대로 돌려준다(비용 0).
        // 단 버퍼가 온전할 때만 클론한다(잘린 버퍼를 그대로 넘기지 않는다).
        let expected = (width as usize)
            .saturating_mul(height as usize)
            .saturating_mul(4);
        if before.width == after.width
            && before.height == after.height
            && after.data.len() >= expected
        {
            return after.clone();
        }
        let mut data = vec![0u8; (width as usize).saturating_mul(height as usize) * 4];
        for y in 0..height {
            let src_row = (y as usize) * (after.width as usize) * 4;
            let dst_row = (y as usize) * (width as usize) * 4;
            let row_len = (width as usize) * 4;
            // 데이터 버퍼가 잘려 있어도 패닉 대신 남은 픽셀만 복사한다.
            let avail = after.data.len().saturating_sub(src_row).min(row_len);
            if avail == 0 {
                continue;
            }
            data[dst_row..dst_row + avail].copy_from_slice(&after.data[src_row..src_row + avail]);
        }
        return RgbaImage {
            width,
            height,
            data,
        };
    }
    let line = split_line_for(state, width, height);
    let boundary = line.map(|l| l.position).unwrap_or(width / 2);
    let thickness = line.map(|l| l.width).unwrap_or(1);

    let mut out = vec![0u8; (width as usize).saturating_mul(height as usize).saturating_mul(4)];
    for y in 0..height {
        let dst_row = (y * width * 4) as usize;
        for x in 0..width {
            let dst = dst_row + (x * 4) as usize;
            let on_line = match state.mode {
                PreviewSplitMode::LeftRight => {
                    x >= boundary && x < boundary.saturating_add(thickness)
                }
                PreviewSplitMode::TopBottom => {
                    y >= boundary && y < boundary.saturating_add(thickness)
                }
                PreviewSplitMode::Off => false,
            };
            let pixel = if on_line {
                SPLIT_LINE_RGBA
            } else {
                let before_side = match state.mode {
                    PreviewSplitMode::LeftRight => x < boundary,
                    PreviewSplitMode::TopBottom => y < boundary,
                    PreviewSplitMode::Off => false,
                };
                // Each source image keeps its own row stride; using the output width for
                // both would read shifted pixels whenever their widths differ.
                let (src_data, src_width) = if before_side {
                    (&before.data, before.width)
                } else {
                    (&after.data, after.width)
                };
                let src = ((y * src_width + x) * 4) as usize;
                pixel_at(src_data, src)
            };
            out[dst..dst + 4].copy_from_slice(&pixel);
        }
    }
    RgbaImage {
        width,
        height,
        data: out,
    }
}

/// 쿼리 문자열에서 분할 상태를 읽는다. 알 수 없는 값은 `off`.
pub fn parse_split_query(mode: Option<&str>, ratio: Option<f32>) -> PreviewSplitState {
    let mode = mode.map(PreviewSplitMode::parse).unwrap_or(PreviewSplitMode::Off);
    let ratio = ratio.unwrap_or(montacut_core::command::PREVIEW_SPLIT_RATIO_DEFAULT);
    PreviewSplitState::normalized(mode, ratio)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid(width: u32, height: u32, rgba: [u8; 4]) -> RgbaImage {
        RgbaImage::new(width, height, rgba)
    }

    fn pixel(img: &RgbaImage, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * img.width + x) * 4) as usize;
        [
            img.data[i],
            img.data[i + 1],
            img.data[i + 2],
            img.data[i + 3],
        ]
    }

    #[test]
    fn left_right_split_shows_before_on_the_left_and_after_on_the_right() {
        let before = solid(10, 4, [10, 20, 30, 255]);
        let after = solid(10, 4, [200, 100, 50, 255]);
        let state = PreviewSplitState::normalized(PreviewSplitMode::LeftRight, 0.5);
        let out = compose_split_frame(&before, &after, state);
        assert_eq!(out.width, 10);
        // 왼쪽(분할선 이전)은 적용 전, 오른쪽은 적용 후.
        assert_eq!(pixel(&out, 0, 0), [10, 20, 30, 255]);
        assert_eq!(pixel(&out, 4, 0), [10, 20, 30, 255]);
        assert_eq!(pixel(&out, 5, 0), SPLIT_LINE_RGBA);
        assert_eq!(pixel(&out, 6, 0), SPLIT_LINE_RGBA);
        assert_eq!(pixel(&out, 7, 0), [200, 100, 50, 255]);
        assert_eq!(pixel(&out, 9, 0), [200, 100, 50, 255]);
    }

    #[test]
    fn top_bottom_split_shows_before_on_top_and_after_below() {
        let before = solid(4, 10, [10, 20, 30, 255]);
        let after = solid(4, 10, [200, 100, 50, 255]);
        let state = PreviewSplitState::normalized(PreviewSplitMode::TopBottom, 0.5);
        let out = compose_split_frame(&before, &after, state);
        assert_eq!(pixel(&out, 0, 0), [10, 20, 30, 255]);
        assert_eq!(pixel(&out, 0, 4), [10, 20, 30, 255]);
        assert_eq!(pixel(&out, 0, 5), SPLIT_LINE_RGBA);
        assert_eq!(pixel(&out, 0, 6), SPLIT_LINE_RGBA);
        assert_eq!(pixel(&out, 0, 7), [200, 100, 50, 255]);
        assert_eq!(pixel(&out, 0, 9), [200, 100, 50, 255]);
    }

    #[test]
    fn ratio_moves_the_divider_and_off_mode_returns_the_after_frame() {
        let before = solid(8, 2, [0, 0, 0, 255]);
        let after = solid(8, 2, [255, 255, 255, 255]);
        let state = PreviewSplitState::normalized(PreviewSplitMode::LeftRight, 0.75);
        let out = compose_split_frame(&before, &after, state);
        // ratio 0.75 → 경계 6px.
        assert_eq!(pixel(&out, 5, 0), [0, 0, 0, 255]);
        assert_eq!(pixel(&out, 6, 0), SPLIT_LINE_RGBA);

        let off = compose_split_frame(
            &before,
            &after,
            PreviewSplitState::normalized(PreviewSplitMode::Off, 0.75),
        );
        assert_eq!(pixel(&off, 0, 0), [255, 255, 255, 255]);
        assert_eq!(pixel(&off, 7, 0), [255, 255, 255, 255]);
    }

    #[test]
    fn ratio_is_clamped_so_neither_side_can_vanish() {
        let state = PreviewSplitState::normalized(PreviewSplitMode::LeftRight, 0.999);
        assert!((state.ratio - 0.95).abs() < 1e-6);
        let state = PreviewSplitState::normalized(PreviewSplitMode::TopBottom, -3.0);
        assert!((state.ratio - 0.05).abs() < 1e-6);
    }

    #[test]
    fn off_mode_returns_the_after_frame_without_stitching() {
        let before = solid(6, 3, [1, 2, 3, 255]);
        let after = solid(6, 3, [240, 241, 242, 255]);
        let out = compose_split_frame(
            &before,
            &after,
            PreviewSplitState::normalized(PreviewSplitMode::Off, 0.5),
        );
        assert_eq!((out.width, out.height), (6, 3));
        assert_eq!(pixel(&out, 0, 0), [240, 241, 242, 255]);
        assert_eq!(pixel(&out, 5, 2), [240, 241, 242, 255]);
    }

    #[test]
    fn mismatched_sizes_use_only_the_overlapping_region() {
        let before = solid(8, 4, [10, 10, 10, 255]);
        let after = solid(4, 2, [200, 200, 200, 255]);
        let state = PreviewSplitState::normalized(PreviewSplitMode::LeftRight, 0.5);
        let out = compose_split_frame(&before, &after, state);
        // 겹치는 영역 = 4x2. 늘리거나 자르지 않는다.
        assert_eq!((out.width, out.height), (4, 2));
        assert_eq!(out.data.len(), 4 * 2 * 4);
        // 경계 2px(2,3열)는 분할선, 왼쪽은 적용 전.
        assert_eq!(pixel(&out, 0, 0), [10, 10, 10, 255]);
        assert_eq!(pixel(&out, 1, 0), [10, 10, 10, 255]);
        assert_eq!(pixel(&out, 2, 0), SPLIT_LINE_RGBA);
        assert_eq!(pixel(&out, 3, 0), SPLIT_LINE_RGBA);

        // 분할이 꺼진 상태에서도 겹치는 영역만 남는다(원본 버퍼 전체를 복사하지 않는다).
        let off = compose_split_frame(
            &before,
            &after,
            PreviewSplitState::normalized(PreviewSplitMode::Off, 0.5),
        );
        assert_eq!((off.width, off.height), (4, 2));
        assert_eq!(off.data.len(), 4 * 2 * 4);
        assert_eq!(pixel(&off, 3, 1), [200, 200, 200, 255]);
    }

    #[test]
    fn mismatched_widths_read_each_source_with_its_own_row_stride() {
        // before 8x2, after 6x2 -> overlap 6x2. Every pixel encodes x/y so a wrong
        // stride (using output width for both sources) reads a visibly different pixel.
        let mut before = RgbaImage {
            width: 8,
            height: 2,
            data: vec![0u8; 8 * 2 * 4],
        };
        for y in 0..2u32 {
            for x in 0..8u32 {
                let i = ((y * 8 + x) * 4) as usize;
                before.data[i..i + 4].copy_from_slice(&[10 + x as u8, 20 + y as u8, 30, 255]);
            }
        }
        let mut after = RgbaImage {
            width: 6,
            height: 2,
            data: vec![0u8; 6 * 2 * 4],
        };
        for y in 0..2u32 {
            for x in 0..6u32 {
                let i = ((y * 6 + x) * 4) as usize;
                after.data[i..i + 4].copy_from_slice(&[100 + x as u8, 110 + y as u8, 120, 255]);
            }
        }
        let state = PreviewSplitState::normalized(PreviewSplitMode::LeftRight, 0.5);
        let out = compose_split_frame(&before, &after, state);
        assert_eq!((out.width, out.height), (6, 2));
        // boundary=3, thickness=2 -> x=3,4 line; x=0..2 before, x=5 after.
        assert_eq!(pixel(&out, 2, 1), [12, 21, 30, 255]);
        assert_eq!(pixel(&out, 3, 1), SPLIT_LINE_RGBA);
        assert_eq!(pixel(&out, 4, 1), SPLIT_LINE_RGBA);
        assert_eq!(pixel(&out, 5, 1), [105, 111, 120, 255]);
    }

    #[test]
    fn truncated_frame_data_does_not_panic() {
        // 버퍼가 모자란 프레임(0px 캔버스/부분 디코드)에서도 패닉하지 않는다.
        let before = RgbaImage {
            width: 4,
            height: 2,
            data: vec![7u8; 4],
        };
        let after = RgbaImage {
            width: 4,
            height: 2,
            data: Vec::new(),
        };
        let state = PreviewSplitState::normalized(PreviewSplitMode::LeftRight, 0.5);
        let out = compose_split_frame(&before, &after, state);
        assert_eq!((out.width, out.height), (4, 2));
        assert_eq!(out.data.len(), 4 * 2 * 4);

        let off = compose_split_frame(
            &before,
            &after,
            PreviewSplitState::normalized(PreviewSplitMode::Off, 0.5),
        );
        assert_eq!((off.width, off.height), (4, 2));
        assert_eq!(off.data.len(), 4 * 2 * 4);
    }

    #[test]
    fn empty_canvas_produces_an_empty_frame_instead_of_panicking() {
        let empty = solid(0, 0, [0, 0, 0, 0]);
        let other = solid(5, 5, [9, 9, 9, 255]);
        let state = PreviewSplitState::normalized(PreviewSplitMode::TopBottom, 0.5);
        let out = compose_split_frame(&empty, &other, state);
        assert_eq!((out.width, out.height), (0, 0));
        assert!(out.data.is_empty());
        let out = compose_split_frame(&other, &empty, state);
        assert_eq!((out.width, out.height), (0, 0));
        assert!(out.data.is_empty());
    }

    #[test]
    fn split_line_for_is_none_when_the_mode_is_off() {
        let off = PreviewSplitState::normalized(PreviewSplitMode::Off, 0.5);
        assert!(split_line_for(off, 1920, 1080).is_none());
        let tb = PreviewSplitState::normalized(PreviewSplitMode::TopBottom, 0.5);
        let line = split_line_for(tb, 1920, 1080).expect("top_bottom 분할선");
        assert_eq!(line.mode, PreviewSplitMode::TopBottom);
        assert_eq!(line.position, 540);
        assert_eq!(line.width, SPLIT_LINE_WIDTH);
    }

    #[test]
    fn preview_render_flags_default_keeps_effects_enabled_for_the_output_path() {
        // 출력 경로(render_host)는 이 기본값을 쓴다. effects_bypass 기본값이 true로
        // 새면 MP4 출력에서 클립 효과가 통째로 사라지므로 기본값을 고정한다.
        let flags = crate::decoder::PreviewRenderFlags::default();
        assert!(!flags.effects_bypass);
    }

    #[test]
    fn preview_split_ratio_survives_canonical_snapshot_serialization() {
        let state = PreviewSplitState::normalized(PreviewSplitMode::LeftRight, 0.35);
        let mut val = serde_json::to_value(state).expect("serialize preview split state");
        assert!(val["ratio"].is_f64(), "API wire form stays numeric");
        montacut_core::history::normalize_canonical_numbers(&mut val);
        let text = montacut_ir::canon::canonical_text(&val).expect("canonical snapshot text");
        assert!(text.contains("\"ratio\":\""));
        let back: PreviewSplitState = serde_json::from_str(&text).expect("parse canonical state");
        assert_eq!(back.mode, PreviewSplitMode::LeftRight);
        assert!((back.ratio - 0.35).abs() < 1e-6);
    }

    #[test]
    fn parse_split_query_reads_mode_and_ratio_and_defaults_to_off() {
        let on = parse_split_query(Some("left_right"), Some(0.4));
        assert_eq!(on.mode, PreviewSplitMode::LeftRight);
        assert!((on.ratio - 0.4).abs() < 1e-6);
        let tb = parse_split_query(Some("top_bottom"), None);
        assert_eq!(tb.mode, PreviewSplitMode::TopBottom);
        assert!((tb.ratio - 0.5).abs() < 1e-6);
        let off = parse_split_query(Some(""), None);
        assert_eq!(off.mode, PreviewSplitMode::Off);
        assert!(off.split_pixel(100, 100).is_none());
    }
}
