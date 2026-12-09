import { Platform } from 'react-native';
import { getSharedMediaCacheDirectoryAsync } from '../utils/shared-cache';
import { File, Directory } from '../utils/filesystem-wrapper';
import {
  LOG_FILE_TAIL,
  LOG_FILE_TAIL_BYTES,
  buildAppendChunk,
  buildFileContent,
  needsTrim,
  parseLogContent,
  requeueFailed,
  trimLogs,
} from './log-file-core';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export const getLogsDirectory = async (): Promise<string> => {
  const cacheDir = await getSharedMediaCacheDirectoryAsync();
  return `${cacheDir}/logs`;
};

export interface AppLog {
  id: string; // Unique identifier (UUID)
  level: LogLevel;
  tag?: string;
  message: string;
  metadata?: any; // Simplified for JSON encoding
  timestamp: number;
  source: string; // "React", "NSE", or "NCE"
}

const RETENTION_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_LOGS = 2000; // Keep max 2000 logs
const BATCH_SIZE = 50; // Flush (off the calling path) after 50 logs
const MAX_BUFFERED_LOGS = 500; // cap while the disk is failing
const MAX_FILE_BYTES = 2 * 1024 * 1024; // Soft cap that triggers a trim rewrite
const BATCH_TIMEOUT_MS = 5000; // Write to file after 5 seconds

// Generate UUID v4 (shared utility function)
function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function extractCaller(): string | undefined {
  try {
    const err = new Error();
    const stack = (err.stack || '').split('\n')
      .map(s => s.trim())
      // remove the first line (error message) and any frames inside logger.ts
      .filter((s, idx) => idx > 0 && !/services\/logger\.ts/.test(s));

    // Find first meaningful frame
    const frame = stack.find(s => /\((.*):(\d+):(\d+)\)/.test(s) || /(at\s+.*:\d+:\d+)/.test(s)) || stack[0];
    if (!frame) return undefined;

    // Try to extract file:line:col
    const matchParen = frame.match(/\((.*):(\d+):(\d+)\)/);
    if (matchParen) {
      const [, file, line, col] = matchParen;
      return `${file}:${line}:${col}`;
    }
    const matchPlain = frame.match(/(\S+):(\d+):(\d+)/);
    if (matchPlain) {
      const [full] = matchPlain;
      return full;
    }
    return frame;
  } catch {
    return undefined;
  }
}

class JsonFileLogger {
  private logBuffer: AppLog[] = [];
  private flushTimeout: ReturnType<typeof setTimeout> | null = null;
  private isFlushingPromise: Promise<void> | null = null;
  private logsDir: string | null = null;
  private trimmedThisLaunch = false;

  private async getLogsDirectory(): Promise<string> {
    if (!this.logsDir) {
      this.logsDir = await getLogsDirectory();
      const directory = new Directory(this.logsDir);
      if (!directory.exists) {
        await directory.create();
      }
    }
    return this.logsDir;
  }

  private async readExisting(logFile: InstanceType<typeof File>): Promise<AppLog[]> {
    if (!logFile.exists) return [];
    try {
      const { logs, salvaged } = parseLogContent<AppLog>(await logFile.read());
      if (salvaged) console.warn(`[Logger] Log file was damaged, kept ${logs.length} complete entries`);
      return logs;
    } catch (e) {
      console.warn('[Logger] Failed to read existing logs', e);
      return [];
    }
  }

  /**
   * Appends to the file in place. The whole file is read and rewritten only on
   * the first flush of a launch, when it outgrew the soft cap, or when the tail
   * is not ours (legacy pretty-printed file, partial write).
   */
  private async persist(logs: AppLog[]): Promise<void> {
    const logsDir = await this.getLogsDirectory();
    const logFile = new File(`${logsDir}/React.json`);

    const mustTrim = !this.trimmedThisLaunch || (logFile.exists && needsTrim(logFile.size, MAX_FILE_BYTES));
    if (!mustTrim && logFile.exists) {
      const appended = await logFile.replaceTail(LOG_FILE_TAIL, LOG_FILE_TAIL_BYTES, buildAppendChunk(logs));
      if (appended) return;
    }

    const existing = await this.readExisting(logFile);
    const merged = trimLogs([...existing, ...logs], Date.now(), RETENTION_MS, MAX_LOGS);
    await logFile.write(buildFileContent(merged));
    this.trimmedThisLaunch = true;
  }

