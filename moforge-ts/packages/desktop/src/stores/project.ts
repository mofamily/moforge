/**
 * Project。
 *
 * 导出符号：ProjectFile, useProjectStore。
 */
import { defineStore } from "pinia";

import { ref, computed } from "vue";



/** ProjectFile — 项目文件的树节点。目录可含 children，expanded 控制是否展开。 */

export interface ProjectFile {

  path: string;

  name: string;

  type: "file" | "directory";

  children?: ProjectFile[];

  expanded?: boolean;

}



/** 负责：维护当前工程的根路径 / 文件树 / 选中文件及文件内容缓存。 */

export const useProjectStore = defineStore("project", () => {

  const rootPath = ref("");

  const projectName = ref("");

  const projectType = ref<string>("unknown");

  const files = ref<ProjectFile[]>([]);

  const selectedFile = ref<string | null>(null);

  const fileContent = ref<Record<string, string>>({});



  const fileTree = computed(() => files.value);



/**
 * 设置当前项目（路径/名称/类型）。
 * @param path 项目路径
 * @param name 项目名
 * @param type 项目类型
 */
  function setProject(path: string, name: string, type: string) {

    rootPath.value = path;

    projectName.value = name;

    projectType.value = type;

  }



/**
 * 替换当前文件树（响应式写入）。
 * @param newFiles 新文件树
 */
  function setFiles(newFiles: ProjectFile[]) {

    files.value = newFiles;

  }



/**
 * 从后端加载文件树。
 */
  async function loadFileTree() {

    try {

      const res = await fetch("/api/project/files");

      if (res.ok) {

        files.value = await res.json();

      }

    } catch {

      // ignore

    }

  }



/**
 * 按路径加载文件内容。
 * @param path 文件绝对路径
 */
  async function loadFileContent(path: string) {

    try {

      const res = await fetch(`/api/project/file?path=${encodeURIComponent(path)}`);

      if (res.ok) {

        const data = await res.json();

        fileContent.value[path] = data.content;

        selectedFile.value = path;

      }

    } catch {

      // ignore

    }

  }



/**
 * 切换文件树节点的展开/折叠状态。
 * @param filePath 文件路径
 */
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



/**
 * 选中某文件并加载内容。
 * @param filePath 文件路径
 */
  function selectFile(filePath: string) {

    selectedFile.value = filePath;

    if (!fileContent.value[filePath]) {

      loadFileContent(filePath);

    }

  }



/**
 * 更新内存中文件内容（编辑态）。
 * @param path 文件绝对路径
 * @param content 新内容
 */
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

    loadFileTree,

    loadFileContent,

    toggleExpand,

    selectFile,

    setFileContent,

  };

});

