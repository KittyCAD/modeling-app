//! Direct round trips of runtime values.

use proptest::prelude::*;

use super::*;

fn metadata() -> impl Strategy<Value = Vec<Metadata>> {
    prop::collection::vec((any::<u16>(), any::<u16>()), 0..3).prop_map(|ranges| {
        ranges
            .into_iter()
            .map(|(start, len)| {
                SourceRange::new(
                    usize::from(start),
                    usize::from(start) + usize::from(len),
                    Default::default(),
                )
                .into()
            })
            .collect()
    })
}

fn text() -> impl Strategy<Value = String> {
    prop::collection::vec(any::<char>(), 0..24).prop_map(|chars| chars.into_iter().collect())
}

fn finite_number() -> impl Strategy<Value = f64> {
    // JSON cannot represent NaN or infinities. Include finite boundary values
    // explicitly as well as arbitrary finite IEEE-754 values.
    prop_oneof![
        Just(0.0),
        Just(-0.0),
        Just(f64::MIN_POSITIVE),
        Just(f64::MAX),
        Just(f64::MIN),
        any::<f64>().prop_filter("finite JSON number", |value| value.is_finite()),
    ]
}

fn numeric_type() -> impl Strategy<Value = NumericType> {
    prop_oneof![
        Just(NumericType::count()),
        Just(NumericType::length(kcl_api::UnitLength::Millimeters)),
        Just(NumericType::default()),
        Just(NumericType::Unknown),
        Just(NumericType::Any),
    ]
}

fn function(native: bool) -> FunctionSource {
    let program =
        crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\nfn f(): number(Length) { return 1mm }").unwrap();
    let crate::parsing::ast::types::BodyItem::VariableDeclaration(declaration) = &program.ast.body[0] else {
        panic!("expected function declaration")
    };
    let crate::parsing::ast::types::Expr::FunctionExpression(ast) = &declaration.declaration.init else {
        panic!("expected function expression")
    };
    if native {
        let (function, props) = crate::std::std_fn("math", "abs").unwrap();
        FunctionSource::rust(function, ast.clone(), props, Default::default())
    } else {
        FunctionSource::kcl(
            ast.clone(),
            EnvironmentRef::at_epoch(2, 3),
            KclFunctionSourceParams {
                std_props: None,
                experimental: false,
                include_in_feature_tree: true,
            },
        )
    }
}

