/** A prepared answer in the form the AI service streams it: the text in small pieces. */
export function stream(m: any): string {
  const ev = (type: string, x: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`;
  return ev("message_start", { message: { ...m, content: [], stop_reason: null } }) + m.content.map((b: any, index: number) => {
    const start = b.type === "text" ? { ...b, text: "" } : b.type === "tool_use" ? { ...b, input: {} } : b, parts = b.type === "text" ? (b.text.match(/[\s\S]{1,7}/g) ?? []).map((text: string) => ({ type: "text_delta", text })) : b.type === "tool_use" ? [{ type: "input_json_delta", partial_json: JSON.stringify(b.input) }] : [];
    return ev("content_block_start", { index, content_block: start }) + parts.map((delta: object) => ev("content_block_delta", { index, delta })).join("") + ev("content_block_stop", { index });
  }).join("") + ev("message_delta", { delta: { stop_reason: m.stop_reason, stop_sequence: null }, usage: { output_tokens: 1 } }) + ev("message_stop", {});
}
