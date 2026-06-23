import { createCipheriv, createDecipheriv, randomBytes, pbkdf2Sync } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';

const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32;
const IV_LENGTH = 16;
const TAG_LENGTH = 16;
const SALT = 'ai-coding-tool-v1-key-derivation';
const ITERATIONS = 100000;
const LOG_DIR = path.join(os.homedir(), '.ai-coding-tool');
const LOG_FILE = path.join(LOG_DIR, 'operations.log');

/**
 * 派生加密密钥。
 * 基于机器 hostname + username + 固定 salt，确保同一台机器可解密。
 */
function deriveKey(): Buffer {
  const machineId = os.hostname() + '|' + (os.userInfo().username || 'default');
  return pbkdf2Sync(machineId, SALT, ITERATIONS, KEY_LENGTH, 'sha512');
}

/**
 * 加密 API Key（AES-256-GCM）。
 * 返回格式: iv:authTag:ciphertext (hex)
 */
export function encryptApiKey(plaintext: string): string {
  const key = deriveKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return iv.toString('hex') + ':' + authTag.toString('hex') + ':' + encrypted.toString('hex');
}

/**
 * 解密 API Key。
 */
export function decryptApiKey(encoded: string): string {
  try {
    const parts = encoded.split(':');
    if (parts.length !== 3) return encoded; // 旧版明文格式，直接返回
    const iv = Buffer.from(parts[0], 'hex');
    const authTag = Buffer.from(parts[1], 'hex');
    const encrypted = Buffer.from(parts[2], 'hex');
    const key = deriveKey();
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf-8');
  } catch {
    return encoded; // 解密失败，可能是旧版明文格式
  }
}

export interface OperationLogEntry {
  timestamp: string;
  tool: string;
  params: string;
  success: boolean;
  outputPreview: string;
}

/**
 * 追加操作日志。
 * 格式: [ISO时间] [工具名] [成功/失败] params=xxx output=xxx
 */
export async function logOperation(entry: OperationLogEntry): Promise<void> {
  try {
    await fs.mkdir(LOG_DIR, { recursive: true });
    const line = `[${entry.timestamp}] [${entry.tool}] [${entry.success ? 'OK' : 'FAIL'}] params=${entry.params} output=${entry.outputPreview.substring(0, 200)}\n`;
    await fs.appendFile(LOG_FILE, line, 'utf-8');
  } catch { /* 日志写入失败不应影响主流程 */ }
}

/**
 * 读取最近的 N 条操作日志
 */
export async function readOperationLog(lines: number = 50): Promise<string> {
  try {
    await fs.access(LOG_FILE);
    const content = await fs.readFile(LOG_FILE, 'utf-8');
    const allLines = content.trim().split('\n').filter(Boolean);
    return allLines.slice(-lines).join('\n');
  } catch {
    return '(无操作日志)';
  }
}
