import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface TokenCacheEntry {
  valid: boolean;
  expiresAt: number;
}

const tokenCache = new Map<string, TokenCacheEntry>();
const TOKEN_CACHE_TTL_MS = 120_000;
const MAX_CACHE_ENTRIES = 200;

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  if (token.length < 20 || token.length > 4096) return null;
  return token;
}

async function verifyGoogleAccessToken(token: string): Promise<boolean> {
  const now = Date.now();
  const cached = tokenCache.get(token);
  if (cached && cached.expiresAt > now) {
    return cached.valid;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);

    if (!resp.ok) {
      if (tokenCache.size >= MAX_CACHE_ENTRIES) tokenCache.clear();
      tokenCache.set(token, { valid: false, expiresAt: now + 15_000 });
      return false;
    }

    const data = (await resp.json()) as {
      expires_in?: string | number;
      scope?: string;
    };
    const expiresIn = Number(data.expires_in ?? 0);
    const hasScope =
      typeof data.scope === 'string' &&
      (data.scope.includes('drive.readonly') || data.scope.includes('drive.file'));
    const valid = expiresIn > 0 && hasScope;

    if (tokenCache.size >= MAX_CACHE_ENTRIES) tokenCache.clear();
    tokenCache.set(token, {
      valid,
      expiresAt: now + Math.min(TOKEN_CACHE_TTL_MS, Math.max(expiresIn * 1000, 10_000)),
    });
    return valid;
  } catch {
    return false;
  }
}

async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Требуется вход через Google для выполнения анализа.' });
    return;
  }
  const ok = await verifyGoogleAccessToken(token);
  if (!ok) {
    res.status(401).json({ error: 'Сессия Google истекла. Войдите снова.' });
    return;
  }
  next();
}

function clampString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.slice(0, maxLen).trim();
}

function clampStringArray(value: unknown, maxItems: number, maxItemLen: number): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (result.length >= maxItems) break;
    if (typeof item === 'string') {
      const cleaned = item.slice(0, maxItemLen).trim();
      if (cleaned) result.push(cleaned);
    }
  }
  return result;
}

const app = express();
app.use(express.json({ limit: '1mb' }));

// Security headers suitable for AI Studio iframe preview
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/reconstruct', requireAuth, async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'Серверная конфигурация AI-ключа не настроена.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const fileName = clampString(body.fileName, 200) || 'library.so';
    const architecture = clampString(body.architecture, 80);
    const elfClass = clampString(body.elfClass, 20);
    const endianness = clampString(body.endianness, 40);
    const soname = clampString(body.soname, 200);
    const neededLibs = clampStringArray(body.neededLibs, 60, 120);
    const exportedSymbols = clampStringArray(body.exportedSymbols, 180, 260);
    const importedSymbols = clampStringArray(body.importedSymbols, 80, 200);
    const notableStrings = clampStringArray(body.notableStrings, 100, 180);
    const sections = clampStringArray(body.sections, 40, 120);
    const mode = body.mode === 'header' ? 'header' : body.mode === 'pseudocode' ? 'pseudocode' : 'overview';

    if (exportedSymbols.length === 0 && importedSymbols.length === 0 && notableStrings.length === 0) {
      res.status(400).json({ error: 'Недостаточно данных о символах или строках для реконструкции.' });
      return;
    }

    const modeInstructions =
      mode === 'header'
        ? 'Сформируй чистый, готовый к чтению заголовочный файл C/C++ (.h) с #pragma once, аккуратно сгруппированными namespace/class/struct, точными прототипами экспортированных функций (на основе деманглированных имён) и краткими русскими Doxygen-комментариями. Выведи только код без лишней markdown-обёртки вначале или в конце, либо аккуратный код с поясняющими комментариями внутри.'
        : mode === 'pseudocode'
          ? 'Сформируй читаемый псевдокод модуля (.cpp) на русском и C++: восстанови логичную структуру классов, пространств имён, JNI-обёрток (если есть), ключевые зависимости и осмысленные заготовки тел функций на основе их сигнатур, импортируемых API и строковых констант. Честно помечай комментарием // Реконструкция по таблице символов там, где точная реализация внутри бинарника недоступна из метаданных.'
          : 'Составь структурированный технический обзор библиотеки на русском языке: назначение модуля, основные подсистемы (классы/пространства имён), зависимости (DT_NEEDED), наличие JNI-интерфейса, ключевые экспортируемые точки входа и рекомендации по дальнейшему чтению кода.';

    const promptPayload = [
      `Файл: ${fileName}`,
      `Формат: ${elfClass} · ${architecture} · ${endianness}`,
      soname ? `SONAME: ${soname}` : '',
      neededLibs.length ? `Зависимости (DT_NEEDED): ${neededLibs.join(', ')}` : '',
      sections.length ? `Секции: ${sections.join(', ')}` : '',
      '',
      `Экспортируемые символы (${exportedSymbols.length}):`,
      ...exportedSymbols.map((s) => `- ${s}`),
      '',
      importedSymbols.length ? `Импортируемые символы (${importedSymbols.length}):` : '',
      ...importedSymbols.map((s) => `- ${s}`),
      '',
      notableStrings.length ? `Характерные строки (${notableStrings.length}):` : '',
      ...notableStrings.map((s) => `- ${s}`),
      '',
      `Задача: ${modeInstructions}`,
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'Ты — опытный системный инженер по C/C++, Android NDK и формату ELF. Твоя задача — помогать разработчику читать и документировать структуру нативной библиотеки (.so) на основе её символов, секций, зависимостей и строк. Фокусируйся только на читаемой архитектуре, чистых C/C++ заголовках, псевдокоде API и документации на русском языке. Не выдумывай несуществующие адреса и не добавляй инструкции по взлому, обходу защиты или эксплуатации уязвимостей.',
      input: promptPayload,
      store: false,
    });

    const text = interaction.output_text ?? '';
    if (!text) {
      res.status(502).json({ error: 'Модель вернула пустой ответ. Попробуйте ещё раз.' });
      return;
    }

    res.json({ result: text, mode });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Неизвестная ошибка сервера';
    if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED')) {
      res.status(429).json({
        error: 'Превышен лимит запросов к Gemini API. Подождите немного или проверьте тариф в Settings > Secrets.',
      });
      return;
    }
    if (message.includes('403') || message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID')) {
      res.status(502).json({
        error: 'Проверьте API-ключ Gemini в панели Settings > Secrets.',
      });
      return;
    }
    console.error('Reconstruct error:', message);
    res.status(500).json({ error: 'Не удалось выполнить AI-реконструкцию кода.' });
  }
});

