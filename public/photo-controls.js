import {createPhotoSearch} from './photo-search.js';

export function createPhotoControls({searchId, onSearch, onTag, onClearTags, onSort, onDensity}) {
  const element = document.createElement('div');
  element.className = 'photo-controls';
  element.append(document.querySelector('#photo-controls-template').content.cloneNode(true));
  const get = selector => element.querySelector(selector);
  const search = createPhotoSearch(searchId, onSearch);
  get('.photo-toolbar').prepend(search.form);

  const tagButton = get('#tag-filter');
  const tagPanel = get('#filter-panel');
  const tagList = get('#filter-tags');
  const tagCount = get('#tag-filter-count');
  const clearTags = get('#clear-tags');
  const sortButton = get('#sort-trigger');
  const sortMenu = get('#sort-menu');
  const sortLabel = get('#sort-label');
  const sortOptions = [...sortMenu.querySelectorAll('[data-sort]')];
  const comfortable = get('#comfortable');
  const compact = get('#compact');

  if (searchId !== 'search') {
    for (const node of element.querySelectorAll('[id]')) {
      if (node !== search.input) node.id = `team-${node.id}`;
    }
    get('.photo-toolbar').id = 'team-photo-toolbar';
  } else {
    get('.photo-toolbar').id = 'personal-photo-toolbar';
  }
  tagButton.setAttribute('aria-controls', tagPanel.id);
  sortButton.setAttribute('aria-controls', sortMenu.id);

  function showMenu(button, menu, show) {
    menu.hidden = !show;
    button.setAttribute('aria-expanded', String(show));
  }
  function closeMenus() {
    showMenu(tagButton, tagPanel, false);
    showMenu(sortButton, sortMenu, false);
  }

  tagButton.onclick = () => {
    showMenu(sortButton, sortMenu, false);
    showMenu(tagButton, tagPanel, tagPanel.hidden);
  };
  clearTags.onclick = onClearTags;
  tagList.onclick = event => {
    const choice = event.target.closest('[data-tag-choice]');
    if (choice) {
      const tag = choice.dataset.tagChoice;
      onTag(tag);
      [...tagList.children].find(button => button.dataset.tagChoice === tag)?.focus();
    }
  };

  function setTags(tags, selected) {
    tagCount.textContent = selected.size || '';
    clearTags.disabled = !selected.size;
    tagList.replaceChildren(...tags.map(tag => {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.className = 'tag-choice';
      choice.classList.toggle('active', selected.has(tag));
      choice.setAttribute('aria-pressed', String(selected.has(tag)));
      choice.dataset.tagChoice = tag;
      choice.textContent = tag;
      return choice;
    }));
    if (!tags.length) tagList.textContent = 'No tags yet';
  }

  function openSort() {
    showMenu(tagButton, tagPanel, false);
    showMenu(sortButton, sortMenu, true);
    sortOptions.find(option => option.getAttribute('aria-checked') === 'true').focus();
  }
  sortButton.onclick = () => sortMenu.hidden ? openSort() : closeMenus();
  sortButton.onkeydown = event => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      openSort();
    }
  };
  sortOptions.forEach(option => option.onclick = () => {
    sortLabel.textContent = option.textContent.trim();
    for (const item of sortOptions) item.setAttribute('aria-checked', String(item === option));
    closeMenus();
    onSort(option.dataset.sort);
    sortButton.focus();
  });
  sortMenu.onkeydown = event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = sortOptions.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? sortOptions.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + sortOptions.length) % sortOptions.length;
    sortOptions[next].focus();
  };
  element.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || tagPanel.hidden && sortMenu.hidden) return;
    const trigger = sortMenu.hidden ? tagButton : sortButton;
    event.stopPropagation();
    closeMenus();
    trigger.focus();
  });
  document.addEventListener('click', event => {
    const path = event.composedPath();
    if (!path.includes(sortButton.parentNode)) showMenu(sortButton, sortMenu, false);
    if (!path.includes(tagButton) && !path.includes(tagPanel)) showMenu(tagButton, tagPanel, false);
  });

  function chooseDensity(isCompact) {
    for (const [button, active] of [[comfortable, !isCompact], [compact, isCompact]]) {
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    onDensity(isCompact);
  }
  comfortable.onclick = () => chooseDensity(false);
  compact.onclick = () => chooseDensity(true);

  return {element, search, setTags, closeMenus};
}
