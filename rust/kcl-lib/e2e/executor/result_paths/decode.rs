use std::error::Error;

fn main() -> Result<(), Box<dyn Error>> {
    let mut responses = Vec::new();
    for path in std::env::args_os().skip(1) {
        let message = std::fs::read_to_string(path)?;
        responses.push(kcl_engine_codec::deserialize_response_json(&message)?);
    }
    serde_json::to_writer(std::io::stdout().lock(), &responses)?;
    Ok(())
}
