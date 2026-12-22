import { Router } from 'express';
import { dailyLimit, perIpRateLimit } from '../middleware/limits.js';
import { AIServiceError, streamCompletion } from '../services/gemini.js';

const router = Router();
const cache = new Map();
const cacheTtlMs = 10 * 60 * 1000;

function validateChat(request, response, next) {
  const { message, history, lucky } = request.body ?? {};

  if (typeof message !== 'string' || !message.trim() || message.length > 500) {
    response.status(400).json({
      error: 'Digite uma pergunta com até 500 caracteres.'
    });
    return;
  }

  if (history !== undefined && (
    !Array.isArray(history) ||
    history.some((item) =>
      !item ||
      !['user', 'assistant'].includes(item.role) ||
      typeof item.content !== 'string'
    )
  )) {
    response.status(400).json({ error: 'O histórico da conversa é inválido.' });
    return;
  }

  if (lucky !== undefined && typeof lucky !== 'boolean') {
    response.status(400).json({ error: 'O modo de resposta curta é inválido.' });
    return;
  }

  request.chatInput = {
    message: message.trim(),
    history: (history ?? []).slice(-6),
    lucky: lucky ?? false
  };
  next();
}

function getCachedAnswer(key) {
  const entry = cache.get(key);
  if (!entry) {
    return undefined;
  }
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return entry.answer;
}

router.post('/', perIpRateLimit, validateChat, dailyLimit, async (request, response) => {
  const { message, history, lucky } = request.chatInput;
  const cacheKey = `${lucky ? 'lucky:' : ''}${message.toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ')}`;

  if (history.length === 0) {
    const cachedAnswer = getCachedAnswer(cacheKey);
    if (cachedAnswer !== undefined) {
      response.status(200);
      response.set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive'
      });
      response.flushHeaders();
      response.write(`data: ${JSON.stringify({ content: cachedAnswer })}\n\n`);
      response.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      response.end();
      return;
    }
  }

  try {
    const answer = await streamCompletion({
      message,
      history,
      concise: lucky,
      response
    });

    if (history.length === 0 && answer) {
      const now = Date.now();
      for (const [key, entry] of cache) {
        if (entry.expiresAt <= now) {
          cache.delete(key);
        }
      }
      cache.set(cacheKey, { answer, expiresAt: now + cacheTtlMs });
    }
  } catch (error) {
    if (response.destroyed) {
      return;
    }
    if (response.headersSent) {
      response.write(`event: error\ndata: ${JSON.stringify({
        error: 'Não foi possível concluir a pesquisa. Tente novamente.'
      })}\n\n`);
      response.end();
      return;
    }

    const status = error instanceof AIServiceError ? error.status : 500;
    const message = error instanceof AIServiceError
      ? error.message
      : 'Ocorreu um erro interno. Tente novamente.';
    response.status(status).json({ error: message });
  }
});

export default router;
