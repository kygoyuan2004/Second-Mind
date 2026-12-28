// Only presentation and keyboard behavior. The original client owns tasks,
// Markdown rendering, citations, file resolution, clipboard and review data.
export function mountWorkspace(ui, growPrompt) {
  const root = document.documentElement;
  const phone = matchMedia('(max-width: 760px)');
  const theme = document.querySelector('#sm-theme');
  const info = document.querySelector('#sm-info-dialog');
  const system = matchMedia('(prefers-color-scheme: dark)');
  const preference = 'second-mind.appearance';
  let chosen;
  try { chosen = localStorage.getItem(preference); } catch { /* private window */ }
  function renderTheme() {
    const dark = chosen ? chosen === 'dark' : system.matches;
    root.dataset.appearance = dark ? 'dark' : 'light';
    theme.title = dark ? '切换到浅色' : '切换到深色';
    theme.setAttribute('aria-label', theme.title);
    document.querySelector('meta[name="theme-color"]').content = dark ? '#1c2027' : '#ffffff';
  }
  renderTheme();
  system.addEventListener('change', renderTheme);
  theme.addEventListener('click', () => {
    chosen = root.dataset.appearance === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(preference, chosen); } catch { /* use this tab only */ }
    renderTheme();
  });
  document.querySelector('#sm-info').addEventListener('click', () => info.showModal());
  info.querySelector('button').addEventListener('click', () => info.close());

  if (/mac|iphone|ipad/i.test(navigator.platform)) document.querySelector('#sm-shortcut').textContent = '⌘ ↵';
  ui.prompt.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.key !== 'Enter' || (!event.metaKey && !event.ctrlKey) ||
        event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (!event.repeat && !ui.send.hidden && !ui.send.disabled) ui.form.requestSubmit(ui.send);
  });

  // Opening a source, rotating a phone or resizing a window changes line wraps
  // even when the text is unchanged. Refit on width changes only.
  let width = 0;
  new ResizeObserver(([entry]) => {
    if (width === entry.contentRect.width) return;
    width = entry.contentRect.width;
    if (width && ui.prompt.value) requestAnimationFrame(growPrompt);
  }).observe(ui.form);

  function collapseSettings() {
    ui.sidebar.classList.remove('mobile-open');
    ui.sidebarToggle.setAttribute('aria-expanded', 'false');
    ui.sidebarToggle.querySelector('[aria-hidden="true"]').textContent = '⌄';
  }
  phone.addEventListener('change', collapseSettings);
  document.addEventListener('pointerdown', event => {
    if (document.querySelector('dialog:modal') || ui.sidebarToggle.contains(event.target) ||
        ui.sidebar.contains(event.target)) return;
    if (ui.sidebar.classList.contains('mobile-open')) collapseSettings();
  });
  ui.sidebarDetails.addEventListener('focusout', event => {
    const next = event.relatedTarget;
    if (next && !ui.sidebarDetails.contains(next) && !ui.sidebarToggle.contains(next) &&
        !next.closest('dialog')) collapseSettings();
  });
  ui.modes.addEventListener('keydown', event => {
    const tabs = [...ui.modes.querySelectorAll('[role="tab"]:not(:disabled)')];
    const index = tabs.indexOf(event.target);
    if (index === -1) return;
    const keys = { ArrowLeft: index - 1, ArrowUp: index - 1,
      ArrowDown: index + 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    tabs[(keys[event.key] + tabs.length) % tabs.length].focus();
  });

  const reader = sourceReader(ui);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
        document.querySelector('dialog:modal')) return;
    if (ui.sidebar.classList.contains('mobile-open')) {
      collapseSettings();
      ui.sidebarToggle.focus();
    } else if (ui.sourceDialog.open && ui.compactMenu.hidden) ui.sourceDialog.close();
  });
  return { ...reader, collapseSettings };
}

// The same dialog is a docked reader on large displays, a native modal
// on small screens or above search, review and other modal surfaces.
function sourceReader(ui) {
  const dialog = ui.sourceDialog;
  const nav = document.querySelector('#sm-citations');
  const wide = matchMedia('(min-width: 1120px)');
  let current;
  let fromModal = false;
  function clear() {
    current?.removeAttribute('aria-current');
    current = null;
    nav.replaceChildren();
    nav.hidden = true;
  }
  function leaveConversation() {
    if (dialog.open) dialog.close();
    clear();
  }
  function keepReferenceInView() {
    if (!dialog.open || dialog.matches(':modal') || !current?.isConnected) return;
    const view = ui.transcript.getBoundingClientRect();
    const link = current.getBoundingClientRect();
    if (link.bottom > view.bottom - 10 || link.top < view.top + 10) {
      // Only scroll the conversation. A new column can push later turns
      // below the composer even if the reference was visible before opening.
      const turn = current.closest('.knowledge-message.assistant');
      const top = turn?.getBoundingClientRect().top;
      const offset = top != null && link.bottom - top < view.height - 32
        ? top - view.top - 16
        : link.top - view.top - view.height * 0.4;
      ui.transcript.scrollTop += offset;
    }
  }
  function show(modal) {
    if (dialog.open && dialog.matches(':modal') === modal) return;
    const scroll = ui.sourceContent.scrollTop;
    if (dialog.open) dialog.close();
    if (modal) dialog.showModal();
    else dialog.show();
    ui.sourceContent.scrollTop = scroll;
  }
  wide.addEventListener('change', () => {
    if (!dialog.open || fromModal) return;
    if (document.querySelector('dialog:modal:not(#knowledge-source-dialog)')) {
      // A newly resized reader must not jump in front of an existing modal.
      leaveConversation();
    } else {
      show(!wide.matches);
      requestAnimationFrame(keepReferenceInView);
    }
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return; // Reopened during a resize or a nested navigation.
    if (current?.isConnected && !document.querySelector('dialog:modal') &&
        (dialog.contains(document.activeElement) || document.activeElement === document.body)) {
      current.focus({ preventScroll: true });
    }
    clear();
  });
  function presentSource(trigger) {
    const viaNav = nav.contains(document.activeElement);
    clear();
    fromModal = !!document.querySelector('dialog:modal:not(#knowledge-source-dialog)');
    const group = trigger?.closest('.knowledge-message.assistant, .study-replay');
    if (group) {
      const refs = [...group.querySelectorAll('a.knowledge-evidence-link, button[data-replay-source]')];
      if (refs.includes(trigger)) {
        current = trigger;
        current.setAttribute('aria-current', 'true');
        if (refs.length > 1) {
          nav.hidden = false;
          refs.forEach((reference, index) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = String(index + 1);
            button.title = reference.textContent.trim();
            button.setAttribute('aria-label', '原文 ' + (index + 1) + '，' + button.title);
            button.setAttribute('aria-pressed', String(reference === trigger));
            button.addEventListener('click', () => {
              if (!reference.isConnected) return leaveConversation();
              if (reference !== current) reference.click();
            });
            nav.append(button);
          });
        }
      }
    }
    show(!wide.matches || fromModal);
    requestAnimationFrame(keepReferenceInView);
    const selected = nav.querySelector('[aria-pressed="true"]');
    if (selected) {
      nav.scrollLeft = selected.offsetLeft - (nav.clientWidth - selected.offsetWidth) / 2;
      if (viaNav) selected.focus({ preventScroll: true });
    }
    dialog.querySelector('.knowledge-dialog-card').scrollTop = 0;
  }
  return { leaveConversation, presentSource };
}