app.post('/api/explain-symbol', requireAuth, async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'Серверная конфигурация AI-ключа не настроена.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawName = clampString(body.rawName, 400);
    const demangledName = clampString(body.demangledName, 500);
    const binding = clampString(body.binding, 40);
    const type = clampString(body.type, 40);
    const section = clampString(body.section, 80);
    const size = Number(body.size) || 0;
    const libraryName = clampString(body.libraryName, 200);
    const relatedSymbols = clampStringArray(body.relatedSymbols, 15, 220);

    if (!rawName && !demangledName) {
      res.status(400).json({ error: 'Не передано имя символа для разбора.' });
      return;
    }

    const input = [
      libraryName ? `Библиотека: ${libraryName}` : '',
      `Символ (raw): ${rawName}`,
      demangledName ? `Деманглированное имя: ${demangledName}` : '',
      `Тип: ${type} | Связывание: ${binding} | Секция: ${section} | Размер: ${size} байт`,
      relatedSymbols.length ? `Связанные символы в той же библиотеке:\n${relatedSymbols.map((s) => `- ${s}`).join('\n')}` : '',
      '',
      'Дай лаконичное и точное объяснение на русском языке:',
      '1. Читаемый C/C++ прототип (или объявление объекта) в виде блока кода.',
      '2. Вероятное назначение и роль в библиотеке (1–3 предложения).',
      '3. Что означают аргументы/возвращаемое значение (если определимо из сигнатуры).',
    ]
      .filter(Boolean)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'Ты — системный инженер по C/C++ и ELF. Объясняй сигнатуры функций и символов нативных библиотек кратко, понятно и на русском языке. Фокусируйся исключительно на чтении кода и документации API.',
      input,
      store: false,
    });

    const text = interaction.output_text ?? '';
    if (!text) {
      res.status(502).json({ error: 'Модель вернула пустой ответ.' });
      return;
    }

    res.json({ explanation: text });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Неизвестная ошибка сервера';
    if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED')) {
      res.status(429).json({
        error: 'Превышен лимит запросов к Gemini API. Попробуйте позже.',
      });
      return;
    }
    console.error('Explain symbol error:', message);
    res.status(500).json({ error: 'Не удалось разобрать символ.' });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SO Dumper Studio server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