  private async flushLogs(): Promise<void> {
    if (this.isFlushingPromise) {
      return this.isFlushingPromise;
    }

    if (this.flushTimeout) {
      clearTimeout(this.flushTimeout);
      this.flushTimeout = null;
    }

    if (this.logBuffer.length === 0) {
      return;
    }

    const logsToWrite = this.logBuffer;
    this.logBuffer = [];

    this.isFlushingPromise = (async () => {
      try {
        await this.persist(logsToWrite);
      } catch (e) {
        console.warn('[Logger] Failed to write log batch', e);
        this.logBuffer = requeueFailed(logsToWrite, this.logBuffer, MAX_BUFFERED_LOGS);
      } finally {
        this.isFlushingPromise = null;
        if (this.logBuffer.length > 0 && !this.flushTimeout) {
          this.scheduleFlush();
        }
      }
    })();

    return this.isFlushingPromise;
  }

  private scheduleFlush(delayMs: number = BATCH_TIMEOUT_MS): void {
    if (this.flushTimeout) {
      clearTimeout(this.flushTimeout);
    }
    this.flushTimeout = setTimeout(() => {
      this.flushTimeout = null;
      this.flushLogs().catch(() => {
        // Error already logged in flushLogs
      });
    }, delayMs);
  }

  private write(level: LogLevel, tag: string | undefined, message: string, meta?: any): Promise<void> {
    try {
      // Stack capture is the expensive part; only errors and warnings need an origin in production.
      const origin = __DEV__ || level === 'warn' || level === 'error' ? extractCaller() : undefined;
      this.logBuffer.push({
        id: generateUUID(),
        level,
        tag,
        message,
        metadata: { ...meta, origin },
        timestamp: Date.now(),
        source: 'React',
      });

      // A full buffer is flushed off the calling path, never awaited by the logging call.
      if (this.logBuffer.length >= BATCH_SIZE) {
        this.scheduleFlush(0);
      } else if (!this.flushTimeout) {
        this.scheduleFlush();
      }
    } catch (e) {
      console.warn('[Logger] Failed to buffer log', e);
    }
    return Promise.resolve();
  }

  debug(message: string, meta?: any, tag?: string) { return this.write('debug', tag, message, meta); }
  info(message: string, meta?: any, tag?: string) { return this.write('info', tag, message, meta); }
  warn(message: string, meta?: any, tag?: string) { return this.write('warn', tag, message, meta); }
  error(message: string, meta?: any, tag?: string) { return this.write('error', tag, message, meta); }

  // Expose flush for manual triggers (e.g., before app closes)
  async flush(): Promise<void> {
    return this.flushLogs();
  }
}

class WebJsonFileLogger {
  private logBuffer: AppLog[] = [];
  private flushTimeout: number | null = null;
  private isFlushingPromise: Promise<void> | null = null;
  private logKey = 'zentik-logs-json';

  private async flushLogs(): Promise<void> {
    // Prevent concurrent flushes
    if (this.isFlushingPromise) {
      return this.isFlushingPromise;
    }

    // Clear timeout since we're flushing now
    if (this.flushTimeout) {
      clearTimeout(this.flushTimeout);
      this.flushTimeout = null;
    }

    // Nothing to flush
    if (this.logBuffer.length === 0) {
      return;
    }

    // Copy buffer and clear it immediately to avoid blocking new logs
    const logsToWrite = [...this.logBuffer];
    this.logBuffer = [];

    this.isFlushingPromise = (async () => {
      try {
        // Read existing logs from localStorage
        let existingLogs: AppLog[] = [];
        try {
          const stored = localStorage.getItem(this.logKey);
          if (stored) {
            existingLogs = JSON.parse(stored);
          }
        } catch (e) {
          console.warn('[Logger] Failed to parse existing logs, starting fresh', e);
        }

        // Append new logs
        existingLogs.push(...logsToWrite);

        // Retention: keep only last 24 hours
        const cutoff = Date.now() - RETENTION_MS;
        existingLogs = existingLogs.filter(log => log.timestamp > cutoff);

        // Keep max 1000 logs to prevent storage growth
        if (existingLogs.length > MAX_LOGS) {
          existingLogs = existingLogs.slice(-MAX_LOGS);
        }

        // Write back to localStorage
        localStorage.setItem(this.logKey, JSON.stringify(existingLogs));

        // console.log(`[Logger] ✅ Flushed ${logsToWrite.length} logs to localStorage`);
      } catch (e) {
        // avoid throwing from logger
        console.warn('[Logger] Failed to write log batch', e);
      } finally {
        this.isFlushingPromise = null;
      }
    })();

    return this.isFlushingPromise;
  }

