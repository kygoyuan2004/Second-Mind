const panel = `
  <header>
    <div><span class="pd-kicker">Second Mind</span><h2 id="pd-title">连接设备</h2></div>
    <button id="pd-close" type="button" aria-label="收起面板" title="收起面板">
      <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.7" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
    </button>
  </header>
  <p id="pd-scope"></p>
  <section id="pd-off" hidden>
    <div class="pd-intro">
      <svg viewBox="0 0 142 68" width="142" height="68" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true">
        <g stroke-width="2"><rect x="5" y="8" width="76" height="46" rx="5"/><path d="M43 54v6M29 61h28"/>
        <rect x="107" y="14" width="29" height="48" rx="5"/><path d="M119 56h5"/></g>
        <path d="M81 35h26" stroke-width="2.5" stroke-dasharray="1 5"/>
        <circle cx="122" cy="36" r="7" fill="currentColor" stroke="none"/><path d="m119 36 2 2 4-4" stroke="white" stroke-width="1.7"/>
        <image href="/workspace-mark.svg" x="30" y="18" width="26" height="26"/>
      </svg>
      <strong>在手机或另一台电脑上打开</strong>
      <p>对方扫码或在浏览器中输入地址和配对码。<br>默认只能搜索。自己的设备还可开启写作、口述和视频整理。</p>
    </div>
    <label for="pd-address">连接方式</label>
    <select id="pd-address"></select>
    <p id="pd-note" class="pd-note"></p>
    <button type="button" id="pd-start" class="pd-fill">生成配对码</button>
  </section>
  <section id="pd-invite" hidden>
    <div class="pd-qr">
      <img alt="用手机相机扫描此邀请二维码" width="176" height="176" id="pd-image">
      <div><strong id="pd-scan">用手机相机扫码</strong><p id="pd-network"></p></div>
    </div>
    <div class="pd-divider"><span id="pd-manual-title">或在另一台电脑的浏览器输入</span></div>
    <div class="pd-manual">
      <div><span>地址</span><code id="pd-url"></code><button type="button" id="pd-copy">复制</button></div>
      <div><span>配对码</span><b id="pd-code"></b></div>
    </div>
  </section>
  <section id="pd-pending" hidden>
    <div class="pd-check">
      <strong id="pd-who"></strong>
      <p>核对另一台设备上的数字，一致后再允许。</p>
      <b id="pd-compare"></b>
    </div>
    <p class="pd-note">默认仅能搜索当前知识库。请按需授权，设备不能管理设置。</p>
    <label class="pd-ai"><input id="pd-workspace" type="checkbox">
      <span>我的设备 · 写作与媒体<small>可查看和写入日记、计划、随心记，上传录音转写。由这台设备预览并确认保存。整理视频还需开启 AI。</small></span>
    </label>
    <label class="pd-ai"><input id="pd-ai" type="checkbox">
      <span>允许使用 AI<small id="pd-model"></small></span>
    </label>
    <label class="pd-ai" id="pd-restrict" hidden><input id="pd-only" type="checkbox">
      <span>仅开放当前选中的模型</span>
    </label>
    <div class="pd-row">
      <button type="button" id="pd-deny">拒绝</button>
      <button type="button" id="pd-approve" class="pd-fill">数字一致，允许连接</button>
    </div>
  </section>
  <section id="pd-active" hidden>
    <div class="pd-check">
      <strong id="pd-online"></strong>
      <p id="pd-rights"></p>
    </div>
    <label class="pd-ai"><input id="pd-edit" type="checkbox">
      <span>我的设备 · 写作与媒体<small>在配对设备上确认保存，可上传录音。启用 AI 后可整理视频。</small></span>
    </label>
    <label class="pd-ai" id="pd-active-scope" hidden><input id="pd-active-only" type="checkbox">
      <span>仅开放当前选中的模型</span>
    </label>
    <label class="pd-ai"><input id="pd-access" type="checkbox">
      <span>允许使用 AI<small id="pd-cost"></small></span>
    </label>
    <p class="pd-note">更改授权将结束当前任务并清除未保存的预览。连接不设时限，用完后可在任一端断开。</p>
  </section>
  <footer id="pd-controls" hidden>
    <span id="pd-time"></span><button type="button" id="pd-stop">结束共享</button>
  </footer>
  <p role="status" id="pd-error" hidden></p>`;

const titles = {
  off: '连接设备', invite: '等待另一台设备', pending: '确认是你的设备', active: '设备已连接',
};
const digits = value => value.slice(0, 3) + ' ' + value.slice(3);

