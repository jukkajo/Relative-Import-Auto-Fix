#!/usr/bin/env node
import fs from "fs";
import path from "path";
import fg from "fast-glob";
import * as babelParser from "@babel/parser";
import traverse from "@babel/traverse";
import prettier from "prettier";

// ------------ CONFIG ------------
const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, "src");
const DEFAULT_TARGET_DIR = path.join(SRC_DIR, "components");
const exts = [".js", ".jsx", ".ts", ".tsx"];
const parsePlugins = [
  "jsx",
  "classProperties",
  "classPrivateProperties",
  "classPrivateMethods",
  "decorators-legacy",
  "dynamicImport",
  "importAssertions",
  "topLevelAwait",
  "typescript",
];
// ------------ CLI ARGS -----------
const args = process.argv.slice(2);
const arg = (flag, fallback = null) => {
  const i = args.indexOf(flag);
  if (i === -1) return fallback;
  const v = args[i + 1];
  return v && !v.startsWith("--") ? v : true;
};

const write = !!arg("--write", false);
const targetDir = arg("--dir", DEFAULT_TARGET_DIR);
const dryRun = !write;
const verbose = !!arg("--verbose", false);
const backup = !!arg("--backup", false);

// ------------ HELP ---------------
if (args.includes("--help")) {
  console.log(`
Fix invalid relative imports (strict, shortest relative path).

Usage:
  node tools/fix-imports.mjs --dir src/components --write
  node tools/fix-imports.mjs --dir src/components --dry   (default)
  node tools/fix-imports.mjs --verbose --backup --write

Flags:
  --dir <path>   Folder to scan (default: src/components)
  --write        Apply changes (omit for dry-run)
  --backup       Write .bak files before saving
  --verbose      Extra logs
`);
  process.exit(0);
}

// ------------ UTILS --------------
const isCodeFile = (p) => exts.includes(path.extname(p));
const toPosix = (p) => p.split(path.sep).join("/");

// Resolve a spec the way Node/Vite would for basic relative imports
function tryResolveRelative(fromFile, spec) {
  // base path from import
  const base = path.resolve(path.dirname(fromFile), spec);
  // Try direct file and with known extensions
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return base;

  for (const ext of exts) {
    if (fs.existsSync(base + ext)) return base + ext;
  }
  // Try index files within directories
  if (fs.existsSync(base) && fs.statSync(base).isDirectory()) {
    for (const ext of exts) {
      const idx = path.join(base, "index" + ext);
      if (fs.existsSync(idx)) return idx;
    }
  }
  return null;
}

// Build a map of exact basenames -> files
function buildExactNameMap(allFiles) {
  const map = new Map();
  for (const file of allFiles) {
    const name = path.parse(file).name; // basename without ext
    if (!map.has(name)) map.set(name, []);
    map.get(name).push(file);
  }
  return map;
}

// Compute shortest relative path without extension (to look like typical imports)
function shortestRel(fromFile, toFile) {
  const rel = path.relative(path.dirname(fromFile), toFile);
  const withNoExt = rel.replace(path.extname(rel), "");
  let clean = toPosix(withNoExt);
  if (!clean.startsWith(".")) {
    clean = "./" + clean;
  }
  return clean;
}

