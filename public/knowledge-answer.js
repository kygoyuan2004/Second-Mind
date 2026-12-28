import { answerTurn, answerMarkdown } from './knowledge-review-format.js?v=2';
import { downloadMarkdown } from './knowledge-review-export.js?v=2';

const savedTurns = new WeakMap();

export function attachAnswerPreview(content, conversationId, question, text, evidence) {
  if (!content || !conversationId) return;
  const turn = answerTurn(question, text, evidence);
  if (!turn) return;
  const actions = document.createElement('div');
  actions.className = 'knowledge-answer-actions';
  const usage = content.parentElement.querySelector('.knowledge-message-usage');
  if (usage) actions.append(usage);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'answer-preview-button';
  button.textContent = '保存问答';
  button.setAttribute('aria-haspopup', 'dialog');
  savedTurns.set(button, { conversationId, turn });
  button.addEventListener('click', () => {
    const prior = [];
    for (const other of content.closest('.knowledge-transcript').querySelectorAll('.answer-preview-button')) {
      if (other === button) break;
      const previous = savedTurns.get(other);
      if (previous?.conversationId === conversationId) prior.push(previous.turn);
    }
    previewAnswer(button, turn, prior);
  });
  actions.append(button);
  content.after(actions);
}

export function previewAnswer(button, current, prior) {
  const dialog = document.createElement('dialog');
  dialog.className = 'answer-preview';
  dialog.setAttribute('aria-labelledby', 'answer-preview-title');
  dialog.innerHTML = `
    <header><h2 id="answer-preview-title">保存问答</h2>
      <button type="button" data-close aria-label="关闭预览">×</button>
    </header>
    <p>自用 Markdown 含问题、AI 回答、笔记路径和原句。分享前请检查内容。原笔记不会改动。</p>
    <label hidden><input type="checkbox"> <span></span></label>
    <textarea readonly spellcheck="false" aria-label="问答 Markdown 预览"></textarea>
    <div class="answer-save"><span role="status"></span>
      <button type="button" data-save>下载问答 .md</button>
    </div>`;
  const output = dialog.querySelector('textarea');
  const status = dialog.querySelector('[role="status"]');
  const include = dialog.querySelector('input');
  const update = () => {
    const turns = include.checked ? [...prior, current] : [current];
    output.value = answerMarkdown(turns);
    output.scrollTop = 0;
    status.textContent = turns.length + ' 轮问答 · ' + turns.reduce((n, t) => n + t.sources.length, 0) + ' 处引文';
  };
  if (prior.length) {
    dialog.querySelector('label').hidden = false;
    dialog.querySelector('label span').textContent = '同时保存本对话之前带引文的 ' + prior.length + ' 轮问答';
    include.addEventListener('change', update);
  }
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.querySelector('[data-save]').addEventListener('click', () => {
    downloadMarkdown(output.value, 'Second-Mind-QA.md');
    status.textContent = '已请求下载，请检查保存位置。';
  });
  dialog.addEventListener('close', () => { dialog.remove(); button.focus({ preventScroll: true }); }, { once: true });
  update();
  document.body.append(dialog);
  dialog.showModal();
}
