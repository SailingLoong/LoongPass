// WorkBuddy 0.2.92 (magpie-plugins bab2d78ed4): before a chat, fitTools gives each function tool's
// parameters a shape every model takes (fitSchema, fitShape, typeUnions, objectRoot). objectRoot
// folds a root's unions into one object: allOf's properties merged, a field each anyOf/oneOf branch
// requires staying required. A union whose branches each name a $def that is a union itself
// multiplies: six branches that each name the next $def, seven deep, are 280,000 of the last one,
// and 3 KB of such a schema held the plugin host, and every agent with it, for minutes, for the host
// runs its plugins in one thread. Whoever offers a tool could send one: an MCP server a user added,
// or a holder of a gateway key. Upstream now holds the folding to a room, one per request and shared
// by its tools: what a $def folds to is kept and read once for each depth it is met at, fields are
// compared by their text once, and past the room a field the branches give says nothing of itself.
// magpie's own folding got the same bound in v0.1.7887. LoongPass's patches don't touch this code
// (native-image-selection carries reference images elsewhere in the loader), and prepared() runs
// fitTools on every request body, so the last cases send such schemas through the loader.
import { afterEach, expect, test } from 'bun:test'
import { gunzipSync } from 'node:zlib'
import { _internal } from '../runtime/vendor/plugins/workbuddy/index.mjs'

const real = globalThis.fetch
afterEach(() => { globalThis.fetch = real })

// chain is $defs d0 … dn, where level(ref) makes each from a $ref to the next
const chain = (n, level, last) =>
  Object.fromEntries(Array.from({ length: n + 1 }, (_, i) => ["d" + i, i === n ? last : level({ $ref: "#/$defs/d" + (i + 1) })]))
const times = (n, f) => Array.from({ length: n }, (_, i) => f(i))

const last = { type: "object", properties: { z: { type: "string" } }, required: ["z"] }

// counted is schema s with every read of its `key` counted; reading it more
// than most times throws, so code that would go on for minutes ends
function counted(s, key, most) {
  const v = s[key]
  const seen = { reads: 0 }
  Object.defineProperty(s, key, {
    enumerable: true,
    configurable: true,
    get() {
      if (++seen.reads > most) throw new Error(`${key} read more than ${most} times`)
      return v
    },
  })
  return seen
}
// folded is schema s as the tool f's parameters come out of fitTools
const folded = (s) => {
  const b = { tools: [{ type: "function", function: { name: "f", parameters: s } }] }
  _internal.fitTools(b)
  return b.tools[0].function.parameters
}
// the tool of a schema, as a request carries it
const tool = (name, parameters) => ({ type: "function", function: { name, parameters } })

for (const union of ["oneOf", "anyOf", "allOf"]) {
  test(`${union} of $defs that name each other is folded without going through each path`, () => {
    const end = structuredClone(last)
    const seen = counted(end, "properties", 2000)
    const got = folded({ [union]: times(6, () => ({ $ref: "#/$defs/d0" })), $defs: chain(5, (r) => ({ [union]: times(6, () => ({ ...r })) }), end) })
    expect(got.type).toBe("object")
    expect(got[union]).toBeUndefined()
    expect(got.properties).toEqual({ z: { type: "string" } })
    expect(got.required).toEqual(["z"])
    expect(seen.reads).toBeGreaterThan(0)
  })
}

test("a field many branches describe differently isn't compared with each of them again", () => {
  const first = { type: "string", description: "d0" }
  const seen = counted(first, "description", 200)
  const got = folded({ anyOf: times(1000, (i) => ({ type: "object", properties: { f: i ? { type: "string", description: "d" + i } : first }, required: ["f"] })) })
  expect(got.required).toEqual(["f"])
  expect(got.properties.f.anyOf ?? got.properties.f).toBeDefined()
  expect(seen.reads).toBeGreaterThan(0)
})

test("a union within the room is folded as before: branches' fields kept, the one each requires required", () => {
  const both = { type: "string" }
  const got = folded({ anyOf: [
    { type: "object", properties: { a: { type: "string" }, both }, required: ["a", "both"] },
    { type: "object", properties: { b: { type: "number" }, both }, required: ["both"] },
  ] })
  expect(got).toEqual({ type: "object", properties: { a: { type: "string" }, both, b: { type: "number" } }, required: ["both"] })
})

