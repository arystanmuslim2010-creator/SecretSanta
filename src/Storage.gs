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
  return createMailService_(sheetStore_(SpreadsheetApp.openById(id)),crypto_(),()=>Date.now());
}
function locked_(fn){const lock=LockService.getScriptLock();lock.waitLock(15000);try{return fn();}finally{try{SpreadsheetApp.flush();}finally{lock.releaseLock();}}}
