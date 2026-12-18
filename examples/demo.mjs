// Exercise the installed server without an API key, external corpus or client setup.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import Database from "better-sqlite3";
import { mkdirSync, readFileSync, writeFileSync, lstatSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const server = join(root, "dist", "server.js");
const data = join(root, "data");
const path = join(data, "fictional-v1.sqlite");
const db = new Database(":memory:");
db.exec(readFileSync(new URL("demo.sql", import.meta.url), "utf8"));
const contents = db.serialize();
db.close();

mkdirSync(data, { recursive: true });
try {
  writeFileSync(path, contents, { flag: "wx", mode: 0o600 });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  const info = lstatSync(path);
  if (!info.isFile() || info.size !== contents.length || !contents.equals(readFileSync(path))) {
    throw new Error("The demo path already contains a different file. Nothing was overwritten. Try a fresh copy of Corpuscribe.");
  }
}

const client = new Client({ name: "corpuscribe-demo", version: "1" });
const config = { command: process.execPath, args: [server, "--database", path] };
try {
  await client.connect(new StdioClientTransport(config));
  const response = await client.callTool({ name: "corpus_search", arguments: { query: "may underestimate" } });
  if (response.isError) throw new Error("Demo search failed. Check the server installation.");
  const hit = JSON.parse(response.content[0].text).examples[0];
  if (hit?.article !== "demo:paper-a" || hit.pagePdf !== 4 || hit.text !== "These assumptions may underestimate melt.") {
    throw new Error("The demo did not return the expected fictional source.");
  }
  console.log("Demo passed. Fictional result:", hit.text, "(demo:paper-a, page 4)");
} finally {
  await client.close();
}

console.log("\nCodex: add this server to your config.toml file once.");
console.log("[mcp_servers.corpuscribe]");
console.log("command = " + JSON.stringify(config.command));
console.log("args = " + JSON.stringify(config.args));
console.log("\nClaude Desktop: merge this entry into your local configuration.");
console.log(JSON.stringify({ mcpServers: { corpuscribe: config } }, null, 2));
console.log("\nKeep these paths private. Restart your assistant, then ask:");
console.log("Use Corpuscribe to find 'may underestimate'. Show the sentence, article ID and page.");
