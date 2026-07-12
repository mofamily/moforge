import { defineStore } from "pinia";
import { ref } from "vue";
import type { ChatMessage } from "./chat";
import type { TaskStateSnapshot } from "../api/chat";

export interface TimelineMessageItem {
  kind: "message";
  id: string;
  role: ChatMessage["role"];
  content: string;
  images?: { dataUrl: string }[];
  timestamp: number;
  streaming?: boolean;
}

export interface TimelineToolCallItem {
  toolCallId: string;
  stepId: string;
  toolName: string;
  status: "running" | "success" | "error";
  inputText?: string;
  outputText?: string;
  errorText?: string;
}

export interface TimelineStepItem {
  kind: "step";
  id: string;
  planId: string;
  stepId: string;
  stepIndex: number;
  title: string;
  status: "pending" | "running" | "completed" | "failed" | "skipped" | "paused";
  streamedText: string;
  finalSummary?: string;
  toolCalls: TimelineToolCallItem[];
  expanded: boolean;
  visible: boolean;
}

export type TimelineItem = TimelineMessageItem | TimelineStepItem;

const STEP_BOUNDARY = "\u2063STEP\u2063";
const SUMMARY_BOUNDARY = "\u2063SUMMARY\u2063";

function parseToolResponse(raw: string): { outputText?: string; errorText?: string } {
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.output === "string") return { outputText: parsed.output };
    if (typeof parsed?.error === "string") return { errorText: parsed.error };
    if (typeof parsed === "string") return { outputText: parsed };
    return { outputText: JSON.stringify(parsed, null, 2) };
  } catch {
    return { outputText: raw };
  }
}

function parseStructuredMessage(content: string): {
  leadSummary: string;
  stepTexts: Record<string, string>;
  tailSummary: string;
} {
  const raw = content || "";
  const summaryMarkerIndex = raw.indexOf(SUMMARY_BOUNDARY);
  const beforeSummary = summaryMarkerIndex >= 0 ? raw.slice(0, summaryMarkerIndex) : raw;
  const tailSummary = summaryMarkerIndex >= 0
    ? raw.slice(summaryMarkerIndex + SUMMARY_BOUNDARY.length).trim()
    : "";

  const boundaryRe = new RegExp("\\n?" + STEP_BOUNDARY + ":id:([^\\u2063]+):title:([^\\u2063]*)" + "\u2063", "g");
  const stepTexts: Record<string, string> = {};
  let leadSummary = beforeSummary;
  let lastBoundary: { stepId: string; pos: number } | null = null;
  let matchedFirst = false;
  let match: RegExpExecArray | null;

  while ((match = boundaryRe.exec(beforeSummary)) !== null) {
    if (!matchedFirst) {
      leadSummary = beforeSummary.slice(0, match.index).trim();
      matchedFirst = true;
    }
    if (lastBoundary) {
      stepTexts[lastBoundary.stepId] = beforeSummary.slice(lastBoundary.pos, match.index).trim();
    }
    lastBoundary = { stepId: match[1], pos: match.index + match[0].length };
  }

  if (lastBoundary) {
    stepTexts[lastBoundary.stepId] = beforeSummary.slice(lastBoundary.pos).trim();
  }

  return {
    leadSummary: matchedFirst ? leadSummary : beforeSummary.trim(),
    stepTexts,
    tailSummary,
  };
}

function buildSummaryMessageId(baseMessageId: string): string {
  return `${baseMessageId}::summary`;
}

function shouldRevealStep(status?: string): boolean {
  return !!status && status !== "pending";
}

