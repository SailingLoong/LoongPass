const BASE = "https://bailucode.com/openapi/v1"
function modelEntry(model, base, npm) {
  const id = typeof model === "string" ? model : String(model?.id ?? model?.name ?? "")
  const name = (typeof model === "object" && (model.name || model.display_name)) || id
  const context =
    Number(typeof model === "object" && (model.context_length || model.context_window || model.context || model.max_context_tokens)) || 262144
  const output =
    Number(typeof model === "object" && (model.max_output_tokens || model.max_completion_tokens || model.max_tokens)) || 65536
  const vision =
    (typeof model === "object" &&
      (model.vision === true || (Array.isArray(model.modalities?.input) && model.modalities.input.includes("image")))) ||
    // BAILU 2.8 / 2.9 are natively multimodal; older families are text-only unless told.
    /vision|vl\b|omni|2\.(?:8|9)/i.test(id)
  return [
    id,
    {
      id,
      name,
      provider: { npm, api: base },
      limit: { context, output },
      reasoning: true,
      tool_call: true,
      attachment: vision,
      modalities: { input: vision ? ["text", "image"] : ["text"], output: ["text"] },
    },
  ]
}

export { BASE, modelEntry };
