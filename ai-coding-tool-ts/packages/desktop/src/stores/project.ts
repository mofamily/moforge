import { defineStore } from "pinia";
import { ref, computed } from "vue";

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

  function selectFile(filePath: string) {
    selectedFile.value = filePath;
  }

  function setFileContent(path: string, content: string) {
    fileContent.value[path] = content;
  }

  return {
    rootPath,
    projectName,
    projectType,
    files,
    selectedFile,
    fileContent,
    fileTree,
    setProject,
    setFiles,
    toggleExpand,
    selectFile,
    setFileContent,
  };
});
