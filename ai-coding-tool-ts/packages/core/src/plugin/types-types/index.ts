/**
 * `types.ts` 类型统一出口（每 interface 一文件，自动拆分）。
 *
 * 本桶 re-export 同目录各类型文件，供上层 `types.ts` 薄桶引用。
 */
export * from "./plugin-manifest";
export * from "./agent-context";
export * from "./plugin";
export * from "./plugin-registration";
