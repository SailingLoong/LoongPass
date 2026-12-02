const MODEL_GATEWAY_BASE = "https://astronstudio-api-volces-prod.xf-yun.com/model-gateway/v1"
const MODEL_MANAGER_URL = "https://astronstudio-api-volces-prod.xf-yun.com/api/v1/model-manager/models"
function rowFromCatalogEntry(m) {
  const image = Array.isArray(m?.input_modalities) && m.input_modalities.includes("image")
  const efforts = Array.isArray(m?.supported_reasoning_levels)
    ? m.supported_reasoning_levels.filter((l) => typeof l?.effort === "string" && l.effort)
    : []
  const reasoning = efforts.some((l) => l.effort !== "none")
  const variants = reasoning
    ? Object.fromEntries(efforts.map((l) => [l.effort, { reasoningEffort: l.effort }]))
    : undefined
  const free = m?.badge?.text?.en === "Free"
  return {
    id: m.slug,
    name: m.display_name ?? m.slug,
    limit: {
      context: typeof m?.context_window === "number" && m.context_window > 0 ? m.context_window : 0,
      output: typeof m?.max_output_tokens === "number" && m.max_output_tokens > 0 ? m.max_output_tokens : 32768,
    },
    reasoning,
    tool_call: true,
    ...(variants ? { variants } : {}),
    ...(free ? { free: true } : {}),
    modalities: { input: image ? ["text", "image"] : ["text"], output: ["text"] },
    capabilities: {
      reasoning,
      toolcall: true,
      attachment: image,
      input: { text: true, image },
      output: { text: true },
    },
  }
}
async function fetchCatalog(key, fetchImpl) {
  return await fetchImpl(MODEL_MANAGER_URL, {
    headers: { authorization: `Bearer ${key}`, accept: "application/json" },
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  })
}

export { MODEL_GATEWAY_BASE, fetchCatalog, rowFromCatalogEntry };
