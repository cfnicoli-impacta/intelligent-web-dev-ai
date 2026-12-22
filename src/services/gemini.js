export class AIServiceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Endpoint compatível com o formato da OpenAI oferecido pela API do Gemini (Google AI Studio).
const endpoint = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const defaultModel = 'gemini-3.5-flash-lite';
const retryDelayMs = 1000;

function messageForStatus(status, errorStatus, errorMessage = '') {
  const lowerMessage = errorMessage.toLowerCase();
  if (status === 401 || (status === 400 && lowerMessage.includes('api key'))) {
    return 'Não foi possível autenticar no Gemini. Confira se GEMINI_API_KEY está correta.';
  }
  if (status === 403) {
    return 'A chave do Gemini não tem permissão para usar este modelo ou a API não está disponível na sua região.';
  }
  if (status === 404) {
    return 'O Gemini não encontrou o modelo. Confira o valor de MODEL no arquivo .env.';
  }
  if (status === 429 || errorStatus === 'RESOURCE_EXHAUSTED') {
    return 'O limite gratuito do Gemini foi atingido. Aguarde um pouco (ou até amanhã) e tente novamente.';
  }
  if (isReasoningLevelError(status, errorMessage)) {
    return 'O modelo escolhido não aceita o nível de raciocínio configurado. Ajuste REASONING_EFFORT no arquivo .env.';
  }
  if (status === 503 || errorStatus === 'UNAVAILABLE') {
    return 'O modelo do Gemini está sobrecarregado no momento. Aguarde alguns segundos e tente novamente.';
  }
  return 'Não foi possível obter uma resposta do serviço de IA. Tente novamente.';
}

async function readUpstreamError(upstream) {
  const text = await upstream.text().catch(() => '');
  let errorStatus;
  let errorMessage;
  try {
    const parsed = JSON.parse(text);
    // O Gemini devolve o erro dentro de um array: [{ "error": { ... } }]
    const error = (Array.isArray(parsed) ? parsed[0] : parsed)?.error;
    errorStatus = error?.status ?? error?.code;
    errorMessage = error?.message;
  } catch {
    // corpo não é JSON
  }
  return { errorStatus, errorMessage, preview: text.slice(0, 300) };
}

function isReasoningLevelError(status, errorMessage = '') {
  const lowerMessage = errorMessage.toLowerCase();
  return status === 400 && (lowerMessage.includes('thinking') || lowerMessage.includes('reasoning'));
}

function buildRequestBody(messages, { includeReasoning = true } = {}) {
  const body = {
    model: process.env.MODEL?.trim() || defaultModel,
    messages,
    max_tokens: readMaxTokens(),
    stream: true
  };
  // Nos modelos Gemini 3, o "raciocínio" não pode ser desligado e consome parte do
  // limite de tokens. "minimal" reduz isso ao mínimo; deixe vazio para usar o padrão do modelo.
  const reasoningEffort = (process.env.REASONING_EFFORT ?? 'minimal').trim();
  if (includeReasoning && reasoningEffort) {
    body.reasoning_effort = reasoningEffort;
  }
  return body;
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}

// Faz a requisição e tenta de novo uma vez quando:
// - o modelo não aceita o nível de raciocínio configurado (repete sem reasoning_effort);
// - o modelo está sobrecarregado (503), após uma breve espera.
async function requestCompletion(messages, signal) {
  let includeReasoning = true;
  let retriedUnavailable = false;

  while (true) {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.GEMINI_API_KEY.trim()}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream'
      },
      body: JSON.stringify(buildRequestBody(messages, { includeReasoning })),
      signal
    });

    if (upstream.ok) {
      return { upstream };
    }

    const errorInfo = await readUpstreamError(upstream);
    if (includeReasoning && isReasoningLevelError(upstream.status, errorInfo.errorMessage)) {
      console.warn('[Gemini] O modelo não aceita o REASONING_EFFORT configurado; repetindo sem ele.');
      includeReasoning = false;
      continue;
    }
    if (upstream.status === 503 && !retriedUnavailable) {
      console.warn('[Gemini] Modelo sobrecarregado (503); tentando novamente.');
      retriedUnavailable = true;
      await wait(retryDelayMs, signal);
      continue;
    }
    return { upstream, errorInfo };
  }
}

function readMaxTokens() {
  return Number(process.env.MAX_TOKENS ?? 1024);
}

function writeData(response, data) {
  response.write(`data: ${JSON.stringify(data)}\n\n`);
}

function sendUpstreamError(response) {
  response.write(`event: error\ndata: ${JSON.stringify({
    error: 'O serviço de IA interrompeu a resposta. Tente novamente.'
  })}\n\n`);
}

