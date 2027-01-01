//! Tests for artifact graph behavior.

use super::*;

#[tokio::test]
async fn offset_plane_artifact_transform_includes_function_local_planes_and_units() {
    let result = crate::execution::parse_execute(
        r#"
@settings(kclVersion = 2.0, defaultLengthUnit = in)
fn makePlanes() {
    first = offsetPlane(XZ, offset = 1in)
    second = offsetPlane(first, offset = 20mm)
    return 0
}
result = makePlanes()
"#,
    )
    .await
    .unwrap();
    let outcome = result
        .exec_state
        .into_exec_outcome(result.mem_env, &result.exec_ctxt)
        .await
        .unwrap();
    let planes: Vec<_> = outcome
        .artifact_graph
        .values()
        .filter_map(|artifact| match artifact {
            Artifact::Plane(plane) => Some(plane),
            _ => None,
        })
        .collect();
    assert_eq!(planes.len(), 2, "Planes do not have to be returned from the function");
    for (plane, offset) in planes.into_iter().zip([25.4, 45.4]) {
        let info = plane.plane_info.as_ref().unwrap();
        assert_eq!(info.origin.units, Some(UnitLength::Millimeters));
        assert_eq!(info.origin.x, 0.0);
        assert!((info.origin.y + offset).abs() < 1e-10);
        assert_eq!(info.origin.z, 0.0);
        assert_eq!(info.x_axis, artifact_point3d(Point3d::new(1.0, 0.0, 0.0, None)));
        assert_eq!(info.y_axis, artifact_point3d(Point3d::new(0.0, 0.0, 1.0, None)));
        assert_eq!(info.z_axis, artifact_point3d(Point3d::new(0.0, -1.0, 0.0, None)));
        assert_eq!(plane.size, Some(100.0));
        assert!(!plane.hidden);
    }
}

#[tokio::test]
async fn offset_plane_artifact_transform_survives_sketch_commands_merge_and_clone() {
    let result = crate::execution::parse_execute(
        r#"
@settings(kclVersion = 2.0)
plane = offsetPlane(XY, offset = 20mm)
sketch(on = plane) {
    segment = line(start = [var 0mm, var 0mm], end = [var 10mm, var 0mm])
}
"#,
    )
    .await
    .unwrap();
    let outcome = result
        .exec_state
        .into_exec_outcome(result.mem_env, &result.exec_ctxt)
        .await
        .unwrap();
    let plane = outcome
        .artifact_graph
        .values()
        .find_map(|artifact| match artifact {
            Artifact::Plane(plane) => Some(plane),
            _ => None,
        })
        .unwrap();
    assert!(!plane.path_ids.is_empty(), "StartPath must have updated the plane");
    assert_eq!(
        plane.plane_info.as_ref().unwrap().origin,
        artifact_point3d(Point3d::new(0.0, 0.0, 20.0, Some(UnitLength::Millimeters)))
    );
    assert_eq!(plane.size, Some(100.0));
    assert!(plane.hidden, "Using the offset plane for a sketch must hide it");

    let mut merged = plane.clone();
    let additional_path_id = ArtifactId::new(Uuid::new_v4());
    merge_plane(
        &mut merged,
        Artifact::Plane(Plane {
            path_ids: vec![additional_path_id],
            ..plane.clone()
        }),
    );
    assert_eq!(merged.plane_info, plane.plane_info);
    assert_eq!(merged.size, plane.size);
    assert!(merged.hidden);
    assert!(merged.path_ids.contains(&additional_path_id));

    let clone_id = ArtifactId::new(Uuid::new_v4());
    let cloned = remap_artifact_for_clone(
        &Artifact::Plane(plane.clone()),
        &AHashMap::from_iter([(plane.id, clone_id)]),
        &plane.code_ref,
        clone_id.into(),
        plane.id,
    );
    let Artifact::Plane(cloned) = cloned else {
        panic!("Expected a cloned plane artifact");
    };
    assert_eq!(cloned.id, clone_id);
    assert_eq!(cloned.plane_info, plane.plane_info);
    assert_eq!(cloned.size, plane.size);
    assert!(cloned.hidden);
}

#[tokio::test]
async fn plane_visibility_hides_xy_sketch_support_but_keeps_unused_offset() {
    let result = crate::execution::parse_execute(
        r##"
@settings(kclVersion = 2.0)
plane001 = offsetPlane(XY, offset = 20mm)
triangle = sketch(on = XY) {
    a = line(start = [var 0, var 0], end = [var 60, var 0])
    b = line(start = [var 60, var 0], end = [var 30, var 40])
    c = line(start = [var 30, var 40], end = [var 0, var 0])
    coincident([a.end, b.start])
    coincident([b.end, c.start])
    coincident([c.end, a.start])
}
body = extrude(region(point = [30, 10], sketch = triangle), length = 15)
appearance(body, color = "#2266FF")
"##,
    )
    .await
    .unwrap();
    let outcome = result
        .exec_state
        .into_exec_outcome(result.mem_env, &result.exec_ctxt)
        .await
        .unwrap();
    let planes: Vec<_> = outcome
        .artifact_graph
        .values()
        .filter_map(|artifact| match artifact {
            Artifact::Plane(plane) => Some(plane),
            _ => None,
        })
        .collect();
    assert_eq!(planes.len(), 2);
    for plane in planes {
        let z = plane.plane_info.as_ref().unwrap().origin.z;
        assert_eq!(plane.hidden, z == 0.0);
    }
    assert_eq!(
        outcome
            .artifact_graph
            .values()
            .filter(|artifact| { matches!(artifact, Artifact::Plane(plane) if !plane.hidden) })
            .count(),
        1
    );
}

#[tokio::test]
async fn plane_visibility_hides_plane_from_nested_import() {
    let project = tempfile::TempDir::with_prefix("kcl-plane-visibility-import").unwrap();
    tokio::fs::write(
        project.path().join("plane.kcl"),
        r#"@settings(kclVersion = 3.0)
export p = offsetPlane(XY, offset = 20mm)
"#,
    )
    .await
    .unwrap();
    tokio::fs::write(
        project.path().join("hidden.kcl"),
        r#"@settings(kclVersion = 3.0)
import p from "plane.kcl"
export hiddenPlane = hide(p)
"#,
    )
    .await
    .unwrap();

    let result = crate::execution::parse_execute_with_project_dir(
        r#"@settings(kclVersion = 3.0)
import hiddenPlane from "hidden.kcl"
"#,
        Some(crate::TypedPath(project.path().into())),
    )
    .await
    .unwrap();
    let outcome = result
        .exec_state
        .into_exec_outcome(result.mem_env, &result.exec_ctxt)
        .await
        .unwrap();
    let planes: Vec<_> = outcome
        .artifact_graph
        .values()
        .filter_map(|artifact| match artifact {
            Artifact::Plane(plane) => Some(plane),
            _ => None,
        })
        .collect();
    assert_eq!(planes.len(), 1);
    assert!(
        planes[0].hidden,
        "hide() in an importing module must update the plane's artifact visibility"
    );
}

#[test]
fn plane_visibility_commands_update_cached_planes() {
    let plane_id = ArtifactId::new(Uuid::new_v4());
    let mut graph = ArtifactGraph::from_parts(
        IndexMap::from_iter([(
            plane_id,
            Artifact::Plane(Plane {
                id: plane_id,
                path_ids: Vec::new(),
                code_ref: placeholder_code_ref(),
                plane_info: None,
                size: None,
                hidden: false,
                color: None,
            }),
        )]),
        0,
    );
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast.clone(), Default::default());
    for hidden in [true, false, true] {
        let command = ArtifactCommand {
            cmd_id: Uuid::new_v4(),
            range: SourceRange::synthetic(),
            command: ModelingCmd::from(
                kcmc::ObjectVisible::builder()
                    .object_id(plane_id.into())
                    .hidden(hidden)
                    .build(),
            ),
            entity_clone_info: None,
            omit_from_graph: false,
        };
        graph = build_artifact_graph(
            &[command],
            &IndexMap::default(),
            &ast,
            &mut IndexMap::default(),
            graph,
            &programs,
            &Default::default(),
        )
        .unwrap();
        let Some(Artifact::Plane(plane)) = graph.get(&plane_id) else {
            panic!("Expected the cached plane artifact");
        };
        assert_eq!(plane.hidden, hidden);
    }
}

#[test]
fn gdt_annotation_artifacts_get_node_paths() {
    let code = r#"gdt::annotation(annotation = "NOTE", faces = [], edges = [])"#;
    let ast = crate::parsing::parse_str(code, ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());
    let source_range = SourceRange::new(0, code.len(), ModuleId::default());
    let mut artifact = Artifact::GdtAnnotation(GdtAnnotationArtifact {
        id: ArtifactId::new(Uuid::new_v4()),
        code_ref: CodeRef::placeholder(source_range),
        consumed: false,
        definition: Some(Box::new(gdt_definition_for_tests())),
    });

    fill_in_node_paths(&mut artifact, &programs, 0, &AHashMap::default());

    let Artifact::GdtAnnotation(annotation) = artifact else {
        panic!("Expected GD&T annotation artifact");
    };
    assert_eq!(annotation.code_ref.range, source_range);
    assert!(!annotation.code_ref.node_path.is_empty());
    assert!(!annotation.consumed);
}

/// A named view value carrying `camera`. The name takes no part in what any of
/// the cases below assert, so it is fixed.
fn named_view_value_with(
    camera: CameraView,
    baseline: Visibility,
    except_ids: Option<Vec<ArtifactId>>,
) -> NamedViewValue {
    NamedViewValue::new(
        ArtifactId::new(Uuid::new_v4()),
        "Front".to_owned(),
        camera,
        baseline,
        except_ids,
        ModuleId::default(),
        [],
        vec![],
    )
    .expect("the view is valid")
}

/// A named view value whose camera is fixed as well, for the cases that assert
/// something other than the camera.
fn named_view_value(baseline: Visibility, except_ids: Option<Vec<ArtifactId>>) -> NamedViewValue {
    let camera = CameraView::oriented(Orientation::Front, None, None, None, vec![]).unwrap();
    named_view_value_with(camera, baseline, except_ids)
}

/// A placeholder code reference, for the cases where the code reference is not
/// what is being asserted.
fn placeholder_code_ref() -> CodeRef {
    CodeRef::placeholder(SourceRange::default())
}

/// Each kcl-lib enum variant becomes the kcl-api variant of the same name.
///
/// Every mapping is a hand-written `match`, so swapping two arms compiles and
/// runs. The pairs below state the intended mapping a second time, which is what
/// makes a swap fail, and the length assertions catch a variant added to an enum
/// but not to this test.
#[test]
fn named_view_artifact_maps_every_enum_variant() {
    let orientations = [
        (Orientation::Front, ArtifactOrientation::Front),
        (Orientation::Back, ArtifactOrientation::Back),
        (Orientation::Left, ArtifactOrientation::Left),
        (Orientation::Right, ArtifactOrientation::Right),
        (Orientation::Top, ArtifactOrientation::Top),
        (Orientation::Bottom, ArtifactOrientation::Bottom),
        (Orientation::Isometric, ArtifactOrientation::Isometric),
    ];
    assert_eq!(
        orientations.len(),
        Orientation::ALL.len(),
        "every orientation needs a row"
    );
    for (from, to) in orientations {
        assert_eq!(artifact_orientation(from), to);
    }

    let projections = [
        (Projection::Orthographic, ArtifactProjection::Orthographic),
        (Projection::Perspective, ArtifactProjection::Perspective),
    ];
    assert_eq!(projections.len(), Projection::ALL.len(), "every projection needs a row");
    for (from, to) in projections {
        assert_eq!(artifact_projection(from), to);
    }

    let visibilities = [
        (Visibility::Show, ArtifactVisibility::Show),
        (Visibility::Hide, ArtifactVisibility::Hide),
    ];
    assert_eq!(
        visibilities.len(),
        Visibility::ALL.len(),
        "every visibility needs a row"
    );
    for (from, to) in visibilities {
        assert_eq!(artifact_visibility(from), to);
    }
}

