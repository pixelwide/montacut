#![allow(dead_code)]

use montacut_ir::model::{Project, RenderRecipe};
use montacut_ir::synthetic::SpecimenSpec;
use std::fs;
use std::path::{Path, PathBuf};

pub fn u05_cache_root() -> PathBuf {
    let base = std::env::var("MONTACUT_U05_CACHE").unwrap_or_else(|_| {
        "/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache/u05".to_string()
    });
    let p = PathBuf::from(base);
    fs::create_dir_all(&p).expect("create u05 cache root");
    p
}

pub fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .canonicalize()
        .expect("canonicalize montacut repo root")
}

pub fn load_mv_spec() -> SpecimenSpec {
    let text = fs::read_to_string(repo_root().join("fixtures/synthetic/spec/mv.spec.json"))
        .expect("read mv.spec.json");
    SpecimenSpec::parse(&text).expect("parse mv.spec.json")
}

pub fn load_shorts_spec() -> SpecimenSpec {
    let text = fs::read_to_string(repo_root().join("fixtures/synthetic/spec/shorts.spec.json"))
        .expect("read shorts.spec.json");
    SpecimenSpec::parse(&text).expect("parse shorts.spec.json")
}

pub fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let target = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else if ty.is_file() {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

pub fn ensure_clean_dir(dir: &Path) {
    if dir.exists() {
        fs::remove_dir_all(dir).expect("clean test scratch dir");
    }
    fs::create_dir_all(dir).expect("create test scratch dir");
}

pub fn save_json<T: serde::Serialize>(path: &Path, val: &T) {
    if let Some(p) = path.parent() {
        fs::create_dir_all(p).unwrap();
    }
    let bytes = serde_json::to_vec_pretty(val).unwrap();
    fs::write(path, bytes).unwrap();
}

pub fn recipe_from_project_for_swap(p: &Project) -> RenderRecipe {
    montacut_media::recipe::build_render_recipe(p).expect("build recipe")
}
