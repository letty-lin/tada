import {createWorkspaceDemo} from './workspace-demo.js';
import {createWorkspaceUI} from './workspaces.js';
import {downloadPhotos} from './downloads.js';
import {createPhotoControls} from './photo-controls.js';
import {icon,hydrateIcons} from "./icons.js";
import {mergePhotos,normalizeTags,getSourceViews,getFolderTree,sortGalleryPhotos} from "./library.js";
const $ = (s) => document.querySelector(s);
const imageUrl = photo => `/api/drive/files/${encodeURIComponent(photo.driveId)}/thumbnail`;
let driveStatus={configured:false,connected:false}, live=false, driveBusy=false;
let collapsedSources=new Set();
let databaseRevision=0,storageReady=false,saveQueue=Promise.resolve(),saveFailed=false,lastSaveError='';
const expandedSources=new Set();
let downloading=false;
let photos=[],collections=[],sources=[];
let activeFolder=null, activeCollection=null, query='', activeTags=new Set(), selected=new Set(), limit=48, sort='newest', compact=false, toastTimer;
const esc = (value) => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const allTags = () => [...new Set(photos.flatMap(p=>p.tags))].sort();
let saveQueueLabel='';
let saveStatusFailed=false;
function setSaveStatus(text,failed=false){saveQueueLabel=text;saveStatusFailed=failed;const el=$('#save-status');el.hidden=!failed||!live||!$('#team-page').hidden;el.textContent=text;el.classList.toggle('failed',failed)}
function librarySnapshot(){return {photos,collections,sources,collapsedSources:[...collapsedSources]}}
function save(){
 const snapshot=JSON.parse(JSON.stringify(librarySnapshot()));
 if(!live||!storageReady||saveFailed)return Promise.resolve();
 saveQueue=saveQueue.then(async()=>{if(saveFailed)return;try{const result=await api('/api/library',{method:'POST',body:JSON.stringify({revision:databaseRevision,data:snapshot})});databaseRevision=result.revision;setSaveStatus('')}catch(error){saveFailed=true;lastSaveError=error.message;setSaveStatus('Not saved · View details',true);toast(error.message)}});
 return saveQueue;
}
function toast(message){clearTimeout(toastTimer);$('#toast').textContent=message;$('#toast').hidden=false;toastTimer=setTimeout(()=>$('#toast').hidden=true,4200)}
function sourceViews(){return getSourceViews(sources)}
function collection(){return collections.find(c=>c.id===activeCollection)}
function filtered(){
 const term=query.toLowerCase();
 const available=new Set(sources.flatMap(s=>s.ids));
 const folderIds=activeFolder?new Set(sourceViews().find(s=>s.id===activeFolder)?.ids):null;
 const collectionIds=activeCollection?new Set(collection()?.ids):null;
 const results=photos.filter(p=>(!live||available.has(p.id))&&(!folderIds||folderIds.has(p.id))&&(!collectionIds||collectionIds.has(p.id))&&(!activeTags.size||p.tags.some(t=>activeTags.has(t)))&&(!term||[p.filename,...p.tags].some(value=>value.toLowerCase().includes(term))));
 return sortGalleryPhotos(results,sort,photo=>photo.filename,live);
}
function navigate(folder=null,id=null){activeFolder=folder;activeCollection=id;location.hash='library';selected.clear();limit=48;render();$('main').scrollTo({top:0,behavior:'smooth'})}
function renderNav(){
 $('#all-photos').classList.toggle('active',!activeFolder&&!activeCollection);
 $('#source-count').textContent=sources.length;$('#total-count').textContent=live?new Set(sources.flatMap(s=>s.ids)).size:photos.length;$('.library-actions>span:last-child').textContent=live?'Google Drive':'Signed out';
 $('#folders').innerHTML=getFolderTree(sources,expandedSources).map(s=>`<button title="${esc(s.path||s.name)}" aria-label="${esc(s.name)}" class="nav-item ${s.depth?'child-folder':''} ${activeFolder===s.id?'active':''}" style="--folder-depth:${s.depth}" data-folder="${esc(s.id)}" ${s.hasChildren?`data-folder-toggle aria-expanded="${expandedSources.has(s.id)}"`:''}><span>${icon('folder')}</span><span class="nav-text">${esc(s.name)}</span><b>${s.ids.length}</b></button>`).join('');
 $('#collections-nav').innerHTML=collections.map(c=>`<button title="${esc(c.name)}" aria-label="${esc(c.name)}" class="nav-item ${activeCollection===c.id?'active':''}" data-collection="${esc(c.id)}"><span class="collection-nav-icon">${icon('collection')}</span><span class="nav-text">${esc(c.name)}</span><b>${c.ids.length}</b></button>`).join('');
 $('#collection-cards').innerHTML=collections.slice(0,3).map(c=>{const p=photos.find(p=>c.ids.includes(p.id));return `<button class="collection-card" data-collection="${esc(c.id)}" style="background:${c.color}">${p?`<img class="collection-cover" src="${imageUrl(p,700)}" alt="" loading="lazy">`:''}<span class="collection-shade"></span><span class="tiny-label">POST COLLECTION</span><span class="collection-card-info"><strong>${esc(c.name)}</strong><small>${c.ids.length} photos · Curated by you</small></span><span class="arrow">${icon('arrow-up-right')}</span></button>`}).join('');
 $('#collection-strip').hidden=!!activeCollection||!!activeFolder||!collections.length;
 const title=collection()?.name||sourceViews().find(s=>s.id===activeFolder)?.name||'All photos';$('#breadcrumb').textContent=title;$('#library-title').textContent=title;
 $('#page-title').innerHTML=activeCollection?`${esc(title)}<span>.</span>`:activeFolder?`${esc(title)}<span>.</span>`:'All photos';
 $('#page-description').textContent=activeCollection?'A little curation goes a long way. Shape your next story here.':activeFolder?'A photographer’s perspective, all in one place.':'Every perspective, together in one place.';
 $('#collection-settings').hidden=!activeCollection;
 ['#new-collection-side'].forEach(s=>$(s).hidden=!live||!!activeCollection);
}
function renderTags(){personalControls.setTags(allTags(),activeTags)}
function toggleTag(tag){
 activeTags.has(tag)?activeTags.delete(tag):activeTags.add(tag);
 limit=48;renderTags();renderGallery();
}
function renderGallery(){const results=filtered(),visible=results.slice(0,limit);
 $('#result-count').textContent=`${results.length} ${results.length===1?'photo':'photos'}`;
 $('#gallery').classList.toggle('compact',compact);
 $('#gallery').innerHTML=visible.map((p,i)=>`<article class="photo-card ${selected.has(p.id)?'selected':''}"><div class="photo-frame" tabindex="0" role="button" aria-label="Preview ${esc(p.title)} — ${esc(p.filename)}" data-preview="${p.id}"><img src="${imageUrl(p)}" alt="${esc(p.title)}" loading="${i<8?'eager':'lazy'}"><input class="photo-check" type="checkbox" data-select="${p.id}" aria-label="Select ${esc(p.filename)}" ${selected.has(p.id)?'checked':''}><span class="preview-hint">${icon('arrow-up-right',12)} Preview</span><span class="photo-credit">${esc(p.photographer)}</span></div><div class="photo-info"><div class="photo-title-row"><strong>${esc(p.filename)}</strong><span>${esc(p.size)}</span></div><div class="photo-tags">${p.tags.map(t=>`<button class="tag" data-filter-tag="${esc(t)}">${esc(t)}</button>`).join('')}</div></div></article>`).join('');
 $('#empty').hidden=results.length>0;$('#load-more').hidden=visible.length>=results.length;$('#loaded-count').textContent=results.length?`Showing ${visible.length} of ${results.length} photos`:'';
 $('#empty-title').textContent=query?`No photos match “${query}”`:'No photos here yet';
 $('#empty-description').textContent=query?'Try a different filename or tag.':'Try another search or add photos from All photos.';
 $('#clear-filters').hidden=!!query;
 $('#filter-summary').hidden=!activeTags.size&&!query;
 $('#filter-summary').textContent=activeTags.size?`Tags: ${[...activeTags].join(' · ')}`:query?`Results for “${query}”`:'';
 renderSelection();
}
function renderSelection(){const visible=filtered().slice(0,limit);const n=visible.filter(p=>selected.has(p.id)).length;$('#select-all').checked=!!visible.length&&n===visible.length;$('#select-all').indeterminate=n>0&&n<visible.length;$('#selection-bar').hidden=!selected.size;$('#selection-count').textContent=`${selected.size} selected`;$('#remove-from-collection').hidden=!activeCollection;$('#select-label').textContent=n===visible.length&&visible.length?'All visible photos selected':'Select visible photos';document.querySelectorAll('[data-select]').forEach(el=>{el.checked=selected.has(el.dataset.select);el.closest('.photo-card').classList.toggle('selected',el.checked)})}
function render(){if(teamUI.render())return;setSaveStatus(saveQueueLabel,saveStatusFailed);renderNav();renderTags();renderGallery();const settings=location.hash.startsWith('#settings');$('#library-page').hidden=settings;$('#settings-page').hidden=!settings;$('#settings').classList.toggle('active',settings);if(settings){$('#all-photos').classList.remove('active');$('#selection-bar').hidden=true;$('#new-collection-side').hidden=true;$('#breadcrumb').textContent='Settings';renderSettings(location.hash.split('/')[1]||'connections')}hydrateIcons()}
function closeModal(){$('#modal').close()}
function modal(title,description,body,actionLabel,onSubmit,{danger=false,wide=false}={}){
 const el=$('#modal');delete el.dataset.previewId;delete el.dataset.teamPreviewId;el.onkeydown=null;el.className=wide?'photo-modal':'';$('#modal-content').innerHTML=`<form id="modal-form"><div class="modal-head"><h2>${esc(title)}</h2><button type="button" id="close-modal" aria-label="Close dialog">${icon('close')}</button></div><p class="modal-description">${esc(description)}</p>${body}<p id="modal-error" class="inline-error" role="alert"></p>${actionLabel?`<div class="modal-actions"><button type="button" id="cancel-modal">Cancel</button><button type="submit" class="${danger?'danger':'primary'}">${esc(actionLabel)}</button></div>`:''}</form>`;
 $('#close-modal').onclick=closeModal;if($('#cancel-modal'))$('#cancel-modal').onclick=closeModal;$('#modal-form').onsubmit=e=>{e.preventDefault();onSubmit?.()};hydrateIcons(el);el.showModal();
}
function newCollection(addSelection=false){const ids=addSelection?[...selected]:[];modal('Create a collection',ids.length?`Start a new story with ${ids.length} selected photos.`:'Gather photos for a post, campaign, or a little inspiration.',`<label class="field-label" for="collection-name">Collection name</label><input class="modal-input" id="collection-name" placeholder="e.g. November moments" maxlength="60" required autofocus>`, 'Create collection',()=>{const name=$('#collection-name').value.trim();if(!name){$('#modal-error').textContent='Enter a collection name.';return}if(collections.some(c=>c.name.toLowerCase()===name.toLowerCase())){$('#modal-error').textContent='A collection with this name already exists.';return}const c={id:crypto.randomUUID(),name,color:['#a4b28f','#c6ad91','#9bb8bb'][collections.length%3],ids};collections.push(c);save();closeModal();render();toast(`“${name}” created${ids.length?` with ${ids.length} photos`:''}.`)})}
function bulkTags(){modal('A few words go a long way.',`Add tags to ${selected.size} selected photos. Existing tags will be kept.`,`<label class="field-label" for="tags-input">Tags, separated by commas</label><input class="modal-input" id="tags-input" placeholder="e.g. Campaign, November, Favorites" maxlength="250" required autofocus><div class="suggested-tags">${allTags().map(t=>`<button type="button" data-suggest="${esc(t)}">+ ${esc(t)}</button>`).join('')}</div>`,'Add tags',()=>{const tags=normalizeTags($('#tags-input').value.split(','));if(!tags.length){$('#modal-error').textContent='Enter at least one tag.';return}photos.forEach(p=>{if(selected.has(p.id))tags.forEach(t=>{if(!p.tags.some(x=>x.toLowerCase()===t.toLowerCase()))p.tags.push(t)})});save();closeModal();render();toast(`Tags added to ${selected.size} photos.`)});document.querySelectorAll('[data-suggest]').forEach(b=>b.onclick=()=>{let input=$('#tags-input');const tags=input.value.split(',').map(t=>t.trim()).filter(Boolean);if(!tags.includes(b.dataset.suggest))tags.push(b.dataset.suggest);input.value=tags.join(', ');input.focus()})}
function addToCollection(){modal('Give these moments a home.',`${selected.size} selected photos · A photo can belong to multiple collections.`,`<div class="choice-list">${collections.map(c=>`<label class="collection-choice"><input type="checkbox" name="collection" value="${esc(c.id)}"><span>${esc(c.name)}</span><small>${c.ids.length} photos</small></label>`).join('')}</div><button type="button" class="new-collection" id="create-from-selection" ${activeCollection?'hidden':''}>+ Create a new collection</button>`,'Add to collections',()=>{const choices=[...document.querySelectorAll('input[name="collection"]:checked')].map(e=>e.value);if(!choices.length){$('#modal-error').textContent='Choose a collection or create a new one.';return}collections.forEach(c=>{if(choices.includes(c.id))c.ids=[...new Set([...c.ids,...selected])]});save();closeModal();render();toast(`Photos added to ${choices.length} collection${choices.length>1?'s':''}.`)});$('#create-from-selection').onclick=()=>{closeModal();newCollection(true)}}
let previewIds=[];
function preview(id,keepSequence=false){
 const p=photos.find(p=>p.id===id);if(!p)return;
 if(!keepSequence)previewIds=filtered().map(p=>p.id);
 if(!previewIds.includes(id))previewIds=[id];
 const index=previewIds.indexOf(id),focusId=$('#modal').open?document.activeElement.id:null;
 const driveLinks=p.driveId?`<div class="detail-drive-links"><a href="https://drive.google.com/file/d/${encodeURIComponent(p.driveId)}/view" target="_blank" rel="noopener noreferrer">${icon('arrow-up-right',16)} Open original in Google Drive</a>${p.sourceFolderId?`<a href="https://drive.google.com/drive/folders/${encodeURIComponent(p.sourceFolderId)}" target="_blank" rel="noopener noreferrer">${icon('folder',16)} Open source folder</a>`:''}</div>`:'';
 modal(p.title,`${p.filename} · ${p.photographer}`,`<div class="preview-navigation" aria-label="Photo navigation"><button type="button" id="previous-photo" aria-label="Previous photo" ${previewIds.length<2?'disabled':''}>← Previous</button><span aria-live="polite" aria-atomic="true">${index+1} of ${previewIds.length}</span><button type="button" id="next-photo" aria-label="Next photo" ${previewIds.length<2?'disabled':''}>Next →</button></div><img class="detail-image" src="${imageUrl(p,1400)}" alt="${esc(p.title)}"><div class="detail-meta"><span>${esc(p.date)} · ${esc(p.size)}</span><span>${p.width&&p.height?`${p.width} × ${p.height}`:'Original photo'}${p.driveId?'':' · Sample metadata'}</span></div>${driveLinks}<section class="quick-tags" aria-label="Photo tags"><label class="field-label" for="quick-tag-input">Tags</label><div class="quick-current-tags">${p.tags.map(t=>`<button type="button" class="tag" data-remove-photo-tag="${esc(t)}" aria-label="Remove tag ${esc(t)}">${esc(t)} <span aria-hidden="true">×</span></button>`).join('')||'<span class="quick-tags-empty">No tags yet</span>'}</div><div class="quick-tag-entry"><input id="quick-tag-input" class="modal-input" list="quick-tag-options" placeholder="Add tags, separated by commas" maxlength="250" autocomplete="off"><datalist id="quick-tag-options">${allTags().filter(t=>!p.tags.includes(t)).map(t=>`<option value="${esc(t)}"></option>`).join('')}</datalist><button type="button" id="quick-tag-add" class="primary">Add</button></div><div class="quick-tag-suggestions">${allTags().filter(t=>!p.tags.includes(t)).slice(0,8).map(t=>`<button type="button" data-add-photo-tag="${esc(t)}">+ ${esc(t)}</button>`).join('')}</div><span class="quick-tag-help">Enter to add · Click × to remove · Changes save automatically</span></section><div class="detail-collections">Collections: ${collections.filter(c=>c.ids.includes(id)).map(c=>esc(c.name)).join(', ')||'Not in a collection yet'}</div>`,selected.has(id)?'Deselect photo':'Select photo',()=>{selected.has(id)?selected.delete(id):selected.add(id);closeModal();renderSelection()},{wide:true});
 $('#modal').dataset.previewId=id;
 $('#previous-photo').onclick=()=>stepPreview(-1);$('#next-photo').onclick=()=>stepPreview(1);
 const updateTags=(tags,focusInput=false)=>{
  p.tags=normalizeTags(tags);activeTags=new Set([...activeTags].filter(t=>allTags().includes(t)));
  save();renderTags();renderGallery();preview(id,true);
  $(focusInput?'#quick-tag-input':'#next-photo').focus();
 };
 const addTags=()=>{const known=allTags(),tags=normalizeTags($('#quick-tag-input').value.split(',')).map(t=>known.find(k=>k.toLowerCase()===t.toLowerCase())||t);if(tags.length)updateTags([...p.tags,...tags],true)};
 $('#quick-tag-add').onclick=addTags;
 $('#quick-tag-input').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();addTags()}};
 document.querySelectorAll('[data-add-photo-tag]').forEach(b=>b.onclick=()=>updateTags([...p.tags,b.dataset.addPhotoTag]));
 document.querySelectorAll('[data-remove-photo-tag]').forEach(b=>b.onclick=()=>updateTags(p.tags.filter(t=>t!==b.dataset.removePhotoTag)));

 if(focusId&&['previous-photo','next-photo'].includes(focusId))$('#'+focusId).focus();
}
function stepPreview(direction){
 const id=$('#modal').dataset.previewId,index=previewIds.indexOf(id);
 if(index<0||previewIds.length<2)return;
 preview(previewIds[(index+direction+previewIds.length)%previewIds.length],true);
}
$('#modal').addEventListener('keydown',e=>{
 if(!$('#modal').dataset.previewId||!['ArrowLeft','ArrowRight'].includes(e.key)||e.altKey||e.ctrlKey||e.metaKey||e.target.closest('input,textarea,select,[contenteditable="true"]'))return;
 e.preventDefault();stepPreview(e.key==='ArrowRight'?1:-1);
});
function editPhotoTags(id){const p=photos.find(p=>p.id===id);modal('Edit photo tags',`${esc(p.filename)} · Add, rename, or remove tags for this photo only.`,`<label class="field-label" for="photo-tags-input">Tags, separated by commas</label><input class="modal-input" id="photo-tags-input" value="${esc(p.tags.join(', '))}" maxlength="250" autofocus><p class="settings-note">Remove all text to clear this photo’s tags.</p>`,'Save tags',()=>{const known=allTags();p.tags=[...new Set($('#photo-tags-input').value.split(',').map(t=>t.trim()).filter(Boolean).map(t=>known.find(x=>x.toLowerCase()===t.toLowerCase())||t))];activeTags=new Set([...activeTags].filter(t=>allTags().includes(t)));save();closeModal();render();preview(id);toast('Photo tags updated.')})}
function openSettings(tab='connections'){selected.clear();location.hash=`settings/${tab}`;render();$('main').scrollTo({top:0,behavior:'smooth'})}
function renderSettings(tab){
 const isTags=tab==='tags',isConnections=tab==='connections',isStorage=tab==='storage';
 const rows=isTags?allTags().map(t=>({key:t,name:t,count:photos.filter(p=>p.tags.includes(t)).length})):collections.map(c=>({key:c.id,name:c.name,count:c.ids.length}));
 $('#settings-page').innerHTML=`<div class="settings-heading"><div class="eyebrow">YOUR WORKSPACE, YOUR WAY</div><h1>Settings<span>.</span></h1><p>Keep your sources, collections, and tags in order.</p></div><nav class="settings-tabs" aria-label="Settings sections">${[['connections','Folder connections'],['collections','Collections'],['tags','Tags'],['storage','Storage & backup']].map(([key,label])=>`<a href="#settings/${key}" ${tab===key?'aria-current="page"':''}>${label}</a>`).join('')}</nav>${isConnections?connectionsMarkup():isStorage?storageMarkup():`<section class="settings-content"><h2>${isTags?'Tags':'Post collections'}</h2><p class="settings-note">${isTags?'Rename a tag across all photos, or remove it from your library. Original photos are kept.':'Rename or delete a collection. Original photos and other collections are kept.'}</p><div class="settings-list">${rows.map((r,i)=>`<div class="settings-row"><div class="settings-row-name"><input id="setting-name-${i}" value="${esc(r.name)}" maxlength="60" aria-label="${esc(r.name)} name"><small>${r.count} photos</small></div><button type="button" data-setting-save="${i}" aria-label="Save ${esc(r.name)}">${icon('check',15)} Save</button><button type="button" class="delete-setting" data-setting-delete="${i}" aria-label="Delete ${esc(r.name)}">${icon('trash',15)} Delete</button></div>`).join('')||'<p class="settings-note">Nothing here yet. Start curating in All photos.</p>'}</div><p id="settings-error" class="inline-error" role="alert"></p></section>`}`;
 hydrateIcons($('#settings-page'));if(isStorage){bindStorage();return}
 if(isConnections){bindConnections();return}
 document.querySelectorAll('[data-setting-save]').forEach(b=>b.onclick=()=>{const i=+b.dataset.settingSave,r=rows[i],name=$(`#setting-name-${i}`).value.trim();if(!name||name.includes(',')){$('#settings-error').textContent='Enter a name without commas.';return}if(rows.some((x,j)=>j!==i&&x.name.toLowerCase()===name.toLowerCase())){$('#settings-error').textContent='This name already exists.';return}if(isTags){photos.forEach(p=>p.tags=p.tags.map(t=>t===r.key?name:t));if(activeTags.delete(r.key))activeTags.add(name)}else{collections.find(c=>c.id===r.key).name=name}save();render();toast(isTags?'Tag renamed across the library.':'Collection renamed.')});
 document.querySelectorAll('[data-setting-delete]').forEach(b=>b.onclick=()=>{const r=rows[+b.dataset.settingDelete];modal(isTags?'Delete this tag?':'Delete this collection?',isTags?`“${r.name}” will be removed from ${r.count} photos. All original photos are kept.`:`“${r.name}” will be deleted. All ${r.count} original photos and their tags will stay in your library.`,'',isTags?'Delete tag':'Delete collection',()=>{if(isTags){photos.forEach(p=>p.tags=p.tags.filter(t=>t!==r.key));activeTags.delete(r.key)}else{collections=collections.filter(c=>c.id!==r.key);if(activeCollection===r.key)activeCollection=null}save();closeModal();render();toast(isTags?'Tag deleted. Original photos kept.':'Collection deleted. Original photos kept.')},{danger:true})});
}
function connectionsMarkup(){return realConnectionsMarkup()}
function bindConnections(){bindRealConnections()}
window.addEventListener('hashchange',render);
document.addEventListener('click',e=>{const folder=e.target.closest('[data-folder]');if(folder){if(folder.hasAttribute('data-folder-toggle')&&!$('.app-frame').classList.contains('sidebar-compact')){const id=folder.dataset.folder;if(activeFolder===id&&expandedSources.has(id))expandedSources.delete(id);else expandedSources.add(id)}navigate(folder.dataset.folder)}const col=e.target.closest('[data-collection]');if(col)navigate(null,col.dataset.collection);const tag=e.target.closest('[data-filter-tag]');if(tag)toggleTag(tag.dataset.filterTag);const frame=e.target.closest('[data-preview]');if(frame&&!e.target.matches('[data-select]'))preview(frame.dataset.preview)});
$('#gallery').addEventListener('change',e=>{if(e.target.matches('[data-select]')){const id=e.target.dataset.select;e.target.checked?selected.add(id):selected.delete(id);renderSelection()}});
$('#gallery').addEventListener('keydown',e=>{if(e.target.matches('[data-preview]')&&['Enter',' '].includes(e.key)){e.preventDefault();preview(e.target.dataset.preview)}});
$('#all-photos').onclick=()=>navigate();$('.brand').onclick=e=>{e.preventDefault();navigate()};
['#new-collection-side'].forEach(s=>$(s).onclick=()=>newCollection());
const personalControls=createPhotoControls({
 searchId:'search',
 onSearch:value=>{query=value;limit=48;renderGallery()},
 onTag:toggleTag,
 onClearTags:()=>{activeTags.clear();renderTags();renderGallery()},
 onSort:value=>{sort=value;renderGallery()},
 onDensity:value=>{compact=value;renderGallery()}
});
$('#personal-photo-controls').append(personalControls.element);
$('#select-all').onchange=e=>{filtered().slice(0,limit).forEach(p=>e.target.checked?selected.add(p.id):selected.delete(p.id));renderSelection()};$('#clear-selection').onclick=()=>{selected.clear();renderSelection()};
$('#load-more').onclick=()=>{limit+=48;renderGallery()};$('#bulk-tags').onclick=bulkTags;$('#add-to-collection').onclick=addToCollection;
$('#clear-filters').onclick=()=>{query='';personalControls.search.reset();activeTags.clear();navigate()};
$('#settings').onclick=()=>{if(!teamUI.settings())openSettings()};
$('#collection-settings').onclick=()=>openSettings('collections');
$('#remove-from-collection').onclick=()=>{const c=collection();const n=selected.size;c.ids=c.ids.filter(id=>!selected.has(id));selected.clear();save();render();toast(`${n} photos removed from this collection. Originals kept.`)};
$('#download').onclick=downloadOriginals;
$('#sidebar-toggle').onclick=()=>{
 const compact=$('.app-frame').classList.toggle('sidebar-compact');
 const label=compact?'Expand sidebar':'Collapse sidebar';
 $('#sidebar-toggle').setAttribute('aria-expanded',String(!compact));
 $('#sidebar-toggle').setAttribute('aria-label',label);
 $('#sidebar-toggle').title=label;
};
document.addEventListener('keydown',e=>{if(e.key==='/'&&$('#team-page').hidden&&!location.hash.startsWith('#settings')&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)&&!$('#modal').open){e.preventDefault();$('#search').focus()}if(e.key==='Escape'&&!$('#modal').open){selected.clear();renderSelection()}});
$('#modal').addEventListener('click',e=>{if(e.target===$('#modal')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeModal()}});
document.addEventListener('error',e=>{if(e.target instanceof HTMLImageElement&&!e.target.dataset.fallback){e.target.dataset.fallback='true';e.target.src='./placeholder.svg'}},true);
let workspaceDemo;
const teamUI = createWorkspaceUI({
 api:(...args)=>workspaceDemo ? workspaceDemo.api(...args) : api(...args),
 loadWorkspace,
 loadOriginal:path=>apiResponse(path),
 isDemo:()=>Boolean(workspaceDemo),esc,modal,closeModal,toast,renderPersonal:()=>{expandedSources.clear();navigate()}
});
$('#start-workspace-demo').onclick=async()=>{
 workspaceDemo ||= createWorkspaceDemo();
 teamUI.showSwitcher();
 try{await teamUI.openDemo(workspaceDemo.marketingId)}catch(error){toast(error.message)}
};
render();

