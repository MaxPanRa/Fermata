import * as vscode from 'vscode';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PROMPT_INTENT_META_PROMPT } from '@fermata/core';

const META_PROMPT_RELATIVE_PATH = path.join('.fermata', 'prompt-intent-meta-prompt.md');

export function metaPromptFilePath(): string | undefined {
  const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  return workspaceRoot ? path.join(workspaceRoot, META_PROMPT_RELATIVE_PATH) : undefined;
}

export async function readMetaPromptFile(): Promise<string | undefined> {
  const filePath = metaPromptFilePath();
  if (!filePath) return undefined;

  try {
    return await readFile(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

export async function ensureMetaPromptFile(): Promise<string> {
  const filePath = metaPromptFilePath();
  if (!filePath) {
    throw new Error('Open a VS Code workspace before editing the Fermata meta prompt.');
  }

  try {
    await readFile(filePath, 'utf8');
  } catch {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, `${PROMPT_INTENT_META_PROMPT}\n`, 'utf8');
  }

  return filePath;
}

export async function openMetaPromptFile(): Promise<void> {
  const filePath = await ensureMetaPromptFile();
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
  await vscode.window.showTextDocument(doc, { preview: false });
}

export async function resetMetaPromptFile(): Promise<string> {
  const filePath = metaPromptFilePath();
  if (!filePath) {
    throw new Error('Open a VS Code workspace before resetting the Fermata meta prompt.');
  }

  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${PROMPT_INTENT_META_PROMPT}\n`, 'utf8');
  return PROMPT_INTENT_META_PROMPT;
}