fn value() -> impl Strategy<Value = KclValue> {
    let scalar = prop_oneof![
        any::<bool>().prop_map(|keep_path| {
            let program = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\ntag = $edge").unwrap();
            let crate::parsing::ast::types::BodyItem::VariableDeclaration(declaration) = &program.ast.body[0] else {
                panic!("expected declaration")
            };
            let crate::parsing::ast::types::Expr::TagDeclarator(node) = &declaration.declaration.init else {
                panic!("expected tag declarator")
            };
            let mut node = node.clone();
            if !keep_path {
                node.node_path = None;
            }
            KclValue::TagDeclarator(node)
        }),
        metadata().prop_map(|meta| KclValue::Function {
            value: Box::new(function(false)),
            meta
        }),
        (text(), metadata()).prop_map(|(value, meta)| KclValue::TagIdentifier(Box::new(TagIdentifier {
            value,
            info: vec![],
            meta
        }))),
        (numeric_type(), any::<bool>(), metadata()).prop_map(|(ty, experimental, meta)| KclValue::Type {
            value: TypeDef::Alias(RuntimeType::Primitive(PrimitiveType::Number(ty))),
            experimental,
            meta
        }),
        (any::<u16>(), metadata()).prop_map(|(id, meta)| KclValue::Module {
            value: ModuleId::from_usize(usize::from(id)),
            meta
        }),
        metadata().prop_map(|meta| KclValue::KclNone {
            value: KclNone::default(),
            meta
        }),
        ("[a-z]{1,8}", metadata()).prop_map(|(name, meta)| {
            let def = Arc::new(
                EnumTypeDef::new(
                    EnumTypeId::new(ModuleId::default(), name),
                    vec!["A".into(), "B".into()],
                    false,
                )
                .unwrap(),
            );
            KclValue::Enum {
                value: Box::new(EnumValue::new(def, "B", meta)),
            }
        }),
        (any::<bool>(), metadata()).prop_map(|(value, meta)| KclValue::Bool { value, meta }),
        (finite_number(), numeric_type(), metadata()).prop_map(|(value, ty, meta)| KclValue::Number {
            value,
            ty,
            meta
        }),
        (text(), metadata()).prop_map(|(value, meta)| KclValue::String { value, meta }),
        (any::<[u8; 16]>(), metadata()).prop_map(|(bytes, meta)| KclValue::Uuid {
            value: uuid::Uuid::from_bytes(bytes),
            meta
        }),
        (
            prop_oneof![Just(SketchVarId::INVALID), (0usize..1000).prop_map(SketchVarId)],
            finite_number(),
            numeric_type(),
            metadata()
        )
            .prop_map(|(id, initial_value, ty, meta)| KclValue::SketchVar {
                value: Box::new(SketchVar {
                    id,
                    initial_value,
                    ty,
                    node_path: None,
                    meta
                })
            }),
    ];
    scalar.prop_recursive(3, 32, 4, |inner| {
        prop_oneof![
            (prop::collection::vec(inner.clone(), 0..4), metadata())
                .prop_map(|(value, meta)| KclValue::Tuple { value, meta }),
            (prop::collection::vec(finite_number(), 0..4), numeric_type()).prop_map(|(numbers, ty)| {
                KclValue::HomArray {
                    value: numbers
                        .into_iter()
                        .map(|value| KclValue::Number {
                            value,
                            ty,
                            meta: vec![],
                        })
                        .collect(),
                    ty: RuntimeType::Primitive(PrimitiveType::Number(ty)),
                }
            }),
            (prop::collection::btree_map(text(), inner, 0..4), metadata()).prop_map(|(fields, meta)| {
                KclValue::Object {
                    value: fields.into_iter().collect(),
                    constrainable: false,
                    object_kind: KclObjectKind::Default,
                    meta,
                }
            }),
        ]
    })
}

proptest! {
    /// Any arbitrary KCL value should be able to get serialized, then deserialized,
    /// and come out the same as before. I.e. composing serialization and deserialization
    /// should be the identity function.
    #[test]
    fn kcl_value_roundtrips(input_value in value()) {
        let serialized = serde_json::to_vec(&input_value).unwrap();
        let output_value: KclValue = serde_json::from_slice(&serialized).unwrap();
        prop_assert_eq!(serde_json::to_value(&output_value).unwrap(), serde_json::to_value(&input_value).unwrap());
        prop_assert_eq!(output_value, input_value);
    }
}

#[test]
fn non_finite_numbers_roundtrip() {
    for (number, json_value) in [
        (f64::NAN, "NaN"),
        (f64::INFINITY, "Infinity"),
        (f64::NEG_INFINITY, "-Infinity"),
    ] {
        let value = KclValue::Number {
            value: number,
            ty: NumericType::count(),
            meta: vec![SourceRange::new(1, 6, ModuleId::default()).into()],
        };
        let json = serde_json::to_value(&value).unwrap();
        assert_eq!(json["value"], json_value);
        let msgpack = rmp_serde::to_vec_named(&value).unwrap();
        for restored in [
            serde_json::from_value::<KclValue>(json).unwrap(),
            rmp_serde::from_slice(&msgpack).unwrap(),
        ] {
            let KclValue::Number { value: actual, .. } = restored else {
                panic!("expected a number");
            };
            if number.is_nan() {
                assert!(actual.is_nan());
            } else {
                assert_eq!(actual, number);
                assert_eq!(restored, value);
            }
        }
    }

    let finite = KclValue::Number {
        value: 1.5,
        ty: NumericType::count(),
        meta: Vec::new(),
    };
    assert_eq!(serde_json::to_value(&finite).unwrap()["value"], 1.5);
}

