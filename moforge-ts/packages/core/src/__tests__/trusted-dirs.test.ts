/**
 * #289 复审补充单测：工作空间受信任目录归一化与路径包含判定。
 *
 * 重点覆盖复审发现的两个边界：
 * 1) 只接受绝对路径，重复写法归一；
 * 2) 把盘符根 / POSIX 根配成受信任目录时，其下所有子路径都应命中
 *    （此前 keyOf 保留根尾部分隔符再拼 path.sep，会形成双分隔符导致漏判）。
 */
import { describe, expect, it } from "vitest";
import * as path from "path";

import { isPathWithinDir, normalizeTrustedDirs } from "../security/trusted-dirs";

describe("#289 workspace trusted dirs", () => {
  it("只保留绝对路径并去重", () => {
    const dir = path.resolve(path.sep + "tmp", "moforge-trust-a");
    const out = normalizeTrustedDirs(["relative/drop", dir, dir + path.sep, 42, ""]);
    expect(out).toEqual([dir]);
  });

  it("普通目录匹配自身与子树，不匹配兄弟目录", () => {
    const dir = path.resolve(path.sep + "tmp", "moforge-trust-b");
    expect(isPathWithinDir(dir, dir)).toBe(true);
    expect(isPathWithinDir(path.join(dir, "sub", "x.txt"), dir)).toBe(true);
    expect(isPathWithinDir(path.resolve(path.sep + "tmp", "moforge-trust-c"), dir)).toBe(false);
  });

  it("盘符根 / POSIX 根作为受信任目录时覆盖全部子路径", () => {
    const root = path.parse(process.cwd()).root;
    expect(isPathWithinDir(path.join(root, "any", "file.txt"), root)).toBe(true);
    expect(isPathWithinDir(root, root)).toBe(true);
  });
});