/// Every field of a camera reaches the artifact, for both camera forms.
///
/// Nothing else in the suite reads an artifact's camera: the Mermaid label the
/// simulation tests snapshot prints only the view's name, baseline and range,
/// and `program_memory.snap` pins the kcl-lib value rather than this conversion.
/// Without this case, a camera could reach a consumer with the wrong
/// orientation, the wrong projection, or a distance in the wrong unit.
#[test]
fn named_view_artifact_carries_the_whole_camera() {
    use crate::execution::Point3d;
    use crate::execution::types::NumericType;
    use crate::execution::types::NumericTypeExt;
    use crate::std::args::TyF64;

    let millimeters = |x, y, z| Point3d {
        x,
        y,
        z,
        units: Some(kcl_api::UnitLength::Millimeters),
    };

    // An oriented camera with every optional field supplied.
    let oriented = CameraView::oriented(
        Orientation::Left,
        Some(millimeters(1.0, -2.0, 3.0)),
        Some(TyF64::new(250.0, NumericType::mm())),
        Some(Projection::Perspective),
        vec![],
    )
    .unwrap();
    let artifact = named_view_artifact(
        &named_view_value_with(oriented, Visibility::Show, None),
        placeholder_code_ref(),
    );
    assert_eq!(
        artifact.camera.look,
        ArtifactCameraLook::Oriented {
            orientation: ArtifactOrientation::Left
        }
    );
    assert_eq!(
        artifact.camera.target,
        Some(ArtifactPoint3d {
            x: 1.0,
            y: -2.0,
            z: 3.0,
            units: Some(kcl_api::UnitLength::Millimeters),
        })
    );
    assert_eq!(artifact.camera.distance, Some(250.0));
    assert_eq!(artifact.camera.projection, ArtifactProjection::Perspective);

    // A directed camera carries both normalized vectors, and the fields the
    // author omitted stay absent rather than acquiring a value in the
    // conversion, because absence is what tells a consumer to resolve them
    // against the model.
    let directed = CameraView::directed(
        Point3d {
            x: 0.0,
            y: -2.0,
            z: 0.0,
            units: None,
        },
        None,
        None,
        None,
        None,
        vec![],
    )
    .unwrap();
    let artifact = named_view_artifact(
        &named_view_value_with(directed, Visibility::Hide, None),
        placeholder_code_ref(),
    );
    assert_eq!(
        artifact.camera.look,
        ArtifactCameraLook::Directed {
            direction: ArtifactPoint3d {
                x: 0.0,
                y: -1.0,
                z: 0.0,
                units: None,
            },
            up: ArtifactPoint3d {
                x: 0.0,
                y: 0.0,
                z: 1.0,
                units: None,
            },
        }
    );
    assert_eq!(artifact.camera.target, None);
    assert_eq!(artifact.camera.distance, None);
    assert_eq!(artifact.camera.projection, ArtifactProjection::Orthographic);
}

/// The value holds one exception list plus a baseline; the artifact holds two
/// lists. The baseline decides which list the exception lands in, and the other
/// must come out empty, because a consumer reads the two lists rather than
/// re-deriving them from the baseline.
///
/// The Mermaid flowchart that the simulation tests snapshot merges the two lists
/// into one set of edges, so it cannot tell the two cases apart. This is where
/// the split is pinned.
#[test]
fn named_view_artifact_splits_the_exception_list_by_baseline() {
    let excepted = vec![ArtifactId::new(Uuid::new_v4()), ArtifactId::new(Uuid::new_v4())];

    let showing = named_view_artifact(
        &named_view_value(Visibility::Show, Some(excepted.clone())),
        placeholder_code_ref(),
    );
    assert_eq!(showing.baseline, ArtifactVisibility::Show);
    assert!(showing.show_ids.is_empty());
    assert_eq!(showing.hide_ids, excepted);

    let hiding = named_view_artifact(
        &named_view_value(Visibility::Hide, Some(excepted.clone())),
        placeholder_code_ref(),
    );
    assert_eq!(hiding.baseline, ArtifactVisibility::Hide);
    assert_eq!(hiding.show_ids, excepted);
    assert!(hiding.hide_ids.is_empty());
}

/// A named view's artifact must end up with a node path, so a consumer can map
/// it back to the declaring call. Mirrors `gdt_annotation_artifacts_get_node_paths`:
/// both artifacts are registered during execution rather than built from an
/// engine command, so both start with a placeholder `CodeRef` that this pass is
/// what fills in.
#[test]
fn named_view_artifacts_get_node_paths() {
    let code = r#"v = view::named("Front", camera = view::oriented(view::Orientation::Front))"#;
    let ast = crate::parsing::parse_str(code, ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());
    let source_range = SourceRange::new(0, code.len(), ModuleId::default());
    let mut artifact = Artifact::NamedView(named_view_artifact(
        &named_view_value(Visibility::Show, None),
        CodeRef::placeholder(source_range),
    ));

    fill_in_node_paths(&mut artifact, &programs, 0, &AHashMap::default());

    let Artifact::NamedView(view) = artifact else {
        panic!("Expected named view artifact");
    };
    assert_eq!(view.code_ref.range, source_range);
    assert!(!view.code_ref.node_path.is_empty());
}

#[test]
fn import_files_creates_imported_geometry_artifact() {
    let code = r#"import "cube.obj" as cube"#;
    let ast = crate::parsing::parse_str(code, ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());
    let source_range = SourceRange::new(0, code.len(), ModuleId::default());
    let cmd_id = Uuid::new_v4();
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: source_range,
        command: ModelingCmd::from(
            kcmc::ImportFiles::builder()
                .files(vec![
                    kcmc::ImportFile::builder()
                        .path("cube.obj".to_owned())
                        .data(Vec::new())
                        .build(),
                ])
                .format(kcmc::format::InputFormat3d::Obj(
                    kcmc::format::obj::import::Options::default(),
                ))
                .build(),
        ),
        entity_clone_info: None,
        omit_from_graph: false,
    };

    let updated = artifacts_to_update(
        &IndexMap::default(),
        &artifact_command,
        &AHashMap::default(),
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert_eq!(updated.len(), 1);
    let Artifact::ImportedGeometry(imported_geometry) = &updated[0] else {
        panic!("Expected ImportFiles to create imported geometry, got: {updated:?}");
    };
    assert_eq!(imported_geometry.id, ArtifactId::new(cmd_id));
    assert_eq!(imported_geometry.code_ref.range, source_range);
    assert!(!imported_geometry.code_ref.node_path.is_empty());
    assert!(!imported_geometry.consumed);
}

#[test]
fn entity_clone_remaps_imported_geometry_artifact() {
    let source_id = ArtifactId::new(Uuid::new_v4());
    let source_code_ref = CodeRef::placeholder(SourceRange::synthetic());
    let mut artifacts = IndexMap::new();
    artifacts.insert(
        source_id,
        Artifact::ImportedGeometry(ImportedGeometryArtifact {
            id: source_id,
            code_ref: source_code_ref,
            consumed: true,
        }),
    );

    let code = "clone(cube)";
    let ast = crate::parsing::parse_str(code, ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());
    let source_range = SourceRange::new(0, code.len(), ModuleId::default());
    let cmd_id = Uuid::new_v4();
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: source_range,
        command: ModelingCmd::from(
            kcmc::each_cmd::EntityClone::builder()
                .entity_id(Uuid::from(source_id))
                .build(),
        ),
        entity_clone_info: None,
        omit_from_graph: false,
    };

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert_eq!(updated.len(), 1);
    let Artifact::ImportedGeometry(imported_geometry) = &updated[0] else {
        panic!("Expected EntityClone to preserve imported geometry, got: {updated:?}");
    };
    assert_eq!(imported_geometry.id, ArtifactId::new(cmd_id));
    assert_eq!(imported_geometry.code_ref.range, source_range);
    assert!(!imported_geometry.code_ref.node_path.is_empty());
    assert!(!imported_geometry.consumed);
}

fn mark_deleted_artifact_consumed(artifact: Artifact) -> Artifact {
    let artifact_id = artifact.id();
    let mut artifacts = IndexMap::from([(artifact_id, artifact)]);
    let object_ids = std::collections::HashSet::from([Uuid::from(artifact_id)]);
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());
    let artifact_command = ArtifactCommand {
        cmd_id: Uuid::new_v4(),
        range: SourceRange::default(),
        command: ModelingCmd::from(kcmc::RemoveSceneObjects::builder().object_ids(object_ids).build()),
        entity_clone_info: None,
        omit_from_graph: false,
    };

    let updates = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();
    assert_eq!(updates.len(), 1);
    for update in updates {
        merge_artifact_into_map(&mut artifacts, update);
    }

    artifacts
        .swap_remove(&artifact_id)
        .expect("the deleted artifact remains in the graph with updated lifecycle state")
}

#[test]
fn remove_scene_objects_marks_imported_geometry_consumed() {
    let artifact_id = ArtifactId::new(Uuid::new_v4());
    let artifact = Artifact::ImportedGeometry(ImportedGeometryArtifact {
        id: artifact_id,
        code_ref: CodeRef::placeholder(SourceRange::synthetic()),
        consumed: false,
    });

    let Artifact::ImportedGeometry(imported_geometry) = mark_deleted_artifact_consumed(artifact) else {
        panic!("Expected imported geometry after applying its deletion update");
    };
    assert!(imported_geometry.consumed);
}

#[test]
fn remove_scene_objects_marks_gdt_annotation_consumed() {
    let artifact_id = ArtifactId::new(Uuid::new_v4());
    let artifact = Artifact::GdtAnnotation(GdtAnnotationArtifact {
        id: artifact_id,
        code_ref: CodeRef::placeholder(SourceRange::synthetic()),
        consumed: false,
        definition: Some(Box::new(gdt_definition_for_tests())),
    });

    let Artifact::GdtAnnotation(annotation) = mark_deleted_artifact_consumed(artifact) else {
        panic!("Expected GD&T annotation after applying its deletion update");
    };
    assert!(annotation.consumed);
}