#[test]
fn native_function_roundtrips_by_identity() {
    let program = crate::Program::parse_no_errs("fn abs(@input: number): number {}").unwrap();
    let crate::parsing::ast::types::BodyItem::VariableDeclaration(declaration) = &program.ast.body[0] else {
        panic!("expected function declaration");
    };
    let crate::parsing::ast::types::Expr::FunctionExpression(ast) = &declaration.declaration.init else {
        panic!("expected function expression");
    };
    let (function, props) = crate::std::std_fn("math", "abs").unwrap();
    let value = KclValue::Function {
        value: Box::new(FunctionSource::rust(function, ast.clone(), props, Default::default())),
        meta: vec![SourceRange::new(2, 5, ModuleId::default()).into()],
    };
    let json = serde_json::to_string(&value).unwrap();
    let restored: KclValue = serde_json::from_str(&json).unwrap();
    assert_eq!(
        serde_json::to_value(restored).unwrap(),
        serde_json::to_value(&value).unwrap()
    );
    let msgpack = rmp_serde::to_vec_named(&value).unwrap();
    let restored: KclValue = rmp_serde::from_slice(&msgpack).unwrap();
    assert_eq!(
        serde_json::to_value(restored).unwrap(),
        serde_json::to_value(&value).unwrap()
    );

    let error = serde_json::from_str::<KclValue>(&json.replace("std::math::abs", "std::math::missing")).unwrap_err();
    assert!(error.to_string().contains("unknown native function"));
}

#[test]
fn function_source_roundtrips_nested_annotations() {
    let program = crate::Program::parse_no_errs(
        r#"
@settings(kclVersion = 3.0)
fn outer(): number(Length) {
    fn inner(): number(Length) { return 1mm }
    return inner()
}
"#,
    )
    .unwrap();
    let crate::parsing::ast::types::BodyItem::VariableDeclaration(declaration) = &program.ast.body[0] else {
        panic!("expected function declaration")
    };
    let crate::parsing::ast::types::Expr::FunctionExpression(ast) = &declaration.declaration.init else {
        panic!("expected function expression")
    };
    let mut source = function(false);
    source.ast = ast.clone();
    source.deprecated = true;
    source.experimental = true;
    source.resolved_return_ty = Some(RuntimeType::Primitive(PrimitiveType::Number(NumericType::length(
        kcl_api::UnitLength::Millimeters,
    ))));
    let json = serde_json::to_vec(&source).unwrap();
    let restored: FunctionSource = serde_json::from_slice(&json).unwrap();
    assert_eq!(restored, source);
    assert_eq!(
        serde_json::to_value(restored).unwrap(),
        serde_json::to_value(source).unwrap()
    );
}

#[test]
fn function_source_requires_a_body_and_rebinds_native_properties() {
    let mut json = serde_json::to_value(function(true)).unwrap();
    // The body identity remains authoritative, even if properties are absent.
    json["std_props"] = serde_json::Value::Null;
    let restored: FunctionSource = serde_json::from_value(json.clone()).unwrap();
    assert_eq!(restored.std_props.unwrap().name, "std::math::abs");
    assert!(matches!(restored.body, FunctionBody::Rust(_)));

    json.as_object_mut().unwrap().remove("body");
    let error = serde_json::from_value::<FunctionSource>(json).unwrap_err();
    assert!(error.to_string().contains("missing field `body`"));
}

