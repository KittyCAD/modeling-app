use kcl_error::KclError;

use crate::ExecState;
use crate::exec::KclValue;
use crate::execution::ConsumedSolidOperation;
use crate::execution::Part;
use crate::execution::PartId;
use crate::execution::Solid;
use crate::execution::types::RuntimeType;
use crate::std::Args;
use crate::std::solid_consumption::record_consumed_solids;

pub mod lang;

pub async fn create_part(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let solid: Solid = args.get_unlabeled_kw_arg("body", &RuntimeType::solid(), exec_state)?;
    let id = PartId::new(exec_state.next_uuid());
    let meta = vec![args.source_range.into()];
    record_consumed_solids(
        exec_state,
        std::slice::from_ref(&solid),
        ConsumedSolidOperation::Part,
        &[],
    );
    Ok(KclValue::Part {
        value: Box::new(Part { id, solid, meta }),
    })
}

#[cfg(test)]
mod tests {
    use super::lang::create_part_instance;
    use crate::ExecState;
    use crate::execution::KclValue;
    use crate::execution::fn_call::Arg;
    use crate::execution::new_mock_executor_context;
    use crate::execution::parse_execute;
    use crate::std::Args;

    const PLATE: &str = r#"@settings(kclVersion = "4.0-preview", experimentalFeatures = allow)

plateSketch = sketch(on = XY) {
  edge1 = line(start = [var 0mm, var 0mm], end = [var 40mm, var 0mm])
  edge2 = line(start = [var 40mm, var 0mm], end = [var 40mm, var 20mm])
  edge3 = line(start = [var 40mm, var 20mm], end = [var 0mm, var 20mm])
  edge4 = line(start = [var 0mm, var 20mm], end = [var 0mm, var 0mm])
  coincident([edge1.end, edge2.start])
  coincident([edge2.end, edge3.start])
  coincident([edge3.end, edge4.start])
  coincident([edge4.end, edge1.start])
}
plateRegion = region(point = [20mm, 10mm], sketch = plateSketch)
plate = extrude(plateRegion, length = 5mm)
"#;

    #[tokio::test(flavor = "multi_thread")]
    async fn part_preserves_source_solid() {
        let result = parse_execute(&format!("{PLATE}p = assembly::part(plate)"))
            .await
            .unwrap();

        let KclValue::Solid { value: solid } = result.variable("plate") else {
            panic!("expected a Solid");
        };
        let KclValue::Part { value: part } = result.variable("p") else {
            panic!("expected a Part");
        };

        assert_eq!(solid.id, part.solid.id);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn part_consumes_source_solid() {
        for input in ["plate", "otherName"] {
            let program = format!("{PLATE}otherName = plate\np = assembly::part(plate)\nq = assembly::part({input})");
            let error = parse_execute(&program).await.unwrap_err();
            assert!(
                error.message().contains("already consumed by a `part` operation"),
                "{error:?}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn part_rejects_non_solid() {
        let program = r#"@settings(kclVersion = "4.0-preview")
p = assembly::part(42)
"#;
        let error = parse_execute(program).await.unwrap_err();
        assert!(
            error
                .message()
                .contains("requires a value with type `Solid`, but found a value with type `number`"),
            "{error:?}"
        );
    }

    fn part_instance_call(input: KclValue) -> (ExecState, Args) {
        let ctx = new_mock_executor_context(None);
        let state = ExecState::new_mock(&ctx, &Default::default());
        let mut args = Args::new_no_args(Default::default(), None, ctx, Some("partInstance".into()));
        args.unlabeled.push((None, Arg::new(input, Default::default())));
        (state, args)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn part_instances_share_a_definition_but_have_distinct_ids() {
        let result = parse_execute(&format!("{PLATE}p = assembly::part(plate)"))
            .await
            .unwrap();
        let definition = result.variable("p");
        let KclValue::Part { value } = &definition else {
            panic!("expected a Part");
        };
        let part_id = value.id.clone();
        let (mut state, args) = part_instance_call(definition);
        let first = create_part_instance(&mut state, args.clone()).await.unwrap();
        let second = create_part_instance(&mut state, args).await.unwrap();
        let (KclValue::PartInstance { value: a }, KclValue::PartInstance { value: b }) = (first, second) else {
            panic!("expected two PartInstances");
        };
        assert_eq!(a.part_id, part_id);
        assert_eq!(b.part_id, part_id);
        assert_ne!(a.instance_id, b.instance_id);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn part_instance_rejects_a_solid() {
        let result = parse_execute(PLATE).await.unwrap();
        let (mut state, args) = part_instance_call(result.variable("plate"));
        let error = create_part_instance(&mut state, args).await.unwrap_err();
        assert!(
            error
                .message()
                .contains("expected the input argument to be Part but it's actually of type Solid"),
            "{error:?}"
        );
    }
}