#[test]
fn entity_clone_remaps_sweep_ids() {
    let source_id = ArtifactId::new(Uuid::new_v4());
    let source_path_id = ArtifactId::new(Uuid::new_v4());
    let source_surface_id = ArtifactId::new(Uuid::new_v4());
    let source_edge_id = ArtifactId::new(Uuid::new_v4());
    let source_trajectory_id = ArtifactId::new(Uuid::new_v4());
    let cmd_id = Uuid::new_v4();
    let cloned_path_id = ArtifactId::new(Uuid::new_v4());
    let cloned_surface_id = ArtifactId::new(Uuid::new_v4());
    let cloned_edge_id = ArtifactId::new(Uuid::new_v4());
    let cloned_trajectory_id = ArtifactId::new(Uuid::new_v4());
    let mut artifacts = IndexMap::new();
    artifacts.insert(
        source_id,
        Artifact::Sweep(Sweep {
            id: source_id,
            sub_type: SweepSubType::Revolve,
            path_id: Some(source_path_id),
            surface_ids: vec![source_surface_id],
            edge_ids: vec![source_edge_id],
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            source_sweep_id: None,
            trajectory_id: Some(source_trajectory_id),
            method: ArtifactSweepMethod::New,
            consumed: true,
            pattern_ids: Vec::new(),
        }),
    );
    let mut clone_id_map = AHashMap::default();
    clone_id_map.insert(source_path_id, cloned_path_id);
    clone_id_map.insert(source_surface_id, cloned_surface_id);
    clone_id_map.insert(source_edge_id, cloned_edge_id);
    clone_id_map.insert(source_trajectory_id, cloned_trajectory_id);
    let mut entity_clone_id_maps = AHashMap::default();
    entity_clone_id_maps.insert(cmd_id, clone_id_map);

    let command = ModelingCmd::from(
        kcmc::each_cmd::EntityClone::builder()
            .entity_id(Uuid::from(source_id))
            .build(),
    );
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: SourceRange::synthetic(),
        command,
        entity_clone_info: None,
        omit_from_graph: false,
    };
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &entity_clone_id_maps,
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert_eq!(updated.len(), 1);
    let Artifact::Sweep(clone_sweep) = &updated[0] else {
        panic!("Expected EntityClone to preserve sweep type, got: {updated:?}");
    };
    assert_eq!(clone_sweep.id, ArtifactId::new(cmd_id));
    assert_eq!(clone_sweep.sub_type, SweepSubType::Revolve);
    assert_eq!(clone_sweep.path_id, Some(cloned_path_id));
    assert_eq!(clone_sweep.method, ArtifactSweepMethod::New);
    assert_eq!(clone_sweep.surface_ids, vec![cloned_surface_id]);
    assert_eq!(clone_sweep.edge_ids, vec![cloned_edge_id]);
    assert_eq!(clone_sweep.trajectory_id, Some(cloned_trajectory_id));
    assert!(!clone_sweep.consumed);
}

#[test]
fn entity_clone_remaps_path_ids() {
    let source_id = ArtifactId::new(Uuid::new_v4());
    let cmd_id = Uuid::new_v4();
    let plane_id = ArtifactId::new(Uuid::new_v4());
    let sketch_block_id = ArtifactId::new(Uuid::new_v4());
    let source_seg_id = ArtifactId::new(Uuid::new_v4());
    let source_sweep_id = ArtifactId::new(Uuid::new_v4());
    let source_trajectory_sweep_id = ArtifactId::new(Uuid::new_v4());
    let source_solid2d_id = ArtifactId::new(Uuid::new_v4());
    let source_composite_solid_id = ArtifactId::new(Uuid::new_v4());
    let source_origin_path_id = ArtifactId::new(Uuid::new_v4());
    let source_inner_path_id = ArtifactId::new(Uuid::new_v4());
    let source_outer_path_id = ArtifactId::new(Uuid::new_v4());
    let cloned_seg_id = ArtifactId::new(Uuid::new_v4());
    let cloned_sweep_id = ArtifactId::new(Uuid::new_v4());
    let cloned_trajectory_sweep_id = ArtifactId::new(Uuid::new_v4());
    let cloned_solid2d_id = ArtifactId::new(Uuid::new_v4());
    let cloned_composite_solid_id = ArtifactId::new(Uuid::new_v4());
    let cloned_origin_path_id = ArtifactId::new(Uuid::new_v4());
    let cloned_inner_path_id = ArtifactId::new(Uuid::new_v4());
    let cloned_outer_path_id = ArtifactId::new(Uuid::new_v4());
    let mut artifacts = IndexMap::new();
    artifacts.insert(
        source_id,
        Artifact::Path(Path {
            id: source_id,
            sub_type: PathSubType::Region,
            plane_id,
            sketch_block_id: Some(sketch_block_id),
            seg_ids: vec![source_seg_id],
            consumed: true,
            sweep_id: Some(source_sweep_id),
            trajectory_sweep_id: Some(source_trajectory_sweep_id),
            solid2d_id: Some(source_solid2d_id),
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            composite_solid_id: Some(source_composite_solid_id),
            origin_path_id: Some(source_origin_path_id),
            pattern_ids: Vec::new(),
            inner_path_id: Some(source_inner_path_id),
            outer_path_id: Some(source_outer_path_id),
        }),
    );
    let mut clone_id_map = AHashMap::default();
    clone_id_map.insert(source_seg_id, cloned_seg_id);
    clone_id_map.insert(source_sweep_id, cloned_sweep_id);
    clone_id_map.insert(source_trajectory_sweep_id, cloned_trajectory_sweep_id);
    clone_id_map.insert(source_solid2d_id, cloned_solid2d_id);
    clone_id_map.insert(source_composite_solid_id, cloned_composite_solid_id);
    clone_id_map.insert(source_origin_path_id, cloned_origin_path_id);
    clone_id_map.insert(source_inner_path_id, cloned_inner_path_id);
    clone_id_map.insert(source_outer_path_id, cloned_outer_path_id);
    let mut entity_clone_id_maps = AHashMap::default();
    entity_clone_id_maps.insert(cmd_id, clone_id_map);

    let command = ModelingCmd::from(
        kcmc::each_cmd::EntityClone::builder()
            .entity_id(Uuid::from(source_id))
            .build(),
    );
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: SourceRange::synthetic(),
        command,
        entity_clone_info: None,
        omit_from_graph: false,
    };
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &entity_clone_id_maps,
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert_eq!(updated.len(), 1);
    let Artifact::Path(clone_path) = &updated[0] else {
        panic!("Expected EntityClone to preserve path type, got: {updated:?}");
    };
    assert_eq!(clone_path.id, ArtifactId::new(cmd_id));
    assert_eq!(clone_path.sub_type, PathSubType::Region);
    assert_eq!(clone_path.plane_id, plane_id);
    assert_eq!(clone_path.sketch_block_id, Some(sketch_block_id));
    assert_eq!(clone_path.seg_ids, vec![cloned_seg_id]);
    assert_eq!(clone_path.sweep_id, Some(cloned_sweep_id));
    assert_eq!(clone_path.trajectory_sweep_id, Some(cloned_trajectory_sweep_id));
    assert_eq!(clone_path.solid2d_id, Some(cloned_solid2d_id));
    assert_eq!(clone_path.composite_solid_id, Some(cloned_composite_solid_id));
    assert_eq!(clone_path.origin_path_id, Some(cloned_origin_path_id));
    assert_eq!(clone_path.inner_path_id, Some(cloned_inner_path_id));
    assert_eq!(clone_path.outer_path_id, Some(cloned_outer_path_id));
    assert!(!clone_path.consumed);
}

#[test]
fn entity_clone_remaps_composite_solid_ids() {
    let source_id = ArtifactId::new(Uuid::new_v4());
    let cmd_id = Uuid::new_v4();
    let source_solid_id = ArtifactId::new(Uuid::new_v4());
    let source_tool_id = ArtifactId::new(Uuid::new_v4());
    let source_parent_composite_id = ArtifactId::new(Uuid::new_v4());
    let cloned_solid_id = ArtifactId::new(Uuid::new_v4());
    let cloned_tool_id = ArtifactId::new(Uuid::new_v4());
    let cloned_parent_composite_id = ArtifactId::new(Uuid::new_v4());
    let mut artifacts = IndexMap::new();
    artifacts.insert(
        source_id,
        Artifact::CompositeSolid(CompositeSolid {
            id: source_id,
            consumed: true,
            sub_type: CompositeSolidSubType::Subtract,
            output_index: Some(1),
            solid_ids: vec![source_solid_id],
            tool_ids: vec![source_tool_id],
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            composite_solid_id: Some(source_parent_composite_id),
            pattern_ids: Vec::new(),
        }),
    );
    let mut clone_id_map = AHashMap::default();
    clone_id_map.insert(source_solid_id, cloned_solid_id);
    clone_id_map.insert(source_tool_id, cloned_tool_id);
    clone_id_map.insert(source_parent_composite_id, cloned_parent_composite_id);
    let mut entity_clone_id_maps = AHashMap::default();
    entity_clone_id_maps.insert(cmd_id, clone_id_map);

    let command = ModelingCmd::from(
        kcmc::each_cmd::EntityClone::builder()
            .entity_id(Uuid::from(source_id))
            .build(),
    );
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: SourceRange::synthetic(),
        command,
        entity_clone_info: Some(EntityCloneInfo {
            source_artifact_id: source_id,
            result_artifact_id: ArtifactId::new(cmd_id),
            source_topology_id: source_id,
        }),
        omit_from_graph: false,
    };
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &entity_clone_id_maps,
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert_eq!(updated.len(), 1);
    let Artifact::CompositeSolid(clone_solid) = &updated[0] else {
        panic!("Expected EntityClone to preserve composite solid type, got: {updated:?}");
    };
    assert_eq!(clone_solid.id, ArtifactId::new(cmd_id));
    assert_eq!(clone_solid.sub_type, CompositeSolidSubType::Subtract);
    assert_eq!(clone_solid.output_index, None);
    assert_eq!(clone_solid.solid_ids, vec![cloned_solid_id]);
    assert_eq!(clone_solid.tool_ids, vec![cloned_tool_id]);
    assert_eq!(clone_solid.composite_solid_id, None);
    assert!(!clone_solid.consumed);
}

#[test]
fn entity_clone_does_not_preserve_unmapped_pattern_links() {
    let source_id = ArtifactId::new(Uuid::new_v4());
    let pattern_id = ArtifactId::new(Uuid::new_v4());
    let cmd_id = Uuid::new_v4();
    let mut artifacts = IndexMap::new();
    artifacts.insert(
        source_id,
        Artifact::Path(Path {
            id: source_id,
            sub_type: PathSubType::Sketch,
            plane_id: ArtifactId::new(Uuid::new_v4()),
            sketch_block_id: None,
            seg_ids: Vec::new(),
            consumed: true,
            sweep_id: None,
            trajectory_sweep_id: None,
            solid2d_id: None,
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            composite_solid_id: None,
            origin_path_id: None,
            pattern_ids: vec![pattern_id],
            inner_path_id: None,
            outer_path_id: None,
        }),
    );

    let command = ModelingCmd::from(
        kcmc::each_cmd::EntityClone::builder()
            .entity_id(Uuid::from(source_id))
            .build(),
    );
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: SourceRange::synthetic(),
        command,
        entity_clone_info: None,
        omit_from_graph: false,
    };
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    let Artifact::Path(clone_path) = &updated[0] else {
        panic!("Expected EntityClone to preserve path type, got: {updated:?}");
    };
    assert!(clone_path.pattern_ids.is_empty());
}

