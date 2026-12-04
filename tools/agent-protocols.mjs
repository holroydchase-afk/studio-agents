// Registry of the extra protocols agent-runner.mjs can speak, by the provider's `protocol` string. The runner's own default is "openai-chat".
// Adding a protocol is a new module and one line here; agent-runner.mjs never names a vendor or a model.
import messages from "./agent-protocol-messages.mjs";

export const EXTRA_PROTOCOLS = { [messages.name]: messages };