#[tokio::test]
async fn deserialized_closure_reads_its_captured_binding() {
    let ctx = crate::ExecutorContext::new_mock(None).await;
    let program = crate::Program::parse_no_errs(
        r#"
@settings(kclVersion = 3.0)
fn makeClosure(@offset: number) {
    fn addOffset(@input: number): number { return input + offset }
    return addOffset
}
original = makeClosure(37)
"#,
    )
    .unwrap();
    ctx.run_mock(&program, &crate::execution::MockConfig::default())
        .await
        .unwrap();

    let original = ctx.cache.read_old_memory_var("original").await.unwrap();
    let json = serde_json::to_vec(&original).unwrap();
    let msgpack = rmp_serde::to_vec_named(&original).unwrap();

    // The value carries a reference to its captured environment. Reuse the
    // execution's arena, keeping the binding from the completed factory call.
    let mut memory = ctx.cache.read_old_memory().await.unwrap();
    memory.stack.push_new_env_for_scope().unwrap();
    for (name, closure) in [
        ("fromJson", serde_json::from_slice(&json).unwrap()),
        ("fromMsgpack", rmp_serde::from_slice(&msgpack).unwrap()),
    ] {
        memory.stack.add(name.into(), closure, SourceRange::default()).unwrap();
    }
    ctx.cache.write_old_memory(memory).await;

    let calls = crate::Program::parse_no_errs(
        r#"
@settings(kclVersion = 3.0)
offset = 100
jsonResult = fromJson(5)
msgpackResult = fromMsgpack(5)
"#,
    )
    .unwrap();
    let outcome = ctx
        .run_mock(
            &calls,
            &crate::execution::MockConfig {
                use_prev_memory: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    for name in ["jsonResult", "msgpackResult"] {
        let Some(crate::execution::KclValueView::Number { value, .. }) = outcome.variables.get(name) else {
            panic!("expected a numeric result for {name}");
        };
        assert_eq!(*value, 42.0, "{name} should use the captured offset");
    }
}

#[tokio::test]
async fn executed_values_roundtrip_with_geometry_and_closures() {
    let ctx = crate::ExecutorContext::new_mock(None).await;
    let program = crate::Program::parse_no_errs(
        r#"
@settings(kclVersion = 3.0)
width = 3mm
fn f(): number(Length) { return abs(-width) }
s = sketch(on = XY) {
    circle1 = circle(center = [var 0mm, var 0mm], start = [var 3mm, var 0mm])
    radius(circle1) == width
}
r = region(segments = s.circle1)
body = extrude(r, length = 10mm)
"#,
    )
    .unwrap();
    ctx.run_mock(&program, &crate::execution::MockConfig::default())
        .await
        .unwrap();
    for name in ["width", "f", "s", "r", "body", "abs"] {
        let mut value = ctx.cache.read_old_memory_var(name).await.unwrap();
        if let KclValue::Solid { value: solid } = &mut value {
            solid.faces.insert(
                "cap".into(),
                TagIdentifier {
                    value: "cap".into(),
                    info: vec![(
                        7,
                        crate::execution::TagEngineInfo {
                            id: uuid::Uuid::new_v4(),
                            geometry: Geometry::Solid(*solid.clone()),
                            path: None,
                            surface: None,
                        },
                    )],
                    meta: vec![SourceRange::new(1, 3, ModuleId::default()).into()],
                },
            );
        }
        let json = serde_json::to_string(&value).unwrap();
        let restored: KclValue = serde_json::from_str(&json).unwrap_or_else(|error| panic!("{name}: {error}"));
        assert_eq!(
            serde_json::to_value(&restored).unwrap(),
            serde_json::to_value(&value).unwrap(),
            "{name}"
        );
        if name != "abs" {
            assert_eq!(restored, value, "{name}");
        }
    }
}

#[test]
fn unsolved_sketch_coordinate_roundtrips_in_a_segment() {
    use kcl_api::Expr;
    use kcl_api::ObjectId;
    use kcl_api::Point2d;
    use kcl_api::PointCtor;
    use kcl_api::UnitLength;

    use crate::execution::geometry::AbstractSegment;
    use crate::execution::geometry::SegmentRepr;
    use crate::execution::geometry::SketchVarId;
    use crate::execution::geometry::UnsolvedExpr;
    use crate::execution::geometry::UnsolvedSegment;
    use crate::execution::geometry::UnsolvedSegmentKind;
    use crate::std::args::TyF64;

    let units = UnitLength::Millimeters;
    let value = KclValue::Segment {
        value: Box::new(AbstractSegment {
            repr: SegmentRepr::Unsolved {
                segment: Box::new(UnsolvedSegment {
                    id: uuid::Uuid::nil(),
                    object_id: ObjectId(1),
                    kind: UnsolvedSegmentKind::Point {
                        position: [
                            UnsolvedExpr::Unknown(SketchVarId(7)),
                            UnsolvedExpr::Known(TyF64::new(2.0, NumericType::length(units))),
                        ],
                        ctor: Box::new(PointCtor {
                            position: Point2d {
                                x: Expr::Var((3.0, units).into()),
                                y: Expr::Number((2.0, units).into()),
                            },
                        }),
                    },
                    tag: None,
                    node_path: None,
                    meta: Vec::new(),
                }),
            },
            meta: Vec::new(),
        }),
    };

    let json = serde_json::to_vec(&value).unwrap();
    assert_eq!(serde_json::from_slice::<KclValue>(&json).unwrap(), value);
    let msgpack = rmp_serde::to_vec_named(&value).unwrap();
    assert_eq!(rmp_serde::from_slice::<KclValue>(&msgpack).unwrap(), value);
}