  private scheduleFlush(): void {
    // Clear existing timeout
    if (this.flushTimeout) {
      clearTimeout(this.flushTimeout);
    }

    // Schedule flush after timeout
    this.flushTimeout = setTimeout(() => {
      this.flushLogs().catch(() => {
        // Error already logged
      });
    }, BATCH_TIMEOUT_MS) as unknown as number;
  }

  private async write(level: LogLevel, tag: string | undefined, message: string, meta?: any) {
    try {
      const origin = extractCaller();
      const log: AppLog = {
        id: generateUUID(),
        level,
        tag,
        message,
        metadata: { ...meta, origin },
        timestamp: Date.now(),
        source: 'Web',
      };

      // Add to buffer
      this.logBuffer.push(log);

      // Flush immediately if buffer is full
      if (this.logBuffer.length >= BATCH_SIZE) {
        await this.flushLogs();
      } else {
        // Schedule flush if not already scheduled
        if (!this.flushTimeout) {
          this.scheduleFlush();
        }
      }
    } catch (e) {
      // avoid throwing from logger
      console.warn('[Logger] Failed to buffer log', e);
    }
  }

  debug(message: string, meta?: any, tag?: string) { return this.write('debug', tag, message, meta); }
  info(message: string, meta?: any, tag?: string) { return this.write('info', tag, message, meta); }
  warn(message: string, meta?: any, tag?: string) { return this.write('warn', tag, message, meta); }
  error(message: string, meta?: any, tag?: string) { return this.write('error', tag, message, meta); }

  // Expose flush for manual triggers (e.g., before app closes)
  async flush(): Promise<void> {
    return this.flushLogs();
  }
}

export const logger = Platform.OS === 'web' ? new WebJsonFileLogger() : new JsonFileLogger();

const READ_LOGS_DEFAULT_LIMIT = 5000;

export async function readLogs(tsFrom: number = 0, fromSource?: string, limit?: number): Promise<AppLog[]> {
  const cap = limit === undefined ? READ_LOGS_DEFAULT_LIMIT : limit;
  const applyLimit = (logs: AppLog[]) => (cap > 0 ? logs.slice(0, cap) : logs);

  if (Platform.OS === 'web') {
    try {
      const stored = localStorage.getItem('zentik-logs-json');
      if (!stored) return [];

      const allLogs: AppLog[] = JSON.parse(stored);

      const filtered = allLogs
        .filter(log => log.timestamp >= tsFrom && (!fromSource || log.source === fromSource))
        .sort((a, b) => b.timestamp - a.timestamp);
      return applyLimit(filtered);
    } catch (error) {
      console.warn('Failed to read web logs:', error);
      return [];
    }
  } else {
    try {
      const logsDir = await getLogsDirectory();

      const allLogs: AppLog[] = [];

      const directory = new Directory(logsDir);

      if (directory.exists) {
        const files = await directory.list();

        for (const file of files) {
          const fileName = file.name;
          if (fileName.includes('_corrupted_')) continue;
          if (!fileName.endsWith('.json')) continue;
          if (fromSource) {
            const sourceFromFile = fileName.replace('.json', '');
            if (sourceFromFile !== fromSource) continue;
          }

          try {
            const logFile = new File(`${logsDir}/${fileName}`);
            const content = await logFile.read();

            if (content) {
              allLogs.push(...parseLogContent<AppLog>(content).logs);
            }
          } catch (error) {
            console.warn(`Failed to read log file ${fileName}:`, error);
          }
        }
      }

      const filtered = allLogs
        .filter(log => log.timestamp >= tsFrom && (!fromSource || log.source === fromSource))
        .sort((a, b) => b.timestamp - a.timestamp);
      return applyLimit(filtered);
    } catch (error) {
      console.warn('Failed to read mobile logs:', error);
      return [];
    }
  }
}