function apiResponse(path,options={}) {return fetch(path,{...options,headers:{'Content-Type':'application/json',...(driveStatus.accountId?{'X-TADA-Account':driveStatus.accountId}:{}),...options.headers}})}
async function api(path,options) {const response=await apiResponse(path,options);const data=await response.json();if(!response.ok)throw new Error(data.error||'Request failed.');return data}
async function loadWorkspace(id,signal,onPreview) {
 const response=await apiResponse(`/api/workspaces/${encodeURIComponent(id)}`,{signal,headers:{Accept:'application/x-ndjson'}});
 if(!response.ok || !response.headers.get('content-type')?.startsWith('application/x-ndjson')){
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||'Unable to load this workspace.');
  return data;
 }
 let buffered='';
 for await(const chunk of response.body.pipeThrough(new TextDecoderStream())){
  buffered+=chunk;
  const lines=buffered.split('\n');
  buffered=lines.pop();
  for(const line of lines){
   const message=JSON.parse(line);
   if(message.type==='preview')onPreview(message.photos);
   if(message.type==='complete')return message.workspace;
   if(message.type==='error')throw new Error(message.message);
  }
 }
 throw new Error('Workspace loading was interrupted. Select it again to retry.');
}
function realConnectionsMarkup(){return `<section class="settings-content"><div class="source-intro"><div><h2>Google Drive</h2><p class="settings-note">Keep your folder structure. Curate your next post here.</p></div><span class="source-demo-badge">READ ONLY</span></div><div class="connection-account"><div class="connection-identity"><span class="drive-mark">${icon('drive',28)}</span><div><strong>${driveStatus.connected?esc(driveStatus.email):'Connect your photo library'}</strong><p>${driveStatus.connected?'Connected · Originals stay in Google Drive':driveStatus.configured?'Choose your Google account to get started.':'Google connection needs setup before sign-in.'}</p></div></div><div class="connection-actions">${driveStatus.connected?`<button class="primary" id="add-drive-source">${icon('plus',17)} Add folder</button><button id="disconnect-drive">${icon('logout',16)} Disconnect</button>`:driveStatus.configured?'<a class="primary" href="/auth/google">Connect Google Drive ↗</a>':'<span class="setup-badge">SETUP NEEDED</span>'}</div></div>${!driveStatus.configured?'<div class="setup-card"><h3>Google Drive setup</h3><p>The connection is built and ready for your Google app credentials. Follow the setup guide in the project to enable sign-in.</p><p>Your photos remain private. TADA requests read-only access and never moves, renames, or deletes Drive files.</p></div>':''}<div id="drive-picker" class="demo-folder-picker" hidden><h3>Add a source folder</h3><p>Paste a folder link, or choose from the folders available to your Google account.</p><label class="field-label" for="drive-folder-input">Google Drive folder link or ID</label><input id="drive-folder-input" class="modal-input" placeholder="https://drive.google.com/drive/folders/…"><label><input id="include-subfolders" type="checkbox" checked> Include subfolders</label><div id="drive-folder-list"></div><button id="more-drive-folders" hidden>More folders ↓</button><div class="picker-actions"><button id="cancel-drive-folder">Cancel</button><button id="import-drive-folder" class="primary">Add folder</button></div><p id="drive-error" class="inline-error" role="alert"></p></div>${live?sources.map(s=>`<div class="source-row"><span class="folder-symbol">${icon('folder',21)}</span><div><strong>${esc(s.name)}</strong><small>${s.syncedAt?'Updated '+new Date(s.syncedAt).toLocaleString():'Not yet refreshed'} · ${s.recursive?'Includes subfolders':'This folder only'}</small></div><span>${s.ids.length} photos</span><button data-refresh-source="${esc(s.id)}">${icon('refresh',15)} Refresh</button><button data-view-drive="${esc(s.id)}">View photos ${icon('arrow-up-right',14)}</button><button data-unlink-drive="${esc(s.id)}" class="delete-setting">${icon('trash',14)} Remove</button></div>`).join(''):''}<div class="source-guidance"><span>${icon('arrow-up-right',22)}</span><div><h3>One library. Every photographer.</h3><p>Add your main folder with subfolders included, or choose individual photographer folders. The same Drive file appears only once in All photos.</p><p>Tags and post collections are saved to the TADA database. Clearing browser data will not erase them. Originals stay in Drive.</p></div></div></section>`}
function bindRealConnections(){
 if($('#add-drive-source'))$('#add-drive-source').onclick=async()=>{$('#drive-picker').hidden=false;$('#drive-folder-list').replaceChildren();try{await loadDriveFolders()}catch(e){$('#drive-error').textContent=e.message}};
 $('#cancel-drive-folder').onclick=()=>$('#drive-picker').hidden=true;
 $('#import-drive-folder').onclick=async()=>{const id=$('#drive-folder-input').value,recursive=$('#include-subfolders').checked;const button=$('#import-drive-folder');button.disabled=true;button.textContent='Loading photos…';try{await importFolder(id,recursive);render();toast('Folder added. Your originals stay in Drive.')}catch(e){$('#drive-error').textContent=e.message;button.disabled=false;button.textContent='Add folder'}};
 if($('#disconnect-drive'))$('#disconnect-drive').onclick=()=>modal('Disconnect Google Drive?','This ends your Google session. Originals stay in Drive, and your saved tags and collections remain in the database.','','Disconnect',async()=>{try{await saveQueue;await api('/api/drive/disconnect',{method:'POST'});closeModal();location.reload()}catch(e){toast(e.message)}});
 document.querySelectorAll('[data-refresh-source]').forEach(b=>b.onclick=async()=>{const source=sources.find(s=>s.id===b.dataset.refreshSource);b.disabled=true;b.textContent='Refreshing…';try{await importFolder(source.driveId,source.recursive);render();toast('Source refreshed.')}catch(e){b.disabled=false;b.textContent='Refresh';toast(e.message)}});
 document.querySelectorAll('[data-view-drive]').forEach(b=>b.onclick=()=>navigate(b.dataset.viewDrive));
 document.querySelectorAll('[data-unlink-drive]').forEach(b=>b.onclick=()=>{const source=sources.find(s=>s.id===b.dataset.unlinkDrive);modal('Remove this source?',`Remove “${source.name}” from browsing. Tags and collections are kept, and original files in Google Drive are untouched.`,'','Remove source',()=>{sources=sources.filter(s=>s.id!==source.id);if(activeFolder===source.id||source.children?.some(c=>c.id===activeFolder))activeFolder=null;save();closeModal();render()},{danger:true})});
}
async function loadDriveFolders(pageToken=''){const data=await api('/api/drive/folders'+(pageToken?'?pageToken='+encodeURIComponent(pageToken):''));$('#drive-folder-list').insertAdjacentHTML('beforeend',(data.files||[]).map(f=>`<button type="button" class="drive-folder-option" data-drive-folder="${esc(f.id)}">${icon('folder',16)} ${esc(f.name)}</button>`).join(''));document.querySelectorAll('[data-drive-folder]').forEach(b=>b.onclick=()=>{$('#drive-folder-input').value=b.dataset.driveFolder});$('#more-drive-folders').hidden=!data.nextPageToken;$('#more-drive-folders').onclick=()=>loadDriveFolders(data.nextPageToken).catch(e=>$('#drive-error').textContent=e.message)}
async function importFolder(folderId,recursive){if(driveBusy)throw new Error('Wait for the current source to finish loading.');driveBusy=true;try{const data=await api('/api/drive/index',{method:'POST',body:JSON.stringify({folderId,recursive})});const incoming=data.files.map(f=>({id:'drive-'+f.id,driveId:f.id,title:f.name,filename:f.name,photographer:f.sourcePath,sourcePath:f.sourcePath,sourceFolderId:f.sourceFolderId,size:f.size?`${(Number(f.size)/1048576).toFixed(1)} MB`:'—',date:f.modifiedTime?.slice(0,10)||'',modifiedTime:f.modifiedTime,width:f.imageMediaMetadata?.width,height:f.imageMediaMetadata?.height,tags:[],canDownload:f.capabilities?.canDownload!==false}));photos=mergePhotos(photos,incoming);const source={id:'drive-'+data.folder.id,driveId:data.folder.id,name:data.folder.name,path:data.folder.name,recursive,ids:incoming.map(p=>p.id),children:(data.folders||[]).filter(f=>f.id!==data.folder.id).map(f=>({id:'drive-'+f.id,name:f.name,path:f.path,ids:incoming.filter(p=>p.sourceFolderId===f.id||p.sourcePath.startsWith(f.path+' / ')).map(p=>p.id)})),syncedAt:data.syncedAt};sources=sources.filter(s=>s.id!==source.id);sources.push(source);await save();if(saveFailed)throw new Error(lastSaveError)}finally{driveBusy=false}}
async function downloadOriginals(){
 if(downloading)return;
 const chosen=photos.filter(photo=>selected.has(photo.id)).map(photo=>({...photo,name:photo.filename}));
 if(!chosen.length)return;
 const button=$('#download');
 downloading=true;button.disabled=true;
 try{
  await downloadPhotos(chosen,photo=>apiResponse(`/api/drive/files/${encodeURIComponent(photo.driveId)}/download`));
  for(const photo of chosen)selected.delete(photo.id);
  if(!$('#library-page').hidden)renderSelection();
 }catch(error){toast(error.message)}
 finally{downloading=false;button.disabled=false;}
}
$('#mode-switch').onclick=()=>openSettings('connections');
async function bootstrap(){
 $('#startup-status').hidden=false;$('.app-frame').inert=true;
 try{
  driveStatus=await api('/api/drive/status');
  $('#start-workspace-demo').hidden=!driveStatus.workspaceDemo;
  if(driveStatus.connected){
   live=true;teamUI.showSwitcher();const avatar=$('.avatar');avatar.hidden=false;avatar.textContent=driveStatus.email.slice(0,2).toUpperCase();avatar.title=driveStatus.email;
   const stored=await api('/api/library');databaseRevision=stored.revision;
   const data=stored.data;
   if(data){photos=data.photos;collections=data.collections;sources=data.sources;if(Array.isArray(data.collapsedSources))collapsedSources=new Set(data.collapsedSources)}
   storageReady=true;saveFailed=false;
   setSaveStatus('');
   for(const source of [...sources]){try{await importFolder(source.driveId,source.recursive)}catch(e){toast(e.message)}}
   await saveQueue;
  }else{openSettings('connections')}
  render();
 }catch(error){toast(error.message||'Unable to open the library. Please try again.');if(live){storageReady=false;setSaveStatus('Storage unavailable · Retry',true);photos=[];collections=[];sources=[];render()}}
 finally{$('.app-frame').inert=false;$('#startup-status').hidden=true;hydrateIcons()}
}

