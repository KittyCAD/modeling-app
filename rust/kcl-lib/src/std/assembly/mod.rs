use kcl_error::KclError;

use crate::ExecState;
use crate::exec::KclValue;
use crate::execution::Part;
use crate::execution::PartId;
use crate::execution::Solid;
use crate::execution::types::RuntimeType;
use crate::std::Args;

pub mod lang;

pub async fn create_part(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let id = PartId::new(exec_state.next_uuid());
    let solid: Solid = args.get_unlabeled_kw_arg("body", &RuntimeType::solid(), exec_state)?;
    let meta = vec![args.source_range.into()];
    Ok(KclValue::Part {
        value: Box::new(Part { id, solid, meta }),
    })
}
