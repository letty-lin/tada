import test from 'node:test';
import assert from 'node:assert/strict';
import {fileId,parentQuery,indexFolder,FOLDER_MIME} from '../src/drive.js';
import {mergePhotos,normalizeTags,getSourceViews,getFolderTree} from '../public/library.js';
const root='root_folder_123';
test('accepts folder links and IDs; rejects other hosts and query injection',()=>{
 assert.equal(fileId(`https://drive.google.com/drive/folders/${root}?usp=sharing`),root);
 assert.equal(fileId(root),root);
 assert.throws(()=>fileId(`https://evil.example/drive/folders/${root}`));
 assert.throws(()=>parentQuery("x' or trashed = true"));
 assert.throws(()=>fileId('https://drive.google.com/file/d/test/view'));
});
test('folder indexing paginates, recurses, skips videos, and deduplicates files',async()=>{
 const calls=[];
 const get=async(path,params)=>{calls.push({path,params});if(path.startsWith('files/'))return{id:root,name:'Root',mimeType:FOLDER_MIME};
 if(params.q.includes(root)&&!params.pageToken)return{files:[{id:'photo1',name:'one.jpg',mimeType:'image/jpeg'},{id:'subfolder_123',name:'Photographer',mimeType:FOLDER_MIME},{id:'video1',mimeType:'video/mp4'}],nextPageToken:'second'};
 if(params.pageToken)return{files:[{id:'photo2',mimeType:'image/png'}]};
 return{files:[{id:'photo1',mimeType:'image/jpeg'},{id:'photo3',mimeType:'image/jpeg'}]}};
 const result=await indexFolder({rootId:root,recursive:true,get});
 assert.deepEqual(result.files.map(f=>f.id),['photo1','photo2','photo3']);
 assert.equal(calls.length,4);assert.equal(result.files[2].sourcePath,'Root / Photographer');
});
test('nonrecursive indexing never traverses child folders',async()=>{
 let calls=0;const get=async(path)=>{calls++;return path.startsWith('files/')?{id:root,mimeType:FOLDER_MIME}:{files:[{id:'subfolder_123',mimeType:FOLDER_MIME}]}};
 assert.equal((await indexFolder({rootId:root,recursive:false,get})).files.length,0);assert.equal(calls,2);
});
test('parallel indexing bounds sibling requests and preserves traversal order across pages', async () => {
  const folders = ['folder_first', 'folder_second', 'folder_third'];
  const pending = new Map();
  const requests = [];
  const get = async (path, params) => {
    if (path.startsWith('files/')) return {id:root,name:'Root',mimeType:FOLDER_MIME};
    if (params.q.includes(root)) return {files:folders.map(id => ({id,name:id,mimeType:FOLDER_MIME}))};
    const folder = folders.find(id => params.q.includes(id));
    const key = folder + (params.pageToken || '');
    requests.push(key);
    return new Promise(resolve => pending.set(key,resolve));
  };
  const photo = id => ({id,mimeType:'image/jpeg'});
  const nextTurn = () => new Promise(resolve => setImmediate(resolve));
  const indexing = indexFolder({rootId:root,recursive:true,get,parallelFolders:2});
  await nextTurn();
  assert.deepEqual(requests,folders.slice(0,2));
  pending.get(folders[1])({files:[photo('second'),photo('shared')]});
  pending.get(folders[0])({files:[photo('first')],nextPageToken:'next'});
  await nextTurn();
  assert.deepEqual(requests,[...folders.slice(0,2),folders[0]+'next']);
  pending.get(folders[0]+'next')({files:[photo('shared')]});
  await nextTurn();
  assert.equal(requests.at(-1),folders[2]);
  pending.get(folders[2])({files:[photo('third')]});

  const result = await indexing;
  assert.deepEqual(result.folders.map(folder => folder.id),[root,...folders]);
  assert.deepEqual(result.files.map(file => file.id),['first','shared','second','third']);
  assert.equal(result.files.find(file => file.id === 'shared').sourceFolderId,folders[1]);
});
test('failed or incomplete indexing does not return a partial library',async()=>{
 const get=async(path)=>path.startsWith('files/')?{id:root,mimeType:FOLDER_MIME}:{incompleteSearch:true,files:[{id:'photo1',mimeType:'image/jpeg'}]};
 await assert.rejects(indexFolder({rootId:root,recursive:true,get}),/incomplete search/);
});
test('safety limits stop oversized imports instead of silently truncating',async()=>{
 const get=async(path)=>path.startsWith('files/')?{id:root,mimeType:FOLDER_MIME}:{files:[{id:'p1',mimeType:'image/jpeg'},{id:'p2',mimeType:'image/jpeg'}]};
 await assert.rejects(indexFolder({rootId:root,recursive:false,get,maxFiles:1}),/exceeds/);
});
test('refresh and overlapping sources preserve tags and stable IDs',()=>{
 const old=[{id:'drive-a',title:'old',tags:['Favorites']}];
 const result=mergePhotos(old,[{id:'drive-a',title:'new',tags:[]},{id:'drive-b',tags:[]}]);
 assert.equal(result.length,2);assert.equal(result[0].title,'new');assert.deepEqual(result[0].tags,['Favorites']);
 assert.deepEqual(old[0].tags,['Favorites']);
});
test('normalizing tags avoids case-insensitive duplicates and blanks',()=>assert.deepEqual(normalizeTags([' Nature ','nature','','Campaign']),['Nature','Campaign']));
test('overlapping roots and nested folders produce one sidebar entry per Drive folder',()=>{
 const nested={id:'photographer',name:'Photographer',ids:['a']};
 const sources=[{id:'parent',children:[nested,{id:'other',ids:['b']}]},{id:'photographer',ids:['a'],children:[{id:'other',ids:['b']}]}];
 const result=getSourceViews(sources);
 assert.deepEqual(result.map(s=>s.id),['parent','other','photographer']);
 assert.equal(result.find(s=>s.id==='photographer').child,undefined);
 assert.equal(result.find(s=>s.id==='other').child,true);
 assert.equal(sources[0].children[0].child,undefined);
});
test('collapsing one source hides its descendants and keeps independently added sources visible',()=>{
 const sources=[{id:'parent',children:[{id:'nested'},{id:'standalone'}]},{id:'standalone',children:[{id:'own-child'}]}];
 assert.deepEqual(getSourceViews(sources,new Set(['parent'])).map(s=>s.id),['parent','standalone','own-child']);
 assert.deepEqual(getSourceViews(sources).map(s=>s.id),['parent','nested','standalone','own-child']);
 assert.equal(sources[0].children.length,2);
});
test('folder rows start closed and expand one indented level at a time',()=>{
 const sources=[{id:'centex',name:'Centex',children:[
  {id:'day-one',path:'Centex / Day 1'},
  {id:'round-one',path:'Centex / Day 1 / Round 1',parentId:'day-one'},
  {id:'day-two',path:'Centex / Day 2',parentId:'centex'}
 ]}];
 const rows=(...ids)=>getFolderTree(sources,new Set(ids)).map(({id,depth})=>[id,depth]);
 assert.deepEqual(rows(),[['centex',0]]);
 assert.deepEqual(rows('centex'),[['centex',0],['day-one',1],['day-two',1]]);
 assert.deepEqual(rows('centex','day-one'),[['centex',0],['day-one',1],['round-one',2],['day-two',1]]);
});