#[test]
fn entity_clone_clones_mapped_child_artifacts() {
    let source_path_id = ArtifactId::new(Uuid::new_v4());
    let source_seg_id = ArtifactId::new(Uuid::new_v4());
    let source_sweep_id = ArtifactId::new(Uuid::new_v4());
    let source_wall_id = ArtifactId::new(Uuid::new_v4());
    let source_plane_id = ArtifactId::new(Uuid::new_v4());
    let cmd_id = Uuid::new_v4();

    let cloned_path_id = ArtifactId::new(cmd_id);
    let cloned_seg_id = ArtifactId::new(Uuid::new_v4());
    let cloned_sweep_id = ArtifactId::new(Uuid::new_v4());
    let cloned_wall_id = ArtifactId::new(Uuid::new_v4());

    let mut artifacts = IndexMap::new();
    artifacts.insert(
        source_path_id,
        Artifact::Path(Path {
            id: source_path_id,
            sub_type: PathSubType::Sketch,
            plane_id: source_plane_id,
            seg_ids: vec![source_seg_id],
            consumed: true,
            sweep_id: Some(source_sweep_id),
            trajectory_sweep_id: None,
            solid2d_id: None,
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            composite_solid_id: None,
            sketch_block_id: None,
            origin_path_id: None,
            inner_path_id: None,
            outer_path_id: None,
            pattern_ids: Vec::new(),
        }),
    );
    artifacts.insert(
        source_seg_id,
        Artifact::Segment(Segment {
            id: source_seg_id,
            path_id: source_path_id,
            source_segment_id: None,
            original_seg_id: None,
            surface_id: Some(source_wall_id),
            edge_ids: Vec::new(),
            edge_cut_id: None,
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            common_surface_ids: Vec::new(),
        }),
    );
    artifacts.insert(
        source_sweep_id,
        Artifact::Sweep(Sweep {
            id: source_sweep_id,
            sub_type: SweepSubType::Extrusion,
            path_id: Some(source_path_id),
            surface_ids: vec![source_wall_id],
            edge_ids: Vec::new(),
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            source_sweep_id: None,
            trajectory_id: None,
            method: ArtifactSweepMethod::Merge,
            consumed: true,
            pattern_ids: Vec::new(),
        }),
    );
    artifacts.insert(
        source_wall_id,
        Artifact::Wall(Wall {
            id: source_wall_id,
            seg_id: source_seg_id,
            edge_cut_edge_ids: Vec::new(),
            sweep_id: source_sweep_id,
            path_ids: vec![source_path_id],
            face_code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            cmd_id: Uuid::new_v4(),
        }),
    );

    let mut clone_id_map = AHashMap::default();
    clone_id_map.insert(source_path_id, cloned_path_id);
    clone_id_map.insert(source_seg_id, cloned_seg_id);
    clone_id_map.insert(source_sweep_id, cloned_sweep_id);
    clone_id_map.insert(source_wall_id, cloned_wall_id);
    let mut entity_clone_id_maps = AHashMap::default();
    entity_clone_id_maps.insert(cmd_id, clone_id_map);

    let command = ModelingCmd::from(
        kcmc::each_cmd::EntityClone::builder()
            .entity_id(Uuid::from(source_path_id))
            .build(),
    );
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: SourceRange::synthetic(),
        command,
        entity_clone_info: None,
        omit_from_graph: false,
    };
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &entity_clone_id_maps,
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    let updated_map: IndexMap<ArtifactId, Artifact> =
        IndexMap::from_iter(updated.into_iter().map(|artifact| (artifact.id(), artifact)));

    let Artifact::Path(cloned_path) = updated_map.get(&cloned_path_id).expect("Expected cloned path artifact") else {
        panic!("Expected cloned path artifact");
    };
    assert_eq!(cloned_path.seg_ids, vec![cloned_seg_id]);
    assert_eq!(cloned_path.sweep_id, Some(cloned_sweep_id));
    assert!(!cloned_path.consumed);

    let Artifact::Segment(cloned_seg) = updated_map
        .get(&cloned_seg_id)
        .expect("Expected cloned segment artifact")
    else {
        panic!("Expected cloned segment artifact");
    };
    assert_eq!(cloned_seg.path_id, cloned_path_id);
    assert_eq!(cloned_seg.surface_id, Some(cloned_wall_id));

    let Artifact::Sweep(cloned_sweep) = updated_map
        .get(&cloned_sweep_id)
        .expect("Expected cloned sweep artifact")
    else {
        panic!("Expected cloned sweep artifact");
    };
    assert_eq!(cloned_sweep.path_id, Some(cloned_path_id));
    assert_eq!(cloned_sweep.surface_ids, vec![cloned_wall_id]);
    assert!(cloned_sweep.consumed);

    let Artifact::Wall(cloned_wall) = updated_map.get(&cloned_wall_id).expect("Expected cloned wall artifact") else {
        panic!("Expected cloned wall artifact");
    };
    assert_eq!(cloned_wall.seg_id, cloned_seg_id);
    assert_eq!(cloned_wall.sweep_id, cloned_sweep_id);
    assert_eq!(cloned_wall.path_ids, vec![cloned_path_id]);
}

#[test]
fn entity_clone_separates_solid_artifact_from_root_path() {
    let source_path_id = ArtifactId::new(Uuid::new_v4());
    let source_sweep_id = ArtifactId::new(Uuid::new_v4());
    let source_seg_id = ArtifactId::new(Uuid::new_v4());
    let source_sketch_seg_id = ArtifactId::new(Uuid::new_v4());
    let source_wall_id = ArtifactId::new(Uuid::new_v4());
    let source_plane_id = ArtifactId::new(Uuid::new_v4());
    let clone_entity_id = Uuid::new_v4();
    let cloned_path_id = ArtifactId::new(clone_entity_id);
    let cloned_sweep_id = ArtifactId::new(Uuid::new_v4());
    let cloned_seg_id = ArtifactId::new(Uuid::new_v4());
    let cloned_wall_id = ArtifactId::new(Uuid::new_v4());

    let mut artifacts = IndexMap::new();
    artifacts.insert(
        source_path_id,
        Artifact::Path(Path {
            id: source_path_id,
            sub_type: PathSubType::Region,
            plane_id: source_plane_id,
            seg_ids: vec![source_seg_id],
            consumed: true,
            sweep_id: Some(source_sweep_id),
            trajectory_sweep_id: None,
            solid2d_id: None,
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            composite_solid_id: None,
            sketch_block_id: None,
            origin_path_id: None,
            inner_path_id: None,
            outer_path_id: None,
            pattern_ids: Vec::new(),
        }),
    );
    artifacts.insert(
        source_sweep_id,
        Artifact::Sweep(Sweep {
            id: source_sweep_id,
            sub_type: SweepSubType::Extrusion,
            path_id: Some(source_path_id),
            surface_ids: vec![source_wall_id],
            edge_ids: Vec::new(),
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            source_sweep_id: None,
            trajectory_id: None,
            method: ArtifactSweepMethod::Merge,
            consumed: false,
            pattern_ids: Vec::new(),
        }),
    );
    artifacts.insert(
        source_seg_id,
        Artifact::Segment(Segment {
            id: source_seg_id,
            path_id: source_path_id,
            source_segment_id: None,
            original_seg_id: Some(source_sketch_seg_id),
            surface_id: Some(source_wall_id),
            edge_ids: Vec::new(),
            edge_cut_id: None,
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            common_surface_ids: Vec::new(),
        }),
    );
    artifacts.insert(
        source_wall_id,
        Artifact::Wall(Wall {
            id: source_wall_id,
            seg_id: source_seg_id,
            edge_cut_edge_ids: Vec::new(),
            sweep_id: source_sweep_id,
            path_ids: vec![source_path_id],
            face_code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            cmd_id: Uuid::new_v4(),
        }),
    );

    // The engine child mapping contains topology entity IDs, but not the
    // extrusion command ID used by the source Sweep artifact.
    let mut clone_id_map = AHashMap::default();
    clone_id_map.insert(source_seg_id, cloned_seg_id);
    clone_id_map.insert(source_wall_id, cloned_wall_id);
    let mut entity_clone_id_maps = AHashMap::default();
    entity_clone_id_maps.insert(clone_entity_id, clone_id_map);

    let artifact_command = ArtifactCommand {
        cmd_id: clone_entity_id,
        range: SourceRange::synthetic(),
        command: ModelingCmd::from(
            kcmc::each_cmd::EntityClone::builder()
                .entity_id(Uuid::from(source_path_id))
                .build(),
        ),
        entity_clone_info: Some(EntityCloneInfo {
            source_artifact_id: source_sweep_id,
            result_artifact_id: cloned_sweep_id,
            source_topology_id: source_path_id,
        }),
        omit_from_graph: false,
    };
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &entity_clone_id_maps,
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();
    let updated_map: IndexMap<ArtifactId, Artifact> =
        IndexMap::from_iter(updated.into_iter().map(|artifact| (artifact.id(), artifact)));

    let Artifact::Path(cloned_path) = updated_map.get(&cloned_path_id).expect("Expected cloned path artifact") else {
        panic!("Expected cloned path artifact");
    };
    assert!(cloned_path.consumed);
    assert_eq!(cloned_path.sweep_id, Some(cloned_sweep_id));

    let Artifact::Sweep(cloned_sweep) = updated_map
        .get(&cloned_sweep_id)
        .expect("Expected cloned sweep artifact")
    else {
        panic!("Expected cloned sweep artifact");
    };
    assert!(!cloned_sweep.consumed);
    assert_eq!(cloned_sweep.source_sweep_id, Some(source_sweep_id));
    assert_eq!(cloned_sweep.path_id, Some(cloned_path_id));
    assert_eq!(cloned_sweep.surface_ids, vec![cloned_wall_id]);

    let second_clone_sweep_id = ArtifactId::new(Uuid::new_v4());
    let mut second_clone_id_map = AHashMap::default();
    second_clone_id_map.insert(cloned_sweep_id, second_clone_sweep_id);
    let Artifact::Sweep(second_clone_sweep) = remap_artifact_for_clone(
        updated_map.get(&cloned_sweep_id).unwrap(),
        &second_clone_id_map,
        &CodeRef::placeholder(SourceRange::synthetic()),
        Uuid::new_v4(),
        cloned_sweep_id,
    ) else {
        panic!("Expected second cloned sweep artifact");
    };
    assert_eq!(second_clone_sweep.source_sweep_id, Some(source_sweep_id));

    let Artifact::Segment(cloned_seg) = updated_map
        .get(&cloned_seg_id)
        .expect("Expected cloned segment artifact")
    else {
        panic!("Expected cloned segment artifact");
    };
    assert_eq!(cloned_seg.path_id, cloned_path_id);
    assert_eq!(cloned_seg.source_segment_id, Some(source_seg_id));
    assert_eq!(cloned_seg.original_seg_id, Some(source_sketch_seg_id));
    assert_eq!(cloned_seg.surface_id, Some(cloned_wall_id));

    let Artifact::Wall(cloned_wall) = updated_map.get(&cloned_wall_id).expect("Expected cloned wall artifact") else {
        panic!("Expected cloned wall artifact");
    };
    assert_eq!(cloned_wall.sweep_id, cloned_sweep_id);
    assert_eq!(cloned_wall.path_ids, vec![cloned_path_id]);
}

