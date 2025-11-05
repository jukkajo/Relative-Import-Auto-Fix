
# Relative-Import-Auto-Fix

A strict CLI, that **repairs broken relative imports** after you move files around.  
It scans a target directory, finds invalid relative imports, and rewrites them to the shortest correct path. Only when there is a single unambiguous match. 

**Motivation:** Using this saves plenty of time and nerves while organizing such project directories.

- Safe by default: **dry-run** unless you pass `--write`
- Only touches relative imports (`./` or `../`)
- Keeps your style: formats with prettier (if present)
- Works great with Vite/React/TypeScript projects

## Install

Use via `npx` (no install):

```bash
npx relative-import-auto-fix --help
```

Or add to your project:

```bash
npm i -D relative-import-auto-fix
# or: pnpm add -D relative-import-auto-fix
# or: yarn add -D relative-import-auto-fix
```

## Usage

From your project root (must contain a `src/` directory):

```bash
# Dry run (default): scan src/components, print what would change
npx relative-import-auto-fix --dir src/components

# Apply fixes
npx relative-import-auto-fix --dir src/components --write

# Backup original files to .bak before saving
npx relative-import-auto-fix --dir src/components --backup --write

# Verbose logging
npx relative-import-auto-fix --dir src/components --verbose
```

### What it fixes

- `import x from "../Shared/PostEditGuard";` -> file moved to `../Shared/PostEditGuard.jsx`
- The tool rewrites to the **shortest valid relative path** and **omits extensions** like typical imports.

### Important: What this will not change

- Non-relative imports (`react`, `lodash`, `@foo/bar`) are ignored
- Ambiguous matches (e.g., two files named `Button.jsx` in different places) are reported but left untouched
- It won’t guess new directory structures or create files

## Options

| Flag        | Default             | Description                                    |
|-------------|---------------------|------------------------------------------------|
| `--dir`     | `src/components`    | Folder to scan and rewrite imports within      |
| `--write`   | off                 | Actually write changes to disk                 |
| `--backup`  | off                 | Save a `.bak` file before overwriting          |
| `--verbose` | off                 | Extra logs                                     |

## Scripts

If installed locally, add scripts to your `package.json`:

```json
{
  "scripts": {
    "imports:check": "relative-import-auto-fix --dir src/components",
    "imports:fix": "relative-import-auto-fix --dir src/components --write",
    "imports:fix:backup": "relative-import-auto-fix --dir src/components --backup --write"
  }
}
```

## How it works 

1. Parses your code with `@babel/parser`
2. For each relative import/export, tries to resolve it
3. If unresolved, it searches the entire `src/` tree for a file with the same basename
4. If a single match is found, it rewrites the import to the **shortest relative path**
5. Formats output using `prettier` if available

## Limitations

- If you have multiple files with the same basename, the tool won’t guess. Resolve them manually
- Only resolves by filename; it does not read TS path aliases (`paths`), webpack aliases, or Vite aliases
- Only relative imports are considered

## Example

Before:

```ts
import PostEditGuard from "../PostEditGuard";
import SinglePostSearchCard from "../SinglePostSearchCard";
```

After moving files under `src/components/Posts/Shared/`, run:

```bash
npx relative-import-auto-fix --dir src/components
```

It becomes:

```ts
import PostEditGuard from "./Posts/Shared/PostEditGuard";
import SinglePostSearchCard from "./Posts/Community/SinglePostSearchCard";
```

(Assuming those are the unique matches found.)

