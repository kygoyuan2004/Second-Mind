document.documentElement.classList.add('js');

const english = document.documentElement.lang === 'en';
const label = (zh, en) => english ? en : zh;
const motion = matchMedia('(prefers-reduced-motion: reduce)');

const menu = document.querySelector('.nav-toggle');
const links = document.querySelector('.nav-links');
function openMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  links.classList.toggle('open', open);
}
menu.addEventListener('click', () => openMenu(menu.getAttribute('aria-expanded') !== 'true'));
links.addEventListener('click', (event) => {
  if (event.target.closest('a')) openMenu(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    openMenu(false);
    menu.focus();
  }
});

function onScreen(element, change) {
  if (!('IntersectionObserver' in window)) {
    change(true);
    return;
  }
  const observer = new IntersectionObserver(([entry]) => change(entry.isIntersecting));
  observer.observe(element);
}

function setupTabs(group) {
  const tabs = Array.from(group.querySelectorAll('[role="tab"]'));
  const panels = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));
  const deviceDemos = group.id === 'image-search';
  function select(index, focus = false) {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
      if (i !== index && deviceDemos) panels[i].querySelector('video')?.pause();
    });
    if (deviceDemos) {
      const search = panels[index].id === 'paired-clues';
      document.getElementById('slide-guide').hidden = !search;
      document.getElementById('pair-guide').hidden = search;
      group.closest('section').setAttribute('aria-labelledby', search ? 'slides-title' : 'devices-title');
    }
    if (focus) tabs[index].focus();
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(i));
    tab.addEventListener('keydown', event => {
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select((next + tabs.length) % tabs.length, true);
    });
  });
  select(Math.max(0, tabs.findIndex(tab => tab.getAttribute('aria-selected') === 'true')));
  if (deviceDemos) {
    function followLink() {
      if (location.hash === '#image-search') select(tabs.findIndex(tab => tab.id === 'tab-clues'));
      if (location.hash === '#devices') select(0);
    }
    window.addEventListener('hashchange', followLink);
    followLink();
  }
  return { first: () => select(0) };
}

const tabGroups = new Map();
for (const group of document.querySelectorAll('[data-tabs]')) {
  tabGroups.set(group, setupTabs(group));
}

// This example filters supplied slide text. No model, uploads or search history.
const slideDemo = document.getElementById('paired-clues');
if (slideDemo) {
  const input = slideDemo.querySelector('input');
  const examples = [...slideDemo.querySelectorAll('[data-clue-example]')];
  const status = slideDemo.querySelector('[role="status"]');
  const empty = slideDemo.querySelector('.slide-empty');
  const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const slides = Array.from(slideDemo.querySelectorAll('[aria-controls]'), button => {
    const link = document.getElementById(button.getAttribute('aria-controls'));
    return { button, link, text: normalize(link.dataset.slideText) };
  });

  function selectSlide(selected) {
    for (const slide of slides) {
      slide.link.hidden = slide !== selected;
      slide.button.setAttribute('aria-pressed', String(slide === selected));
    }
  }
  function findSlides() {
    const query = input.value.trim();
    const words = query.split(/\s+/).map(normalize).filter(Boolean);
    const matches = slides.filter(slide => !query || (words.length && words.every(word => slide.text.includes(word))));
    examples.forEach(button => button.setAttribute('aria-pressed', String(query === button.textContent)));
    slides.forEach(slide => { slide.button.hidden = !matches.includes(slide); });
    selectSlide(matches[0]);
    empty.hidden = matches.length > 0;
    status.textContent = matches.length
      ? label('找到 ' + matches.length + ' 张课件', matches.length + (matches.length === 1 ? ' match' : ' matches'))
      : label('没有匹配的课件，试试「扫描」或「380」。', 'No match. Try “scan” or “380”.');
  }

  for (const slide of slides) slide.button.addEventListener('click', () => selectSlide(slide));
  for (const button of examples) button.addEventListener('click', () => {
    input.value = button.textContent;
    findSlides();
  });
  empty.querySelector('button').addEventListener('click', () => {
    input.value = '';
    findSlides();
    input.focus();
  });
  input.addEventListener('input', findSlides);
  findSlides();
}