#[test]
fn build_entity_clone_id_maps_from_child_queries() {
    let source_id = Uuid::new_v4();
    let clone_cmd_id = Uuid::new_v4();
    let old_children_cmd_id = Uuid::new_v4();
    let source_topology_id = Uuid::new_v4();
    let source_children_cmd_id = Uuid::new_v4();
    let new_children_cmd_id = Uuid::new_v4();
    let old_child_a = Uuid::new_v4();
    let old_child_b = Uuid::new_v4();
    let source_child_a = Uuid::new_v4();
    let source_child_b = Uuid::new_v4();
    let new_child_a = Uuid::new_v4();
    let new_child_b = Uuid::new_v4();

    let artifact_commands = vec![
        ArtifactCommand {
            cmd_id: clone_cmd_id,
            range: SourceRange::synthetic(),
            command: ModelingCmd::from(kcmc::each_cmd::EntityClone::builder().entity_id(source_id).build()),
            entity_clone_info: Some(EntityCloneInfo {
                source_artifact_id: ArtifactId::new(source_id),
                result_artifact_id: ArtifactId::new(clone_cmd_id),
                source_topology_id: ArtifactId::new(source_topology_id),
            }),
            omit_from_graph: false,
        },
        ArtifactCommand {
            cmd_id: old_children_cmd_id,
            range: SourceRange::synthetic(),
            command: ModelingCmd::from(
                kcmc::each_cmd::EntityGetAllChildUuids::builder()
                    .entity_id(source_id)
                    .build(),
            ),
            entity_clone_info: None,
            omit_from_graph: false,
        },
        ArtifactCommand {
            cmd_id: source_children_cmd_id,
            range: SourceRange::synthetic(),
            command: ModelingCmd::from(
                kcmc::each_cmd::EntityGetAllChildUuids::builder()
                    .entity_id(source_topology_id)
                    .build(),
            ),
            entity_clone_info: None,
            omit_from_graph: false,
        },
        ArtifactCommand {
            cmd_id: new_children_cmd_id,
            range: SourceRange::synthetic(),
            command: ModelingCmd::from(
                kcmc::each_cmd::EntityGetAllChildUuids::builder()
                    .entity_id(clone_cmd_id)
                    .build(),
            ),
            entity_clone_info: None,
            omit_from_graph: false,
        },
    ];

    let mut responses = AHashMap::default();
    let old_children_response: kcmc::output::EntityGetAllChildUuids =
        serde_json::from_value(serde_json::json!({ "entity_ids": [old_child_a, old_child_b] })).unwrap();
    let new_children_response: kcmc::output::EntityGetAllChildUuids =
        serde_json::from_value(serde_json::json!({ "entity_ids": [new_child_a, new_child_b] })).unwrap();
    let source_children_response: kcmc::output::EntityGetAllChildUuids =
        serde_json::from_value(serde_json::json!({ "entity_ids": [source_child_a, source_child_b] })).unwrap();
    responses.insert(
        old_children_cmd_id,
        OkModelingCmdResponse::EntityGetAllChildUuids(old_children_response),
    );
    responses.insert(
        source_children_cmd_id,
        OkModelingCmdResponse::EntityGetAllChildUuids(source_children_response),
    );
    responses.insert(
        new_children_cmd_id,
        OkModelingCmdResponse::EntityGetAllChildUuids(new_children_response),
    );

    let clone_id_maps = build_entity_clone_id_maps(&artifact_commands, &responses);
    let id_map = clone_id_maps
        .get(&clone_cmd_id)
        .expect("Expected clone ID map for clone command");

    assert_eq!(
        id_map.get(&ArtifactId::new(source_id)),
        Some(&ArtifactId::new(clone_cmd_id))
    );
    assert_eq!(
        id_map.get(&ArtifactId::new(old_child_a)),
        Some(&ArtifactId::new(new_child_a))
    );
    assert_eq!(
        id_map.get(&ArtifactId::new(old_child_b)),
        Some(&ArtifactId::new(new_child_b))
    );
    assert_eq!(
        id_map.get(&ArtifactId::new(source_child_a)),
        Some(&ArtifactId::new(new_child_a))
    );
    assert_eq!(
        id_map.get(&ArtifactId::new(source_child_b)),
        Some(&ArtifactId::new(new_child_b))
    );
    assert!(!id_map.contains_key(&ArtifactId::new(source_topology_id)));
}

#[test]
fn surface_blend_creates_blend_sweep_artifact() {
    let path_one_id = ArtifactId::new(Uuid::new_v4());
    let path_two_id = ArtifactId::new(Uuid::new_v4());
    let source_surface_one_id = ArtifactId::new(Uuid::new_v4());
    let source_surface_two_id = ArtifactId::new(Uuid::new_v4());
    let source_code_ref = CodeRef::placeholder(SourceRange::synthetic());

    let mut artifacts = IndexMap::new();
    artifacts.insert(
        source_surface_one_id,
        Artifact::Sweep(Sweep {
            id: source_surface_one_id,
            sub_type: SweepSubType::Extrusion,
            path_id: Some(path_one_id),
            surface_ids: Vec::new(),
            edge_ids: Vec::new(),
            code_ref: source_code_ref.clone(),
            source_sweep_id: None,
            trajectory_id: None,
            method: ArtifactSweepMethod::Merge,
            consumed: false,
            pattern_ids: Vec::new(),
        }),
    );
    artifacts.insert(
        source_surface_two_id,
        Artifact::Sweep(Sweep {
            id: source_surface_two_id,
            sub_type: SweepSubType::Extrusion,
            path_id: Some(path_two_id),
            surface_ids: Vec::new(),
            edge_ids: Vec::new(),
            code_ref: source_code_ref,
            source_sweep_id: None,
            trajectory_id: None,
            method: ArtifactSweepMethod::Merge,
            consumed: false,
            pattern_ids: Vec::new(),
        }),
    );

    let cmd_id = Uuid::new_v4();
    let command = ModelingCmd::from(
        kcmc::each_cmd::SurfaceBlend::builder()
            .surfaces(vec![
                kcmc::shared::SurfaceEdgeReference::builder()
                    .object_id(Uuid::from(source_surface_one_id))
                    .edges(vec![
                        kcmc::shared::FractionOfEdge::builder()
                            .edge_id(Uuid::new_v4())
                            .lower_bound(0.0)
                            .upper_bound(1.0)
                            .build(),
                    ])
                    .build(),
                kcmc::shared::SurfaceEdgeReference::builder()
                    .object_id(Uuid::from(source_surface_two_id))
                    .edges(vec![
                        kcmc::shared::FractionOfEdge::builder()
                            .edge_id(Uuid::new_v4())
                            .lower_bound(0.0)
                            .upper_bound(1.0)
                            .build(),
                    ])
                    .build(),
            ])
            .build(),
    );
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: SourceRange::synthetic(),
        command,
        entity_clone_info: None,
        omit_from_graph: false,
    };
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert_eq!(updated.len(), 1);
    let Artifact::Sweep(blend_sweep) = &updated[0] else {
        panic!("Expected SurfaceBlend to create a sweep artifact, got: {updated:?}");
    };

    assert_eq!(blend_sweep.id, ArtifactId::new(cmd_id));
    assert_eq!(blend_sweep.sub_type, SweepSubType::Blend);
    assert_eq!(blend_sweep.path_id, Some(path_one_id));
    assert_eq!(blend_sweep.trajectory_id, Some(path_two_id));
    assert_eq!(blend_sweep.method, ArtifactSweepMethod::New);
    assert!(!blend_sweep.consumed);

    let Some(Artifact::Sweep(source_sweep)) = artifacts.get_mut(&source_surface_one_id) else {
        panic!("Expected the first source surface to be a sweep");
    };
    source_sweep.path_id = None;

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();
    let Artifact::Sweep(blend_sweep) = &updated[0] else {
        panic!("Expected SurfaceBlend to create a sweep artifact, got: {updated:?}");
    };

    // Edge-sourced surface extrusions have no path; do not substitute a surface ID as path lineage.
    assert_eq!(blend_sweep.path_id, None);
}

#[test]
fn create_region_creates_region_path_sub_type() {
    let origin_path_id = ArtifactId::new(Uuid::new_v4());
    let origin_plane_id = ArtifactId::new(Uuid::new_v4());
    let source_code_ref = CodeRef::placeholder(SourceRange::synthetic());

    let mut artifacts = IndexMap::new();
    artifacts.insert(
        origin_path_id,
        Artifact::Path(Path {
            id: origin_path_id,
            sub_type: PathSubType::Sketch,
            plane_id: origin_plane_id,
            seg_ids: Vec::new(),
            consumed: false,
            sweep_id: None,
            trajectory_sweep_id: None,
            solid2d_id: None,
            code_ref: source_code_ref,
            composite_solid_id: None,
            sketch_block_id: None,
            origin_path_id: None,
            inner_path_id: None,
            outer_path_id: None,
            pattern_ids: Vec::new(),
        }),
    );

    let cmd_id = Uuid::new_v4();
    let command = ModelingCmd::from(
        kcmc::each_cmd::CreateRegion::builder()
            .object_id(Uuid::from(origin_path_id))
            .segment(Uuid::new_v4())
            .intersection_segment(Uuid::new_v4())
            .intersection_index(-1)
            .curve_clockwise(false)
            .build(),
    );
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: SourceRange::synthetic(),
        command,
        entity_clone_info: None,
        omit_from_graph: false,
    };
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert_eq!(updated.len(), 1);
    let Artifact::Path(region_path) = &updated[0] else {
        panic!("Expected CreateRegion to create a path artifact, got: {updated:?}");
    };
    assert_eq!(region_path.id, ArtifactId::new(cmd_id));
    assert_eq!(region_path.sub_type, PathSubType::Region);
    assert_eq!(region_path.plane_id, origin_plane_id);
    // A region path isn't created from a sketch block directly.
    assert_eq!(region_path.sketch_block_id, None);
    // It links back to the origin sketch path.
    assert_eq!(region_path.origin_path_id, Some(origin_path_id));
}

#[test]
fn pattern_artifact_links_to_source_geometry() {
    let path_id = ArtifactId::new(Uuid::new_v4());
    let sweep_id = ArtifactId::new(Uuid::new_v4());
    let pattern_id = ArtifactId::new(Uuid::new_v4());
    let plane_id = ArtifactId::new(Uuid::new_v4());
    let copy_id = Uuid::new_v4();
    let wall_id = ArtifactId::new(Uuid::new_v4());
    let cap_id = ArtifactId::new(Uuid::new_v4());
    let edge_id = ArtifactId::new(Uuid::new_v4());
    let copy_wall_id = Uuid::new_v4();
    let copy_cap_id = Uuid::new_v4();
    let copy_edge_id = Uuid::new_v4();
    let code_ref = CodeRef::placeholder(SourceRange::synthetic());
    let face_edge_infos: Vec<kcmc::output::FaceEdgeInfo> = serde_json::from_value(serde_json::json!([
        {
            "object_id": copy_id,
            "faces": [copy_wall_id, copy_cap_id],
            "edges": [copy_edge_id],
        }
    ]))
    .expect("valid face-edge info");

    let mut artifacts = IndexMap::new();
    artifacts.insert(
        path_id,
        Artifact::Path(Path {
            id: path_id,
            sub_type: PathSubType::Sketch,
            plane_id,
            seg_ids: Vec::new(),
            consumed: true,
            sweep_id: Some(sweep_id),
            trajectory_sweep_id: None,
            solid2d_id: None,
            code_ref: code_ref.clone(),
            composite_solid_id: None,
            sketch_block_id: None,
            origin_path_id: None,
            inner_path_id: None,
            outer_path_id: None,
            pattern_ids: Vec::new(),
        }),
    );
    artifacts.insert(
        sweep_id,
        Artifact::Sweep(Sweep {
            id: sweep_id,
            sub_type: SweepSubType::Extrusion,
            path_id: Some(path_id),
            surface_ids: vec![wall_id, cap_id],
            edge_ids: vec![edge_id],
            code_ref: code_ref.clone(),
            source_sweep_id: None,
            trajectory_id: None,
            method: ArtifactSweepMethod::Merge,
            consumed: false,
            pattern_ids: Vec::new(),
        }),
    );
    artifacts.insert(
        wall_id,
        Artifact::Wall(Wall {
            id: wall_id,
            seg_id: ArtifactId::new(Uuid::new_v4()),
            edge_cut_edge_ids: vec![edge_id],
            sweep_id,
            path_ids: Vec::new(),
            face_code_ref: code_ref.clone(),
            cmd_id: Uuid::new_v4(),
        }),
    );
    artifacts.insert(
        cap_id,
        Artifact::Cap(Cap {
            id: cap_id,
            sub_type: CapSubType::End,
            edge_cut_edge_ids: Vec::new(),
            sweep_id,
            path_ids: Vec::new(),
            face_code_ref: code_ref.clone(),
            cmd_id: Uuid::new_v4(),
        }),
    );
    artifacts.insert(
        edge_id,
        Artifact::SweepEdge(SweepEdge {
            id: edge_id,
            sub_type: SweepEdgeSubType::Opposite,
            seg_id: ArtifactId::new(Uuid::new_v4()),
            cmd_id: Uuid::new_v4(),
            index: 0,
            sweep_id,
            common_surface_ids: vec![wall_id, cap_id],
        }),
    );

    let updated = pattern_artifact_updates(
        &artifacts,
        pattern_id,
        PatternSubType::Circular,
        path_id,
        &face_edge_infos,
        code_ref,
    );

    assert!(matches!(
        updated.first(),
        Some(Artifact::Pattern(Pattern {
            id,
            sub_type: PatternSubType::Circular,
            source_id,
            copy_ids,
            copy_face_ids,
            copy_edge_ids,
            ..
        })) if *id == pattern_id
            && *source_id == path_id
            && copy_ids == &vec![ArtifactId::new(copy_id)]
            && copy_face_ids == &vec![ArtifactId::new(copy_wall_id), ArtifactId::new(copy_cap_id)]
            && copy_edge_ids == &vec![ArtifactId::new(copy_edge_id)]
    ));
    assert!(updated.iter().any(|artifact| {
        matches!(artifact, Artifact::Path(path) if path.id == path_id && path.pattern_ids == vec![pattern_id])
    }));
    assert!(updated.iter().any(|artifact| {
        matches!(artifact, Artifact::Sweep(sweep) if sweep.id == sweep_id && sweep.pattern_ids == vec![pattern_id])
    }));
    assert!(!updated.iter().any(|artifact| artifact.id() == ArtifactId::new(copy_id)));
    assert!(
        !updated
            .iter()
            .any(|artifact| matches!(artifact, Artifact::Wall(_) | Artifact::Cap(_) | Artifact::SweepEdge(_)))
    );
}

