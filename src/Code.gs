function doGet(){
  return HtmlService.createTemplateFromFile('Index').evaluate().setTitle('Santa Mail — Тайная почта').addMetaTag('viewport','width=device-width, initial-scale=1, viewport-fit=cover');
}
function include_(name){return HtmlService.createHtmlOutputFromFile(name).getContent();}
/** Single public endpoint. All other server helpers end in underscore. */
function rpc(action,data,token){
  try {
    const run=()=>service_().dispatch(action,data,token);
    return {ok:true,data:action==='state'?run():locked_(run)};
  } catch(e) {
    // Never send stack traces, sheet IDs or other internal metadata to participants.
    return {ok:false,error:e.publicMessage||'Не удалось связаться с почтой. Попробуй ещё раз.'};
  }
}
function onOpen(){
  SpreadsheetApp.getUi().createMenu('Santa Mail').addItem('1. Настроить хранилище','initializeGame_').addItem('2. Добавить участников','addParticipants_').addItem('Восстановить доступ участника','reissueInvite_').addToUi();
}
function initializeGame_(){
  const book=SpreadsheetApp.getActiveSpreadsheet();
  if(!book)throw new Error('Open the bound spreadsheet.');
  locked_(()=>{initStorage_(book);PropertiesService.getScriptProperties().setProperty(SHEET_KEY_,book.getId());});
  SpreadsheetApp.getUi().alert('Хранилище настроено. Не предоставляй участникам доступ к этой таблице.');
}
function addParticipants_(){
  const ui=SpreadsheetApp.getUi(), answer=ui.prompt('Новые участники','Введи уникальные имена через запятую или точку с запятой.',ui.ButtonSet.OK_CANCEL);
  if(answer.getSelectedButton()!==ui.Button.OK)return;
  const names=answer.getResponseText().split(/[,;\n]/).map(s=>s.trim()).filter(Boolean);
  if(!names.length)return;
  try{const invites=locked_(()=>service_().provision(names));showInvites_(invites);}catch(e){ui.alert(e.publicMessage||'Сначала настрой хранилище.');}
}
function reissueInvite_(){
  const ui=SpreadsheetApp.getUi(),a=ui.prompt('Восстановить доступ','Имя участника. Старый пароль или ключ и все сессии будут отключены.',ui.ButtonSet.OK_CANCEL);
  if(a.getSelectedButton()!==ui.Button.OK)return;
  try{showInvites_([locked_(()=>service_().reissue(a.getResponseText()))]);}catch(e){ui.alert(e.publicMessage||'Не удалось восстановить доступ.');}
}
function showInvites_(invites){
  const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const content='<h2>Личные приглашения</h2><p>Отправь каждому только его код. После активации код больше не действует. Не публикуй общий список.</p><textarea style="width:98%;height:270px;font:14px monospace" readonly>'+esc(invites.map(x=>x.name+': '+x.invite).join('\n'))+'</textarea><p>Коды показываются только здесь. Если код потерян, используй восстановление доступа.</p>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(content).setWidth(600).setHeight(420),'Santa Mail');
}