function setupSampleReplay(workspace) {
  const send = workspace.querySelector('[data-send]');
  const skip = workspace.querySelector('[data-skip]');
  const guide = workspace.querySelector('.ready-guide');
  const question = workspace.querySelector('.question-bubble');
  const log = workspace.querySelector('.sample-log');
  const logSummary = log.querySelector('summary');
  const rows = [...log.querySelectorAll('li')];
  const answer = workspace.querySelector('.recorded-answer');
  const paragraphs = [...answer.querySelectorAll('[data-answer-block]')];
  const snapshots = paragraphs.map(block => block.cloneNode(true));
  const files = workspace.querySelector('.source-links');
  const cover = workspace.querySelector('.source-cover');
  const passages = [...workspace.querySelectorAll('.passage')];
  const status = workspace.querySelector('[data-replay-status]');
  let timer;
  let userSelectedPassage = false;
  let userToggledLog = false;
  let activePassageId = null;

  function syncReferenceState() {
    const allLinks = [...answer.querySelectorAll('a[href^="#passage-"]')];
    allLinks.forEach(link => {
      const active = activePassageId !== null && link.hash === '#' + activePassageId;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
  }

  function selectPassage(passage, navigate, fromUser = false) {
    if (!passage) return;
    if (fromUser) userSelectedPassage = true;
    activePassageId = passage.id;
    cover.hidden = true;
    passages.forEach(item => { item.hidden = item !== passage; });
    syncReferenceState();
    const mark = passage.querySelector('mark');
    if (mark) {
      mark.classList.remove('sweep');
      void mark.offsetWidth;
      mark.classList.add('sweep');
    }
    if (navigate) {
      passage.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        if (passage.hidden) return;
        const compact = matchMedia('(max-width: 768px)').matches;
        const bounds = (mark || passage).getBoundingClientRect();
        if (compact || bounds.top < 72 || bounds.bottom > innerHeight) {
          const target = compact ? passage : (mark || passage);
          target.scrollIntoView({ behavior: motion.matches ? 'instant' : 'smooth', block: compact ? 'start' : 'nearest' });
        }
      });
    }
  }

  function restoreParagraphs() {
    paragraphs.forEach((block, i) => {
      block.classList.remove('is-streaming-block');
      block.replaceChildren(...snapshots[i].cloneNode(true).childNodes);
    });
    syncReferenceState();
  }

  function clearPlayback() {
    clearTimeout(timer);
    userSelectedPassage = false;
    userToggledLog = false;
    activePassageId = null;
    question.hidden = true;
    log.hidden = true;
    log.open = true;
    answer.hidden = true;
    files.hidden = true;
    cover.hidden = false;
    restoreParagraphs();
    [...rows, ...paragraphs, ...passages].forEach(item => { item.hidden = true; });
    rows.forEach(row => row.classList.remove('pending-call'));
  }

  function finish() {
    clearTimeout(timer);
    workspace.dataset.phase = 'done';
    if (document.activeElement === skip) send.focus({ preventScroll: true });
    skip.hidden = true;
    question.hidden = log.hidden = answer.hidden = files.hidden = false;
    restoreParagraphs();
    [...rows, ...paragraphs].forEach(item => { item.hidden = false; });
    rows.forEach(row => row.classList.remove('pending-call'));
    if (matchMedia('(max-width: 639px)').matches && !userToggledLog) {
      log.open = false;
    }
    if (!userSelectedPassage) selectPassage(passages[0], false, false);
    else syncReferenceState();
    status.textContent = label('回答完成，共 3 条来源可核对。', 'Answer complete. 3 sources are ready to inspect.');
  }

  function prepareStreamSteps(block, snapshot) {
    const clone = snapshot.cloneNode(true);
    const steps = [];
    function walk(node) {
      for (const child of [...node.childNodes]) {
        if (child.nodeType === Node.TEXT_NODE) {
          const full = child.nodeValue;
          if (!full) continue;
          child.nodeValue = '';
          steps.push({ kind: 'text', node: child, full });
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          if (child.matches('a.ref')) {
            child.hidden = true;
            steps.push({ kind: 'ref', node: child });
          } else {
            walk(child);
          }
        }
      }
    }
    walk(clone);
    block.replaceChildren(...clone.childNodes);
    return steps;
  }

  function streamAnswer(index) {
    answer.hidden = false;
    const block = paragraphs[index];
    const steps = prepareStreamSteps(block, snapshots[index]);
    block.hidden = false;
    block.classList.add('is-streaming-block');

    const totalChars = steps.reduce((sum, step) => sum + (step.kind === 'text' ? step.full.length : 1), 0);
    const targetMs = index === paragraphs.length - 1 ? 420 : 720;
    const tickMs = 26;
    const charsPerTick = Math.max(2, Math.ceil(totalChars / Math.max(1, Math.round(targetMs / tickMs))));
    let stepIndex = 0;
    let charOffset = 0;

    function tick() {
      let budget = charsPerTick;
      while (budget > 0 && stepIndex < steps.length) {
        const current = steps[stepIndex];
        if (current.kind === 'ref') {
          current.node.hidden = false;
          syncReferenceState();
          stepIndex += 1;
          budget -= 1;
        } else {
          const nextOffset = Math.min(current.full.length, charOffset + budget);
          current.node.nodeValue = current.full.slice(0, nextOffset);
          budget -= (nextOffset - charOffset);
          charOffset = nextOffset;
          if (charOffset >= current.full.length) {
            stepIndex += 1;
            charOffset = 0;
          }
        }
      }
      if (stepIndex < steps.length) {
        timer = setTimeout(tick, tickMs);
      } else {
        block.classList.remove('is-streaming-block');
        if (index + 1 === paragraphs.length) finish();
        else timer = setTimeout(() => streamAnswer(index + 1), 90);
      }
    }
    tick();
  }

  function streamCall(index) {
    log.hidden = false;
    const row = rows[index];
    row.hidden = false;
    row.classList.add('pending-call');
    timer = setTimeout(() => {
      row.classList.remove('pending-call');
      if (index + 1 === rows.length) {
        if (matchMedia('(max-width: 639px)').matches && !userToggledLog) {
          log.open = false;
        }
        streamAnswer(0);
      } else {
        streamCall(index + 1);
      }
    }, 400);
  }

  function play() {
    clearPlayback();
    workspace.dataset.phase = 'playing';
    guide.hidden = true;
    send.textContent = label('重播', 'Replay');
    question.hidden = false;
    if (motion.matches) {
      finish();
      return;
    }
    skip.hidden = false;
    status.textContent = label('正在检索并回放采样轨迹。', 'Searching notes and replaying the recorded trace.');
    timer = setTimeout(() => streamCall(0), 160);
  }

  clearPlayback();
  workspace.dataset.phase = 'ready';
  onScreen(workspace, seen => workspace.classList.toggle('in-view', seen));
  logSummary.addEventListener('click', () => { userToggledLog = true; });
  send.addEventListener('click', play);
  skip.addEventListener('click', finish);
  motion.addEventListener('change', () => {
    if (motion.matches && workspace.dataset.phase === 'playing') finish();
  });
  answer.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#passage-"]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    selectPassage(document.getElementById(link.hash.slice(1)), true, true);
  });
}
document.querySelectorAll('#qa-replay').forEach(setupSampleReplay);


