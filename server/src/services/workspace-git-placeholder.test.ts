import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readNestedWorkspaceGitSourceRoots, readWorkspaceGitSourceRoots } from "./workspace-git-source-roots.js";

let root: string;
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "pc-git-placeholder-")));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

function afterEmptyScan(marker: string, mutate: () => Promise<void>) {
  const openDirectory = fs.opendir.bind(fs);
  vi.spyOn(fs, "opendir").mockImplementation(async (...args) => {
    const directory = await openDirectory(...args);
    if (args[0] === marker) {
      const iterate = directory[Symbol.asyncIterator].bind(directory);
      directory[Symbol.asyncIterator] = async function* () {
        yield* iterate();
        await mutate();
        return undefined;
      };
    }
    return directory;
  });
}

describe("Git placeholder validation", () => {
  it("accepts fresh retry directories under an empty ancestor marker without changing it", async () => {
    const marker = path.join(root, ".git");
    await fs.mkdir(marker);
    for (const name of ["first", "retry"]) {
      const cwd = path.join(root, "tasks", name);
      await fs.mkdir(cwd, { recursive: true });
      expect(await readWorkspaceGitSourceRoots(cwd, { ancestors: true })).toBeNull();
      expect(await readNestedWorkspaceGitSourceRoots(cwd)).toEqual([]);
    }
    expect(await fs.readdir(marker)).toEqual([]);
  });

  for (const [name, inspect] of [
    ["root", readWorkspaceGitSourceRoots],
    ["nested", readNestedWorkspaceGitSourceRoots],
  ] as const) {
    it.each([false, true])("rejects same-directory mutation during " + name + " inspection (transient: %s)", async transient => {
      const marker = path.join(root, ".git"), head = path.join(marker, "HEAD");
      await fs.mkdir(marker);
      await fs.utimes(marker, 1, 1);
      const before = await fs.lstat(marker, { bigint: true });
      afterEmptyScan(marker, async () => {
        await fs.writeFile(head, "ref: refs/heads/main\n");
        if (transient) await fs.unlink(head);
        await fs.utimes(marker, 2, 2);
      });
      await expect(inspect(root)).rejects.toThrow("workspace_git_source_unproven");
      const after = await fs.lstat(marker, { bigint: true });
      expect(after.ino).toBe(before.ino);
      expect(after.dev).toBe(before.dev);
      expect(after.mtimeNs).not.toBe(before.mtimeNs);
      expect(await fs.readdir(marker)).toEqual(transient ? [] : ["HEAD"]);
    });
  }
});
