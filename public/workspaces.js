import {getSourceViews,getFolderTree,normalizeTags,sortGalleryPhotos} from './library.js';
import {icon,hydrateIcons} from './icons.js';
import {createPhotoControls} from './photo-controls.js';
import {downloadPhotos,saveDownload} from './downloads.js';
import {openCollectionDialog} from './collection-dialog.js';
import {driveConnectionCard,driveSettingsHeading,sourceFolderRow} from './settings-ui.js';

export function createWorkspaceUI({api,loadWorkspace,loadOriginal,isDemo,esc,modal,closeModal,toast,renderPersonal}) {
  const get = selector => document.querySelector(selector);
  const chooser = get('#workspace-switcher');
  const section = get('#team-page');
  const sidebar = get('#team-nav');
  const settingsButton = get('#settings');
  const openingStatus = get('#workspace-opening');
  const selectionBar = get('#team-selection-bar');
  let selected = new Set();
  let downloading = false;
  let workspace = null;
  let pendingWorkspace = null;
  let teams;
  let teamsLoadedAt = 0;
  let teamsRequest;
  let teamsError = false;
  let opening = 0;
  let refreshing = 0;
  let view = 'photos';
  let settingsTab = 'connections';
  const folderRefreshes = new Set();
  const backups = new Set();
  let visibleLimit = 48;
  let search = '';
  const activeTags = new Set();
  let sort = 'newest';
  let compact = false;
  const expandedFolders = new Set();
  let previewIds = [];
  const controls = createPhotoControls({
    searchId:'team-search',
    onSearch:value => {
      search = value;
      visibleLimit = 48;
      if (!pendingWorkspace && !section.hidden && controls.element.isConnected) renderGalleryResults();
    },
    onTag:toggleTag,
    onClearTags:() => {activeTags.clear(); updateTagFilter();},
    onSort:value => {sort = value; renderGalleryResults();},
    onDensity:value => {compact = value; renderGalleryResults();}
  });

  function apiWorkspace(id,action) {
    return api('/api/workspaces' + (id ? '/' + encodeURIComponent(id) : ''), action && {
      method:'POST',body:JSON.stringify(action)
    });
  }

  function modalTask(task) {
    return async () => {
      const button = get('#modal-form button[type=submit]');
      const error = get('#modal-error');
      if(button) button.disabled = true;
      error.textContent = '';
      try {
        await task();
      } catch(problem) {
        error.textContent = problem.message;
      } finally {
        if(button) button.disabled = false;
      }
    };
  }

  async function openWorkspace(id,summary) {
    const request = ++opening;
    pendingWorkspace?.controller.abort();
    const pending = summary && !isDemo() ? {...summary,photos:[],controller:new AbortController()} : null;
    pendingWorkspace = pending;
    openingStatus.hidden = Boolean(pending);
    openingStatus.textContent = 'Opening team workspace…';
    if (pending) {
      render();
      get('main').scrollTop = 0;
    }
    try {
      const next = pending ? await loadWorkspace(id,pending.controller.signal,photos => {
        if (request !== opening) return;
        pending.photos = photos;
        renderPendingPhotos(pending);
      }) : await apiWorkspace(id);
      if(request !== opening) return;
      pendingWorkspace = null;
      workspace = next;
      view = 'photos';
      settingsTab = 'connections';
      visibleLimit = 48;
      search = '';
      activeTags.clear();
      controls.search.reset();
      controls.closeMenus();
      expandedFolders.clear();
      selected = new Set();
      render();
      return true;
    } catch(error) {
      if (request === opening) {
        pendingWorkspace = null;
        if (pending) {
          if (workspace) render();
          else renderPersonal();
        }
        throw error;
      }
    } finally {
      if (request === opening) openingStatus.hidden = true;
    }
  }

  async function refreshWorkspace(id = workspace.id) {
    if (pendingWorkspace || !openingStatus.hidden) return;
    const currentOpening = opening;
    const request = ++refreshing;
    const next = await apiWorkspace(id);
    if(request !== refreshing || opening !== currentOpening || workspace?.id !== id) return;
    workspace = next;
    render();
  }

  async function change(action) {
    const id = workspace.id;
    await apiWorkspace(id,action);
    if(workspace?.id === id) await refreshWorkspace(id);
  }

  const menu = get('#workspace-menu');

  function closeMenu(restoreFocus = false) {
    menu.hidden = true;
    chooser.setAttribute('aria-expanded','false');
    if(restoreFocus) chooser.focus();
  }

  function renderWorkspaceMenu(focusFirst = false) {
    const current = pendingWorkspace || workspace;
    const options = teams || (current ? [current] : []);
    const focused = menu.contains(document.activeElement) ? document.activeElement.dataset.destination : undefined;
    const option = (id,label,subtitle,selected) =>
      `<button type="button" data-destination="${esc(id)}" ${selected ? 'aria-current="true"' : ''}>
        <span><strong>${esc(label)}</strong><small>${esc(subtitle)}</small></span>${selected ? icon('check') : ''}
      </button>`;
    menu.innerHTML = option('personal','Personal library','Only you',!current) +
      options.filter(team => !team.archived).map(team => option(team.id,team.name,roleLabel(team.role),current?.id === team.id)).join('') +
      (teamsError ? '<button type="button" data-destination="retry">Try loading workspaces again</button>' :
        teams ? '' : '<div class="workspace-menu-status" role="status">Loading workspaces…</div>') +
      '<button type="button" class="workspace-menu-create" data-destination="create">Create team workspace</button>' +
      options.filter(team => team.archived).map(team => option('restore:'+team.id,team.name,'Archived · Restore workspace',false)).join('');
    const buttons = [...menu.querySelectorAll('button')];
    if(focusFirst || focused) {
      (buttons.find(button=>button.dataset.destination===focused) || buttons[0]).focus({preventScroll:true});
    }
  }

  function refreshTeams(force = false) {
    if (teamsRequest && !force) return;
    teamsError = false;
    const request = apiWorkspace().then(result => {
      if (request !== teamsRequest) return;
      teams = result;
      teamsLoadedAt = Date.now();
    }, () => {
      if (request === teamsRequest) teamsError = true;
    }).finally(() => {
      if (request !== teamsRequest) return;
      teamsRequest = null;
      if (!menu.hidden) renderWorkspaceMenu();
    });
    teamsRequest = request;
  }

  function choose() {
    if(!menu.hidden) return closeMenu(true);
    if (!teams || teamsError || Date.now()-teamsLoadedAt>30_000) refreshTeams();
    menu.hidden = false;
    chooser.setAttribute('aria-expanded','true');
    renderWorkspaceMenu(true);
  }

  menu.onclick = async event => {
    const destination = event.target.closest('[data-destination]')?.dataset.destination;
    if(!destination) return;
    if (destination==='retry') {refreshTeams();renderWorkspaceMenu();return;}
    closeMenu(true);
    if (destination===((pendingWorkspace || workspace)?.id || 'personal')) return;
    if(destination === 'create') return create();
    if(destination === 'personal') {
      opening++;
      openingStatus.hidden = true;
      pendingWorkspace?.controller.abort();
      pendingWorkspace = null;
      workspace = null;
      renderPersonal();
      return;
    }
    if(destination.startsWith('restore:')) return restoreWorkspace(destination.slice('restore:'.length));
    try {await openWorkspace(destination,teams?.find(team => team.id === destination));}
    catch(error) {toast(error.message);}
  };
  menu.onkeydown = event => {
    if(event.key === 'Escape') {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...menu.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
  };
  document.addEventListener('click',event => {
    if(!event.target.closest('#workspace-menu-root')) closeMenu();
  });
  get('#workspace-menu-root').addEventListener('focusout',event => {
    if(event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) closeMenu();
  });

  function create() {
    modal('Create team workspace','Invite people and connect shared Google Drive folders after creating the workspace.',
      '<label class="field-label" for="team-name">Workspace name</label><input class="modal-input" id="team-name" autocomplete="off" maxlength="80" required autofocus>',
      'Create workspace',modalTask(async () => {
        const result = await apiWorkspace('',{name:get('#team-name').value});
        refreshTeams(true);
        if (!await openWorkspace(result.id)) return;
        view = 'settings';
        closeModal();
        render();
        addFolder();
      }));
  }

  const roleLabel = role => ({admin:'Administrator',editor:'Editor',viewer:'Viewer'})[role];
  const canEdit = () => workspace.role !== 'viewer';
  const isAdmin = () => workspace.role === 'admin';
  const destination = () => `Save to ${workspace.name} · Team members`;
  const navButton = (id,label,iconName,count,folder) => `<button type="button" title="${esc(folder?.path||label)}" aria-label="${esc(label)}" class="nav-item ${folder?.depth?'child-folder':''} ${view === id ? 'active' : ''}" style="--folder-depth:${folder?.depth||0}" data-team-view="${esc(id)}" ${folder?.hasChildren ? `data-team-toggle="${esc(folder.id)}" aria-expanded="${expandedFolders.has(folder.id)}"` : ''} ${view === id ? 'aria-current="page"' : ''}><span${iconName === 'collection' ? ' class="collection-nav-icon"' : ''}>${icon(iconName)}</span><span class="nav-text">${esc(label)}</span>${count === undefined ? '' : `<b>${count}</b>`}</button>`;
  const media = (id,kind,workspaceId=workspace.id) => isDemo() ? '/placeholder.svg' : `/api/workspaces/${encodeURIComponent(workspaceId)}/files/${encodeURIComponent(id)}/${kind}`;
  const pageHeading = (team,title) => `<section class="page-heading"><div><div class="eyebrow">TEAM WORKSPACE</div><h1>${esc(title)}</h1>
    <p>${esc(team.name)} · ${esc(roleLabel(team.role))}</p></div></section>`;

  function render() {
    const current = pendingWorkspace || workspace;
    const active = Boolean(current);
    get('.sidebar-scroll:not(#team-nav)').hidden = active;
    sidebar.hidden = !active;
    section.hidden = !active;
    const showContext = active || !get('.avatar').hidden || isDemo();
    get('#mode-switch').hidden = showContext;
    get('#team-context').hidden = !showContext;
    get('#team-context').textContent = active ? 'Team workspace' : 'Personal library';
    const demoButton = get('#start-workspace-demo');
    if(isDemo()) demoButton.hidden = active;
    get('#workspace-title').textContent = current?.name || 'Personal library';
    const chooserLabel=`Switch workspace: ${current?.name || 'Personal library'}`;
    chooser.setAttribute('aria-label',chooserLabel);
    chooser.title=chooserLabel;
    selectionBar.hidden = true;
    get('#workspace-subtitle').textContent = active ? roleLabel(current.role) : 'Only you';
    get('#workspace-icon').innerHTML = icon(active ? 'people' : 'person',20);
    settingsButton.disabled = Boolean(pendingWorkspace);
    if(!active) return false;

    get('#library-page').hidden = true;
    get('#settings-page').hidden = true;
    get('#selection-bar').hidden = true;
    get('#save-status').hidden = true;
    if (pendingWorkspace) {
      renderPendingWorkspace(pendingWorkspace);
      return true;
    }
    const source = getSourceViews(workspace.sources).find(item => 'folder:' + item.id === view);
    const collection = workspace.collections.find(item => 'collection:' + item.id === view);
    settingsButton.classList.toggle('active',view === 'settings');
    const title = view === 'settings' ? 'Settings' : source?.name || collection?.name || 'All photos';
    get('#breadcrumb').textContent = `${workspace.name} / ${title}`;

    sidebar.innerHTML = `<div class="section-label library-label">LIBRARY</div>
      ${navButton('photos','All photos','grid',workspace.photos.length)}
      <div class="section-label folder-label">SOURCE FOLDERS <span>${workspace.sources.length + (isAdmin() ? workspace.unavailableSources.length : 0)}</span></div>
      ${getFolderTree(workspace.sources,expandedFolders).map(item => navButton('folder:'+item.id,item.name,'folder',item.ids.length,item)).join('')}
      <div class="section-label collection-label">POST COLLECTIONS${canEdit() ? '<button type="button" data-team-action="collection" aria-label="Create collection"><span data-icon="plus"></span></button>' : ''}</div>
      ${workspace.collections.map(item => navButton('collection:'+item.id,item.name,'collection',item.ids.length)).join('')}`;

    const isSettings = view === 'settings';
    const searchInputFocused = document.activeElement === controls.search.input;
    const unavailable=workspace.unavailableSources;
    const hiddenCount=Array.isArray(unavailable) ? unavailable.length : unavailable;
    section.innerHTML = `${isDemo() ? '<p class="team-demo-note">Demo · Sample data. Changes reset when you reload the page.</p>' : ''}${isSettings ? settingsMarkup() : pageHeading(workspace,title) + galleryMarkup(title,hiddenCount)}`;
    if (!isSettings) {
      get('#team-photo-controls').append(controls.element);
      const tags = workspaceTags();
      for (const tag of activeTags) if (!tags.includes(tag)) activeTags.delete(tag);
      controls.setTags(tags,activeTags);
      renderGalleryResults();
      if (searchInputFocused) controls.search.input.focus({preventScroll:true});
    }
    hydrateIcons(section);
    hydrateIcons(sidebar);
    return true;
  }

  function renderPendingWorkspace(pending) {
    get('#breadcrumb').textContent = `${pending.name} / All photos`;
    sidebar.innerHTML = `<div class="section-label library-label">LIBRARY</div><div class="nav-item active" aria-current="page">${icon('grid')} All photos</div>`;
    settingsButton.classList.remove('active');
    section.innerHTML = pageHeading(pending,'All photos') + galleryMarkup('All photos');
    const pendingControls = controls.element.cloneNode(true);
    pendingControls.inert = true;
    pendingControls.classList.add('team-loading-controls');
    pendingControls.querySelector('#team-search').value = '';
    pendingControls.querySelector('.photo-search-clear').hidden = true;
    pendingControls.querySelector('#team-tag-filter-count').textContent = '';
    pendingControls.querySelector('#team-filter-panel').hidden = true;
    pendingControls.querySelector('#team-sort-menu').hidden = true;
    get('#team-photo-controls').append(pendingControls);
    hydrateIcons(section);
    get('#team-select-all').disabled = true;
    renderPendingPhotos(pending);
  }

  function renderPendingPhotos(pending) {
    const photos = sortGalleryPhotos([...pending.photos],sort,photo => photo.name);
    get('#team-photo-count').textContent = photos.length ? 'Loading more photos…' : 'Loading photos…';
    const cards = photos.length ? photos.map(photo => photoCard(photo,pending.id,true)).join('')
      : '<div class="photo-card" aria-hidden="true"><div class="photo-frame team-loading-photo"></div><div class="photo-info"></div></div>'.repeat(6);
    get('#team-gallery-results').innerHTML = `<div class="gallery${compact ? ' compact' : ''}">${cards}</div>`;
  }

  function galleryPhotos() {
    const filter = view.startsWith('folder:')
      ? getSourceViews(workspace.sources).find(item => 'folder:' + item.id === view)
      : workspace.collections.find(item => 'collection:' + item.id === view);
    const ids = filter ? new Set(filter.ids) : null;
    const term = search.toLowerCase();
    const photos = workspace.photos.filter(photo => (!ids || ids.has(photo.id)) &&
      (!activeTags.size || photo.tags.some(tag => activeTags.has(tag))) &&
      (!term || [photo.name,...photo.tags].some(value => value.toLowerCase().includes(term))));
    return sortGalleryPhotos(photos,sort,photo => photo.name);
  }

  const workspaceTags = () => [...new Set(workspace.photos.flatMap(photo => photo.tags))].sort();

  function updateTagFilter() {
    visibleLimit = 48;
    controls.setTags(workspaceTags(),activeTags);
    renderGalleryResults();
  }

  function toggleTag(tag) {
    if (activeTags.has(tag)) activeTags.delete(tag);
    else activeTags.add(tag);
    updateTagFilter();
  }

  function galleryMarkup(title,hiddenCount=0) {
    return `<section class="library-section"><div class="library-heading"><div><h2>${esc(title)}</h2><span class="photo-result-count" id="team-photo-count" role="status"></span></div><div class="library-actions"><span class="live-dot"></span><span>Google Drive</span></div></div>
      <div id="team-photo-controls"></div>
      ${hiddenCount ? '<p class="settings-note">Some folders are unavailable to your Google account. Ask for access in Drive.</p>' : ''}
      <div class="gallery-meta"><label><input type="checkbox" id="team-select-all"> <span id="team-select-label">Select visible photos</span></label></div>
      <div id="team-gallery-results"></div></section>`;
  }

  function photoCard(photo,workspaceId,loadingPreview=false) {
    const src = media(photo.id,'thumbnail',workspaceId);
    const thumbnail = `<img src="${src}" alt="${loadingPreview ? esc(photo.name) : ''}" loading="${loadingPreview ? 'eager' : 'lazy'}">`;
    const frame = loadingPreview ? `<div class="photo-frame team-loading-photo">${thumbnail}</div>`
      : `<div class="photo-frame">${thumbnail}<button type="button" class="team-photo-open" data-team-photo="${esc(photo.id)}" aria-label="Open ${esc(photo.name)}"><span class="preview-hint">${icon('arrow-up-right',12)} Preview</span></button><input type="checkbox" class="photo-check" data-team-select="${esc(photo.id)}" aria-label="Select ${esc(photo.name)}"></div>`;
    return `<article class="photo-card">${frame}
      <div class="photo-info"><div class="photo-title-row"><strong>${esc(photo.name)}</strong></div><div class="photo-tags">${photo.tags.map(tag => `<span class="tag">${esc(tag)}</span>`).join('')}</div></div>
      </article>`;
  }

  function renderGalleryResults() {
    const photos = galleryPhotos();
    get('#team-photo-count').textContent = `${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}`;
    const emptyTitle = search ? `No photos match “${esc(search)}”` : activeTags.size ? 'No photos match the selected tags' : 'No photos here yet';
    get('#team-gallery-results').innerHTML = `<div class="gallery${compact ? ' compact' : ''}">${photos.slice(0,visibleLimit).map(photo => photoCard(photo,workspace.id)).join('')}</div>
      ${photos.length > visibleLimit ? '<button type="button" data-team-action="more" class="filter-button">Load more photos</button>' : ''}
      ${photos.length ? '' : `<div class="empty"><h3>${emptyTitle}</h3>${search || activeTags.size ? '<p>Try a different filename or tag.</p>' : ''}</div>`}`;
    renderSelection();
  }

  function visibleCheckboxes() {
    return [...section.querySelectorAll('[data-team-select]')];
  }

  function renderSelection() {
    if (section.hidden || pendingWorkspace || view === 'settings') return;
    const inputs=visibleCheckboxes();
    let visibleSelected=0;
    for (const input of inputs) {
      input.checked=selected.has(input.dataset.teamSelect);
      input.closest('.photo-card').classList.toggle('selected',input.checked);
      if (input.checked) visibleSelected++;
    }
    const all=get('#team-select-all');
    all.checked=inputs.length>0 && visibleSelected===inputs.length;
    all.indeterminate=visibleSelected>0 && !all.checked;
    all.disabled=!inputs.length;
    get('#team-select-label').textContent=all.checked?'All visible photos selected':'Select visible photos';
    selectionBar.hidden=!selected.size;
    get('#team-selection-count').textContent=`${selected.size} selected`;
    for (const action of ['tags','collections']) get(`[data-team-bulk="${action}"]`).hidden=!canEdit();
    const download=get('[data-team-bulk="download"]');
    download.hidden=isDemo();
    download.disabled=downloading;
    get('#team-download-label').textContent=downloading?'Preparing download…':'Download originals';
  }

  function selectedPhotos() {
    return workspace.photos.filter(photo=>selected.has(photo.id));
  }

  async function downloadSelection() {
    if (downloading) return;
    const chosen=selectedPhotos();
    const workspaceId=workspace.id;
    const selection=selected;
    downloading=true;
    renderSelection();
    try {
      await downloadPhotos(chosen,photo=>loadOriginal(media(photo.id,'download',workspaceId)));
      for (const photo of chosen) selection.delete(photo.id);
    } catch(error) {
      toast(error.message);
    } finally {
      downloading=false;
      renderSelection();
    }
  }

  async function saveSelection(chosen,changes) {
    const id=workspace.id;
    let saved=0;
    try {
      while (saved<chosen.length) {
        const photoIds=chosen.slice(saved,saved+48).map(photo=>photo.id);
        await apiWorkspace(id,{action:'edit-photos',photoIds,...changes});
        saved+=photoIds.length;
      }
    } catch (error) {
      throw saved ? new Error(`${saved} photos updated. ${error.message}`) : error;
    } finally {
      if (saved && workspace?.id===id) await refreshWorkspace(id);
    }
  }

  function addSelectedTags() {
    const chosen=selectedPhotos();
    modal('Add tags',`${chosen.length} selected photos.`,
      '<label class="field-label" for="team-bulk-tags">Tags, separated by commas</label><input id="team-bulk-tags" class="modal-input" maxlength="250" required autofocus>',
      'Add tags',modalTask(async()=>{
        const tags=normalizeTags(get('#team-bulk-tags').value.split(','));
        if (!tags.length) throw new Error('Enter at least one tag.');
        if (tags.length>50) throw new Error('Enter up to 50 tags.');
        if (tags.some(tag=>tag.length>80)) throw new Error('Each tag must be 80 characters or fewer.');
        await saveSelection(chosen,{tags});
        closeModal();
        toast(`Tags added to ${chosen.length} selected photos.`);
      }));
  }

  function addSelectedToCollections() {
    const chosen=selectedPhotos();
    if (!workspace.collections.length) {
      toast('Create a collection from the sidebar first.');
      return;
    }
    const choices=workspace.collections.map(collection=>`<label class="collection-choice"><input type="checkbox" name="team-bulk-collection" value="${esc(collection.id)}"><span>${esc(collection.name)}</span></label>`).join('');
    modal('Add to collections',`${chosen.length} selected photos.`,
      `<div class="choice-list">${choices}</div>`,'Add to collections',modalTask(async()=>{
        const checked=[...document.querySelectorAll('[name="team-bulk-collection"]:checked')];
        if (!checked.length) throw new Error('Choose at least one collection.');
        await saveSelection(chosen,{collectionIds:checked.map(input=>input.value)});
        closeModal();
        toast('Selected photos added to the chosen collections.');
      }));
  }

  function workspaceConnections() {
    const sourceRefreshing=folderRefreshes.has(workspace.id);
    const card=driveConnectionCard({esc,title:'Shared workspace folders',description:'Members use their own Google Drive access.',
      actions:isAdmin()?`<button type="button" class="primary" data-team-action="add-folder">${icon('plus',17)} Add folder</button>`:''
    });
    const removeButton=id=>isAdmin()?`<button type="button" class="delete-setting" data-team-remove-source="${esc(id)}">${icon('trash',14)} Remove</button>`:'';
    const available=workspace.sources.map(source=>sourceFolderRow({esc,name:source.name,count:source.ids.length,
      description:source.recursive?'Includes subfolders':'This folder only',
      actions:`<button type="button" data-team-action="refresh-folders" ${sourceRefreshing?'disabled':''}>${icon('refresh',15)} Refresh</button><button type="button" data-team-action="view-folder" data-team-folder="${esc(source.id)}">View photos ${icon('arrow-up-right',14)}</button>${removeButton(source.id)}`
    }));
    const unavailable=isAdmin()?workspace.unavailableSources.map(id=>sourceFolderRow({esc,
      name:'Drive folder unavailable to your account',actions:removeButton(id)
    })):[];
    return `${driveSettingsHeading('Manage the Drive folders that appear in this workspace.',esc)}
      ${card}${[...available,...unavailable].join('')}`;
  }

  async function refreshFolders(button) {
    const destination=workspace.id;
    if(folderRefreshes.has(destination))return;
    folderRefreshes.add(destination);
    const buttons=section.querySelectorAll('[data-team-action="refresh-folders"]');
    buttons.forEach(control=>{control.disabled=true;});
    button.textContent='Refreshing…';
    try {
      await refreshWorkspace(destination);
      if (workspace?.id===destination && !pendingWorkspace) toast('Drive folders refreshed.');
    } catch(error) {
      toast(error.message);
    } finally {
      folderRefreshes.delete(destination);
      if (workspace?.id===destination && !pendingWorkspace && view==='settings' && settingsTab==='connections') render();
    }
  }

  function workspaceManagement() {
    return `<div class="workspace-settings">
      <section aria-labelledby="team-workspace-name">
        <div class="workspace-settings-row">
          <div><h2 id="team-workspace-name">Workspace name</h2><p class="workspace-settings-detail">${esc(workspace.name)}</p></div>
          <button type="button" class="filter-button" data-team-action="rename">Rename</button>
        </div>
      </section>
      <section aria-labelledby="team-workspace-members">
        <div class="workspace-settings-row">
          <div><h2 id="team-workspace-members">Members &amp; roles</h2><p class="workspace-settings-detail">Share the source folders with members in Google Drive so they can see their photos.</p></div>
          <button type="button" class="primary" data-team-action="invite">Invite member</button>
        </div>
        <ul class="workspace-member-list" role="list">
          <li class="workspace-settings-row"><div><strong>${esc(workspace.ownerEmail)}</strong><small>Administrator</small></div></li>
          ${workspace.members.map(member=>`<li class="workspace-settings-row"><div><strong>${esc(member.email)}</strong><small>${esc(roleLabel(member.role))}</small></div>
            <button type="button" class="filter-button" data-team-member="${esc(member.email)}">Edit access</button></li>`).join('')}
        </ul>
      </section>
      <section aria-labelledby="team-workspace-status">
        <div class="workspace-settings-row">
          <div><h2 id="team-workspace-status">Workspace status</h2><p id="team-archive-description" class="workspace-settings-detail">Archiving hides this workspace from members. You can restore it from the workspace switcher.</p></div>
          <button type="button" class="filter-button delete-setting workspace-archive-button" aria-describedby="team-archive-description" data-team-action="archive">Archive workspace</button>
        </div>
      </section>
    </div>`;
  }

  function organizationRows(kind) {
    if (kind==='collection') return workspace.collections.map(({id,name,ids})=>({key:id,name,count:ids.length}));
    const counts = new Map();
    for (const photo of workspace.photos) {
      for (const tag of normalizeTags(photo.tags)) {
        const key=tag.toLowerCase();
        const entry=counts.get(key) || {key:tag,name:tag,count:0};
        entry.count++;
        counts.set(key,entry);
      }
    }
    return [...counts.values()].sort((a,b)=>a.name.localeCompare(b.name));
  }

  function workspaceOrganization(kind) {
    const admin=isAdmin();
    const rows=organizationRows(kind);
    if (!rows.length) return `<p class="settings-note">${kind==='collection'?'No collections yet.':'No tags in the visible photos.'}</p>`;
    return `<div class="settings-list">${rows.map((row,index)=>`<div class="settings-row"><div class="settings-row-name">
      ${admin?`<input id="team-setting-name-${index}" value="${esc(row.name)}" maxlength="80" aria-label="${esc(row.name)} name">`:`<strong>${esc(row.name)}</strong>`}
      <small>${row.count} visible ${row.count===1?'photo':'photos'}</small></div>
      ${admin?`<button type="button" data-team-action="rename-item" data-team-index="${index}" aria-label="Save ${esc(row.name)}">${icon('check',15)} Save</button>
      <button type="button" class="delete-setting" data-team-action="delete-item" data-team-index="${index}" aria-label="Delete ${esc(row.name)}">${icon('trash',15)} Delete</button>`:''}</div>`).join('')}</div>
      <p id="team-settings-error" class="inline-error" role="alert"></p>`;
  }

  async function renameOrganizationItem(button) {
    const kind=settingsTab==='tags'?'tag':'collection';
    const index=Number(button.dataset.teamIndex);
    const row=organizationRows(kind)[index];
    const name=get(`#team-setting-name-${index}`).value.trim();
    const error=get('#team-settings-error');
    if (!name || kind==='tag' && name.includes(',')) {
      error.textContent=kind==='tag'?'Enter a tag name without commas.':'Enter a collection name.';
      return;
    }
    const payload=kind==='tag'?{tag:row.key}:{collectionId:row.key};
    button.disabled=true;
    error.textContent='';
    try {
      await change({action:`rename-${kind}`,name,...payload});
      toast(kind==='tag'?'Tag renamed.':'Collection renamed.');
    } catch(problem) {
      error.textContent=problem.message;
    } finally {
      button.disabled=false;
    }
  }

  function deleteOrganizationItem(button) {
    const kind=settingsTab==='tags'?'tag':'collection';
    const row=organizationRows(kind)[Number(button.dataset.teamIndex)];
    const scope=kind==='tag'?'The tag will be removed from every photo that uses it in this workspace.':
      'Everyone in this workspace will lose the collection. Its photos and tags stay in the library.';
    const payload=kind==='tag'?{tag:row.key}:{collectionId:row.key};
    modal(`Delete this ${kind}?`,`“${row.name}” is associated with ${row.count} visible ${row.count===1?'photo':'photos'}. ${scope} Originals stay in Google Drive.`,
      '',`Delete ${kind}`,modalTask(async()=>{
        await change({action:`delete-${kind}`,...payload});
        closeModal();
        toast(kind==='tag'?'Tag deleted.':'Collection deleted.');
      }),{danger:true});
  }

  function workspaceStorage() {
    const backingUp=backups.has(workspace.id);
    return `<div class="storage-card"><div class="storage-card-icon">${icon('database',24)}</div><div>
      <h2>Workspace storage</h2><p>Folder connections, tags, and collections are saved with this workspace. Your originals stay in Google Drive.</p></div></div>
      ${isAdmin()?`<div class="storage-actions"><button type="button" class="primary" data-team-action="backup" ${backingUp?'disabled':''}>${icon('download',16)} ${backingUp?'Preparing backup…':'Download workspace backup'}</button></div>
        <p class="settings-note">The JSON includes the connected folders, photo references, tags, and collections available to your account.</p>`:
        '<p class="settings-note">Workspace administrators can download a backup.</p>'}`;
  }

  async function downloadBackup(button) {
    const id=workspace.id;
    if(backups.has(id))return;
    backups.add(id);
    button.disabled=true;
    button.textContent='Preparing backup…';
    try {
      const data=await api(`/api/workspaces/${encodeURIComponent(id)}/backup`);
      saveDownload(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),'tada-workspace-backup.json');
    } catch(error) {
      toast(error.message);
    } finally {
      backups.delete(id);
      if(workspace?.id===id && !pendingWorkspace && view==='settings' && settingsTab==='storage')render();
    }
  }

  function settingsMarkup() {
    const tabs=[['connections','Folder connections',workspaceConnections],['collections','Collections',()=>workspaceOrganization('collection')],
      ['tags','Tags',()=>workspaceOrganization('tag')],['storage','Storage & backup',workspaceStorage]];
    if(isAdmin()) tabs.push(['workspace','Workspace',workspaceManagement]);
    const current=tabs.find(([key])=>key===settingsTab) || tabs[0];
    return `<div class="settings-heading"><h1>Settings</h1><p>${esc(workspace.name)} · ${esc(roleLabel(workspace.role))}</p></div>
      <nav class="settings-tabs" aria-label="Settings sections">${tabs.map(([key,label])=>`<button type="button" class="settings-tab" data-team-settings-tab="${key}" ${key===current[0]?'aria-current="page"':''}>${label}</button>`).join('')}</nav>
      <section class="settings-content">${current[2]()}</section>`;
  }

  function renameWorkspace() {
    modal('Rename workspace','',
      `<label class="field-label" for="team-rename">Workspace name</label><input class="modal-input" id="team-rename" autocomplete="off" maxlength="80" required autofocus value="${esc(workspace.name)}">`,
      'Save name',modalTask(async () => {
        await change({action:'rename-workspace',name:get('#team-rename').value});
        refreshTeams(true);
        closeModal();
      }));
  }

  function archiveWorkspace() {
    const {id,name} = workspace;
    modal('Archive workspace',`Archiving ${name} hides it from members. Your Drive connections, tags and collections are saved so you can restore it from the workspace switcher.`,
      '', 'Archive workspace',modalTask(async () => {
        await apiWorkspace(id,{action:'archive-workspace'});
        refreshTeams(true);
        closeModal();
        if(workspace?.id === id) {
          opening++;
          openingStatus.hidden = true;
          workspace = null;
          renderPersonal();
        }
        toast('Workspace archived.');
      }));
  }

  function restoreWorkspace(id) {
    modal('Restore workspace','Members will regain access to the workspace when you restore it.',
      '', 'Restore workspace',modalTask(async () => {
        await apiWorkspace(id,{action:'restore-workspace'});
        refreshTeams(true);
        if (!await openWorkspace(id)) return;
        view = 'settings';
        closeModal();
        render();
        toast('Workspace restored.');
      }));
  }

  async function loadDriveChoices(pageToken = '') {
    const list = get('#team-drive-choices');
    const more = get('#team-more-drive');
    if(!list || !more) return;
    more.disabled = true;
    try {
      const result = await api('/api/drive/folders' + (pageToken ? '?pageToken=' + encodeURIComponent(pageToken) : ''));
      if(list !== get('#team-drive-choices')) return;
      list.insertAdjacentHTML('beforeend',(result.files || []).map(folder =>
        `<button type="button" class="drive-folder-option" data-team-drive-choice="${esc(folder.id)}">${esc(folder.name)}</button>`
      ).join(''));
      more.hidden = !result.nextPageToken;
      more.onclick = () => loadDriveChoices(result.nextPageToken);
    } catch(error) {
      const message = get('#modal-error');
      if(message && list === get('#team-drive-choices')) message.textContent = error.message;
    } finally {more.disabled = false;}
  }

  function addFolder() {
    modal('Add Drive folder',`Add to ${workspace.name}. Members need access to the same folder in Google Drive.`,
      '<label class="field-label" for="team-drive-folder">Google Drive folder link or ID</label><input class="modal-input" id="team-drive-folder" required autofocus><label class="team-check"><input type="checkbox" id="team-recursive" checked> Include subfolders</label><button type="button" class="filter-button" id="team-more-drive">Choose from Drive</button><div class="team-drive-choices" id="team-drive-choices"></div>',
      'Add to workspace',modalTask(async () => {
        await change({action:'add-source',folderId:get('#team-drive-folder').value,recursive:get('#team-recursive').checked});
        closeModal();
      }));
    get('#team-more-drive').onclick = () => loadDriveChoices();
    if(isDemo()) void loadDriveChoices();
    get('#team-drive-choices').onclick = event => {
      const choice = event.target.closest('[data-team-drive-choice]');
      if(choice) get('#team-drive-folder').value = choice.dataset.teamDriveChoice;
    };
  }

  function memberForm(email) {
    const current = workspace.members.find(item => item.email === email);
    modal(current ? 'Edit member access' : 'Invite member',`Members will find ${workspace.name} in their workspace switcher when they sign in with this Google account. Share the folders with them separately in Drive.`,
      `<label class="field-label" for="team-member-email">Google account email</label>
       <input class="modal-input" id="team-member-email" type="email" required value="${esc(email || '')}" ${current ? 'readonly' : 'autofocus'}>
       <label class="field-label" for="team-member-role">Role</label>
       <div class="choice-list" id="team-member-role">
       <label class="collection-choice"><input type="radio" name="member-role" value="editor" ${current?.role !== 'viewer' ? 'checked' : ''}> Editor · Tags and collections</label>
       <label class="collection-choice"><input type="radio" name="member-role" value="viewer" ${current?.role === 'viewer' ? 'checked' : ''}> Viewer · Browse library</label>
       ${current ? '<label class="collection-choice"><input type="radio" name="member-role" value="remove"> Remove access</label>' : ''}</div>`,
      current ? 'Save access' : 'Add to workspace',modalTask(async () => {
        await change({action:'set-member',email:get('#team-member-email').value,role:get('#team-member-role input:checked').value});
        closeModal();
        if(!current) toast('Member added. They can find this workspace next time they sign in.');
      }));
  }

  function createCollection() {
    openCollectionDialog({
      modal,description:destination(),inputId:'team-collection-name',maxLength:80,
      collections:()=>workspace.collections,
      create:name=>change({action:'create-collection',name}),
      onCreated:closeModal
    });
  }

  function openPhoto(id,keepSequence=false) {
    const photo = workspace.photos.find(item => item.id === id);
    if(!photo) return;
    if(!keepSequence) previewIds=galleryPhotos().map(item => item.id);
    if(!previewIds.includes(id))previewIds=[id];
    const index=previewIds.indexOf(id);
    const edit=canEdit();
    const focus=get('#modal').open?document.activeElement?.id:null;
    const known=normalizeTags(workspace.photos.flatMap(item => item.tags));
    const suggestions=known.filter(tag => !photo.tags.some(value => value.toLowerCase()===tag.toLowerCase())).slice(0,8);
    const size=Number(photo.size);
    const info=[photo.modifiedTime?.slice(0,10),size>0?`${(size/1048576).toFixed(1)} MB`:null].filter(Boolean).join(' · ');
    const disabled=previewIds.length<2?'disabled':'';
    modal(photo.name,edit ? destination() : `${workspace.name} · Viewer`,
      `<div class="preview-navigation" aria-label="Photo navigation">
        <button type="button" id="team-previous" ${disabled}>← Previous</button>
        <span aria-live="polite">${index+1} of ${previewIds.length}</span>
        <button type="button" id="team-next" ${disabled}>Next →</button></div>
      <img class="detail-image" src="${media(id,'thumbnail')}" alt="${esc(photo.name)}">
      <div class="detail-meta"><span>${esc(info)}</span><span>${photo.width&&photo.height?`${esc(photo.width)} × ${esc(photo.height)}`:'Original photo'}</span></div>
      ${isDemo()?'':`<div class="detail-drive-links">
        <a href="https://drive.google.com/file/d/${encodeURIComponent(id)}/view" target="_blank" rel="noopener noreferrer">${icon('arrow-up-right',16)} Open original in Google Drive</a>
        ${photo.sourceFolderId?`<a href="https://drive.google.com/drive/folders/${encodeURIComponent(photo.sourceFolderId)}" target="_blank" rel="noopener noreferrer">${icon('folder',16)} Open source folder</a>`:''}
        <a href="${media(id,'download')}" download>Download original</a></div>`}
      <section class="quick-tags" aria-label="Photo tags">
        ${edit?'<label class="field-label" for="team-quick-tag">Tags</label>':'<div class="field-label">Tags</div>'}
        <div class="quick-current-tags">${photo.tags.map(tag => edit
          ?`<button type="button" class="tag" data-team-remove-tag="${esc(tag)}" aria-label="Remove tag ${esc(tag)}">${esc(tag)} <span aria-hidden="true">×</span></button>`
          :`<span class="tag">${esc(tag)}</span>`).join('')||'<span class="quick-tags-empty">No tags yet</span>'}</div>
        ${edit?`<div class="quick-tag-entry"><input class="modal-input" id="team-quick-tag" maxlength="250" placeholder="Add tags, separated by commas" autocomplete="off"><button type="button" class="primary" id="team-add-tag">Add</button></div>
        <div class="quick-tag-suggestions">${suggestions.map(tag => `<button type="button" data-team-add-tag="${esc(tag)}">+ ${esc(tag)}</button>`).join('')}</div>
        <span class="quick-tag-help">Enter to add · Click × to remove · Changes save automatically</span>`:''}
      </section>
      <div class="detail-collections">Collections: ${workspace.collections.filter(item => item.ids.includes(id)).map(item => esc(item.name)).join(', ')||'Not in a collection yet'}</div>
      ${edit&&workspace.collections.length?`<details class="team-collection-menu"><summary class="filter-button">Manage collections</summary><div class="choice-list">
        ${workspace.collections.map(item => `<label class="collection-choice"><input type="checkbox" data-team-photo-collection="${esc(item.id)}" ${item.ids.includes(id)?'checked':''}><span>${esc(item.name)}</span></label>`).join('')}
      </div></details>`:''}`,
      'Done',closeModal,{wide:true});
    const dialog=get('#modal');
    dialog.dataset.teamPreviewId=id;
    let saving=false;
    const move=step => {
      if(!saving&&previewIds.length>1)openPhoto(previewIds[(index+step+previewIds.length)%previewIds.length],true);
    };
    get('#team-previous').onclick=()=>move(-1);
    get('#team-next').onclick=()=>move(1);
    dialog.onkeydown=event => {
      if(event.altKey||event.ctrlKey||event.metaKey||event.target.closest('input,textarea,select,[contenteditable="true"]'))return;
      if(!['ArrowLeft','ArrowRight'].includes(event.key))return;
      event.preventDefault();
      move(event.key==='ArrowRight'?1:-1);
    };

    async function persist(changes,focusTag=false) {
      if(saving||!changes.length)return;
      const error=get('#modal-error');
      if(changes.some(action=>action.tag?.length>80)){
        error.textContent='Each tag must be 80 characters or fewer.';
        return;
      }
      saving=true;
      const workspaceId=workspace.id;
      const collectionsOpen=get('.team-collection-menu')?.open;
      const controls=[...dialog.querySelectorAll('button,input')].filter(item => !item.disabled);
      controls.forEach(item => {item.disabled=true;});
      try{
        for(const action of changes)await apiWorkspace(workspaceId,{action:'edit-photo',photoId:id,...action});
        if(workspace?.id===workspaceId)await refreshWorkspace(workspaceId);
        if(dialog.open&&dialog.dataset.teamPreviewId===id){
          openPhoto(id,true);
          if(collectionsOpen&&get('.team-collection-menu'))get('.team-collection-menu').open=true;
          if(focusTag)get('#team-quick-tag')?.focus();
        }
      }catch(problem){
        if(error.isConnected)error.textContent=problem.message;
      }finally{
        saving=false;
        controls.forEach(item => {item.disabled=false;});
      }
    }
    if(edit){
      const input=get('#team-quick-tag');
      const add=()=>void persist(normalizeTags(input.value.split(',')).map(tag => ({tag,tagOperation:'add'})),true);
      get('#team-add-tag').onclick=add;
      input.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();add();}};
      dialog.querySelectorAll('[data-team-add-tag]').forEach(button => {
        button.onclick=()=>void persist([{tag:button.dataset.teamAddTag,tagOperation:'add'}]);
      });
      dialog.querySelectorAll('[data-team-remove-tag]').forEach(button => {
        button.onclick=()=>void persist([{tag:button.dataset.teamRemoveTag,tagOperation:'remove'}]);
      });
      dialog.querySelectorAll('[data-team-photo-collection]').forEach(input => {
        input.onchange=()=>{
          const added=input.checked;
          input.checked=!added;
          void persist([{collectionId:input.dataset.teamPhotoCollection,collectionOperation:added?'add':'remove'}]);
        };
      });
    }
    if(['team-previous','team-next'].includes(focus))get('#'+focus)?.focus();
  }

  function removeSource(id) {
    const source = workspace.sources.find(item => item.id === id);
    modal('Remove folder',`Remove ${source?.name || 'this folder'} from ${workspace.name}. Originals stay in Google Drive.`,'',
      'Remove folder',modalTask(async () => {
        await change({action:'remove-source',folderId:id});
        closeModal();
      }),{danger:true});
  }

  chooser.onclick = choose;
  chooser.onkeydown = event => {
    if(event.key !== 'ArrowDown') return;
    event.preventDefault();
    if(menu.hidden) choose();
    else menu.querySelector('button')?.focus();
  };
  function navigateWorkspace(destination,folderId) {
    if(folderId&&!get('.app-frame').classList.contains('sidebar-compact')){
      if(view===destination&&expandedFolders.has(folderId))expandedFolders.delete(folderId);
      else expandedFolders.add(folderId);
    }
    if (view!==destination) selected = new Set();
    view = destination;
    visibleLimit = 48;
    render();
    get('main').scrollTo({top:0});
  }
  sidebar.onclick = event => {
    if(event.target.closest('[data-team-action="collection"]')) return createCollection();
    const target = event.target.closest('[data-team-view]');
    if(target) navigateWorkspace(target.dataset.teamView,target.dataset.teamToggle);
  };
  const actions = {
    'add-folder':addFolder,
    'refresh-folders':refreshFolders,
    'view-folder':button=>navigateWorkspace(`folder:${button.dataset.teamFolder}`),
    'rename-item':renameOrganizationItem,
    'delete-item':deleteOrganizationItem,
    backup:downloadBackup,
    rename:renameWorkspace,
    archive:archiveWorkspace,
    invite:() => memberForm(),
    more:() => {visibleLimit += 48; render();}
  };
  section.onclick = event => {
    const button = event.target.closest('button');
    if(!button || button.disabled) return;
    const {teamAction,teamPhoto,teamMember,teamRemoveSource,teamSettingsTab} = button.dataset;
    if(teamSettingsTab && teamSettingsTab!==settingsTab) {
      settingsTab=teamSettingsTab;
      render();
      section.querySelector('.settings-tab[aria-current="page"]')?.focus({preventScroll:true});
      return;
    }
    if(teamAction) actions[teamAction]?.(button);
    if(teamPhoto) openPhoto(teamPhoto);
    if(teamMember) memberForm(teamMember);
    if(teamRemoveSource) removeSource(teamRemoveSource);
  };

  section.addEventListener('change',event=>{
    const input=event.target;
    if (input.id==='team-select-all') {
      for (const checkbox of visibleCheckboxes()) {
        if (input.checked) selected.add(checkbox.dataset.teamSelect);
        else selected.delete(checkbox.dataset.teamSelect);
      }
    } else if (input.dataset.teamSelect) {
      if (input.checked) selected.add(input.dataset.teamSelect);
      else selected.delete(input.dataset.teamSelect);
    } else return;
    renderSelection();
  });
  const bulkActions={clear:()=>{selected.clear();renderSelection();},tags:addSelectedTags,
    collections:addSelectedToCollections,download:downloadSelection};
  selectionBar.addEventListener('click',event=>{
    const action=event.target.closest('[data-team-bulk]')?.dataset.teamBulk;
    if(action) bulkActions[action]();
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!selectionBar.hidden&&!get('#modal').open)bulkActions.clear();
  });

  async function openDemo(id) {
    if (!await openWorkspace(id)) return;
    view = 'settings';
    render();
  }

  return {render,openDemo,showSwitcher:() => {chooser.hidden = false;refreshTeams();},settings:() => {
    if(!workspace) return false;
    if(view!=='settings') settingsTab='connections';
    view = 'settings';
    render();
    return true;
  }};
}