function setupTrace(trace) {
  const rows = [...trace.querySelectorAll('.log-lines li')];
  const totals = [...trace.querySelectorAll('[data-total]')];
  let timer;
  function play() {
    clearTimeout(timer);
    trace.classList.add('is-streaming');
    rows.forEach(row => row.classList.add('waiting'));
    totals.forEach(el => { el.textContent = '0'; });
    function step(i) {
      rows[i].classList.remove('waiting');
      if (i === 0) totals[0].textContent = totals[0].dataset.total;
      if (i === rows.length - 1) {
        totals.forEach(el => { el.textContent = el.dataset.total; });
        trace.classList.remove('is-streaming');
      } else if (motion.matches) {
        step(i + 1);
      } else {
        timer = setTimeout(() => step(i + 1), 420);
      }
    }
    step(0);
  }
  trace.querySelector('[data-replay]').addEventListener('click', play);
}
document.querySelectorAll('.trace').forEach(setupTrace);

function setupDraft(draft) {
  const work = draft.querySelector('.draft-work');
  const editor = draft.querySelector('textarea');
  const preview = draft.querySelector('.draft-preview');
  const schedule = draft.querySelector('.check input');
  const receipt = draft.querySelector('.receipt');
  const steps = [...receipt.querySelectorAll('.receipt-stages li')];
  const confirm = draft.querySelector('[data-confirm]');
  const reset = draft.querySelector('[data-reset]');
  const status = draft.querySelector('[data-draft-status]');
  let timer;
  function refresh() {
    preview.replaceChildren();
    let list;
    for (const line of editor.value.split(/\r?\n/)) {
      const bullet = line.match(/^\s*[-*+]\s+(.+)/);
      if (bullet) {
        if (!list) {
          list = document.createElement('ul');
          preview.append(list);
        }
        const item = document.createElement('li');
        const task = bullet[1].match(/^\[([ xX])\]\s+(.*)/);
        if (task) {
          item.className = 'task-item';
          const box = document.createElement('input');
          box.type = 'checkbox';
          box.checked = task[1].toLowerCase() === 'x';
          box.disabled = true;
          box.setAttribute('aria-label', task[2]);
          item.append(box, document.createTextNode(task[2]));
        } else {
          item.textContent = bullet[1];
        }
        list.append(item);
      } else {
        list = null;
        if (!line.trim()) continue;
        const heading = line.match(/^#{1,6}\s+(.+)/);
        const block = document.createElement(heading ? 'strong' : 'p');
        block.textContent = heading ? heading[1] : line;
        preview.append(block);
      }
    }
    confirm.disabled = !editor.value.trim();
  }
  refresh();
  editor.addEventListener('input', refresh);
  confirm.addEventListener('click', () => {
    const items = [...preview.querySelectorAll('li')].map(item => item.textContent);
    const synced = schedule.checked ? items : [];
    const taskList = receipt.querySelector('.saved-items');
    taskList.replaceChildren(...synced.map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
    const empty = receipt.querySelector('.schedule-empty');
    empty.hidden = synced.length > 0;
    empty.textContent = schedule.checked
      ? label('没有可同步的事项', 'No tasks to add')
      : label('本次仅保存笔记', 'Note saved without scheduling tasks');
    const count = schedule.checked ? 4 : 3;
    steps[3].textContent = label('已同步 ' + synced.length + ' 条日程', synced.length + (synced.length === 1 ? ' task added' : ' tasks added') + ' to the schedule');
    work.hidden = true;
    receipt.hidden = false;
    steps.forEach(el => { el.hidden = true; });
    reset.focus({ preventScroll: true });
    function show(i) {
      steps[i].hidden = false;
      status.textContent = steps[i].textContent;
      if (i + 1 >= count) return;
      if (motion.matches) show(i + 1);
      else timer = setTimeout(() => show(i + 1), 320);
    }
    show(0);
  });
  reset.addEventListener('click', () => {
    clearTimeout(timer);
    editor.value = editor.defaultValue;
    schedule.checked = true;
    status.textContent = '';
    receipt.hidden = true;
    work.hidden = false;
    tabGroups.get(work).first();
    refresh();
    work.querySelector('[role="tab"]').focus();
  });
}
document.querySelectorAll('.draft').forEach(setupDraft);

const gallery = [...document.querySelectorAll('.gallery .shot')];
const filters = [...document.querySelectorAll('[data-filter]')];
for (const filter of filters) {
  filter.addEventListener('click', () => {
    filters.forEach(item => item.setAttribute('aria-pressed', String(item === filter)));
    gallery.forEach(shot => { shot.hidden = filter.dataset.filter !== 'all' && shot.dataset.category !== filter.dataset.filter; });
  });
}

function setupViewer(viewer) {
  if (typeof viewer.showModal !== 'function') return;
  let items = [];
  let position = 0;
  let trigger;
  function draw() {
    const shot = items[position];
    const image = shot.querySelector('img').cloneNode();
    image.loading = 'eager';
    viewer.querySelector('[data-original]').href = image.src;
    viewer.querySelector('.viewer-image').replaceChildren(image);
    viewer.querySelector('#viewer-title').textContent = shot.querySelector('strong').textContent;
    viewer.querySelector('#viewer-copy').textContent = shot.querySelector('figcaption span').textContent;
    viewer.querySelector('[data-position]').textContent = (position + 1) + ' / ' + items.length;
  }
  function move(by) {
    position = (position + by + items.length) % items.length;
    draw();
  }
  document.addEventListener('click', event => {
    const opener = event.target.closest('a[data-zoom]');
    if (!opener || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    items = opener.closest('.gallery') ? gallery.filter(shot => !shot.hidden) : gallery;
    position = items.findIndex(shot => shot.querySelector('a').dataset.zoom === opener.dataset.zoom);
    if (position < 0) return;
    event.preventDefault();
    trigger = opener;
    draw();
    viewer.showModal();
    viewer.querySelector('[data-close]').focus();
  });
  viewer.querySelector('[data-close]').addEventListener('click', () => viewer.close());
  viewer.addEventListener('close', () => trigger?.focus({ preventScroll: true }));
  viewer.querySelector('[data-prev]').addEventListener('click', () => move(-1));
  viewer.querySelector('[data-next]').addEventListener('click', () => move(1));
  viewer.addEventListener('keydown', event => {
    if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return;
    event.preventDefault();
    move(event.key === 'ArrowRight' ? 1 : -1);
  });
}
document.querySelectorAll('#viewer').forEach(setupViewer);

const recording = document.querySelector('.recording video');
const jumps = Array.from(document.querySelectorAll('[data-seek]'));
if (recording) {
  const play = document.querySelector('.play-movie');
  recording.controls = false;
  const soundChoice = document.querySelector('.sound-choice');
  function playFrom(seconds) {
    play.hidden = true;
    if (soundChoice) soundChoice.hidden = true;
    recording.controls = true;
    playRecordingAt(recording, seconds);
  }
  play.addEventListener('click', () => {
    recording.muted = false;
    playFrom(0);
  });
  soundChoice?.addEventListener('click', () => {
    recording.muted = true;
    playFrom(0);
  });
  jumps.forEach(button => button.addEventListener('click', () => playFrom(Number(button.dataset.seek))));
  recording.addEventListener('timeupdate', () => {
    const active = jumps.filter(button => recording.currentTime >= Number(button.dataset.seek)).at(-1);
    for (const button of jumps) {
      if (active === button && !recording.ended) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
  });
}

const device = document.getElementById('target-device');
const preference = document.getElementById('target-edition');
if (device && preference) {
  const button = document.getElementById('suggested-file');
  const help = document.getElementById('choice-help');
  const defaultLabel = button.textContent;
  const defaultHelp = help.textContent;
  function suggestBuild() {
    const target = device.value;
    const edition = preference.value;
    const name = edition === 'pi' ? 'Pi Agent' : 'Claude SDK';
    button.href = '#downloads';
    button.textContent = defaultLabel;
    help.textContent = defaultHelp;
    if (!target) return;
    const mac = target.startsWith('macos-');
    if (target === 'docker' || (mac && edition === 'claude')) {
      button.href = '#docker-' + edition;
      button.textContent = name + ' · Docker ↓';
      help.textContent = mac
        ? label('macOS 上的 Claude SDK 需用 Docker。桌面端请选择 Pi Agent。', 'Use Docker for Claude SDK on macOS. Pick Pi Agent for a native app.')
        : label('查看镜像、端口和安装命令。', 'See image, port and install commands.');
      return;
    }
    // Only the verified stable rows have these keys. Never infer a binary URL.
    const file = Array.from(document.querySelectorAll('.platform-row [data-build]'))
      .find(link => link.dataset.build === edition + '-' + target);
    if (!file) {
      help.textContent = label('此安装包还在验收，请查看可用版本。', 'That build is pending verification. See the available releases.');
      return;
    }
    button.href = file.href;
    button.textContent = label('下载 ', 'Download ') + name + ' ' + file.dataset.version + ' · ' + file.dataset.size;
    help.textContent = mac
      ? label('未公证的 DMG。请先核对芯片型号，安装前查看首次打开说明。', 'Unnotarized DMG. Check the chip and read the first-launch instructions.')
      : label('安装前可在下方核对 SHA-256。', 'You can check the SHA-256 value below before installing.');
  }
  device.addEventListener('change', suggestBuild);
  preference.addEventListener('change', suggestBuild);
  suggestBuild();
}

function copySelection(value, button) {
  const field = document.createElement('textarea');
  field.value = value;
  field.readOnly = true;
  field.className = 'sr-only';
  document.body.append(field);
  try {
    field.select();
    return document.execCommand('copy');
  } finally {
    field.remove();
    button.focus({ preventScroll: true });
  }
}
for (const button of document.querySelectorAll('.copy')) {
  const initial = button.textContent;
  let timer;
  button.addEventListener('click', async () => {
    const value = button.closest('[data-copy-block], [role="tabpanel"]').querySelector('code').textContent;
    let copied = false;
    try {
      await navigator.clipboard.writeText(value);
      copied = true;
    } catch {
      try { copied = copySelection(value, button); } catch { /* The code remains selectable. */ }
    }
    button.textContent = copied ? label('已复制 ✓', 'Copied ✓') : label('请手动复制', 'Select and copy');
    button.classList.toggle('success', copied);
    clearTimeout(timer);
    timer = setTimeout(() => {
      button.textContent = initial;
      button.classList.remove('success');
    }, 2000);
  });
}

if ('IntersectionObserver' in window && !motion.matches) {
  const reveal = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('revealed');
      reveal.unobserve(entry.target);
    }
  }, { threshold: 0.05, rootMargin: '0px 0px -30px 0px' });
  document.querySelectorAll('.section > h2, .closing-card').forEach(element => {
    if (element.getBoundingClientRect().top > window.innerHeight) reveal.observe(element);
  });
}

// Native track requests can queue behind the MP4. Use the copy generated
// from the same VTT, with the usual file URL as a fallback.
function readCaptions() {
  try {
    return JSON.parse(document.getElementById('film-captions')?.textContent || '{}');
  } catch {
    return {};
  }
}
const captions = readCaptions();
function prepareCaptions(source) {
  const url = source.getAttribute('src');
  const text = captions?.[url?.split('/').at(-1)];
  if (!text || source.readyState === source.LOADED) return source;

  // A default track may already be loading. A fresh element prevents its
  // aborted request from being mistaken for a failure of the embedded copy.
  const track = source.cloneNode(false);
  track.src = 'data:text/vtt;base64,' + text;
  track.addEventListener('error', () => {
    const video = track.parentElement;
    if (!video?.isConnected) return;
    const mode = track.track.mode;
    track.track.mode = 'disabled';
    const fallback = source.cloneNode(false);
    track.replaceWith(fallback);
    // WebKit selects defaults while loading metadata. Apply the viewer's
    // choice after that step so a language change survives the fallback.
    const restore = () => {
      if (!fallback.isConnected) return;
      if (mode === 'showing') {
        for (const other of video.textTracks) if (other !== fallback.track) other.mode = 'disabled';
      }
      fallback.track.mode = mode;
    };
    if (video.readyState) requestAnimationFrame(restore);
    else video.addEventListener('loadedmetadata', restore, { once: true });
  }, { once: true });
  return track;
}
document.querySelectorAll('video track[src]').forEach(source => {
  const prepared = prepareCaptions(source);
  if (prepared !== source) {
    const mode = source.track.mode;
    source.track.mode = 'disabled';
    source.replaceWith(prepared);
    if (mode !== 'disabled') prepared.track.mode = mode;
  }
});

// Start only on a user gesture. A hidden tab should never keep narrating.
function playRecordingAt(video, seconds) {
  const seek = () => { video.currentTime = seconds; };
  if (video.readyState) seek();
  else video.addEventListener('loadedmetadata', seek, { once: true });
  video.focus({ preventScroll: true });
  if (!video.closest('dialog')) {
    video.scrollIntoView({ block: 'center', behavior: motion.matches ? 'instant' : 'smooth' });
  }
  video.play().catch(() => { /* Keep the native controls and the file link available. */ });
}
document.addEventListener('play', event => {
  if (event.target.tagName !== 'VIDEO') return;
  document.querySelectorAll('video').forEach(video => {
    if (video !== event.target) video.pause();
  });
}, true);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) document.querySelectorAll('video').forEach(video => video.pause());
});
document.querySelectorAll('.link-demo figure').forEach(section => {
  const video = section.querySelector('video');
  const markers = Array.from(section.querySelectorAll('[data-device-time]'));
  markers.forEach(button => button.addEventListener('click', () => {
    playRecordingAt(video, Number(button.dataset.deviceTime));
  }));
  video.addEventListener('timeupdate', () => {
    const current = markers.filter(button => Number(button.dataset.deviceTime) <= video.currentTime).at(-1);
    markers.forEach(button => {
      if (current === button && !video.ended) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
  });
});

// The cards are plain, direct MP4 links until enhanced. Create the player
// only for the chosen clip, and release playback and subtitles on close.
const filmDialog = document.getElementById('short-film');
if (filmDialog && typeof filmDialog.showModal === 'function') {
  const slot = filmDialog.querySelector('.film-slot');
  const title = document.getElementById('short-film-title');
  const close = filmDialog.querySelector('button');
  const file = filmDialog.querySelector('a[download]');
  close.addEventListener('click', () => filmDialog.close());
  filmDialog.addEventListener('close', () => {
    const video = slot.querySelector('video');
    if (video) video.pause();
    slot.replaceChildren();
  });
  document.querySelectorAll('a[data-film]').forEach(link => {
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      title.textContent = link.dataset.film;
      file.href = link.href;
      const video = document.createElement('video');
      video.playsInline = true;
      video.controls = true;
      video.poster = link.href.replace(/\.mp4$/, '.jpg');
      video.setAttribute('aria-labelledby', title.id);
      const track = document.createElement('track');
      track.kind = 'captions';
      track.srclang = english ? 'en' : 'zh';
      track.label = label('中文', 'English');
      track.default = english;
      track.src = link.href.replace(/\.mp4$/, '-' + track.srclang + '.vtt');
      video.append(prepareCaptions(track));
      video.src = link.href;
      slot.replaceChildren(video);
      filmDialog.showModal();
      video.play().catch(() => { /* The poster and playback buttons are still visible. */ });
    });
  });
}