#[test]
fn pattern_edge_owners_survive_merge_and_clone() {
    let id = |n| ArtifactId::new(Uuid::from_u128(n));
    let pattern = |copies: serde_json::Value| {
        let infos: Vec<kcmc::output::FaceEdgeInfo> = serde_json::from_value(copies).unwrap();
        pattern_artifact_updates(
            &IndexMap::new(),
            id(1),
            PatternSubType::Linear,
            id(2),
            &infos,
            CodeRef::default(),
        )
        .remove(0)
    };
    let mut original = pattern(serde_json::json!([
        { "object_id": id(3), "faces": [], "edges": [id(10), id(11)] },
        { "object_id": id(4), "faces": [], "edges": [] },
        { "object_id": id(5), "faces": [], "edges": [id(12)] },
    ]));
    let Artifact::Pattern(initial) = &original else {
        panic!("Expected a pattern");
    };
    assert_eq!(initial.copy_edge_owner_indices, [0, 0, 2]);

    // The update repeats one edge and changes the order of the copies.
    let update = pattern(serde_json::json!([
        { "object_id": id(5), "faces": [], "edges": [id(12), id(13)] },
        { "object_id": id(6), "faces": [], "edges": [id(14)] },
        { "object_id": id(3), "faces": [], "edges": [id(15)] },
    ]));
    assert!(merge_artifacts(&mut original, update).is_none());
    let Artifact::Pattern(merged) = &original else {
        panic!("Expected a pattern");
    };
    assert_eq!(merged.copy_ids, [id(3), id(4), id(5), id(6)]);
    assert_eq!(merged.copy_edge_ids, [id(10), id(11), id(12), id(13), id(14), id(15)]);
    assert_eq!(merged.copy_edge_owner_indices, [0, 0, 2, 2, 3, 0]);

    let remap = AHashMap::from_iter([(id(5), id(7)), (id(13), id(16))]);
    let Artifact::Pattern(cloned) =
        remap_artifact_for_clone(&original, &remap, &CodeRef::default(), Uuid::new_v4(), id(1))
    else {
        panic!("Expected a pattern");
    };
    assert_eq!(cloned.copy_edge_owner_indices, merged.copy_edge_owner_indices);
    assert_eq!(cloned.copy_edge_ids[3], id(16));
    assert_eq!(cloned.copy_ids[cloned.copy_edge_owner_indices[3]], id(7));
}

#[test]
fn pattern_merge_does_not_assign_new_owners_to_legacy_edges() {
    let id = |n| ArtifactId::new(Uuid::from_u128(n));
    let mut legacy: Pattern = serde_json::from_value(serde_json::json!({
        "id": id(1),
        "subType": "linear",
        "sourceId": id(2),
        "copyIds": [id(3)],
        "copyFaceIds": [],
        "copyEdgeIds": [id(4)],
        "codeRef": CodeRef::default(),
    }))
    .unwrap();
    let update = Pattern {
        copy_ids: vec![id(5)],
        copy_edge_ids: vec![id(6)],
        copy_edge_owner_indices: vec![0],
        ..legacy.clone()
    };
    assert!(merge_pattern(&mut legacy, Artifact::Pattern(update)).is_none());
    assert_eq!(legacy.copy_edge_ids, [id(4), id(6)]);
    assert!(legacy.copy_edge_owner_indices.is_empty());
    let serialized = serde_json::to_value(legacy).unwrap();
    assert!(serialized.get("copyEdgeOwnerIndices").is_none());
}

#[test]
fn pattern_artifact_does_not_materialize_composite_solid_copies() {
    let source_id = ArtifactId::new(Uuid::new_v4());
    let pattern_id = ArtifactId::new(Uuid::new_v4());
    let copy_id = Uuid::new_v4();
    let face_edge_infos: Vec<kcmc::output::FaceEdgeInfo> = serde_json::from_value(serde_json::json!([
        {
            "object_id": copy_id,
            "faces": [Uuid::new_v4()],
            "edges": [Uuid::new_v4()],
        }
    ]))
    .expect("valid face-edge info");
    let mut artifacts = IndexMap::new();
    artifacts.insert(
        source_id,
        Artifact::CompositeSolid(CompositeSolid {
            id: source_id,
            consumed: false,
            sub_type: CompositeSolidSubType::Union,
            output_index: Some(2),
            solid_ids: vec![ArtifactId::new(Uuid::new_v4())],
            tool_ids: Vec::new(),
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            composite_solid_id: Some(ArtifactId::new(Uuid::new_v4())),
            pattern_ids: Vec::new(),
        }),
    );

    let updated = pattern_artifact_updates(
        &artifacts,
        pattern_id,
        PatternSubType::Linear,
        source_id,
        &face_edge_infos,
        CodeRef::placeholder(SourceRange::synthetic()),
    );

    assert!(!updated.iter().any(|artifact| artifact.id() == ArtifactId::new(copy_id)));
    assert!(updated.iter().any(|artifact| {
        matches!(
            artifact,
            Artifact::CompositeSolid(source)
                if source.id == source_id && source.pattern_ids == vec![pattern_id]
        )
    }));
}

#[test]
fn entity_clone_resolves_pattern_copy_lazily() {
    let source_path_id = ArtifactId::new(Uuid::new_v4());
    let source_sweep_id = ArtifactId::new(Uuid::new_v4());
    let source_wall_id = ArtifactId::new(Uuid::new_v4());
    let source_cap_id = ArtifactId::new(Uuid::new_v4());
    let source_edge_id = ArtifactId::new(Uuid::new_v4());
    let pattern_id = ArtifactId::new(Uuid::new_v4());
    let copy_id = Uuid::new_v4();
    let copy_face_id = Uuid::new_v4();
    let copy_cap_id = Uuid::new_v4();
    let copy_edge_id = Uuid::new_v4();
    let clone_id = Uuid::new_v4();
    let cloned_sweep_id = ArtifactId::new(Uuid::new_v4());
    let cloned_face_id = ArtifactId::new(Uuid::new_v4());
    let cloned_cap_id = ArtifactId::new(Uuid::new_v4());
    let cloned_edge_id = ArtifactId::new(Uuid::new_v4());
    let code_ref = CodeRef::placeholder(SourceRange::synthetic());
    let mut artifacts = IndexMap::new();
    artifacts.insert(
        source_path_id,
        Artifact::Path(Path {
            id: source_path_id,
            sub_type: PathSubType::Region,
            plane_id: ArtifactId::new(Uuid::new_v4()),
            seg_ids: Vec::new(),
            consumed: true,
            sweep_id: Some(source_sweep_id),
            trajectory_sweep_id: None,
            solid2d_id: None,
            code_ref: code_ref.clone(),
            composite_solid_id: None,
            sketch_block_id: None,
            origin_path_id: None,
            inner_path_id: None,
            outer_path_id: None,
            pattern_ids: Vec::new(),
        }),
    );
    artifacts.insert(
        source_sweep_id,
        Artifact::Sweep(Sweep {
            id: source_sweep_id,
            sub_type: SweepSubType::Extrusion,
            path_id: Some(source_path_id),
            surface_ids: vec![source_wall_id, source_cap_id],
            edge_ids: vec![source_edge_id],
            code_ref: code_ref.clone(),
            source_sweep_id: None,
            trajectory_id: None,
            method: ArtifactSweepMethod::New,
            consumed: false,
            pattern_ids: Vec::new(),
        }),
    );
    artifacts.insert(
        source_wall_id,
        Artifact::Wall(Wall {
            id: source_wall_id,
            seg_id: ArtifactId::new(Uuid::new_v4()),
            edge_cut_edge_ids: Vec::new(),
            sweep_id: source_sweep_id,
            path_ids: Vec::new(),
            face_code_ref: code_ref.clone(),
            cmd_id: Uuid::new_v4(),
        }),
    );
    artifacts.insert(
        source_edge_id,
        Artifact::SweepEdge(SweepEdge {
            id: source_edge_id,
            sub_type: SweepEdgeSubType::Opposite,
            seg_id: ArtifactId::new(Uuid::new_v4()),
            cmd_id: Uuid::new_v4(),
            index: 0,
            sweep_id: source_sweep_id,
            common_surface_ids: vec![source_wall_id, source_cap_id],
        }),
    );
    artifacts.insert(
        source_cap_id,
        Artifact::Cap(Cap {
            id: source_cap_id,
            sub_type: CapSubType::End,
            edge_cut_edge_ids: Vec::new(),
            sweep_id: source_sweep_id,
            path_ids: Vec::new(),
            face_code_ref: code_ref.clone(),
            cmd_id: Uuid::new_v4(),
        }),
    );
    let face_edge_infos: Vec<kcmc::output::FaceEdgeInfo> = serde_json::from_value(serde_json::json!([
        {
            "object_id": copy_id,
            "faces": [copy_face_id, copy_cap_id],
            "edges": [copy_edge_id],
        }
    ]))
    .expect("valid face-edge info");
    for update in pattern_artifact_updates(
        &artifacts,
        pattern_id,
        PatternSubType::Circular,
        source_sweep_id,
        &face_edge_infos,
        code_ref,
    ) {
        merge_artifact_into_map(&mut artifacts, update);
    }
    assert!(!artifacts.contains_key(&ArtifactId::new(copy_id)));

    let artifact_command = ArtifactCommand {
        cmd_id: clone_id,
        range: SourceRange::synthetic(),
        command: ModelingCmd::from(kcmc::each_cmd::EntityClone::builder().entity_id(copy_id).build()),
        entity_clone_info: Some(EntityCloneInfo {
            source_artifact_id: ArtifactId::new(copy_id),
            result_artifact_id: cloned_sweep_id,
            source_topology_id: source_path_id,
        }),
        omit_from_graph: false,
    };
    let mut clone_id_map = AHashMap::default();
    clone_id_map.insert(ArtifactId::new(copy_face_id), cloned_face_id);
    clone_id_map.insert(ArtifactId::new(copy_cap_id), cloned_cap_id);
    clone_id_map.insert(ArtifactId::new(copy_edge_id), cloned_edge_id);
    clone_id_map.insert(source_wall_id, cloned_face_id);
    clone_id_map.insert(source_cap_id, cloned_cap_id);
    clone_id_map.insert(source_edge_id, cloned_edge_id);
    let entity_clone_id_maps = AHashMap::from_iter([(clone_id, clone_id_map)]);
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &entity_clone_id_maps,
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();
    let Some(Artifact::Sweep(cloned_sweep)) = updated.iter().find(|artifact| artifact.id() == cloned_sweep_id) else {
        panic!("Expected clone() to create a Sweep from the pattern copy");
    };
    assert_eq!(cloned_sweep.surface_ids, vec![cloned_face_id, cloned_cap_id]);
    assert_eq!(cloned_sweep.edge_ids, vec![cloned_edge_id]);
    assert_eq!(cloned_sweep.source_sweep_id, Some(source_sweep_id));
    assert_eq!(cloned_sweep.path_id, Some(ArtifactId::new(clone_id)));
    assert!(!cloned_sweep.consumed);
    assert!(updated.iter().any(|artifact| {
        matches!(
            artifact,
            Artifact::Path(path)
                if path.id == ArtifactId::new(clone_id)
                    && path.sweep_id == Some(cloned_sweep_id)
        )
    }));
    assert!(updated.iter().any(|artifact| {
        matches!(
            artifact,
            Artifact::Wall(wall)
                if wall.id == cloned_face_id
                    && wall.sweep_id == cloned_sweep_id
        )
    }));
    assert!(updated.iter().any(|artifact| {
        matches!(
            artifact,
            Artifact::Cap(cap)
                if cap.id == cloned_cap_id
                    && cap.sweep_id == cloned_sweep_id
        )
    }));
    assert!(updated.iter().any(|artifact| {
        matches!(
            artifact,
            Artifact::SweepEdge(edge)
                if edge.id == cloned_edge_id
                    && edge.sweep_id == cloned_sweep_id
        )
    }));
}