export const useTimelineStore = defineStore("timeline", () => {
  const sessionId = ref<string | null>(null);
  const items = ref<TimelineItem[]>([]);
  const assistantMessageId = ref<string | null>(null);
  const summaryMessageId = ref<string | null>(null);

  function clear() {
    sessionId.value = null;
    items.value = [];
    assistantMessageId.value = null;
    summaryMessageId.value = null;
  }

  function setSession(id: string) {
    sessionId.value = id;
  }

  function findStep(stepId: string): TimelineStepItem | undefined {
    return items.value.find((item): item is TimelineStepItem => item.kind === "step" && item.stepId === stepId);
  }

  function findMessage(messageId: string): TimelineMessageItem | undefined {
    return items.value.find((item): item is TimelineMessageItem => item.kind === "message" && item.id === messageId);
  }

  function upsertMessage(message: ChatMessage) {
    const idx = items.value.findIndex((item) => item.kind === "message" && item.id === message.id);
    const nextItem: TimelineMessageItem = {
      kind: "message",
      id: message.id,
      role: message.role,
      content: message.content,
      images: message.images,
      timestamp: message.timestamp,
      streaming: message.streaming,
    };
    if (idx >= 0) {
      items.value[idx] = nextItem;
    } else {
      items.value.push(nextItem);
    }
    if (message.role === "assistant") {
      assistantMessageId.value = message.id;
      summaryMessageId.value = buildSummaryMessageId(message.id);
    }
  }

  function appendMessageContent(id: string, content: string) {
    const target = findMessage(id);
    if (target) target.content += content;
  }

  function setMessageStreaming(id: string, streaming: boolean) {
    const target = findMessage(id);
    if (target) target.streaming = streaming;
  }

  function ensurePlanSteps(planId: string, steps: Array<{ id: string; index?: number; title: string; status?: string }>) {
    for (const step of steps) {
      const exists = findStep(step.id);
      if (exists) continue;
      items.value.push({
        kind: "step",
        id: step.id,
        planId,
        stepId: step.id,
        stepIndex: step.index ?? 0,
        title: step.title,
        status: (step.status as TimelineStepItem["status"]) || "pending",
        streamedText: "",
        toolCalls: [],
        expanded: false,
        visible: shouldRevealStep(step.status),
      });
    }
  }

  function revealStep(stepId: string, expanded?: boolean) {
    const target = findStep(stepId);
    if (!target) return;
    target.visible = true;
    if (expanded !== undefined) target.expanded = expanded;
  }

  function updateStep(stepId: string, updates: Partial<Omit<TimelineStepItem, "kind" | "id" | "planId" | "stepId" | "toolCalls">>) {
    const target = findStep(stepId);
    if (!target) return;
    Object.assign(target, updates);
    if (updates.status && shouldRevealStep(updates.status)) {
      target.visible = true;
    }
  }

  function appendStepText(stepId: string, content: string) {
    const target = findStep(stepId);
    if (!target) return;
    target.visible = true;
    target.streamedText += content;
  }

  function getRunningStepId(): string | null {
    const running = [...items.value].reverse().find((item): item is TimelineStepItem => item.kind === "step" && item.status === "running");
    return running?.stepId || null;
  }

  function startToolCall(stepId: string, toolCallId: string, toolName: string, params?: unknown) {
    const target = findStep(stepId);
    if (!target) return;
    target.visible = true;
    const existing = target.toolCalls.find((call) => call.toolCallId === toolCallId);
    const inputText = params == null ? undefined : JSON.stringify(params, null, 2);
    if (existing) {
      existing.status = "running";
      existing.toolName = toolName;
      existing.inputText = inputText;
      return;
    }
    target.toolCalls.push({
      toolCallId,
      stepId,
      toolName,
      status: "running",
      inputText,
    });
  }

  function finishToolCall(toolCallId: string, payload: { success: boolean; output?: string; error?: string }) {
    for (const item of items.value) {
      if (item.kind !== "step") continue;
      const target = item.toolCalls.find((call) => call.toolCallId === toolCallId);
      if (!target) continue;
      target.status = payload.success ? "success" : "error";
      target.outputText = payload.output;
      target.errorText = payload.error;
      item.visible = true;
      return;
    }
  }

  function appendAssistantText(messageId: string, content: string) {
    if (!content) return;
    if (content.includes(SUMMARY_BOUNDARY)) {
      const [, tail = ""] = content.split(SUMMARY_BOUNDARY);
      const summaryId = buildSummaryMessageId(messageId);
      const target = findMessage(summaryId);
      if (target) {
        target.content += tail;
      } else {
        items.value.push({
          kind: "message",
          id: summaryId,
          role: "assistant",
          content: tail,
          timestamp: Date.now(),
          streaming: true,
        });
      }
      summaryMessageId.value = summaryId;
      return;
    }

    const runningStepId = getRunningStepId();
    if (runningStepId) {
      appendStepText(runningStepId, content);
      return;
    }

    appendMessageContent(messageId, content);
  }

  function hydrateFromHistory(id: string, messages: ChatMessage[], snapshot: TaskStateSnapshot) {
    sessionId.value = id;
    const nextItems: TimelineItem[] = [];

    const toolCallsByStep = new Map<string, TimelineToolCallItem[]>();
    for (const call of snapshot.toolCalls) {
      const parsed = parseToolResponse(call.response_json);
      const existing = toolCallsByStep.get(call.step_id) || [];
      existing.push({
        toolCallId: call.id,
        stepId: call.step_id,
        toolName: call.tool_name,
        status: call.status === "error" ? "error" : "success",
        inputText: call.request_json,
        outputText: parsed.outputText,
        errorText: parsed.errorText,
      });
      toolCallsByStep.set(call.step_id, existing);
    }

    const renderedSteps = new Set<string>();

    for (const message of messages) {
      if (message.role === "tool") continue;

      const hasStructuredSteps = !!snapshot.plan && (
        (message.content || "").includes(STEP_BOUNDARY) ||
        (message.content || "").includes(SUMMARY_BOUNDARY) ||
        !!message.toolResults?.some((result) => !!result.stepId)
      );

      if (message.role === "assistant" && hasStructuredSteps && snapshot.plan) {
        const parsed = parseStructuredMessage(message.content || "");
        if (parsed.leadSummary) {
          nextItems.push({
            kind: "message",
            id: message.id,
            role: message.role,
            content: parsed.leadSummary,
            images: message.images,
            timestamp: message.timestamp,
            streaming: false,
          });
        }

        for (const step of snapshot.steps) {
          if (renderedSteps.has(step.id)) continue;
          renderedSteps.add(step.id);
          nextItems.push({
            kind: "step",
            id: step.id,
            planId: step.plan_id,
            stepId: step.id,
            stepIndex: step.step_index,
            title: step.title,
            status: step.status,
            streamedText: parsed.stepTexts[step.id] || step.result_summary || "",
            finalSummary: step.result_summary || undefined,
            toolCalls: toolCallsByStep.get(step.id) || [],
            expanded: step.status === "running",
            visible: true,
          });
        }

        if (parsed.tailSummary) {
          nextItems.push({
            kind: "message",
            id: buildSummaryMessageId(message.id),
            role: message.role,
            content: parsed.tailSummary,
            timestamp: message.timestamp + 1,
            streaming: false,
          });
        }
        continue;
      }

      nextItems.push({
        kind: "message",
        id: message.id,
        role: message.role,
        content: message.content,
        images: message.images,
        timestamp: message.timestamp,
        streaming: false,
      });
    }

    if (snapshot.plan) {
      for (const step of snapshot.steps) {
        if (renderedSteps.has(step.id)) continue;
        nextItems.push({
          kind: "step",
          id: step.id,
          planId: step.plan_id,
          stepId: step.id,
          stepIndex: step.step_index,
          title: step.title,
          status: step.status,
          streamedText: step.result_summary || "",
          finalSummary: step.result_summary || undefined,
          toolCalls: toolCallsByStep.get(step.id) || [],
          expanded: step.status === "running",
          visible: true,
        });
      }
    }

    items.value = nextItems;
    const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");
    assistantMessageId.value = lastAssistant?.id || null;
    summaryMessageId.value = lastAssistant ? buildSummaryMessageId(lastAssistant.id) : null;
  }

  return {
    sessionId,
    items,
    assistantMessageId,
    summaryMessageId,
    clear,
    setSession,
    upsertMessage,
    appendMessageContent,
    appendAssistantText,
    setMessageStreaming,
    ensurePlanSteps,
    revealStep,
    updateStep,
    appendStepText,
    getRunningStepId,
    startToolCall,
    finishToolCall,
    hydrateFromHistory,
  };
});
