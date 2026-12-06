import {icon} from './icons.js';

export function createPhotoSearch(id, onSearch) {
  const form = document.createElement('form');
  form.className = 'search photo-search';
  form.setAttribute('role', 'search');
  form.setAttribute('aria-label', 'Photo search');
  form.innerHTML = `${icon('search')}<input type="search" autocomplete="off" placeholder="Search photos or tags" aria-label="Search photos or tags"><button type="button" class="photo-search-clear" aria-label="Clear search" title="Clear search" hidden>${icon('close', 16)}</button>`;
  const input = form.querySelector('input');
  const clear = form.querySelector('button');
  input.id = id;

  let timer;
  let composing = false;
  let applied = '';

  function apply() {
    clearTimeout(timer);
    const query = input.value.trim();
    if (query === applied) return;
    applied = query;
    onSearch(query);
  }

  function scheduleSearch() {
    clear.hidden = !input.value;
    clearTimeout(timer);
    if (composing) return;
    if (input.value.trim()) timer = setTimeout(apply, 180);
    else apply();
  }

  input.addEventListener('input', event => {
    if (!event.isComposing) scheduleSearch();
  });
  input.addEventListener('compositionstart', () => {
    composing = true;
    clearTimeout(timer);
  });
  input.addEventListener('compositionend', () => {
    composing = false;
    scheduleSearch();
  });
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || composing || event.keyCode === 229) return;
    event.preventDefault();
    apply();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!composing) apply();
  });
  clear.addEventListener('click', () => {
    input.value = '';
    scheduleSearch();
    input.focus();
  });

  return {form, input, reset() {
    clearTimeout(timer);
    composing = false;
    applied = '';
    input.value = '';
    clear.hidden = true;
  }};
}