export function mountDevicePanel({ api, selection }) {
  const open = document.querySelector('#pair-open');
  if (!open || open.dataset.ready) return;
  open.hidden = false;
  open.dataset.ready = 'true';
  const dialog = document.createElement('dialog');
  dialog.id = 'pair-dialog';
  dialog.setAttribute('aria-labelledby', 'pd-title');
  dialog.innerHTML = panel; // Static markup. Data from the server is set only via textContent.
  document.body.append(dialog);
  const ui = id => dialog.querySelector('#pd-' + id);
  let data = { phase: 'off' };
  let timer, copied;
  let current = 0;
  let sending = false;
  const note = text => {
    ui('error').textContent = text;
    ui('error').hidden = !text;
  };
  const onChoice = () => {
    const choice = data.choices?.find(item => item.id === ui('address').value);
    ui('start').disabled = !choice;
    ui('address').hidden = !choice;
    dialog.querySelector('label[for="pd-address"]').hidden = !choice;
    ui('address').disabled = !choice;
    ui('note').textContent = !choice
      ? '请用局域网 IP、Tailscale 地址或 HTTPS 地址打开此服务，再生成配对码。'
      : choice.network === 'local' ? '仅供本机浏览器体验，其他设备无法连接。'
      : choice.secure ? '使用当前 HTTPS 地址。每次只允许一台设备。'
      : choice.network === 'private' ? '请让另一台设备也接入同一个专用网络。'
      : '请连接同一个可信 Wi-Fi 或有线局域网。页面通过 HTTP 打开，请勿在公共网络使用。';
  };
  function render(next) {
    const previous = data;
    data = next;
    const { phase, id, seconds } = data;
    const changed = phase !== previous.phase || id !== previous.id;
    const selected = selection();
    open.dataset.phase = phase;
    const label = ({ off: '连接设备', pending: '待确认', invite: '等待连接', active: '已连接' })[phase] || '连接设备';
    open.querySelector('span').textContent = label;
    open.setAttribute('aria-label', label);
    open.title = label;
    ui('title').textContent = titles[phase] || '正在连接';
    ui('scope').textContent = '共享范围 · ' + (data.name || selected.name || '当前知识库');
    for (const key of Object.keys(titles)) ui(key).hidden = key !== phase;
    ui('controls').hidden = phase === 'off' || phase === 'starting';
    ui('stop').hidden = phase === 'pending';
    const waiting = (phase === 'invite' || phase === 'pending') && Number.isFinite(seconds);
    ui('time').hidden = !waiting;
    ui('time').textContent = '';
    if (waiting) {
      const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      ui('time').textContent = phase === 'invite' ? '请在 ' + time + ' 内配对' : '请在 ' + time + ' 内确认';
    }
    if (phase !== 'invite') {
      ui('image').removeAttribute('src');
      ui('code').textContent = ui('url').textContent = '';
    }
    if (phase !== 'pending') ui('compare').textContent = '';
    if (phase === 'off') {
      const previousChoice = ui('address').value;
      ui('address').replaceChildren(...data.choices.map(item => new Option(item.name + '  ·  ' + item.address, item.id)));
      if (data.choices.some(item => item.id === previousChoice)) ui('address').value = previousChoice;
      onChoice();
      if (changed) note('共享已结束。需要时可重新生成配对码。');
    } else if (phase === 'invite' && changed) {
      const local = data.choice.network === 'local';
      ui('scan').textContent = local ? '仅限这台电脑' : '用手机相机扫码';
      ui('manual-title').textContent = local ? '在本机浏览器输入' : '或在另一台电脑的浏览器输入';
      ui('image').src = data.qr;
      ui('url').textContent = data.url;
      ui('code').textContent = digits(data.code);
      ui('network').textContent = data.choice.network === 'local' ? '本机体验模式，请在本机浏览器中打开下方地址。'
        : data.choice.id === 'same' ? '确保另一台设备也能访问此服务。扫码后无需输入配对码。'
        : data.choice.network === 'private' ? '两台设备接入同一专用网络。扫码后在这里确认。'
        : '两台设备连接同一个局域网。扫码后在这里确认。';
    } else if (phase === 'pending' && changed) {
      ui('who').textContent = '一台' + data.device + '申请连接';
      ui('compare').textContent = digits(data.check);
      ui('ai').checked = ui('workspace').checked = false;
      ui('workspace').disabled = selected.id !== data.knowledgeBaseId;
      ui('only').checked = ui('active-only').checked = false;
      ui('restrict').hidden = true;
      ui('ai').disabled = !selected.model || selected.id !== data.knowledgeBaseId;
      ui('model').textContent = ui('ai').disabled ? '请先在共享的知识库中选择可用模型。'
        : selected.allowedModels > 1 ? '可在本库的 ' + selected.allowedModels + ' 个可用模型间切换并调整思考强度，可能产生费用。'
        : selected.modelName + ' · 可调整支持的思考强度，可能产生费用。';
      if (!dialog.open) dialog.showModal();
      ui('deny').focus({ preventScroll: true });
    } else if (phase === 'active') {
      ui('online').textContent = data.device + '已连接';
      ui('rights').textContent = data.workspace
        ? (data.ai ? '可搜索、写作、转写、使用 AI 和整理视频' : '可搜索、自己写和转写录音')
        : data.ai ? '可搜索知识库和连续提问' : '仅可搜索知识库';
      ui('edit').checked = Boolean(data.workspace);
      ui('edit').disabled = !data.workspace && selected.id !== data.knowledgeBaseId;
      if (changed) ui('active-only').checked = ui('only').checked;
      if (data.ai) ui('active-only').checked = data.modelScope === 'selected';
      ui('active-scope').hidden = data.ai || selected.allowedModels < 2 || selected.id !== data.knowledgeBaseId;
      ui('access').checked = data.ai;
      ui('access').disabled = !data.ai && (!selected.model || selected.id !== data.knowledgeBaseId);
      ui('cost').textContent = data.ai ? (data.modelScope === 'selected' ? '仅限授权模型。' : '对方可选模型和思考强度。') + '模型调用可能产生费用。'
        : ui('access').disabled ? '请先在共享的知识库中选择可用模型。'
        : '使用主机授权的模型，可调思考强度，可能产生费用。';
    }
  }

  async function sync(action = 'status') {
    if (sending) return;
    const number = ++current;
    clearTimeout(timer);
    const write = action !== 'status';
    sending = write;
    if (write) {
      note('');
      dialog.setAttribute('aria-busy', 'true');
    }
    try {
      const input = { action, id: data.id };
      if (action === 'start') input.address = ui('address').value;
      if (action === 'approve' || action === 'deny') input.request = data.request;
      if (action === 'approve') input.workspace = ui('workspace').checked && !ui('workspace').disabled;
      if (action === 'access') {
        input.workspace = ui('edit').checked;
        ui('edit').disabled = true;
        input.accessRevision = data.accessRevision;
        input.ai = ui('access').checked;
        ui('access').disabled = true;
      }
      if ((action === 'approve' && ui('ai').checked && !ui('ai').disabled) || input.ai) {
        const { model, modelCatalogRevision, effort } = selection();
        const only = action === 'access' ? ui('active-only').checked : ui('only').checked;
        Object.assign(input, { ai: true, model, modelCatalogRevision, effort, modelScope: only ? 'selected' : 'available' });
      }
      const result = await api('/api/knowledge/device-link', { method: 'POST', body: JSON.stringify(input) });
      if (number === current) render(result);
    } catch (error) {
      if (number !== current) return;
      if (action === 'access') render(data);
      note(error.message || '连接失败，请重试。');
      if (write) timer = setTimeout(() => sync(), 2000);
    } finally {
      if (number === current) {
        sending = false;
        dialog.removeAttribute('aria-busy');
        if (data.phase !== 'off') {
          clearTimeout(timer);
          timer = setTimeout(() => sync(), data.phase === 'active' ? 4000 : 1100);
        }
      }
    }
  }
  open.addEventListener('click', () => {
    note('');
    if (!dialog.open) dialog.showModal();
    sync();
  });
  ui('ai').onchange = () => {
    ui('restrict').hidden = !ui('ai').checked || selection().allowedModels < 2;
  };
  ui('address').onchange = onChoice;
  ui('edit').onchange = ui('access').onchange = () => sync('access');
  ui('close').onclick = () => dialog.close();
  for (const action of ['start', 'approve', 'deny', 'stop']) ui(action).onclick = () => sync(action);
  ui('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(data.url);
      ui('copy').textContent = '已复制';
      clearTimeout(copied);
      copied = setTimeout(() => { ui('copy').textContent = '复制'; }, 1800);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(ui('url'));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      note('已选中地址，请手动复制。');
    }
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  function route() {
    if (location.hash !== '#devices') return false;
    history.replaceState(history.state, '', location.pathname + location.search);
    open.click();
    return true;
  }
  window.addEventListener('hashchange', route);
  if (!route()) sync();
}
