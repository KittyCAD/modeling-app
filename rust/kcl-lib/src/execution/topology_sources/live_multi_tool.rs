use super::*;

#[tokio::test]
#[ignore = "requires a local Engine with multi-tool subtraction change reports"]
async fn local_engine_composes_all_tools_in_one_subtraction() {
    let fixture = include_str!("two_cut.kcl")
        .replace(
            "defaultLengthUnit = mm)",
            "defaultLengthUnit = mm, experimentalFeatures = allow)",
        )
        .replace("firstCut = subtract([base], tools = [tool])", "")
        .replace("export finished = subtract([firstCut[0]], tools = [secondTool])", "");
    let ctx = connect_local_engine(None).await;
    for (separate_bodies, owners) in [(false, 1), (true, 2)] {
        let (outcome, state) = execute(
            &ctx,
            &format!(
                "{fixture}
finished = subtract([base], tools = [tool, secondTool], separateBodies = {separate_bodies})
"
            ),
        )
        .await;
        check_outputs(&ctx, &outcome, &state, "finished", owners, &[2.5, 13.0, 32.0]).await;
    }
    ctx.engine.close().await;
}
