use montacut_solver::{
    DEFAULT_RULESET_TARGET_P95_MS, DEFAULT_SEARCH_TARGET_P95_MS, build_synthetic_500_pool_project,
    run_benchmark,
};

#[test]
fn u09_500_pool_project_shape_and_bench_smoke() {
    let (project, ruleset, intent) = build_synthetic_500_pool_project(500, 42).unwrap();
    assert_eq!(project.assets.len(), 500);
    assert_eq!(project.segment_tags.len(), 1500);
    assert_eq!(project.timeline.tracks.len(), 8);
    assert_eq!(project.lock_table.len(), 20);
    assert_eq!(intent.target_tracks, vec!["trk_v1".to_string()]);
    assert!(!ruleset.section_role_rules.is_empty());

    let rep = run_benchmark(500, 5, 42, "unit-test").unwrap();
    assert_eq!(rep.asset_count, 500);
    assert_eq!(rep.tag_count, 1500);
    assert_eq!(rep.track_count, 8);
    assert_eq!(rep.lock_count, 20);
    assert_eq!(rep.feasible_runs, 5);
    assert_eq!(rep.distinct_branch_a_hashes, 1);
    assert_eq!(rep.ruleset_only.target_p95_ms, DEFAULT_RULESET_TARGET_P95_MS);
    assert_eq!(rep.full_search.target_p95_ms, DEFAULT_SEARCH_TARGET_P95_MS);
}
