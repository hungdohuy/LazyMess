// A catalog theme whose CSS or screenshots changed must have a higher version, or LazyMess
// never offers the change to people who already downloaded it (#426).
// `cargo test` keeps themes/index.json in step with the files; this compares
// it with the index at another commit.
//
// Usage: bun scripts/themes/versions.ts <base commit>
import { $ } from "bun";

type Entry = { id: string; version: number; sha256: string };
type Index = { themes: Entry[] };

/** What changed without a version bump, from `before` to `after`. */
export function versionProblems(
  before: Index,
  after: Index,
  changedPreviews: string[] = [],
): string[] {
  const problems: string[] = [];
  for (const theme of after.themes) {
    const old = before.themes.find((entry) => entry.id === theme.id);
    if (!old) continue;
    if (theme.version < old.version) {
      problems.push(`${theme.id}: version went down from ${old.version} to ${theme.version}`);
    } else if (theme.version === old.version) {
      if (theme.sha256 !== old.sha256) {
        problems.push(`${theme.id}: its CSS changed, so raise its version above ${old.version}`);
      } else if (
        changedPreviews.some(
          (path) =>
            path === `themes/previews/${theme.id}-light.png` ||
            path === `themes/previews/${theme.id}-dark.png`,
        )
      ) {
        problems.push(
          `${theme.id}: its screenshots changed, so raise its version above ${old.version}`,
        );
      }
    }
  }
  return problems;
}

async function indexAt(commit: string): Promise<Index> {
  // A base without the catalog has nothing to compare; a missing commit is an error.
  await $`git cat-file -e ${`${commit}^{commit}`}`.quiet();
  const file = await $`git show ${`${commit}:themes/index.json`}`.quiet().nothrow();
  return file.exitCode === 0 ? JSON.parse(file.stdout.toString()) : { themes: [] };
}

if (import.meta.main) {
  const base = process.argv[2];
  if (!base) {
    console.error("usage: bun scripts/themes/versions.ts <base commit>");
    process.exit(2);
  }
  const current: Index = await Bun.file("themes/index.json").json();
  const before = await indexAt(base);
  // Compare with the working tree too, so authors can run this before committing.
  const changedPreviews = (
    await $`git diff --name-only --no-renames ${base} -- themes/previews`.text()
  )
    .trim()
    .split("\n");
  const problems = versionProblems(before, current, changedPreviews);
  for (const problem of problems) console.error(problem);
  process.exit(problems.length ? 1 : 0);
}
