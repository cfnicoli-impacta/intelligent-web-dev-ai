import { rateLimit } from 'express-rate-limit';

export const perIpRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      error: 'Você atingiu o limite de pesquisas por minuto. Aguarde um instante e tente novamente.'
    });
  }
});

let dailyCount = 0;
let currentUtcDate = new Date().toISOString().slice(0, 10);

export function dailyLimit(request, response, next) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== currentUtcDate) {
    currentUtcDate = today;
    dailyCount = 0;
  }

  const limit = Number(process.env.DAILY_LIMIT ?? 100);
  if (dailyCount >= limit) {
    response.status(429).json({
      error: 'O limite diário de pesquisas foi atingido. Tente novamente amanhã.'
    });
    return;
  }

  dailyCount += 1;
  next();
}