// Revisit the two recorded answers. No API client, network request or account.
const proof = document.getElementById('proof-dialog');
if (proof && typeof proof.showModal === 'function') {
  const turns = Array.from(proof.querySelectorAll('.proof-turn'));
  const scroll = proof.querySelector('.proof-scroll');
  const input = proof.querySelector('#misses');
  const result = proof.querySelector('#miss-result');
  function recalculate() {
    const misses = Number(input.value);
    const percentage = (misses / 10).toFixed(1) + '%';
    result.value = misses.toLocaleString('en-US') + ' / 1,000 = ' + percentage;
    input.setAttribute('aria-valuetext', label(misses + ' 次，' + percentage, misses + ' misses, ' + percentage));
  }
  input.addEventListener('input', recalculate);
  recalculate();
  function showTurn(index) {
    turns.forEach((turn, i) => { turn.hidden = i !== index; });
    scroll.scrollTop = 0;
  }
  turns.forEach((turn, i) => {
    const references = turn.querySelectorAll('[data-inspect]');
    const choose = selected => {
      references.forEach(button => {
        const chosen = button === selected;
        button.setAttribute('aria-pressed', String(chosen));
        document.getElementById(button.getAttribute('aria-controls')).hidden = !chosen;
      });
    };
    references.forEach(button => button.addEventListener('click', () => choose(button)));
    turn.querySelector('.proof-next').addEventListener('click', () => {
      showTurn(1 - i);
      const question = turns[1 - i].querySelector('.proof-prompt');
      question.tabIndex = -1;
      question.focus({ preventScroll: true });
    });
  });
  const save = proof.querySelector('.proof-save a');
  const saveStatus = proof.querySelector('.proof-save small');
  const note = saveStatus.textContent;
  saveStatus.setAttribute('role', 'status');
  save.addEventListener('click', () => {
    saveStatus.textContent = label('已请求下载两轮问答，请查看浏览器的下载记录。', 'Download requested. Look for both answers in your browser downloads.');
  });
  document.querySelector('.open-proof').addEventListener('click', () => {
    saveStatus.textContent = note;
    document.querySelectorAll('video').forEach(video => video.pause());
    proof.showModal();
    showTurn(0);
  });
  proof.querySelector('.proof-close').addEventListener('click', () => proof.close());
} else {
  document.querySelector('.open-proof')?.setAttribute('hidden', '');
}