export async function streamCompletion({ message, history, concise, response }) {
  const messages = [
    {
      role: 'system',
      content:
        'Você é um assistente de busca. Responda em português, de forma objetiva. ' +
        'Use no máximo cerca de 350 palavras. Se o tema for amplo, priorize os pontos mais importantes ' +
        'e conclua a resposta dentro desse tamanho, sem repetir as informações em um resumo final. ' +
        'Formate com Markdown simples e nunca use LaTeX: escreva fórmulas em texto, com caracteres Unicode ' +
        '(por exemplo: 6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂).'
    },
    ...history.slice(-6),
    {
      role: 'user',
      content: concise ? `${message}\n\nResponda de forma curta e direta.` : message
    }
  ];

  const abortController = new AbortController();
  const abortWhenDisconnected = () => {
    if (!response.writableEnded) {
      abortController.abort();
    }
  };
  response.on('close', abortWhenDisconnected);

  let upstream;
  let errorInfo;
  try {
    ({ upstream, errorInfo } = await requestCompletion(messages, abortController.signal));
  } catch (error) {
    response.off('close', abortWhenDisconnected);
    console.error('[Gemini] Falha de conexão:', error?.cause?.code ?? error?.message ?? error);
    throw new AIServiceError(502, 'Não foi possível conectar ao serviço de IA. Verifique sua conexão e tente novamente.');
  }

  if (!upstream.ok) {
    response.off('close', abortWhenDisconnected);
    const { errorStatus, errorMessage, preview } = errorInfo;
    console.error(`[Gemini] Erro ${upstream.status}${errorStatus ? ` (${errorStatus})` : ''}: ${preview}`);
    const userMessage = messageForStatus(upstream.status, errorStatus, errorMessage);
    const isAuthError = upstream.status === 400 && (errorMessage ?? '').toLowerCase().includes('api key');
    const status = isAuthError ? 401 : [401, 403, 429, 503].includes(upstream.status) ? upstream.status : 502;
    throw new AIServiceError(status, userMessage);
  }

  const contentType = upstream.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('text/event-stream')) {
    response.off('close', abortWhenDisconnected);
    const preview = (await upstream.text().catch(() => '')).slice(0, 200);
    console.error(
      `[Gemini] Resposta inesperada: status ${upstream.status}, content-type "${contentType}", corpo: ${JSON.stringify(preview)}`
    );
    throw new AIServiceError(
      502,
      'O serviço de IA retornou uma resposta em formato inesperado. Tente novamente.'
    );
  }

  if (!upstream.body) {
    response.off('close', abortWhenDisconnected);
    throw new AIServiceError(502, 'O serviço de IA retornou uma resposta vazia. Tente novamente.');
  }

  response.status(200);
  response.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  response.flushHeaders();

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let answer = '';
  let upstreamFailed = false;
  let completedSuccessfully = false;
  let truncated = false;

  const processBlock = (block) => {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');

    if (!data || data === '[DONE]') {
      return;
    }

    try {
      const payload = JSON.parse(data);
      if (payload.error) {
        upstreamFailed = true;
        return;
      }

      const choice = payload.choices?.[0];
      const content = choice?.delta?.content;
      if (typeof content === 'string' && content.length > 0) {
        answer += content;
        writeData(response, { content });
      }
      if (['length', 'max_tokens'].includes(String(choice?.finish_reason).toLowerCase())) {
        truncated = true;
      }
    } catch {
      upstreamFailed = true;
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      pending += decoder.decode(value, { stream: true });
      const blocks = pending.split(/\r?\n\r?\n/);
      pending = blocks.pop() ?? '';
      for (const block of blocks) {
        processBlock(block);
      }

      if (upstreamFailed) {
        break;
      }
    }

    pending += decoder.decode();
    if (pending.trim()) {
      processBlock(pending);
    }

    if (upstreamFailed) {
      sendUpstreamError(response);
    } else if (!answer) {
      upstreamFailed = true;
      response.write(`event: error\ndata: ${JSON.stringify({
        error: 'O serviço de IA não retornou uma resposta. Reformule a pergunta e tente novamente.'
      })}\n\n`);
    } else {
      if (truncated) {
        // Avisa o leitor quando a resposta atingiu o limite de MAX_TOKENS.
        const notice = '…\n\n*Resposta interrompida por atingir o limite de tamanho. Faça uma pergunta mais específica para ver o restante.*';
        answer += notice;
        writeData(response, { content: notice });
        console.warn('[Gemini] Resposta cortada pelo limite de MAX_TOKENS.');
      }
      writeData(response, { done: true });
      completedSuccessfully = true;
    }
  } catch {
    upstreamFailed = true;
    if (!response.destroyed && !response.writableEnded) {
      sendUpstreamError(response);
    }
  } finally {
    response.off('close', abortWhenDisconnected);
    if (upstreamFailed) {
      await reader.cancel().catch(() => {});
    }
    if (!response.writableEnded) {
      response.end();
    }
  }

  return completedSuccessfully ? answer : '';
}
