/* global nacl, pairedWorkspace */
(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const fragment = location.hash.slice(1);
  if (fragment) history.replaceState(null, '', location.pathname);
  const code = el('code');
  const editor = el('query');
  const log = el('messages');
  const scroller = el('scroll');
  const keyName = 'second-mind:temporary-device:v1';
  let host, keys, seq = 0;
  let phase = 'off', mode = 'search', working = false, sending = false, timer;
  let currentAnswer, lastTurn = 0, hasAI = false, accessRevision = 0, failures = 0;
  const errors = {
    CODE: '配对码不正确，请核对后再试。', BUSY: '还有一个问题在处理，请稍等。',
    INPUT: '内容为空或过长，请缩短后再试。',
    INVENTORY: '此处只支持知识库问答，请在主机上查看文件清单。', SLOW: '请稍等一下再搜索。',
    DENIED: '主机没有允许这个操作。', MODEL: '主机暂时无法启动问答，请检查模型设置或改用搜原文。',
    CHOICE: '这项设置已不可用，请重新选择模型和思考强度。',
    CATALOG: '主机的模型配置已更新。请在主机刷新页面，关闭并重新开启 AI。',
    SEARCH: '未能完成搜索，请换一个关键词或查看主机状态。',
  };

  function entry(title, guide, allowCode = false) {
    document.body.classList.remove('linked');
    el('entry').hidden = false;
    el('reader').hidden = true;
    el('title').textContent = title;
    el('guide').textContent = guide;
    el('pair').hidden = !allowCode;
    el('check').hidden = true;
    el('pair-error').hidden = true;
    el('retry').hidden = true;
    el('leave').hidden = true;
  }
  function notice(text) {
    const target = el(phase === 'active' ? 'notice' : 'pair-error');
    target.hidden = !text;
    target.textContent = text || '';
  }
  function forget() {
    try { sessionStorage.removeItem(keyName); } catch { /* Storage can be disabled. */ }
  }
  function finish(message = '请在主机上重新生成配对码。') {
    clearTimeout(timer);
    phase = 'closed';
    desk.close();
    forget();
    keys?.secretKey.fill(0);
    host = keys = undefined;
    editor.value = code.value = '';
    log.replaceChildren();
    resetModels();
    currentAnswer = null;
    el('check').textContent = el('name').textContent = '';
    document.title = '连接已结束 · Second Mind';
    entry('连接已结束', message);
    el('retry').hidden = false;
  }
  function encode(value) {
    let text = '';
    for (let i = 0; i < value.length; i += 16384) text += String.fromCharCode(...value.subarray(i, i + 16384));
    return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }
  function decode(value) {
    const data = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
    const bytes = new Uint8Array(data.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = data.charCodeAt(i);
    return bytes;
  }
  function remember() {
    // A refresh can resume the same tab. Nothing is sent to localStorage,
    // browser cookies, analytics, or a cloud account.
    try { sessionStorage.setItem(keyName, JSON.stringify({ h: encode(host), k: encode(keys.secretKey), seq })); }
    catch { /* The connection can still run entirely in memory. */ }
  }
  function comparison() {
    const raw = new Uint8Array([...host, ...keys.publicKey]);
    const digest = nacl.hash(raw);
    return String(new DataView(digest.buffer).getUint32(0) % 1_000_000).padStart(6, '0');
  }
  async function request(path, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 18_000);
    try {
      const response = await fetch('/link/' + path, {
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal, ...options,
      });
      if (!response.ok) throw Object.assign(new Error('connection'), { status: response.status });
      return await response.json();
    } finally { clearTimeout(timeout); }
  }

  async function exchange(op, payload) {
    const id = ++seq;
    payload.known = accessRevision;
    if (op === 'poll') payload.workSeen = desk.seen();
    const type = { part: 'part', save: 'save', preview: 'write', upload: 'write' }[op];
    if (op === 'poll' && lastTurn && !working) payload.seen = lastTurn;
    const plain = new TextEncoder().encode(JSON.stringify({ ...payload, dir: 'request', seq: id, op }));
    const nonce = nacl.randomBytes(nacl.box.nonceLength);
    const box = nacl.box(plain, nonce, host, keys.secretKey);
    if (op !== 'join') remember();
    const response = await request('channel', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-second-link': '1',
        ...(type ? { 'x-second-payload': type } : {}) },
      body: JSON.stringify({ key: encode(keys.publicKey), nonce: encode(nonce), box: encode(box) }),
    });
    const opened = nacl.box.open(decode(response.box), decode(response.nonce), host, keys.secretKey);
    if (!opened) throw new Error('invalid response');
    const data = JSON.parse(new TextDecoder().decode(opened));
    if (data.dir !== 'reply' || data.seq !== id) throw new Error('out of sequence');
    return data;
  }

  const strength = { default: '模型默认', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高' };
  const detail = { default: '由模型决定', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };
  const choiceDialog = el('chooser');
  let models = [], activeIndex = -1, effort = '', preference = new Map();

  function resetModels(options) {
    if (choiceDialog.open) choiceDialog.close();
    el('choices').replaceChildren();
    models = options?.models || [];
    activeIndex = options?.index ?? -1;
    effort = options?.effort || '';
    preference = new Map();
    if (models[activeIndex]) preference.set(activeIndex, effort);
    el('model-label').textContent = models[activeIndex]?.label || '';
    el('effort-label').textContent = strength[effort] || '';
  }
  function choose(kind) {
    const active = models[activeIndex];
    if (!active || !hasAI || (!desk.writing() && mode !== 'ask') || working || sending) return;
    const selectingModel = kind === 'model';
    const values = selectingModel ? models : active.efforts;
    const choices = el('choices');
    el('chooser-title').textContent = selectingModel ? '选择模型' : '选择思考强度';
    el('chooser-help').textContent = selectingModel
      ? models.length === 1 ? '主机当前只开放了一个模型。' : '选择仅用于本次连接。新的提问会发给所选模型。'
      : active.label + (active.efforts.length === 1 ? ' 只支持这一档。' : ' · 强度越高，通常用时越长、消耗越多。');
    choices.replaceChildren();
    for (const [i, value] of values.entries()) {
      if (selectingModel && !desk.accepts(i)) continue;
      const selected = selectingModel ? i === activeIndex : value === effort;
      const option = document.createElement('button');
      option.type = 'button';
      option.setAttribute('aria-pressed', String(selected));
      const name = document.createElement('span');
      name.textContent = selectingModel ? value.label : strength[value];
      const meta = document.createElement('small');
      meta.textContent = selectingModel
        ? (value.efforts.length === 1 ? strength[value.efforts[0]] : value.efforts.length + ' 档强度')
        : detail[value] + (value === active.initial && value !== 'default' ? ' · 默认' : '');
      option.append(name, meta);
      option.addEventListener('click', () => {
        if (selectingModel) {
          activeIndex = i;
          effort = preference.get(i) || value.initial;
        } else effort = value;
        preference.set(activeIndex, effort);
        el('model-label').textContent = models[activeIndex].label;
        el('effort-label').textContent = strength[effort];
        choiceDialog.close();
        updateInput();
      });
      choices.append(option);
    }
    choiceDialog.showModal();
    choices.querySelector('[aria-pressed="true"]')?.focus();
  }
  el('choose-model').onclick = () => choose('model');
  el('choose-effort').onclick = () => choose('effort');
  el('close-chooser').onclick = () => choiceDialog.close();
  choiceDialog.addEventListener('click', event => {
    if (event.target === choiceDialog) {
      const box = choiceDialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) choiceDialog.close();
    }
  });

  function updateInput() {
    el('ai-settings').hidden = !hasAI || mode !== 'ask' || !models[activeIndex];
    el('choose-model').disabled = el('choose-effort').disabled = working || sending;
    el('ask').hidden = !hasAI;
    for (const id of ['ask', 'search']) {
      el(id).setAttribute('aria-pressed', String(id === mode));
      el(id).disabled = working || sending;
    }
    el('reset').disabled = working || sending;
    el('send').hidden = working;
    el('send').disabled = sending;
    el('cancel').hidden = !working;
    editor.maxLength = mode === 'ask' ? 3000 : 150;
    editor.placeholder = mode === 'ask' ? '向知识库提问，或继续追问…' : '输入要找的关键词';
    el('welcome').textContent = mode === 'ask' ? '想从笔记里了解什么？' : '搜索你的知识库';
    el('hint').textContent = mode === 'ask' ? '选择模型和思考强度，向当前知识库提问。' : '输入笔记里出现过的词，查找原文片段。';
    el('usage').textContent = mode === 'ask' ? '使用主机的 AI · 可继续追问'
      : '只读 · 搜索原文不调用 AI';
    desk.sync({ working, sending, hasAI, selectable: Boolean(models[activeIndex]) });
  }
  function append(type, text, parent = log) {
    const div = document.createElement('div');
    div.className = type;
    div.textContent = text;
    parent.append(div);
    el('intro').hidden = true;
    return div;
  }
  function clearView() {
    log.replaceChildren();
    el('intro').hidden = false;
    currentAnswer = null;
    lastTurn = 0;
  }
  function showAnswer(item) {
    const isNew = item.turn !== lastTurn;
    const bottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 85;
    if (isNew) {
      append('prompt', item.prompt);
      currentAnswer = append('answer', '');
      lastTurn = item.turn;
    }
    working = item.state === 'working';
    const fallback = { working: '正在查阅笔记…', failed: '未能生成回答，请在主机检查模型设置。',
      cancelled: '已停止生成。', timed_out: '回答超时，请缩短问题再试。' };
    const text = item.text || fallback[item.state] || '没有收到回答，请重试。';
    if (currentAnswer.displayText === text && currentAnswer.state === item.state) return;
    currentAnswer.displayText = text;
    currentAnswer.state = item.state;
    currentAnswer.replaceChildren();
    if (item.choice) {
      const modelLine = document.createElement('small');
      modelLine.className = 'reply-model';
      modelLine.textContent = item.choice.label + ' · ' + (strength[item.choice.effort] || '默认');
      currentAnswer.append(modelLine);
    }
    // Minimal emphasis only. Model and vault text are never interpreted as HTML.
    for (const [index, part] of text.split('**').entries()) {
      const node = document.createElement(index % 2 ? 'strong' : 'span');
      for (const token of part.split(/(〔\d{1,2}〕)/u)) {
        const number = /^〔(\d{1,2})〕$/u.exec(token)?.[1];
        const source = item.sources?.[Number(number) - 1];
        if (!source) { node.append(document.createTextNode(token)); continue; }
        const marker = document.createElement('button');
        marker.type = 'button';
        marker.className = 'cite';
        marker.textContent = number;
        marker.setAttribute('aria-label', '查看原文 ' + number + ' ' + source.path);
        marker.addEventListener('click', () => {
          const sourceRow = marker.closest('.answer').querySelectorAll('details')[Number(number) - 1];
          if (!sourceRow) return;
          sourceRow.open = !sourceRow.open;
          if (sourceRow.open) sourceRow.scrollIntoView({ block: 'nearest' });
        });
        node.append(marker);
      }
      currentAnswer.append(node);
    }
    for (const [index, source] of (item.sources || []).entries()) {
      const detail = document.createElement('details');
      const label = document.createElement('summary');
      label.textContent = (index + 1) + '  ' + source.path + (source.line > 0 ? ' · 第 ' + source.line + ' 行' : '');
      const quote = document.createElement('p');
      quote.textContent = source.quote;
      detail.append(label, quote);
      currentAnswer.append(detail);
    }
    if (isNew || bottom) scroller.scrollTop = scroller.scrollHeight;
  }
  function showResults(result, text, refresh) {
    const { results: items, imagesPending: pending, canFindImages, imageClues } = result;
    const group = refresh || append('search-group', '');
    if (!group.isConnected) return;
    group.replaceChildren();
    const anchor = append('prompt', text, group);
    const messages = [];
    if (pending) messages.push('主机仍在识别图片，当前结果可能不完整。');
    if (imageClues) messages.push(items.length
      ? '找到 ' + items.length + ' 张可能相关的图片，可在主机核对原图。'
      : '暂时没有图片匹配，试试图中的名称或数字。');
    else if (!pending && !items.length) messages.push('没有找到匹配的笔记，试试更短的关键词。');
    if (messages.length || canFindImages) {
      const note = append('answer', messages.join('\n'), group);
      const action = (label, clues) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = pending ? 'refresh-images' : 'clue-images';
        button.textContent = label;
        button.onclick = async () => {
          if (working || sending || desk.running()) return notice('请等当前操作完成后再搜索。');
          button.disabled = true;
          await command('search', { text, ...(clues ? { imageClues: true } : {}) }, group);
          if (button.isConnected) button.disabled = false;
        };
        note.append(button);
      };
      if (pending) action('重新搜索', imageClues);
      if (!pending && (canFindImages || imageClues)) action(imageClues ? '返回原文搜索' : '按线索找图', !imageClues);
    }
    for (const hit of items) {
      const row = append('source', '', group);
      const path = document.createElement('strong');
      path.textContent = hit.path;
      const quote = document.createElement('p');
      quote.textContent = (hit.imageLines?.length ? '配图位于第 ' + hit.imageLines.join('、') + ' 行\n' : '')
        + (imageClues && hit.terms?.length ? '匹配「' + hit.terms.slice(0, 3).join('」「') + '」\n' : '')
        + (imageClues ? hit.snippet.replace(/\s+/gu, ' ') : hit.snippet);
      row.append(path, quote);
    }
    anchor.scrollIntoView({ block: 'start' });
  }
  function render(result) {
    if (result.phase === 'pending') {
      if (result.check !== comparison()) return finish('两端的核对数字不一致，请重新配对。');
      if (phase !== 'pending') {
        phase = 'pending';
        entry('在主机上确认', '确认两边都显示以下数字，然后在主机上允许连接。');
        el('check').textContent = result.check.slice(0, 3) + ' ' + result.check.slice(3);
        el('check').hidden = el('leave').hidden = false;
        el('leave').textContent = '取消请求';
        code.value = '';
      }
    } else if (result.phase === 'active') {
      const first = phase !== 'active';
      if (first) {
        phase = 'active';
        document.body.classList.add('linked');
        document.title = '知识库 · Second Mind';
        el('entry').hidden = true;
        el('reader').hidden = el('leave').hidden = false;
        el('leave').textContent = '断开连接';
        el('name').textContent = result.name || '当前知识库';
        el('check').textContent = '';
      }
      if (first || accessRevision !== result.accessRevision) {
        if (working && currentAnswer) currentAnswer.append(document.createTextNode('\n主机已停止本次问答。'));
        currentAnswer = null;
        lastTurn = 0;
        working = false;
        accessRevision = result.accessRevision;
        hasAI = result.ai;
        resetModels(hasAI ? result.options : null);
        mode = hasAI ? 'ask' : 'search';
        desk.grant(result, first);
        if (!first) notice(result.workspace ? '主机已更新授权，可使用写作与媒体。'
          : hasAI ? '主机已允许问答和搜索。' : '主机已切换为只读搜索。');
      }
      if (result.answer) showAnswer(result.answer);
      if (result.work) desk.receive(result.work);
      if (result.catalog) desk.catalog(result.catalog);
      updateInput();
    }
    if (phase === 'active' || phase === 'pending') remember();
  }

  let queue = Promise.resolve(), nextSearch = 0;
  function command(op, payload = {}, refreshGroup = null) {
    if (op !== 'poll' && sending && op !== 'leave') return;
    clearTimeout(timer);
    if (op !== 'poll') {
      sending = true;
      el('join').disabled = true;
      updateInput();
      notice('');
    }
    queue = queue.then(async () => {
      if (phase === 'closed') return;
      try {
        // Let users switch between literal and clue results immediately.
        // Serialize read-only requests through the host's 500 ms search interval.
        if (op === 'search') {
          const wait = nextSearch - performance.now();
          if (wait > 0) await new Promise(resolve => setTimeout(resolve, Math.ceil(wait)));
          if (phase !== 'active') return;
        }
        const result = await exchange(op, payload);
        if (op === 'search') nextSearch = performance.now() + 510;
        if (phase === 'closed') return;
        if (failures) notice('');
        failures = 0;
        if (op === 'leave') return finish('你已断开与主机的连接。');
        if (result.error) {
          if (result.phase === 'active' && accessRevision !== result.accessRevision) return render(result);
          if (result.error === 'CODE' && !result.remaining) return finish('配对码输错次数过多，请在主机重新生成。');
          if (!desk.error(result.error)) notice(errors[result.error] || '暂时无法完成，请重试。');
          if (result.error === 'CODE') { code.value = ''; code.focus(); }
          return;
        }
        if (op === 'new') clearView();
        if (!refreshGroup && (op === 'ask' || op === 'search')) {
          if (editor.value.trim() === payload.text) editor.value = '';
        }
        if (result.results) showResults(result, payload.text, refreshGroup);
        render(result);
        return result;
      } catch (error) {
        // The host can turn off writing while an upload is in flight. A
        // rejected large envelope has no encrypted revision. Refresh the
        // grant with a normal poll and never replay the rejected write.
        if (phase === 'active' && error.status === 403 && ['part', 'save', 'preview', 'upload'].includes(op)) {
          if (failures++ === 0) return;
        }
        if (op === 'leave' || [400, 403, 404, 410].includes(error.status)) return finish();
        if (phase !== 'pending' && phase !== 'active') return finish('暂时联系不到主机，请检查网络和配对码。');
        if (++failures >= 3) return finish('已与主机断开。请检查两端的网络，或重新配对。');
        notice('正在重新联系主机…');
      } finally {
        if (op !== 'poll') {
          sending = false;
          el('join').disabled = false;
          updateInput();
        }
        clearTimeout(timer);
        if (!sending && (phase === 'pending' || phase === 'active')) {
          timer = setTimeout(() => command('poll'), failures ? 1500 : (working || desk.running()) ? 720 : phase === 'pending' ? 1000 : 3500);
        }
      }
    });
    return queue;
  }
  function device() {
    if (/iPad|Tablet/i.test(navigator.userAgent)) return '平板';
    if (/Mobile|Android|iPhone/i.test(navigator.userAgent)) return '手机';
    return '电脑';
  }
  el('pair').addEventListener('submit', event => {
    event.preventDefault();
    if (!/^\d{6}$/.test(code.value)) return notice('请输入主机上显示的六位数字。');
    command('join', { code: code.value, device: device() });
  });
  code.oninput = () => { code.value = code.value.normalize('NFKC').replace(/\D/g, '').slice(0, 6); };
  el('leave').onclick = () => command('leave');
  el('retry').onclick = () => location.reload();
  for (const id of ['search', 'ask']) el(id).onclick = () => {
    if (id === 'search' && editor.value.length > 150) return notice('请将搜索内容缩短到 150 字以内。');
    mode = id;
    notice('');
    updateInput();
    editor.focus();
  };
  el('reset').onclick = () => command('new');
  el('cancel').onclick = () => command('cancel');
  el('composer').onsubmit = event => {
    event.preventDefault();
    if (desk.writing()) return desk.submit();
    const text = editor.value.trim();
    if (!text || working || sending || desk.running()) return;
    const payload = { text };
    if (mode === 'ask' && models[activeIndex]) {
      payload.choice = { revision: accessRevision, index: activeIndex, effort };
    }
    command(mode, payload);
  };
  editor.onkeydown = event => {
    if (desk.writing() && !event.ctrlKey && !event.metaKey) return;
    if (!event.isComposing && !event.shiftKey && event.key === 'Enter' && matchMedia('(pointer:fine)').matches) {
      event.preventDefault();
      el('composer').requestSubmit();
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !sending && (phase === 'active' || phase === 'pending')) command('poll');
  });

  async function start() {
    if (!window.nacl || !window.crypto?.getRandomValues) {
      return finish('请在支持安全随机数的浏览器中打开。');
    }
    if (fragment) forget();
    else {
      let saved;
      try { saved = JSON.parse(sessionStorage.getItem(keyName)); } catch { /* no saved tab */ }
      if (saved) {
        try {
          host = decode(saved.h);
          keys = nacl.box.keyPair.fromSecretKey(decode(saved.k));
          seq = saved.seq;
          entry('正在恢复连接', '正在联系主机…');
          return await command('poll');
        } catch { forget(); }
      }
    }
    const info = await request('info');
    host = decode(info.key);
    keys = nacl.box.keyPair();
    if (!nacl.scalarMult(keys.secretKey, host).some(Boolean)) return finish();
    if (fragment) {
      const [key, token] = fragment.split('.');
      if (key !== info.key || !/^[\w-]{32}$/.test(token)) return finish('这个二维码已失效，请扫描新的二维码。');
      entry('正在连接', '扫码成功，请在主机上确认。');
      return command('join', { token, device: device() });
    }
    entry('连接到你的知识库', '输入主机「连接设备」中显示的六位配对码。', true);
    if (matchMedia('(pointer:fine)').matches) code.focus();
  }
  const desk = pairedWorkspace({
    el, editor, command, notice, updateInput, errors,
    choice: () => models[activeIndex] ? { revision: accessRevision, index: activeIndex, effort } : undefined,
    select(index) {
      if (!models[index]) return;
      activeIndex = index;
      effort = preference.get(index) || models[index].initial;
      el('model-label').textContent = models[index].label;
      el('effort-label').textContent = strength[effort];
    },
  });
  start().catch(() => finish('此邀请不可用，请检查主机是否正在等待连接。'));
})();