// Chapter links are direct MP4 links when a dialog is unavailable.
const tourPlayer = document.getElementById('tour-player');
if (tourPlayer && typeof tourPlayer.showModal === 'function') {
  const video = tourPlayer.querySelector('video');
  const steps = Array.from(tourPlayer.querySelectorAll('[data-moment]'));
  const nowPlaying = tourPlayer.querySelector('#tour-current');
  let pending = null;
  let previous;
  function highlight(t) {
    const step = steps.filter(button => Number(button.dataset.moment) <= t + .02).at(-1);
    if (!step || step === previous) return;
    previous?.removeAttribute('aria-current');
    previous = step;
    step.setAttribute('aria-current', 'true');
    nowPlaying.textContent = step.querySelector('span').textContent;
    const list = step.parentElement;
    const top = step.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (top < 0 || top + step.offsetHeight > list.clientHeight) {
      list.scrollTop += top - (list.clientHeight - step.offsetHeight) / 2;
    }
  }
  function seek() {
    if (pending === null || !video.readyState || !tourPlayer.open) return;
    video.currentTime = pending;
    pending = null;
  }
  function start(seconds) {
    if (!tourPlayer.open) tourPlayer.showModal();
    pending = seconds;
    highlight(seconds);
    seek();
    video.play().catch(() => { /* Native controls and the download link remain available. */ });
  }
  document.querySelectorAll('[data-tour]').forEach(link => {
    link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      start(Number(link.dataset.tour));
    });
  });
  steps.forEach(step => step.addEventListener('click', () => start(Number(step.dataset.moment))));
  video.addEventListener('loadedmetadata', seek);
  video.addEventListener('timeupdate', () => { if (pending === null && tourPlayer.open) highlight(video.currentTime); });
  tourPlayer.querySelector('.tour-close').addEventListener('click', () => tourPlayer.close());
  tourPlayer.addEventListener('click', event => {
    const r = tourPlayer.getBoundingClientRect();
    if (event.target === tourPlayer &&
        (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)) {
      tourPlayer.close();
    }
  });
  tourPlayer.addEventListener('close', () => {
    if (tourPlayer.open) return;
    video.pause();
    pending = null;
  });
}
document.querySelector('[data-quick-tab]')?.addEventListener('click', event => {
  const tab = document.getElementById('film-tab-quick-look');
  const video = document.querySelector('#film-quick-look video');
  if (!tab || !video || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  tab.click();
  playRecordingAt(video, 0);
});
