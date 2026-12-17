use kcl_error::KclError;

use crate::ExecState;
use crate::exec::KclValue;
use crate::std::Args;

pub async fn create_part_instance(_exec_state: &mut ExecState, _args: Args) -> Result<KclValue, KclError> {
    Ok(KclValue::none())
}
