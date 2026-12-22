import dotenv from 'dotenv';
import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import chatRouter from './src/routes/chat.js';

dotenv.config();

if (!process.env.GEMINI_API_KEY?.trim()) {
  console.error('Erro: defina GEMINI_API_KEY no arquivo .env antes de iniciar o servidor.');
  process.exit(1);
}

function readPositiveInteger(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value <= 0) {
    console.error(`Erro: ${name} deve ser um número inteiro positivo.`);
    process.exit(1);
  }
  return value;
}

readPositiveInteger('MAX_TOKENS', 1024);
readPositiveInteger('DAILY_LIMIT', 100);

const app = express();
const port = readPositiveInteger('PORT', 3000);
const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://cdn.jsdelivr.net'],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: []
      }
    }
  })
);
app.use(express.json({ limit: '16kb' }));
app.use('/api/chat', chatRouter);
app.use(express.static(path.join(currentDirectory, 'public')));

app.use((error, _request, response, _next) => {
  if (response.headersSent) {
    response.end();
    return;
  }

  if (error.type === 'entity.parse.failed') {
    response.status(400).json({ error: 'A solicitação enviada não é um JSON válido.' });
    return;
  }

  response.status(500).json({ error: 'Ocorreu um erro interno. Tente novamente.' });
});

app.listen(port, () => {
  console.log(`Intelli Search disponível em http://localhost:${port}`);
});