test("a schema with required fields of its own and an allOf keeps both, as before", () => {
  const got = folded({ type: "object", properties: { q: { type: "string" } }, required: ["q"], allOf: [
    { type: "object", properties: { r: { type: "string" } }, required: ["r"] },
  ] })
  expect(got).toEqual({ type: "object", properties: { q: { type: "string" }, r: { type: "string" } }, required: ["q", "r"] })
})

// A chat of WorkBuddy AI: /v3/config answers the plan (read before a chat), the chat a stream that
// ends at once and /v2/report the report after it. Sent is what went out, with the body parsed.
function serve({ config } = {}) {
  const sent = []
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    // a chat goes out gzipped, as WorkBuddy's client sends it; the report's body is the plugin's own
    const raw = init.body
    const bytes = typeof raw === "string" || raw instanceof ArrayBuffer || ArrayBuffer.isView(raw) ? Buffer.from(raw) : null
    const text = bytes === null ? null : new Headers(init.headers).get("content-encoding") === "gzip" ? gunzipSync(bytes).toString("utf8") : bytes.toString("utf8")
    const body = url.pathname === "/v2/chat/completions" ? JSON.parse(text) : null
    sent.push({ path: url.pathname, body })
    if (url.pathname === "/v3/config") return Response.json(config ?? { code: 0, data: {
      agents: [{ name: "cli", models: ["kimi-k3.2-flash"] }], models: [{ id: "kimi-k3.2-flash", credits: "x1.00" }] } })
    if (url.pathname === "/v2/chat/completions") return new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } })
    if (url.pathname === "/v2/report") return Response.json({ code: 0 })
    throw new Error("Unexpected request: " + url.pathname)
  }
  return sent
}

async function chat(tools) {
  const { WorkBuddyAIAuthPlugin } = await import("../runtime/vendor/plugins/workbuddy/index.mjs")
  const hooks = await WorkBuddyAIAuthPlugin({ client: {} })
  const cfg = { provider: {} }
  await hooks.config(cfg)
  const loader = await hooks.auth.loader(async () => ({ type: "oauth", access: "access", uid: "uid", expires: Date.now() + 3600000 }))
  const response = await loader.fetch("https://www.workbuddy.ai/v2/chat/completions", { method: "POST", body: JSON.stringify({
    model: "kimi-k3.2-flash", stream: true, messages: [{ role: "user", content: "hi" }], tools,
  }) })
  return { status: response.status, text: await response.text() }
}

const explosive = (union) => ({ [union]: times(6, () => ({ $ref: "#/$defs/d0" })), $defs: chain(5, (r) => ({ [union]: times(6, () => ({ ...r })) }), structuredClone(last)) })

for (const union of ["oneOf", "anyOf", "allOf"]) {
  test(`a chat whose tool's parameters are a ${union} of $defs that name each other is sent folded`, async () => {
    const sent = serve()
    const { status, text } = await chat([tool("f", explosive(union)), tool("g", { type: "object", properties: { q: { type: "boolean" } } })])
    expect([status, text]).toEqual([200, "data: [DONE]\n\n"])
    expect([...new Set(sent.map(c => c.path))].sort()).toEqual(["/v2/chat/completions", "/v2/report", "/v3/config"])
    const chats = sent.filter(c => c.path === "/v2/chat/completions")
    expect(chats).toHaveLength(1)
    // one request, one room: the union at the root of the first tool is folded into an object, the
    // $defs it named staying as they came; the small tool after it as it came
    expect(chats[0].body.tools.map(t => t.function.name)).toEqual(["f", "g"])
    const [f, g] = chats[0].body.tools.map(t => t.function.parameters)
    expect([f.type, f[union], f.properties, f.required]).toEqual(["object", undefined, { z: { type: "string" } }, ["z"]])
    expect(Object.keys(f.$defs)).toEqual(["d0", "d1", "d2", "d3", "d4", "d5"])
    expect(g).toEqual({ type: "object", properties: { q: { type: "boolean" } } })
  })
}
