import {icon} from './icons.js';

export function driveSettingsHeading(description,esc) {
  return `<div class="source-intro"><div><h2>Google Drive</h2><p class="settings-note">${esc(description)}</p></div><span class="source-demo-badge">READ ONLY</span></div>`;
}

export function driveConnectionCard({title,description,actions,esc}) {
  return `<div class="connection-account">
    <div class="connection-identity"><span class="drive-mark">${icon('drive',28)}</span><div><strong>${esc(title)}</strong><p>${esc(description)}</p></div></div>
    ${actions ? `<div class="connection-actions">${actions}</div>` : ''}
  </div>`;
}

export function sourceFolderRow({name,description,count,actions,esc}) {
  return `<div class="source-row"><span class="folder-symbol">${icon('folder',21)}</span>
    <div><strong>${esc(name)}</strong>${description ? `<small>${esc(description)}</small>` : ''}</div>
    ${Number.isInteger(count) ? `<span>${count} ${count===1?'photo':'photos'}</span>` : ''}${actions || ''}
  </div>`;
}