#[test]
fn entity_clone_of_2d_pattern_copy_does_not_create_body() {
    let source_path_id = ArtifactId::new(Uuid::new_v4());
    let source_sweep_id = ArtifactId::new(Uuid::new_v4());
    let pattern_id = ArtifactId::new(Uuid::new_v4());
    let copy_id = Uuid::new_v4();
    let clone_id = Uuid::new_v4();
    let code_ref = CodeRef::placeholder(SourceRange::synthetic());
    let mut artifacts = IndexMap::new();
    artifacts.insert(
        source_path_id,
        Artifact::Path(Path {
            id: source_path_id,
            sub_type: PathSubType::Sketch,
            plane_id: ArtifactId::new(Uuid::new_v4()),
            seg_ids: Vec::new(),
            consumed: true,
            sweep_id: Some(source_sweep_id),
            trajectory_sweep_id: None,
            solid2d_id: None,
            code_ref: code_ref.clone(),
            composite_solid_id: None,
            sketch_block_id: None,
            origin_path_id: None,
            inner_path_id: None,
            outer_path_id: None,
            pattern_ids: vec![pattern_id],
        }),
    );
    artifacts.insert(
        source_sweep_id,
        Artifact::Sweep(Sweep {
            id: source_sweep_id,
            sub_type: SweepSubType::Extrusion,
            path_id: Some(source_path_id),
            surface_ids: Vec::new(),
            edge_ids: Vec::new(),
            code_ref: code_ref.clone(),
            source_sweep_id: None,
            trajectory_id: None,
            method: ArtifactSweepMethod::New,
            consumed: false,
            pattern_ids: vec![pattern_id],
        }),
    );
    artifacts.insert(
        pattern_id,
        Artifact::Pattern(Pattern {
            id: pattern_id,
            sub_type: PatternSubType::Linear,
            source_id: source_path_id,
            copy_ids: vec![ArtifactId::new(copy_id)],
            copy_face_ids: Vec::new(),
            copy_edge_ids: Vec::new(),
            copy_edge_owner_indices: Vec::new(),
            code_ref,
        }),
    );

    let artifact_command = ArtifactCommand {
        cmd_id: clone_id,
        range: SourceRange::synthetic(),
        command: ModelingCmd::from(kcmc::each_cmd::EntityClone::builder().entity_id(copy_id).build()),
        entity_clone_info: None,
        omit_from_graph: false,
    };
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert!(
        updated.is_empty(),
        "Expected a cloned 2D pattern copy not to create body artifacts, got: {updated:?}"
    );
}

#[test]
fn primitive_edge_does_not_replace_existing_segment_artifact() {
    let shared_id = ArtifactId::new(Uuid::new_v4());
    let path_id = ArtifactId::new(Uuid::new_v4());
    let solid_id = ArtifactId::new(Uuid::new_v4());

    let mut map = IndexMap::new();
    map.insert(
        shared_id,
        Artifact::Segment(Segment {
            id: shared_id,
            path_id,
            source_segment_id: None,
            original_seg_id: None,
            surface_id: None,
            edge_ids: Vec::new(),
            edge_cut_id: None,
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            common_surface_ids: Vec::new(),
        }),
    );

    merge_artifact_into_map(
        &mut map,
        Artifact::PrimitiveEdge(PrimitiveEdge {
            id: shared_id,
            solid_id,
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
        }),
    );

    assert!(matches!(map.get(&shared_id), Some(Artifact::Segment(_))));
}

#[test]
fn primitive_face_does_not_replace_existing_cap_artifact() {
    let shared_id = ArtifactId::new(Uuid::new_v4());
    let sweep_id = ArtifactId::new(Uuid::new_v4());
    let solid_id = ArtifactId::new(Uuid::new_v4());

    let mut map = IndexMap::new();
    map.insert(
        shared_id,
        Artifact::Cap(Cap {
            id: shared_id,
            sub_type: CapSubType::End,
            edge_cut_edge_ids: Vec::new(),
            sweep_id,
            path_ids: Vec::new(),
            face_code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            cmd_id: Uuid::new_v4(),
        }),
    );

    merge_artifact_into_map(
        &mut map,
        Artifact::PrimitiveFace(PrimitiveFace {
            id: shared_id,
            solid_id,
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
        }),
    );

    assert!(matches!(map.get(&shared_id), Some(Artifact::Cap(_))));
}

#[test]
fn edge_specifier_surface_extrude_creates_sweep_without_path_id() {
    let cmd_id = Uuid::new_v4();
    let side_face_a = Uuid::new_v4();
    let side_face_b = Uuid::new_v4();
    let edge_reference = kcmc::shared::EdgeSpecifier::builder()
        .side_faces(vec![side_face_a, side_face_b])
        .build();
    let command = ModelingCmd::from(
        kcmc::each_cmd::Extrude::builder()
            .target_reference(edge_reference)
            .distance(10.0.into())
            .body_type(kittycad_modeling_cmds::shared::BodyType::Surface)
            .extrude_method(kittycad_modeling_cmds::shared::ExtrudeMethod::New)
            .build(),
    );
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: SourceRange::synthetic(),
        command,
        entity_clone_info: None,
        omit_from_graph: false,
    };
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &IndexMap::default(),
        &artifact_command,
        &AHashMap::default(),
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert_eq!(updated.len(), 1);
    assert!(matches!(
        &updated[0],
        Artifact::Sweep(Sweep {
            id,
            path_id: None,
            ..
        }) if *id == ArtifactId::new(cmd_id)
    ));
}

#[test]
fn edge_specifier_cut_creates_one_edge_cut_per_source_selector() {
    let cmd_id = Uuid::new_v4();
    let object_id = Uuid::new_v4();
    let side_face_a = Uuid::new_v4();
    let side_face_b = Uuid::new_v4();
    let edge_reference_a = kcmc::shared::EdgeSpecifier::builder()
        .side_faces(vec![side_face_a, side_face_b])
        .build();
    let edge_reference_b = kcmc::shared::EdgeSpecifier::builder()
        .side_faces(vec![side_face_b, side_face_a])
        .build();
    let extra_face_id = Uuid::new_v4();
    let command = ModelingCmd::from(
        kcmc::each_cmd::Solid3dCutEdgeReferences::builder()
            .object_id(object_id)
            .edges_references(vec![edge_reference_a, edge_reference_b])
            .extra_face_ids(vec![extra_face_id])
            .cut_type(kcmc::shared::CutTypeV2::Fillet {
                radius: kcmc::length_unit::LengthUnit(1.0),
                second_length: None,
            })
            .tolerance(kcmc::length_unit::LengthUnit(0.0001))
            .build(),
    );
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: SourceRange::synthetic(),
        command,
        entity_clone_info: None,
        omit_from_graph: false,
    };
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let mut artifacts = IndexMap::default();
    let body_id = ArtifactId::new(object_id);
    artifacts.insert(
        body_id,
        Artifact::Sweep(Sweep {
            id: body_id,
            sub_type: SweepSubType::Extrusion,
            path_id: None,
            surface_ids: vec![ArtifactId::new(side_face_a), ArtifactId::new(side_face_b)],
            edge_ids: Vec::new(),
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            source_sweep_id: None,
            trajectory_id: None,
            method: ArtifactSweepMethod::New,
            consumed: false,
            pattern_ids: Vec::new(),
        }),
    );
    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &AHashMap::default(),
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert_eq!(updated.len(), 3);
    assert!(matches!(
        &updated[0],
        Artifact::EdgeCut(EdgeCut {
            id,
            sub_type: EdgeCutSubType::Fillet,
            source_selector_index: Some(0),
            consumed_edge_id: None,
            ..
        }) if *id == ArtifactId::new(cmd_id)
    ));
    assert!(matches!(
        &updated[1],
        Artifact::EdgeCut(EdgeCut {
            id,
            sub_type: EdgeCutSubType::Fillet,
            source_selector_index: Some(1),
            consumed_edge_id: None,
            ..
        }) if *id == ArtifactId::new(extra_face_id)
    ));
    let Some(Artifact::Sweep(body_update)) = updated.last() else {
        panic!("Missing treatment body update");
    };
    assert_eq!(body_update.id, body_id);
    assert_eq!(
        body_update.surface_ids,
        vec![ArtifactId::new(cmd_id), ArtifactId::new(extra_face_id)]
    );
}

#[test]
fn edge_specifier_surface_extrude_child_query_registers_generated_topology() {
    let body_id = ArtifactId::new(Uuid::new_v4());
    let face_id = Uuid::new_v4();
    let edge_id = Uuid::new_v4();
    let code_ref = CodeRef::placeholder(SourceRange::synthetic());

    let mut artifacts = IndexMap::new();
    artifacts.insert(
        body_id,
        Artifact::Sweep(Sweep {
            id: body_id,
            sub_type: SweepSubType::Extrusion,
            path_id: None,
            surface_ids: Vec::new(),
            edge_ids: Vec::new(),
            code_ref: code_ref.clone(),
            source_sweep_id: None,
            trajectory_id: None,
            method: ArtifactSweepMethod::New,
            consumed: false,
            pattern_ids: Vec::new(),
        }),
    );

    let cmd_id = Uuid::new_v4();
    let command = ModelingCmd::from(
        kcmc::each_cmd::EntityGetAllChildUuids::builder()
            .entity_id(Uuid::from(body_id))
            .build(),
    );
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: SourceRange::synthetic(),
        command,
        omit_from_graph: false,
        entity_clone_info: None,
    };
    let child_response: kcmc::output::EntityGetAllChildUuids = serde_json::from_value(serde_json::json!({
        "entity_ids": [face_id, edge_id],
    }))
    .expect("valid child UUID response");
    let mut responses = AHashMap::default();
    responses.insert(cmd_id, OkModelingCmdResponse::EntityGetAllChildUuids(child_response));
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &responses,
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert_eq!(updated.len(), 3);
    assert!(updated.iter().any(|artifact| {
        matches!(
            artifact,
            Artifact::Sweep(Sweep {
                id,
                path_id: None,
                surface_ids,
                edge_ids,
                ..
            }) if *id == body_id
                && surface_ids == &vec![ArtifactId::new(face_id)]
                && edge_ids == &vec![ArtifactId::new(edge_id)]
        )
    }));
    assert!(updated.iter().any(|artifact| {
        matches!(
            artifact,
            Artifact::PrimitiveFace(PrimitiveFace { id, solid_id, code_ref: primitive_code_ref })
                if *id == ArtifactId::new(face_id)
                    && *solid_id == body_id
                    && primitive_code_ref == &code_ref
        )
    }));
    assert!(updated.iter().any(|artifact| {
        matches!(
            artifact,
            Artifact::PrimitiveEdge(PrimitiveEdge { id, solid_id, code_ref: primitive_code_ref })
                if *id == ArtifactId::new(edge_id)
                    && *solid_id == body_id
                    && primitive_code_ref == &code_ref
        )
    }));
}

