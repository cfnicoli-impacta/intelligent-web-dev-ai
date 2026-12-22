# Intelli Search

Intelli Search é uma interface minimalista de busca que conversa com a API do Google Gemini (pelo endpoint compatível com o formato da OpenAI) e exibe as respostas da IA em streaming. O backend é feito com Node.js e Express; a interface usa HTML, CSS e JavaScript puro.

> A versão anterior usava a GitHub Models API, que a GitHub descontinuou em julho de 2026.

## Requisitos

- Node.js 20 ou superior
- Uma chave gratuita da API do Gemini, gerada no Google AI Studio

## Configuração da chave do Gemini

1. Acesse [aistudio.google.com](https://aistudio.google.com) e entre com uma conta Google.
2. Clique em **Get API key** → **Create API key** e copie a chave.
3. Crie seu arquivo `.env` copiando `.env.example`:

   ```sh
   cp .env.example .env
   ```

4. Preencha `GEMINI_API_KEY` no `.env`. Você também pode ajustar:
   - `MODEL`: o modelo do Gemini (padrão `gemini-3.5-flash-lite`).
   - `REASONING_EFFORT`: quanto o modelo "pensa" antes de responder (padrão `minimal`). Nos modelos Gemini 3 esse raciocínio não pode ser desligado e consome parte do limite de tokens; deixe vazio para usar o padrão do modelo.
   - `MAX_TOKENS`, `DAILY_LIMIT` e `PORT`.

> **Plano gratuito:** o uso é grátis, sem cartão de crédito, mas há limites de requisições por minuto e por dia, e o Google pode usar o conteúdo das perguntas e respostas para melhorar os produtos dele. Não envie dados pessoais ou sensíveis.

> **Nunca faça commit do arquivo `.env`.** Ele contém credenciais e já está incluído no `.gitignore`.

## Executar

Instale as dependências e inicie o servidor em modo de desenvolvimento:

```sh
npm install
npm run dev
```

Abra `http://localhost:3000`. Para iniciar sem o modo watch, use `npm start`.

## Proteções de consumo

- O modelo padrão é `gemini-3.5-flash-lite`; `MODEL` permite configurá-lo.
- Cada resposta tem até 1024 tokens (cerca de 700 palavras) por padrão; ajuste com `MAX_TOKENS`. O modelo é orientado a responder em até ~350 palavras, e, se ainda assim a resposta atingir o limite, um aviso é exibido no fim dela.
- O modelo recebe apenas as seis mensagens mais recentes do histórico, além do prompt de sistema curto.
- Cada IP pode fazer até 10 pesquisas por minuto.
- O servidor aceita até 100 pesquisas por dia, por padrão. O contador é mantido em memória e reinicia com o servidor ou na virada do dia UTC.
- Perguntas sem histórico são armazenadas em cache em memória por 10 minutos.
- A interface bloqueia novos envios enquanto uma resposta está em andamento.

As respostas são transmitidas com SSE. O navegador chama somente `/api/chat`; a chave da API é lida pelo backend e nunca é enviada à interface.
