import React, { useState } from 'react';
import { VfsNode } from '../workspace/vfs';
import { Icon } from './Icon';

interface FileExplorerProps {
  nodes: VfsNode[];
  activeFileId: string;
  selectedFolderId: string | null;
  dirtyIds: string[];
  onSelectFile: (id: string) => void;
  onSelectFolder: (id: string | null) => void;
  onToggleFolder: (id: string) => void;
  onCreateFile: (name: string, parentId: string | null) => void;
  onCreateFolder: (name: string, parentId: string | null) => void;
  onRenameNode: (id: string, newName: string) => void;
  onDeleteNode: (id: string) => void;
}

function fileIconColor(name: string): string {
  const l = name.toLowerCase();
  if (l.endsWith('.py')) return '#eab308';
  if (l.endsWith('.js') || l.endsWith('.mjs') || l.endsWith('.ts')) return '#f59e0b';
  if (l.endsWith('.java')) return '#ef4444';
  if (l.endsWith('.cpp') || l.endsWith('.cc') || l.endsWith('.hpp')) return '#6366f1';
  if (l.endsWith('.c') || l.endsWith('.h')) return '#3b82f6';
  return '#8e8e93';
}

export const FileExplorer: React.FC<FileExplorerProps> = ({
  nodes,
  activeFileId,
  selectedFolderId,
  dirtyIds,
  onSelectFile,
  onSelectFolder,
  onToggleFolder,
  onCreateFile,
  onCreateFolder,
  onRenameNode,
  onDeleteNode,
}) => {
  const [creating, setCreating] = useState<'file' | 'folder' | null>(null);
  const [draftName, setDraftName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const dirtySet = new Set(dirtyIds);

  const commitCreate = () => {
    const clean = draftName.trim();
    if (clean) {
      if (creating === 'file') onCreateFile(clean, selectedFolderId);
      else if (creating === 'folder') onCreateFolder(clean, selectedFolderId);
    }
    setCreating(null);
    setDraftName('');
  };

  const commitRename = () => {
    if (renamingId && renameDraft.trim()) {
      onRenameNode(renamingId, renameDraft.trim());
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  const renderBranch = (parentId: string | null, depth: number): React.ReactNode[] => {
    const children = nodes
      .filter((n) => n.parentId === parentId)
      .sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

    const rows: React.ReactNode[] = [];
    for (const node of children) {
      const isFolder = node.kind === 'folder';
      const isActive = !isFolder && node.id === activeFileId;
      const isSelectedFolder = isFolder && node.id === selectedFolderId;
      const isDirty = !isFolder && dirtySet.has(node.id);
      const isRenaming = renamingId === node.id;

      rows.push(
        <div
          key={node.id}
          className={`fe-row ${isActive ? 'active' : ''} ${isSelectedFolder ? 'folder-selected' : ''}`}
          style={{ paddingLeft: `${10 + depth * 14}px` }}
          onClick={() => {
            if (isRenaming) return;
            if (isFolder) {
              onSelectFolder(node.id);
              onToggleFolder(node.id);
            } else {
              onSelectFolder(node.parentId);
              onSelectFile(node.id);
            }
          }}
        >
          {isFolder ? (
            <Icon
              name={node.expanded ? 'keyboard_arrow_down' : 'keyboard_arrow_right'}
              size={15}
              className="fe-chev"
            />
          ) : (
            <span className="fe-dot" style={{ background: fileIconColor(node.name) }} />
          )}

          {isFolder && (
            <Icon name={node.expanded ? 'folder_open' : 'folder'} size={15} className="fe-folder-ico" />
          )}

          {isRenaming ? (
            <input
              type="text"
              className="fe-inline-input"
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') {
                  setRenamingId(null);
                  setRenameDraft('');
                }
              }}
              onBlur={commitRename}
            />
          ) : (
            <span className="fe-name" title={node.name}>
              {node.name}
            </span>
          )}

          {isDirty && !isRenaming && <span className="fe-dirty" title="Unsaved changes">●</span>}

          {!isRenaming && (
            <div className="fe-row-actions" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="fe-act-btn"
                title="Rename"
                onClick={() => {
                  setRenamingId(node.id);
                  setRenameDraft(node.name);
                }}
              >
                <Icon name="edit" size={12} />
              </button>
              <button
                type="button"
                className="fe-act-btn danger"
                title={`Delete ${node.name}`}
                onClick={() => onDeleteNode(node.id)}
              >
                <Icon name="delete" size={12} />
              </button>
            </div>
          )}
        </div>
      );

      if (isFolder && node.expanded) {
        if (creating && selectedFolderId === node.id) {
          rows.push(
            <div
              key="__creating__"
              className="fe-row fe-creating"
              style={{ paddingLeft: `${24 + depth * 14}px` }}
            >
              <Icon name={creating === 'folder' ? 'create_new_folder' : 'note_add'} size={14} />
              <input
                type="text"
                className="fe-inline-input"
                autoFocus
                placeholder={creating === 'folder' ? 'folder-name' : 'file.c / app.py'}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitCreate();
                  if (e.key === 'Escape') {
                    setCreating(null);
                    setDraftName('');
                  }
                }}
                onBlur={commitCreate}
              />
            </div>
          );
        }
        rows.push(...renderBranch(node.id, depth + 1));
      }
    }
    return rows;
  };

  return (
    <div className="file-explorer" role="tree" aria-label="File Explorer">
      <div className="fe-header">
        <span className="fe-title">EXPLORER</span>
        <div className="fe-head-actions">
          <button
            type="button"
            className="fe-act-btn"
            title="New File"
            aria-label="New file"
            onClick={() => {
              setCreating('file');
              setDraftName('');
            }}
          >
            <Icon name="note_add" size={15} />
          </button>
          <button
            type="button"
            className="fe-act-btn"
            title="New Folder"
            aria-label="New folder"
            onClick={() => {
              setCreating('folder');
              setDraftName('');
            }}
          >
            <Icon name="create_new_folder" size={15} />
          </button>
        </div>
      </div>

      <div className="fe-tree" onClick={() => onSelectFolder(null)}>
        {creating && !selectedFolderId && (
          <div className="fe-row fe-creating" style={{ paddingLeft: '10px' }} onClick={(e) => e.stopPropagation()}>
            <Icon name={creating === 'folder' ? 'create_new_folder' : 'note_add'} size={14} />
            <input
              type="text"
              className="fe-inline-input"
              autoFocus
              placeholder={creating === 'folder' ? 'folder-name' : 'file.c / app.py'}
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitCreate();
                if (e.key === 'Escape') {
                  setCreating(null);
                  setDraftName('');
                }
              }}
              onBlur={commitCreate}
            />
          </div>
        )}
        {renderBranch(null, 0)}
      </div>

      <div className="fe-footer-note">
        Auto-detects C, C++, Java, JS &amp; Python from file extension. Saved locally in your workspace.
      </div>
    </div>
  );
};
