import { LanguageId } from '../types';

export interface VfsNode {
  id: string;
  name: string;
  kind: 'file' | 'folder';
  parentId: string | null;
  content?: string;
  language?: LanguageId;
  expanded?: boolean;
}

export interface WorkspaceState {
  nodes: VfsNode[];
  openTabIds: string[];
  activeTabId: string;
  selectedFolderId: string | null;
  dirtyIds: string[];
}

export const VFS_STORAGE_KEY = 'cflow-studio-vfs-v1';

export function detectLanguageFromName(name: string): LanguageId {
  const lower = name.toLowerCase();
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs') || lower.endsWith('.ts')) return 'javascript';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.cxx') || lower.endsWith('.hpp')) return 'cpp';
  return 'c';
}

export function extForLanguage(lang: LanguageId): string {
  switch (lang) {
    case 'cpp': return '.cpp';
    case 'java': return '.java';
    case 'javascript': return '.js';
    case 'python': return '.py';
    default: return '.c';
  }
}

export function starterCodeForLanguage(lang: LanguageId): string {
  switch (lang) {
    case 'cpp':
      return `#include <iostream>\nusing namespace std;\n\nint main() {\n    cout << "Hello, CFlow!" << endl;\n    return 0;\n}\n`;
    case 'java':
      return `public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, CFlow!");\n    }\n}\n`;
    case 'javascript':
      return `function main() {\n    console.log("Hello, CFlow!");\n}\n\nmain();\n`;
    case 'python':
      return `print("Hello, CFlow!")\n`;
    default:
      return `#include <stdio.h>\n\nint main() {\n    int n = 5;\n    for (int i = 1; i <= n; i++) {\n        printf("%d ", i);\n    }\n    return 0;\n}\n`;
  }
}

export function uid(prefix = 'n'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultWorkspace(): WorkspaceState {
  const rootId = 'folder_root';
  const mainId = 'file_main_c';
  return {
    nodes: [
      {
        id: rootId,
        name: 'my-project',
        kind: 'folder',
        parentId: null,
        expanded: true,
      },
      {
        id: mainId,
        name: 'main.c',
        kind: 'file',
        parentId: rootId,
        language: 'c',
        content: starterCodeForLanguage('c'),
      },
    ],
    openTabIds: [mainId],
    activeTabId: mainId,
    selectedFolderId: rootId,
    dirtyIds: [],
  };
}

export function loadWorkspace(): WorkspaceState {
  try {
    const raw = localStorage.getItem(VFS_STORAGE_KEY);
    if (!raw) return createDefaultWorkspace();
    const parsed = JSON.parse(raw) as WorkspaceState;
    if (!Array.isArray(parsed.nodes) || parsed.nodes.length === 0) return createDefaultWorkspace();
    const fileIds = new Set(parsed.nodes.filter((n) => n.kind === 'file').map((n) => n.id));
    if (fileIds.size === 0) return createDefaultWorkspace();
    const openTabIds = (parsed.openTabIds ?? []).filter((id) => fileIds.has(id));
    const activeTabId = fileIds.has(parsed.activeTabId)
      ? parsed.activeTabId
      : openTabIds[0] ?? Array.from(fileIds)[0];
    return {
      nodes: parsed.nodes,
      openTabIds: openTabIds.length > 0 ? openTabIds : [activeTabId],
      activeTabId,
      selectedFolderId: parsed.selectedFolderId ?? null,
      dirtyIds: [],
    };
  } catch {
    return createDefaultWorkspace();
  }
}

export function saveWorkspace(ws: WorkspaceState): void {
  try {
    localStorage.setItem(
      VFS_STORAGE_KEY,
      JSON.stringify({ ...ws, dirtyIds: [] })
    );
  } catch {}
}

export function getDescendantIds(nodes: VfsNode[], rootId: string): Set<string> {
  const result = new Set<string>([rootId]);
  let added = true;
  while (added) {
    added = false;
    for (const n of nodes) {
      if (n.parentId && result.has(n.parentId) && !result.has(n.id)) {
        result.add(n.id);
        added = true;
      }
    }
  }
  return result;
}