// ------------ MAIN ---------------
(async function main() {
  // 1) Gather all code files under src (for candidate target files)
  const allCodeFiles = await fg(["src/**/*.{js,jsx,ts,tsx}"], {
    dot: false,
    onlyFiles: true,
    ignore: ["**/node_modules/**", "**/dist/**", "**/.git/**"],
  });

  // 2) Files to scan/fix (inside targetDir)
  const targetFiles = await fg([toPosix(path.relative(ROOT, targetDir)) + "/**/*.{js,jsx,ts,tsx}"], {
    dot: false,
    onlyFiles: true,
  });

  if (targetFiles.length === 0) {
    console.error(`No files found in: ${targetDir}`);
    process.exit(1);
  }

  const nameMap = buildExactNameMap(allCodeFiles);
  const results = [];

  for (const file of targetFiles) {
    const abs = path.resolve(ROOT, file);
    const code = fs.readFileSync(abs, "utf8");

    let ast;
    try {
      ast = babelParser.parse(code, {
        sourceType: "module",
        plugins: parsePlugins,
      });
    } catch (e) {
      console.warn(`[Parse error]: ${file} — skipping`);
      continue;
    }

    const edits = []; // { start, end, newValue, oldValue }
    traverse.default(ast, {
      enter(p) {
        // Import ... from "x"
        if (p.isImportDeclaration()) {
          const spec = p.node.source.value;
          handleSpec(p, spec, p.node.source.start, p.node.source.end);
        }
        // export { … } from "x"
        if (p.isExportNamedDeclaration() || p.isExportAllDeclaration()) {
          if (p.node.source && p.node.source.value) {
            const spec = p.node.source.value;
            handleSpec(p, spec, p.node.source.start, p.node.source.end);
          }
        }
      },
    });

    function handleSpec(pathNode, spec, start, end) {
      if (!spec.startsWith("./") && !spec.startsWith("../")) return; // strict: only relative imports
      const resolved = tryResolveRelative(abs, spec);
      if (resolved) return; // already valid

      // broken relative import -> attempt strict fix
      const baseName = path.parse(spec.replace(/\/+$/, "")).name; // last segment name
      const candidates = nameMap.get(baseName) || [];

      if (candidates.length === 1) {
        const fixed = shortestRel(abs, candidates[0]);
        edits.push({
          start: start + 1, // skip opening quote
          end: end - 1, // skip closing quote
          newValue: fixed,
          oldValue: spec,
        });
        results.push({ file, from: spec, to: fixed, status: "fixed" });
      } else if (candidates.length === 0) {
        results.push({ file, from: spec, to: null, status: "no-match" });
      } else {
        // ambiguous -> leave untouched
        results.push({
          file,
          from: spec,
          to: null,
          status: "ambiguous",
          choices: candidates.map((c) => toPosix(path.relative(ROOT, c))),
        });
      }
    }

    if (edits.length > 0) {
      // apply edits from end to start to preserve positions
      const sorted = edits.sort((a, b) => b.start - a.start);
      let out = code;
      for (const e of sorted) {
        out = out.slice(0, e.start) + e.newValue + out.slice(e.end);
      }

      // format (best effort)
      try {
        const cfg = await prettier.resolveConfig(abs);
        out = prettier.format(out, { filepath: abs, ...(cfg || {}) });
      } catch {}

      if (write) {
        if (backup) {
          fs.writeFileSync(abs + ".bak", code, "utf8");
        }
        fs.writeFileSync(abs, out, "utf8");
      }
    }
  }

  // ------------ REPORT ------------
  const fixed = results.filter((r) => r.status === "fixed");
  const none = results.filter((r) => r.status === "no-match");
  const ambi = results.filter((r) => r.status === "ambiguous");

  const tag = dryRun ? "DRY-RUN" : "APPLIED";
  console.log(`\n=== ${tag} REPORT ===`);
  console.log(`Scanned: ${targetFiles.length} files`);
  console.log(`Fixed:   ${fixed.length}`);
  console.log(`No match: ${none.length}`);
  console.log(`Ambiguous: ${ambi.length}`);

  if (verbose || dryRun) {
    if (fixed.length) {
      console.log(`\nFixed imports:`);
      for (const r of fixed) {
        console.log(`  * ${r.file}: "${r.from}" -> "${r.to}"`);
      }
    }
    if (none.length) {
      console.log(`\nNo exact filename match found:`);
      for (const r of none) console.log(`  * ${r.file}: "${r.from}"`);
    }
    if (ambi.length) {
      console.log(`\nAmbiguous (multiple matches):`);
      for (const r of ambi) {
        console.log(`  * ${r.file}: "${r.from}"`);
        r.choices.forEach((c) => console.log(`     - ${c}`));
      }
    }
  }

  if (dryRun) {
    console.log(`\nRun again with --write to apply changes.`);
  }
})();

