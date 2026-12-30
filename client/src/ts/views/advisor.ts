import { api } from '../api.js';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { icon } from '../icons.js';
import { isDemoMode } from '../demo/demo-state.js';

export const renderAdvisor = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;

  // The server decides who may ask; if it cannot say, it still refuses the question.
  const { enabled } = await api.getAdvisorStatus().catch(() => ({ enabled: true }));
  if (!enabled) {
    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-title">Advisor</h2>
        </div>
      </div>
      <section class="card">
        <p class="muted">The Advisor is turned off for this account. Nothing you enter is sent to Google. <a href="/privacy.html">Privacy</a></p>
      </section>
    `;
    return;
  }

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h2 class="page-title">Advisor</h2>
        <p class="page-subtitle">Ask about budgets, debt, savings or anything money.</p>
      </div>
      <button type="button" class="btn btn-secondary" id="btn-clear-chat">Clear history</button>
    </div>

    <div class="card chat">
      <div id="chat-history" class="chat-history">
        <div class="empty-state">Loading chat history…</div>
      </div>
      <div class="composer">
        <form id="chat-form">
          <input type="text" id="chat-input" class="form-input" placeholder="Ask a question" aria-label="Your question" required autocomplete="off" maxlength="4000">
          <button type="submit" class="btn btn-primary" id="btn-send-chat" aria-label="Send">${icon('send')}</button>
        </form>
        <p class="form-hint">${isDemoMode()
          ? 'Demo answers are built in and stay on this device.'
          : 'To answer, your question and a summary of your finances are sent to Google Gemini. <a href="/privacy.html">Privacy</a>'}</p>
      </div>
    </div>
  `;

  const chatHistoryEl = document.getElementById('chat-history');

  const appendMessage = async (role: string, content: string) => {
    if (!chatHistoryEl) return;
    
    // Remove empty state if present
    const emptyState = chatHistoryEl.querySelector('.empty-state');
    if (emptyState) emptyState.remove();

    const isUser = role === 'user';
    const msgEl = document.createElement('div');
    msgEl.className = isUser ? 'message user' : 'message';

    const bubble = document.createElement('div');
    bubble.className = 'bubble';

    // Parse Markdown, then sanitize before inserting — content may originate
    // from user input or from the AI model, neither of which is trusted HTML.
    try {
      const parsed = await marked.parse(content, { breaks: true });
      bubble.innerHTML = DOMPurify.sanitize(parsed);
    } catch {
      bubble.textContent = content;
    }
    
    const author = document.createElement('div');
    author.className = 'message-author';
    author.textContent = isUser ? 'You' : 'Advisor';

    msgEl.appendChild(bubble);
    msgEl.appendChild(author);
    chatHistoryEl.appendChild(msgEl);
    
    // Scroll to bottom
    chatHistoryEl.scrollTop = chatHistoryEl.scrollHeight;
  };

  const showTypingIndicator = () => {
    if (!chatHistoryEl) return null;
    const emptyState = chatHistoryEl.querySelector('.empty-state');
    if (emptyState) emptyState.remove();

    const indicator = document.createElement('div');
    indicator.id = 'typing-indicator';
    indicator.className = 'bubble typing';
    indicator.setAttribute('aria-label', 'Advisor is typing');
    indicator.innerHTML = '<span></span><span></span><span></span>';
    chatHistoryEl.appendChild(indicator);
    chatHistoryEl.scrollTop = chatHistoryEl.scrollHeight;
    return indicator;
  };

  const loadChatHistory = async () => {
    try {
      const history = await api.getChatHistory();
      if (chatHistoryEl) chatHistoryEl.innerHTML = '';
      
      if (history.length === 0) {
        if (chatHistoryEl) {
          chatHistoryEl.innerHTML = `
            <div class="empty-state">
              <h3>What would you like to know?</h3>
              <div class="chips" style="justify-content: center;">
                ${['How should I budget my salary?', 'Which debt do I pay first?', 'How big should my emergency fund be?']
                  .map(q => `<button type="button" class="chip suggestion">${q}</button>`).join('')}
              </div>
            </div>
          `;
          chatHistoryEl.querySelectorAll<HTMLButtonElement>('.suggestion').forEach(chip => {
            chip.addEventListener('click', () => {
              const input = document.getElementById('chat-input') as HTMLInputElement;
              input.value = chip.textContent ?? '';
              (document.getElementById('chat-form') as HTMLFormElement).requestSubmit();
            });
          });
        }
        return;
      }

      for (const msg of history) {
        await appendMessage(msg.role, msg.content);
      }
    } catch (err) {
      console.error(err);
      if (chatHistoryEl) chatHistoryEl.innerHTML = '<div class="empty-state negative">Failed to load chat history. Please refresh the page.</div>';
    }
  };

  document.getElementById('chat-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('chat-input') as HTMLInputElement;
    const btn = document.getElementById('btn-send-chat') as HTMLButtonElement;
    const message = input.value.trim();
    if (!message) return;

    input.value = '';
    btn.disabled = true;
    await appendMessage('user', message);

    const typingIndicator = showTypingIndicator();

    try {
      const response = await api.sendMessage(message);
      typingIndicator?.remove();
      // Server returns { role: 'advisor', content: '...' }
      appendMessage('advisor', response.content);
    } catch (err) {
      typingIndicator?.remove();
      console.error(err);
      appendMessage('advisor', 'Sorry, I encountered an error while processing your request. Please try again.');
    } finally {
      btn.disabled = false;
      input.focus();
    }
  });

  document.getElementById('btn-clear-chat')?.addEventListener('click', async () => {
    if (confirm('Are you sure you want to clear your chat history?')) {
      try {
        await api.clearChatHistory();
        loadChatHistory();
      } catch (err) {
        console.error(err);
      }
    }
  });

  loadChatHistory();
};
