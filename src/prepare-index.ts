#!/usr/bin/env node
import { prepareSearchIndex } from "./search-index.js";

const path = process.argv[2];
if (!path) throw new Error("Usage: node dist/prepare-index.js /absolute/path/to/linguistic.sqlite");
prepareSearchIndex(path);
console.log("Search index prepared; sentence changes will maintain it automatically.");
