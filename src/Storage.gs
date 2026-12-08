const TABLES_ = ['Participants','Assignments','Messages','Sessions'];
const SHEET_KEY_ = 'SANTA_MAIL_SHEET_ID';
function initStorage_(book) {
  TABLES_.forEach(name=>{
    let sheet=book.getSheetByName(name);
    if(!sheet){ sheet=book.insertSheet(name);sheet.getRange(1,1,1,2).setValues([['id','record']]);sheet.setFrozenRows(1);sheet.getRange('A:B').setNumberFormat('@');sheet.setColumnWidth(1,260);sheet.setColumnWidth(2,560); }
    else if(sheet.getRange(1,1,1,2).getValues()[0].join('|')!=='id|record') throw new Error('Wrong sheet header: '+name);
  });
}
function sheetStore_(book){
  const sheet=table=>{if(!TABLES_.includes(table))throw new Error('Unknown table');const s=book.getSheetByName(table);if(!s)throw new Error('Initialize the game first.');return s;};
  const entries=table=>{const s=sheet(table),n=s.getLastRow();return n<2?[]:s.getRange(2,1,n-1,2).getValues().map((row,i)=>({row:i+2,record:row[1]?JSON.parse(row[1]):null})).filter(x=>x.record);};
  return {
    read:table=>entries(table).map(x=>x.record),
    insert:(table,record)=>sheet(table).appendRow([record.id,JSON.stringify(record)]),
    update:(table,record)=>{const e=entries(table).find(x=>x.record.id===record.id);if(!e)throw new Error('Missing record');sheet(table).getRange(e.row,1,1,2).setValues([[record.id,JSON.stringify(record)]]);},
    remove:(table,id)=>{const e=entries(table).find(x=>x.record.id===id);if(e)sheet(table).deleteRow(e.row);}
  };
}
function crypto_(){
  const uuid=()=>Utilities.getUuid().replace(/-/g,'').toLowerCase();
  return {id:()=>Utilities.getUuid(),token:()=>uuid()+uuid(),hash:value=>Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,value,Utilities.Charset.UTF_8).map(b=>('0'+(b&255).toString(16)).slice(-2)).join('')};
}
function service_(){
  const id=PropertiesService.getScriptProperties().getProperty(SHEET_KEY_);
  if(!id)throw new Error('Missing spreadsheet configuration');
  return createMailService_(sheetStore_(SpreadsheetApp.openById(id)),crypto_(),()=>Date.now(),photoStore_());
}
function locked_(fn){const lock=LockService.getScriptLock();lock.waitLock(15000);try{return fn();}finally{try{SpreadsheetApp.flush();}finally{lock.releaseLock();}}}


// Owner-only Drive storage. No links, original file names or Drive IDs are returned by RPC.
function photoStore_(){
  const props=PropertiesService.getScriptProperties(), key='SANTA_MAIL_PHOTO_FOLDER_ID';
  const privateOnly=f=>{const owner=f.getOwner();return !!owner&&f.getSharingAccess()===DriveApp.Access.PRIVATE&&[...f.getViewers(),...f.getEditors()].every(u=>u.getEmail()===owner.getEmail());};
  const folder=()=>{
    let id=props.getProperty(key),f;
    if(id)f=DriveApp.getFolderById(id);
    else{f=DriveApp.createFolder('Santa Mail — Private Photos');f.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);props.setProperty(key,f.getId());}
    if(!privateOnly(f))throw new Error('Photo folder is not private');
    return f;
  };
  const file=id=>{
    const f=DriveApp.getFileById(id),parent=folder().getId(),parents=f.getParents();
    let found=false;while(parents.hasNext())if(parents.next().getId()===parent)found=true;
    if(!found||!privateOnly(f))throw new Error('Invalid photo');
    return f;
  };
  return {
    save:(id,encoded)=>{
      const bytes=cleanPhotoJpeg_(Utilities.base64Decode(encoded));
      const f=folder().createFile(Utilities.newBlob(bytes,'image/jpeg',id+'.jpg'));
      if(!privateOnly(f)){f.setTrashed(true);throw new Error('Photo is not private');}
      return f.getId();
    },
    read:id=>{const f=file(id);if(f.isTrashed())throw new Error('Deleted');return Utilities.base64Encode(cleanPhotoJpeg_(f.getBlob().getBytes()));},
    remove:id=>{const f=file(id);if(!f.isTrashed())f.setTrashed(true);}
  };
}
// Accept only a single-scan baseline JPEG; discard APPn/COM segments (including EXIF,
// GPS, ICC and XMP). Reject trailing bytes or extra marker payloads in scan data.
function cleanPhotoJpeg_(bytes){
  const b=i=>bytes[i]&255, invalid=()=>{throw new Error('Invalid JPEG');};
  if(bytes.length<20||bytes.length>1048576||b(0)!==255||b(1)!==216)invalid();
  const out=bytes.slice(0,2);let i=2,frame=false;
  while(i<bytes.length){
    if(b(i)!==255||i+3>=bytes.length)invalid();
    const marker=b(i+1),n=b(i+2)*256+b(i+3),end=i+2+n;
    if(n<2||end>bytes.length)invalid();
    if(marker===192){
      if(frame||n<11||b(i+4)!==8)invalid();
      const h=b(i+5)*256+b(i+6),w=b(i+7)*256+b(i+8);
      if(!w||!h||Math.max(w,h)>1600)invalid();
      frame=true;
    }
    if(marker===218){
      if(!frame)invalid();
      for(let j=end;j<bytes.length;j++){
        if(b(j)!==255)continue;
        const next=b(++j);
        if(next===217&&j===bytes.length-1)return out.concat(bytes.slice(i));
        if(next!==0&&(next<208||next>215))invalid();
      }
      invalid();
    }
    if(marker===192||marker===196||marker===219||marker===221){
      for(let j=i;j<end;j++)out.push(bytes[j]);
    }else if(!(marker>=224&&marker<=239)&&marker!==254)invalid();
    i=end;
  }
  invalid();
}
