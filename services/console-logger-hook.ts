import { logger } from './logger';
import { shouldEmitToConsole } from './log-file-core';

type ConsoleMethod = (...args: any[]) => void;

let installed = false;

/**
 * Controlla se il messaggio dovrebbe essere filtrato (ignorato)
 */
const shouldFilterMessage = (msg: string): boolean => {
  // Filtra i warning di Apollo Client 4.0 deprecation
  if (msg.includes('is deprecated and will be removed in Apollo Client 4.0')) {
    return true;
  }

  // Aggiungi altri filtri qui se necessario
  return false;
};

export function installConsoleLoggerBridge(): void {
  if (installed) return;
  installed = true;

  const original = {
    log: console.log.bind(console) as ConsoleMethod,
    info: console.info ? console.info.bind(console) as ConsoleMethod : console.log.bind(console),
    warn: console.warn ? console.warn.bind(console) as ConsoleMethod : console.log.bind(console),
    error: console.error ? console.error.bind(console) as ConsoleMethod : console.log.bind(console),
    debug: console.debug ? console.debug.bind(console) as ConsoleMethod : console.log.bind(console),
  };

  const toMessage = (args: any[]): { msg: string, meta?: any, shouldFilter?: boolean } => {
    try {
      if (!args || args.length === 0) return { msg: '' };

      let msg = typeof args[0] === 'string' ? args[0] : JSON.stringify(args[0]);

      const meta: any = {};
      const additionalMessages: string[] = [];

      for (let i = 1; i < args.length; i++) {
        const arg = args[i];

        // Gestione speciale per gli errori
        if (arg instanceof Error) {
          if (arg.message) meta.message = arg.message;
          if ((arg as any).code) meta.code = (arg as any).code;
          if (arg.stack) meta.trace = arg.stack;
          // Aggiungi anche il nome dell'errore se disponibile
          if (arg.name && arg.name !== 'Error') meta.errorName = arg.name;
        } else if (arg !== null && typeof arg === 'object' && !Array.isArray(arg)) {
          Object.assign(meta, arg);
        } else {
          additionalMessages.push(typeof arg === 'string' ? arg : JSON.stringify(arg));
        }
      }

      if (additionalMessages.length > 0) {
        msg = `${msg} ${additionalMessages.join(' ')}`;
      }

      return {
        msg,
        meta: Object.keys(meta).length > 0 ? meta : undefined,
        shouldFilter: shouldFilterMessage(msg)
      };
    } catch {
      const msg = String(args?.[0] ?? '');
      return { msg, shouldFilter: shouldFilterMessage(msg) };
    }
  };

  console.log = (...args: any[]) => {
    try {
      const { msg, meta, shouldFilter } = toMessage(args);
      if (!shouldFilter) {
        logger.info(msg, meta, 'console');
        if (shouldEmitToConsole('info', __DEV__)) original.log(...args);
      }
    } catch {
      original.log(...args);
    }
  };
  console.info = (...args: any[]) => {
    try {
      const { msg, meta, shouldFilter } = toMessage(args);
      if (!shouldFilter) {
        logger.info(msg, meta, 'console');
        if (shouldEmitToConsole('info', __DEV__)) original.info(...args);
      }
    } catch {
      original.info(...args);
    }
  };
  console.warn = (...args: any[]) => {
    try {
      const { msg, meta, shouldFilter } = toMessage(args);
      if (!shouldFilter) {
        logger.warn(msg, meta, 'console');
        original.warn(...args);
      }
    } catch {
      original.warn(...args);
    }
  };
  console.error = (...args: any[]) => {
    try {
      const { msg, meta, shouldFilter } = toMessage(args);
      if (!shouldFilter) {
        logger.error(msg, meta, 'console');
        original.error(...args);
      }
    } catch {
      original.error(...args);
    }
  };
  console.debug = (...args: any[]) => {
    try {
      const { msg, meta, shouldFilter } = toMessage(args);
      if (!shouldFilter) {
        logger.debug(msg, meta, 'console');
        if (shouldEmitToConsole('debug', __DEV__)) original.debug(...args);
      }
    } catch {
      original.debug(...args);
    }
  };
}


