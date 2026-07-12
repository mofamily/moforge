import { defineStore } from "pinia";
import { ref, computed } from "vue";
import { sessionApi } from "../api/session";

export interface ProjectFile {
  path: string;
  name: string;
  type: "file" | "directory";
  children?: ProjectFile[];
  expanded?: boolean;
}

export const useProjectStore = defineStore("project", () => {
  const rootPath = ref("");
  const projectName = ref("");
  const projectType = ref<string>("unknown");
  const files = ref<ProjectFile[]>([]);
  const selectedFile = ref<string | null>(null);
  const fileContent = ref<Record<string, string>>({});

  const fileTree = computed(() => files.value);
  const currentWorkspace = computed(() => rootPath.value || projectName.value || "未设置");

  let currentSessionId: string | null = null;

  function setSessionId(id: string | null) {
    currentSessionId = id;
  }

  function _query() {
    return currentSessionId ? `workspaceId=${encodeURIComponent(currentSessionId)}` : "";
  }

  async function loadProjectInfo(sessionId?: string) {
    try {
      if (sessionId) currentSessionId = sessionId;
      const q = _query();
      const res = await fetch(`/api/project/info${q ? "?" + q : ""}`);
      if (res.ok) {
        const data = await res.json();
        rootPath.value = data.rootPath;
        projectName.value = data.name;
        projectType.value = data.type;
      }
    } catch {
      // ignore
    }
  }

  async function loadFileTree() {
    try {
      const q = _query();
      const res = await fetch(`/api/project/files${q ? "?" + q : ""}`);
      if (res.ok) {
        files.value = await res.json();
      }
    } catch {
      // ignore
    }
  }

  async function loadFileContent(path: string) {
    try {
      const q = _query();
      const res = await fetch(`/api/project/file?path=${encodeURIComponent(path)}${q ? "&" + q : ""}`);
      if (res.ok) {
        const data = await res.json();
        fileContent.value[path] = data.content;
        selectedFile.value = path;
      }
    } catch {
      // ignore
    }
  }

  function setProject(path: string, name: string, type: string) {
    rootPath.value = path;
    projectName.value = name;
    projectType.value = type;
  }

  function setFiles(newFiles: ProjectFile[]) {
    files.value = newFiles;
  }

  function toggleExpand(filePath: string) {
    const toggle = (items: ProjectFile[]): boolean => {
      for (const item of items) {
        if (item.path === filePath) {
          item.expanded = !item.expanded;
          return true;
        }
        if (item.children && toggle(item.children)) return true;
      }
      return false;
    };
    toggle(files.value);
  }

  function selectFile(path: string) {
    selectedFile.value = path;
    if (!fileContent.value[path]) {
      loadFileContent(path);
    }
  }

  function setFileContent(path: string, content: string) {
    fileContent.value[path] = content;
  }

  async function saveFileContent(path: string, content: string) {
    const q = currentSessionId ? `workspaceId=${encodeURIComponent(currentSessionId)}` : "";
    const res = await fetch(`/api/project/file${q ? "?" + q : ""}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, content, workspaceId: currentSessionId }),
    });
    if (res.ok) {
      setFileContent(path, content);
      return true;
    }
    return false;
  }

  async function setWorkspace(path: string): Promise<void> {
    const sessionId = currentSessionId;
    const res = await fetch("/api/project/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, workspaceId: sessionId }),
    });
    if (res.ok) {
      const data = await res.json();
      rootPath.value = data.rootPath || path;
      projectName.value = data.name || path;
      projectType.value = data.type || "unknown";
      files.value = data.files || [];
      if (sessionId) {
        try {
          await sessionApi.get(sessionId);
        } catch {
          // ignore
        }
      }
    }
    if (!rootPath.value) {
      rootPath.value = path;
      projectName.value = path;
    }
  }

  return {
    rootPath,
    projectName,
    projectType,
    files,
    selectedFile,
    fileContent,
    fileTree,
    currentWorkspace,
    setSessionId,
    loadProjectInfo,
    loadFileTree,
    loadFileContent,
    setProject,
    setFiles,
    setWorkspace,
    toggleExpand,
    selectFile,
    setFileContent,
    saveFileContent,
  };
});