bootstrap();

function storageMarkup(){return `<section class="settings-content">${saveFailed?`<p class="storage-error" role="alert">${esc(lastSaveError)} Your latest changes have not been saved to the database.</p>`:''}<div class="storage-card"><div class="storage-card-icon">${icon('database',24)}</div><div><h2>${live?'Your library has a home':'Library storage'}</h2><p>Tags, Collections, and source folders are saved in the TADA database, under your Google account. Your photo originals stay in Drive.</p><p>Clearing cookies or browser storage may sign you out. Sign in with the same Google account to restore your saved library.</p><p class="settings-note">${driveStatus.storage==='hosted'?'Your library is saved securely online and follows your Google account.':'This local preview saves its database on the computer running Studio.'}</p></div></div>${live?`<div class="storage-actions"><a class="primary" href="/api/library/export" download>${icon('download',16)} Download library backup</a><button id="reload-library" class="filter-button">${icon('refresh',16)} Reload from database</button></div><p class="settings-note">The backup includes your organization and photo metadata, not image files or Google credentials. Keep a copy somewhere safe.</p>`:'<p class="settings-note">Connect Google Drive to start saving your library. Each account starts with its own empty library.</p>'}</section>`}
function bindStorage(){if($('#reload-library'))$('#reload-library').onclick=()=>{modal('Reload saved library?','This reloads the saved tags, collections, and source folders. Any unsaved changes in this tab will be discarded.','','Reload library',async()=>{await saveQueue;closeModal();location.reload()})}}
$('#save-status').onclick=()=>openSettings('storage');
