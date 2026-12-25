use kcl_error::KclError;

use crate::ExecState;
use crate::exec::KclValue;
use crate::execution::PartId;
use crate::execution::PartInstance;
use crate::execution::PartInstanceId;
use crate::execution::types::RuntimeType;
use crate::std::Args;

pub async fn create_part_instance(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    // Accept a KCL Part, but just take the PartId from that Part.
    let part_id: PartId = args.get_unlabeled_kw_arg("of", &RuntimeType::part(), exec_state)?;
    let instance_id = PartInstanceId::new(exec_state.next_uuid());
    let meta = vec![args.source_range.into()];
    Ok(KclValue::PartInstance {
        value: Box::new(PartInstance {
            part_id,
            instance_id,
            meta,
        }),
    })
}
