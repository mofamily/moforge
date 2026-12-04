// 创建时间：2026-11-13 19:41:46 · 桌宠「墨滴仔」状态持久化：~/.moforge/pet.json（enabled/visible/position/greeted）
// 设计文档：packages/desktop-electron/design/pet/墨滴仔-角色设计.md v0.4
// 归位说明：桌宠是桌面壳层功能，仿 window-state.ts 先例做壳内本地持久化、主进程即时读写；
// 不进 core AppConfig / 服务端 settings —— 那条管线服务 agent 运行时配置，塞壳层开关语义不对。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface PetPosition {
  x: number;
  y: number;
}

export interface PetState {
  /** 总开关：false 时不创建窗口、零资源占用，托盘不渲染桌宠项（默认关闭）。 */
  enabled: boolean;
  /** 显隐：false 时窗口销毁（真关闭，渲染进程随之结束），托盘项变为「显示墨滴仔」。 */
  visible: boolean;
  /** 拖拽后的窗口位置（屏幕坐标）；null = 默认主屏工作区右下角。 */
  position: PetPosition | null;
  /** 是否已播过首次开启的打招呼引导（只引导一次，避免每次显示都吵）。 */
  greeted: boolean;
}

const STATE_PATH = path.join(os.homedir(), ".moforge", "pet.json");
const DEFAULT: PetState = { enabled: false, visible: true, position: null, greeted: false };

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function loadPetState(): PetState {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_PATH, "utf8")) as Partial<PetState>;
    const pos = raw.position;
    const position = pos && isFiniteNumber(pos.x) && isFiniteNumber(pos.y) ? { x: pos.x, y: pos.y } : null;
    return {
      enabled: raw.enabled === true,
      visible: raw.visible !== false,
      position,
      greeted: raw.greeted === true,
    };
  } catch {
    return { ...DEFAULT };
  }
}

export function savePetState(state: PetState): void {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
  } catch {
    // 非致命：状态保存失败不影响运行
  }
}
