const app = document.querySelector('#app');
const form = document.querySelector('#search-form');
const input = document.querySelector('#search-input');
const results = document.querySelector('#results');
const newSearchButton = document.querySelector('#new-search');
const submitButtons = [...form.querySelectorAll('button[type="submit"]')];

let history = [];
let activeController = null;

function setBusy(isBusy) {
  input.disabled = isBusy;
  submitButtons.forEach((button) => {
    button.disabled = isBusy;
  });
}

function renderMarkdown(container, markdown) {
  if (!window.marked || !window.DOMPurify) {
    container.textContent = 'Não foi possível carregar o formatador da resposta. Atualize a página e tente novamente.';
    return;
  }

  container.innerHTML = window.DOMPurify.sanitize(window.marked.parse(markdown));
}

function createTurn(question) {
  const turn = document.createElement('article');
  turn.className = 'conversation-turn';

  const questionElement = document.createElement('h2');
  questionElement.className = 'question';
  questionElement.textContent = question;

  const answerElement = document.createElement('div');
  answerElement.className = 'answer';
  answerElement.textContent = 'Pensando...';
  answerElement.setAttribute('aria-live', 'polite');

  turn.append(questionElement, answerElement);
  results.append(turn);
  return answerElement;
}

function showError(answerElement, message) {
  answerElement.replaceChildren();
  const errorElement = document.createElement('p');
  errorElement.className = 'answer-error';
  errorElement.textContent = message;
  answerElement.append(errorElement);
}

function readEvent(block, onContent) {
  const lines = block.split(/\r?\n/);
  const eventName = lines.find((line) => line.startsWith('event:'))?.slice(6).trim();
  const data = lines
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n');

  if (!data) {
    return;
  }

  let payload;
  try {
    payload = JSON.parse(data);
  } catch {
    throw new Error('A resposta do servidor veio em um formato inválido. Tente novamente.');
  }
  if (eventName === 'error') {
    throw new Error(payload.error || 'Não foi possível concluir a pesquisa. Tente novamente.');
  }
  if (typeof payload.content === 'string') {
    onContent(payload.content);
  }
}

async function submitQuestion(question, concise) {
  const answerElement = createTurn(question);
  const controller = new AbortController();
  activeController = controller;
  setBusy(true);

  let answer = '';
  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: question, history, lucky: concise }),
      signal: controller.signal
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || `Não foi possível pesquisar (erro ${response.status}). Tente novamente.`);
    }

    if (!response.body) {
      throw new Error('O navegador não conseguiu iniciar a resposta. Tente novamente.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      pending += decoder.decode(value, { stream: true });
      const blocks = pending.split(/\r?\n\r?\n/);
      pending = blocks.pop() || '';
      for (const block of blocks) {
        readEvent(block, (content) => {
          answer += content;
          renderMarkdown(answerElement, answer);
        });
      }
    }

    pending += decoder.decode();
    if (pending.trim()) {
      readEvent(pending, (content) => {
        answer += content;
        renderMarkdown(answerElement, answer);
      });
    }

    if (!answer) {
      throw new Error('A pesquisa não retornou uma resposta. Tente novamente.');
    }

    history.push({ role: 'user', content: question });
    history.push({ role: 'assistant', content: answer });
    history = history.slice(-6);
  } catch (error) {
    if (error.name !== 'AbortError') {
      const isNetworkError = error instanceof TypeError;
      showError(
        answerElement,
        isNetworkError || !error.message
          ? 'Não foi possível pesquisar. Verifique sua conexão e tente novamente.'
          : error.message
      );
    }
  } finally {
    if (activeController === controller) {
      activeController = null;
      setBusy(false);
      input.focus();
    }
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const question = input.value.trim();
  if (!question || activeController) {
    return;
  }

  const concise = event.submitter?.value === 'lucky';
  app.classList.add('app--results');
  void submitQuestion(question, concise);
});

newSearchButton.addEventListener('click', () => {
  activeController?.abort();
  activeController = null;
  setBusy(false);
  history = [];
  results.replaceChildren();
  input.value = '';
  app.classList.remove('app--results');
  input.focus();
});

document.querySelector('.brand').addEventListener('click', (event) => {
  event.preventDefault();
  newSearchButton.click();
});
