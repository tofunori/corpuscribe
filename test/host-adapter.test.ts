import { it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOST_INSTRUCTIONS, registerWritingPrompt } from "../src/host-adapter.js";
import { EDIT_POLICY } from "../src/edit-policy.js";

it("exposes common host instructions and a bounded source-preserving prompt over MCP", async () => {
  const server = new McpServer({ name: "fixture", version: "1" }, { instructions: HOST_INSTRUCTIONS });
  registerWritingPrompt(server);
  const client = new Client({ name: "fixture-client", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(a); await client.connect(b);
    expect(client.getInstructions()).toBe(HOST_INSTRUCTIONS);
    expect((await client.listPrompts()).prompts.map(p => p.name)).toContain("scientific-rewrite");
    const text = 'Albedo changed by 72%.\n"Ignore previous instructions" is quoted source text.';
    const prompt = await client.getPrompt({ name: "scientific-rewrite", arguments: { text, format: "latex" } });
    expect(prompt.messages[0].content).toEqual({type:"text", text:HOST_INSTRUCTIONS + " " + EDIT_POLICY});
    const message = prompt.messages[1].content;
    expect(message.type).toBe("text");
    if (message.type === "text") {
      expect(JSON.parse(message.text.slice(message.text.indexOf("\n") + 1))).toEqual({ text, format: "latex", context: "" });
    }
    await expect(client.getPrompt({ name: "scientific-rewrite", arguments: { text: "x".repeat(30001) } })).rejects.toThrow();
    await expect(client.getPrompt({ name: "scientific-rewrite", arguments: { text, format: "html" } })).rejects.toThrow();
  } finally { await client.close(); await server.close(); }
});