// Static method to clear all logs
export async function clearAllLogs(): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      localStorage.removeItem('zentik-logs-json');
    } catch (error) {
      console.warn('Failed to clear web logs:', error);
      throw error;
    }
  } else {
    try {
      const logsDir = await getLogsDirectory();

      const directory = new Directory(logsDir);

      if (directory.exists) {
        // Delete all log files in the directory
        const files = await directory.list();

        for (const file of files) {
          const fileName = file.name;
          if (fileName.endsWith('.json')) {
            try {
              const logFile = new File(`${logsDir}/${fileName}`);
              await logFile.delete();
            } catch (error) {
              console.warn(`Failed to delete log file ${fileName}:`, error);
            }
          }
        }
      }
    } catch (error) {
      console.warn('Failed to clear mobile logs:', error);
      throw error;
    }
  }
}

// Static method to delete a single log entry by ID
export async function deleteLogEntry(logId: string, source?: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      const stored = localStorage.getItem('zentik-logs-json');
      if (!stored) return;

      let allLogs: AppLog[] = JSON.parse(stored);
      allLogs = allLogs.filter(log => log.id !== logId);
      
      localStorage.setItem('zentik-logs-json', JSON.stringify(allLogs));
    } catch (error) {
      console.warn('Failed to delete web log entry:', error);
      throw error;
    }
  } else {
    try {
      const logsDir = await getLogsDirectory();
      const directory = new Directory(logsDir);

      if (!directory.exists) return;

      const files = await directory.list();

      for (const file of files) {
        const fileName = file.name;
        
        // Skip corrupted backup files
        if (fileName.includes('_corrupted_')) continue;
        
        // Only process .json files
        if (!fileName.endsWith('.json')) continue;

        // If source specified, only process that file
        if (source) {
          const sourceFromFile = fileName.replace('.json', '');
          if (sourceFromFile !== source) continue;
        }

        try {
          const logFile = new File(`${logsDir}/${fileName}`);
          const content = await logFile.read();

          if (content) {
            let logs: AppLog[] = parseLogContent<AppLog>(content).logs;
            const originalLength = logs.length;
            
            logs = logs.filter(log => log.id !== logId);
            
            // Only write if we actually removed something
            if (logs.length !== originalLength) {
              await logFile.write(JSON.stringify(logs, null, 2));
              return; // Log found and deleted, exit
            }
          }
        } catch (error) {
          console.warn(`Failed to process log file ${fileName}:`, error);
        }
      }
    } catch (error) {
      console.warn('Failed to delete mobile log entry:', error);
      throw error;
    }
  }
}

// Static method to delete an entire log file (iOS only)
export async function deleteLogFile(fileName: string): Promise<void> {
  if (Platform.OS === 'web') {
    throw new Error('deleteLogFile is not supported on web platform');
  }

  try {
    const logsDir = await getLogsDirectory();
    const logFile = new File(`${logsDir}/${fileName}`);

    if (logFile.exists) {
      await logFile.delete();
    }
  } catch (error) {
    console.warn(`Failed to delete log file ${fileName}:`, error);
    throw error;
  }
}

// Function to save task logs to tasks.json file (compatible with AppLog structure)
export async function saveTaskToFile(
  task: string,
  status: 'started' | 'completed' | 'failed',
  message: string,
  metadata?: any
): Promise<void> {
  try {
    const logsDir = await getLogsDirectory();
    const tasksFilePath = `${logsDir}/tasks.json`;
    
    const directory = new Directory(logsDir);
    if (!directory.exists) {
      await directory.create();
    }

    const taskFile = new File(tasksFilePath);
    
    let existingLogs: AppLog[] = [];
    if (taskFile.exists) {
      try {
        const content = await taskFile.read();
        if (content) {
          existingLogs = parseLogContent<AppLog>(content).logs;
        }
      } catch (e) {
        console.warn('[TaskLogger] Failed to parse existing tasks, starting fresh', e);
      }
    }

    const level: LogLevel = status === 'failed' ? 'error' : 'info';
    
    const newLog: AppLog = {
      id: generateUUID(),
      level,
      tag: task,
      message,
      metadata,
      timestamp: Date.now(),
      source: 'tasks',
    };

    existingLogs.push(newLog);

    const MAX_LOGS = 2000;
    if (existingLogs.length > MAX_LOGS) {
      existingLogs = existingLogs.slice(-MAX_LOGS);
    }

    await taskFile.write(JSON.stringify(existingLogs, null, 2));
  } catch (e) {
    console.warn('[TaskLogger] Failed to save task to file', e);
  }
}


