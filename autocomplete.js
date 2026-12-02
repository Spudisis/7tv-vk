// VK7TV — автозаполнение эмоутов в поле ввода (Twitch-стиль).
// Набрал 3+ символа слова — всплывает панель с подходящими эмоутами.
// Tab/Enter/клик — вставить, стрелки — выбор, Esc — закрыть.
// Вставка через execCommand('insertText'), чтобы фреймворк ВК
// увидел изменение текста (прямая правка DOM им игнорируется).

(() => {
  const MIN_CHARS = 3;
  const MAX_ITEMS = 10;

  let menu = null;
  let items = []; // [{name, url}]
  let rows = []; // строки панели; при переборе стрелками не пересобираются
  let selected = 0;
  let ctx = null; // {node, start, end} — участок текста, который заменяем

  const state = () => window.__vk7tv || null;

  function ensureMenu() {
    if (menu && menu.isConnected) return menu;
    menu = document.createElement('div');
    menu.className = 'vk7tv-ac vk7tv-scroll';
    // не отдаём фокус при клике по панели — иначе поле ввода закроется раньше клика
    menu.addEventListener('mousedown', (e) => e.preventDefault());
    document.body.appendChild(menu);
    return menu;
  }

  function hide() {
    if (menu) menu.style.display = 'none';
    items = [];
    rows = [];
    ctx = null;
  }

  function isOpen() {
    return menu && menu.style.display === 'block' && items.length > 0;
  }

  // Подсветка выбранной строки — только сменой класса. Раньше стрелки звали
  // render(), и десять картинок создавались заново на каждое нажатие: те,
  // что грузятся через фоновый скрипт, каждый раз заново проходили путь
  // «ошибка → blob», и строка мигала.
  function highlight() {
    rows.forEach((row, i) => row.classList.toggle('active', i === selected));
    const row = rows[selected];
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  function render() {
    const el = ensureMenu();
    el.innerHTML = '';
    rows = [];
    items.forEach((it, i) => {
      const row = document.createElement('div');
      row.className = 'vk7tv-ac-item' + (i === selected ? ' active' : '');
      rows.push(row);
      const img = document.createElement('img');
      img.src = it.url;
      img.alt = '';
      // CSP ВК режет cdn.7tv.app — перезагружаем через фоновый скрипт (blob:)
      img.addEventListener('error', () => {
        if (img.dataset.fb) return img.remove();
        img.dataset.fb = '1';
        const st = state();
        if (!st || !st.resolveEmote) return img.remove();
        st.resolveEmote(it.url).then((u) => {
          if (u) img.src = u;
          else img.remove();
        });
      });
      const span = document.createElement('span');
      span.textContent = it.name;
      row.append(img, span);
      row.addEventListener('mouseenter', () => {
        if (selected !== i) {
          selected = i;
          highlight();
        }
      });
      row.addEventListener('click', () => accept(i));
      el.appendChild(row);
    });
  }

  function position(rect) {
    const el = menu;
    el.style.visibility = 'hidden';
    el.style.display = 'block';
    const mh = el.offsetHeight;
    const mw = el.offsetWidth;
    let top = rect.top - mh - 6;
    if (top < 8) top = rect.bottom + 6;
    let left = Math.min(rect.left, window.innerWidth - mw - 8);
    if (left < 8) left = 8;
    el.style.top = top + 'px';
    el.style.left = left + 'px';
    el.style.visibility = '';
  }

  function accept(i) {
    if (state()?.autocomplete === false) return hide();
    const it = items[i];
    if (!it || !ctx || !ctx.node.isConnected) return hide();
    const sel = window.getSelection();
    const range = document.createRange();
    const len = ctx.node.nodeValue.length;
    range.setStart(ctx.node, Math.min(ctx.start, len));
    range.setEnd(ctx.node, Math.min(ctx.end, len));
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('insertText', false, it.ins + ' ');
    // полосу «Недавние» в пикере ведёт picker.js — он же слушает это событие
    document.dispatchEvent(new CustomEvent('vk7tv-used-emote', { detail: { name: it.ins } }));
    hide();
  }

  function onInput(e) {
    const st = state();
    if (!st || !st.enabled || st.autocomplete === false || !st.emoteMap.size) return hide();
    const target = e.target;
    if (!(target instanceof Element) || !target.isContentEditable) return hide();

    const sel = window.getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return hide();
    const node = sel.anchorNode;
    if (!node || node.nodeType !== Node.TEXT_NODE) return hide();

    // слово — от последнего пробела до курсора
    const offset = sel.anchorOffset;
    const m = node.nodeValue.slice(0, offset).match(/(\S+)$/);
    if (!m || m[1].length < MIN_CHARS) return hide();
    const word = m[1];
    const lower = word.toLowerCase();

    // Ищем по началу слова, поэтому смотрим одну корзину индекса — ту, что
    // на первую букву. Имена в ней уже в нижнем регистре (см. content.js).
    const bucket = (st.acIndex && st.acIndex.get(lower[0])) || [];
    const hasSep = word.includes('_');
    const matches = [];
    for (const e of bucket) {
      // имена с постфиксом (ok_bratishkinoff) не засоряют список, пока
      // не начнёшь набирать «_»: голое имя у кода есть всегда, а конкретный
      // вариант виден, как только допишешь постфикс
      if (e.alias && !hasSep) continue;
      if (e.l.startsWith(lower)) matches.push(e);
    }
    if (!matches.length) return hide();

    // точное совпадение регистра выше, потом короткие, потом по алфавиту
    matches.sort((a, b) => {
      const ax = a.n.startsWith(word) ? 0 : 1;
      const bx = b.n.startsWith(word) ? 0 : 1;
      if (ax !== bx) return ax - bx;
      if (a.n.length !== b.n.length) return a.n.length - b.n.length;
      return a.n.localeCompare(b.n);
    });

    items = matches.slice(0, MAX_ITEMS).map((e) => ({ name: e.n, url: e.u, ins: e.ins || e.n }));
    selected = 0;
    ctx = { node, start: offset - word.length, end: offset };

    const range = sel.getRangeAt(0).cloneRange();
    range.collapse(true);
    const rect = range.getBoundingClientRect();
    ensureMenu();
    render();
    position(rect);
  }

  function onKeydown(e) {
    if (state()?.autocomplete === false) return hide();
    if (!isOpen()) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopImmediatePropagation();
      selected = (selected + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
      highlight();
    } else if (e.key === 'Tab' || e.key === 'Enter') {
      e.preventDefault();
      e.stopImmediatePropagation(); // не даём ВК отправить сообщение по Enter
      accept(selected);
    } else if (e.key === 'Escape') {
      e.stopImmediatePropagation();
      hide();
    } else if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
      // курсор уходит из слова — позиция вставки устарела
      hide();
    }
  }

  // capture: true — чтобы отработать раньше обработчиков ВК
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && (changes.ignoredWords || changes.ignoredEmoteNames)) hide();
    if (area === 'sync' && changes.autocomplete?.newValue === false) hide();
  });
  document.addEventListener('input', onInput, true);
  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('focusout', hide, true);
  document.addEventListener('scroll', hide, true);
})();