#[test]
fn mirror_3d_artifacts_include_mirrored_body_with_face_and_edge_ids() {
    let path_id = ArtifactId::new(Uuid::new_v4());
    let source_sweep_id = ArtifactId::new(Uuid::new_v4());
    let mirrored_sweep_id = Uuid::new_v4();
    let face_one_id = Uuid::new_v4();
    let face_two_id = Uuid::new_v4();
    let edge_id = Uuid::new_v4();
    let code_ref = CodeRef::placeholder(SourceRange::synthetic());

    let mut artifacts = IndexMap::new();
    artifacts.insert(
        path_id,
        Artifact::Path(Path {
            id: path_id,
            sub_type: PathSubType::Region,
            plane_id: ArtifactId::new(Uuid::new_v4()),
            seg_ids: Vec::new(),
            consumed: true,
            sweep_id: Some(source_sweep_id),
            trajectory_sweep_id: None,
            solid2d_id: None,
            code_ref: CodeRef::placeholder(SourceRange::synthetic()),
            composite_solid_id: None,
            sketch_block_id: None,
            origin_path_id: None,
            inner_path_id: None,
            outer_path_id: None,
            pattern_ids: Vec::new(),
        }),
    );
    artifacts.insert(
        source_sweep_id,
        Artifact::Sweep(Sweep {
            id: source_sweep_id,
            sub_type: SweepSubType::Extrusion,
            path_id: Some(path_id),
            surface_ids: Vec::new(),
            edge_ids: Vec::new(),
            code_ref,
            source_sweep_id: None,
            trajectory_id: None,
            method: ArtifactSweepMethod::Merge,
            consumed: false,
            pattern_ids: Vec::new(),
        }),
    );

    let cmd_id = Uuid::new_v4();
    let command = ModelingCmd::from(
        kcmc::each_cmd::EntityMirrorAcross::builder()
            .ids(vec![Uuid::from(path_id)])
            .across(kittycad_modeling_cmds::shared::MirrorAcross::Plane { id: Uuid::new_v4() })
            .build(),
    );
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: SourceRange::synthetic(),
        command,
        entity_clone_info: None,
        omit_from_graph: false,
    };
    let mirror_response: kcmc::output::EntityMirrorAcross = serde_json::from_value(serde_json::json!({
        "entity_face_edge_ids": [
            {
                "object_id": mirrored_sweep_id,
                "faces": [face_one_id, face_two_id],
                "edges": [edge_id],
            }
        ]
    }))
    .expect("valid mirror response");
    let mut responses = AHashMap::default();
    responses.insert(cmd_id, OkModelingCmdResponse::EntityMirrorAcross(mirror_response));
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &artifacts,
        &artifact_command,
        &responses,
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert_eq!(updated.len(), 1);
    assert!(updated.iter().any(|artifact| {
        matches!(
            artifact,
            Artifact::Sweep(Sweep {
                id,
                surface_ids,
                edge_ids,
                ..
            }) if *id == ArtifactId::new(mirrored_sweep_id)
                && surface_ids == &vec![ArtifactId::new(face_one_id), ArtifactId::new(face_two_id)]
                && edge_ids == &vec![ArtifactId::new(edge_id)]
        )
    }));
}

#[test]
fn failed_mirror_3d_command_does_not_update_artifact_graph() {
    let cmd_id = Uuid::new_v4();
    let command = ModelingCmd::from(
        kcmc::each_cmd::EntityMirrorAcross::builder()
            .ids(vec![Uuid::new_v4()])
            .across(kittycad_modeling_cmds::shared::MirrorAcross::Plane { id: Uuid::new_v4() })
            .build(),
    );
    let artifact_command = ArtifactCommand {
        cmd_id,
        range: SourceRange::synthetic(),
        command,
        entity_clone_info: None,
        omit_from_graph: false,
    };
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast, Default::default());

    let updated = artifacts_to_update(
        &IndexMap::default(),
        &artifact_command,
        &AHashMap::default(),
        &AHashMap::default(),
        &AHashMap::default(),
        &programs,
        0,
        &IndexMap::default(),
        &AHashMap::default(),
    )
    .unwrap();

    assert!(updated.is_empty());
}

fn replay_extrusion(count: u128, open: bool) -> ArtifactGraph {
    use serde_json::json;

    let id = |n| ArtifactId::new(Uuid::from_u128(n));
    let path_id = id(2);
    let sweep_id = id(3);
    let mut artifacts = IndexMap::new();
    artifacts.insert(
        path_id,
        Artifact::Path(Path {
            id: path_id,
            sub_type: PathSubType::Sketch,
            plane_id: id(1),
            seg_ids: (0..count).map(|i| id(10 + i * 4)).collect(),
            consumed: true,
            sweep_id: Some(sweep_id),
            trajectory_sweep_id: None,
            solid2d_id: None,
            code_ref: placeholder_code_ref(),
            composite_solid_id: None,
            sketch_block_id: None,
            origin_path_id: None,
            inner_path_id: None,
            outer_path_id: None,
            pattern_ids: Vec::new(),
        }),
    );
    for i in 0..count {
        let source_seg_id = id(10 + i * 4);
        artifacts.insert(
            source_seg_id,
            Artifact::Segment(Segment {
                id: source_seg_id,
                path_id,
                source_segment_id: None,
                original_seg_id: None,
                surface_id: None,
                edge_ids: Vec::new(),
                edge_cut_id: None,
                code_ref: placeholder_code_ref(),
                common_surface_ids: Vec::new(),
            }),
        );
    }
    artifacts.insert(
        sweep_id,
        Artifact::Sweep(Sweep {
            id: sweep_id,
            sub_type: SweepSubType::Extrusion,
            path_id: Some(path_id),
            surface_ids: Vec::new(),
            edge_ids: Vec::new(),
            code_ref: placeholder_code_ref(),
            source_sweep_id: None,
            trajectory_id: None,
            method: ArtifactSweepMethod::Merge,
            consumed: true,
            pattern_ids: Vec::new(),
        }),
    );

    let mut faces = Vec::new();
    let mut edges = Vec::new();
    for i in 0..count {
        let segment = 10 + i * 4;
        let wall = id(segment + 1);
        let previous = if i > 0 {
            id(segment - 1)
        } else if open {
            id(9)
        } else {
            id(9 + count * 4)
        };
        let mut adjacent_faces = vec![wall];
        if !open || i + 1 < count {
            adjacent_faces.push(id(11 + (i + 1) % count * 4));
        }
        faces.push(json!({"curve_id": id(segment), "face_id": wall, "cap": "none"}));
        edges.push(json!({
            "original_info": {"edge_id": id(segment), "faces": [wall, id(6)]},
            "opposite_info": {"edge_id": id(segment + 2), "faces": [id(7), wall]},
            "adjacent_info": {"edge_id": id(segment + 3), "faces": adjacent_faces},
            "previous_adjacent_info": {"edge_id": previous, "faces": [wall]}
        }));
    }
    faces.push(json!({"face_id": id(6), "cap": "bottom"}));
    faces.push(json!({"face_id": id(7), "cap": "top"}));

    let command = |n, command| ArtifactCommand {
        cmd_id: Uuid::from_u128(n),
        range: SourceRange::synthetic(),
        command,
        entity_clone_info: None,
        omit_from_graph: false,
    };
    let commands = [
        command(
            4,
            kcmc::Solid3dGetExtrusionFaceInfo::builder()
                .object_id(path_id.into())
                .build()
                .into(),
        ),
        command(
            5,
            kcmc::Solid3dGetAdjacencyInfo::builder()
                .object_id(path_id.into())
                .build()
                .into(),
        ),
    ];
    let response = |n, modeling_response| {
        let cmd_id = Uuid::from_u128(n);
        (
            cmd_id,
            WebSocketResponse::Success(kcmc::websocket::SuccessWebSocketResponse {
                success: true,
                request_id: Some(cmd_id),
                resp: OkWebSocketResponseData::Modeling { modeling_response },
            }),
        )
    };
    let responses = IndexMap::from_iter([
        response(
            4,
            OkModelingCmdResponse::Solid3dGetExtrusionFaceInfo(
                serde_json::from_value(json!({"faces": faces})).unwrap(),
            ),
        ),
        response(
            5,
            OkModelingCmdResponse::Solid3dGetAdjacencyInfo(serde_json::from_value(json!({"edges": edges})).unwrap()),
        ),
    ]);
    let ast = crate::parsing::parse_str("", ModuleId::default()).unwrap();
    let programs = crate::execution::ProgramLookup::new(ast.clone(), Default::default());
    let graph = ArtifactGraph::from_parts(artifacts, 0);
    build_artifact_graph(
        &commands,
        &responses,
        &ast,
        &mut IndexMap::default(),
        graph,
        &programs,
        &Default::default(),
    )
    .unwrap()
}

#[test]
fn extrusion_preserves_face_and_edge_order_for_open_components() {
    let graph = replay_extrusion(2, true);
    let id = |n| ArtifactId::new(Uuid::from_u128(n));
    let ids = |values: &[u128]| values.iter().copied().map(id).collect::<Vec<_>>();
    let Some(Artifact::Sweep(sweep)) = graph.get(&id(3)) else {
        panic!("missing sweep")
    };
    assert_eq!(sweep.surface_ids, ids(&[11, 15, 6, 7]));
    assert_eq!(sweep.edge_ids, ids(&[12, 13, 9, 16, 17]));
    for (seg, expected) in [(10, ids(&[12, 13, 9])), (14, ids(&[16, 17]))] {
        let Some(Artifact::Segment(segment)) = graph.get(&id(seg)) else {
            panic!("missing segment")
        };
        let Some(Artifact::Wall(wall)) = graph.get(&id(seg + 1)) else {
            panic!("missing wall")
        };
        assert_eq!(segment.common_surface_ids, ids(&[seg + 1, 6]));
        assert_eq!(segment.edge_ids, expected);
        assert_eq!(wall.edge_cut_edge_ids, expected);
    }
    let edges: Vec<_> = graph
        .values()
        .filter_map(|a| match a {
            Artifact::SweepEdge(edge) => Some(edge.clone()),
            _ => None,
        })
        .collect();
    let edge = |n, sub_type, index: usize, faces: &[u128]| SweepEdge {
        id: id(n),
        sub_type,
        seg_id: id(if index == 0 { 10 } else { 14 }),
        cmd_id: Uuid::from_u128(5),
        index,
        sweep_id: id(3),
        common_surface_ids: ids(faces),
    };
    assert_eq!(
        edges,
        vec![
            edge(12, SweepEdgeSubType::Opposite, 0, &[7, 11]),
            edge(13, SweepEdgeSubType::Adjacent, 0, &[11, 15]),
            edge(9, SweepEdgeSubType::PreviousAdjacent, 0, &[11]),
            edge(16, SweepEdgeSubType::Opposite, 1, &[7, 15]),
            edge(17, SweepEdgeSubType::Adjacent, 1, &[15]),
        ]
    );
}

#[test]
fn closed_extrusion_does_not_repeat_the_last_adjacent_edge_at_the_start() {
    let graph = replay_extrusion(3, false);
    let id = |n| ArtifactId::new(Uuid::from_u128(n));
    let Some(Artifact::Sweep(sweep)) = graph.get(&id(3)) else {
        panic!("missing sweep")
    };
    assert_eq!(sweep.edge_ids, [12, 13, 16, 17, 20, 21].map(id));
}
