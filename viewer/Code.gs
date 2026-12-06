/**
 * 個人帳本 Viewer — 獨立部署版本。
 * Script Properties:
 * SOURCE_SPREADSHEET_ID: 原始交易帳本 ID（唯讀）
 * STATE_SPREADSHEET_ID: 獨立的 Viewer 狀態試算表 ID（允許寫入確認）
 * TRANSACTIONS_SHEET: 可選，預設 Transactions
 */
const ACCOUNTS_ = [
 {id:'bank-jpy',name:'Bank-JPY',currency:'JPY',aliases:['Bank-JPY','日幣銀行']},
 {id:'cash-jpy',name:'Cash-JPY',currency:'JPY',aliases:['Cash-JPY','現金（日幣）','Cash','現金']},
 {id:'wallet-jpy',name:'Wallet-JPY',currency:'JPY',aliases:['Wallet-JPY','日幣電子錢包']},
 {id:'bank-twd',name:'Bank-TWD',currency:'TWD',aliases:['Bank-TWD','台幣銀行']},
 {id:'savings-twd',name:'Savings-TWD',currency:'TWD',aliases:['Savings-TWD','台幣儲蓄帳戶']},
 {id:'cash-twd',name:'Cash-TWD',currency:'TWD',aliases:['Cash-TWD','現金（台幣）','Cash','現金']}
];
const CP_SHEET='Checkpoints', CONF_SHEET='Confirmations';
function doGet(){
 return HtmlService.createHtmlOutputFromFile('Index').setTitle('個人帳本')
  .addMetaTag('viewport','width=device-width, initial-scale=1');
}
function config(){
 const p=PropertiesService.getScriptProperties();
 const source=p.getProperty('SOURCE_SPREADSHEET_ID');
 const state=p.getProperty('STATE_SPREADSHEET_ID');
 if(!source||!state)throw new Error('請先設定 SOURCE_SPREADSHEET_ID 與 STATE_SPREADSHEET_ID');
 if(source===state)throw new Error('原始帳本與 Viewer 狀態表必須分開');
 return {source,state,tx:p.getProperty('TRANSACTIONS_SHEET')||'Transactions'};
}
function sheet(id,name){
 const s=SpreadsheetApp.openById(id).getSheetByName(name);
 if(!s)throw new Error('找不到工作表：'+name);
 return s;
}
function raw_(sheet){
 if(sheet.getLastRow()<2)return [];
 return sheet.getRange(2,1,sheet.getLastRow()-1,Math.min(13,sheet.getMaxColumns())).getValues();
}
function ts_(v){
 if(v instanceof Date){return Utilities.formatDate(v,Session.getScriptTimeZone(),'yyyy-MM-dd HH:mm:ss');}
 return String(v??'').trim().replace('T',' ').replace(/Z$/,'').slice(0,19);
}
function num_(v){const n=Number(String(v??'').replace(/,/g,''));return Number.isFinite(n)?n:null;}
function str_(v){return v===null||v===undefined?'':String(v).trim();}
function parseMeta_(v){if(!v)return null;try{const o=JSON.parse(String(v));return o&&typeof o==='object'?o:null;}catch(_){return null;}}
function txIdentity_(values){
 const bytes=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(values));
 return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/,'').slice(0,24);
}
function transactions(c){
 const txSheet = sheet(c.source, c.tx);
 const all = raw_(txSheet);
 const seen = {};
 return all.map((r,i)=>{
  const ts=ts_(r[0]),amount=num_(r[1]),cur=str_(r[2]).toUpperCase(),type=str_(r[3]).toLowerCase();
  if(!ts||amount===null||!['JPY','TWD'].includes(cur)||!['income','expense','transfer'].includes(type))return null;
  // Identity derives from transaction content; inserting rows does not change it.
  const fingerprint=txIdentity_([ts,amount,cur,type,...r.slice(4,11).map(str_)]);
  seen[fingerprint]=(seen[fingerprint]||0)+1;
  return {id:fingerprint+'-'+seen[fingerprint],timestamp:ts,amount,currency:cur,type,
   category:str_(r[4]),subcategory:str_(r[5]),payment_method:str_(r[6]),
   account:str_(r[7]),merchant:str_(r[8]),tags:str_(r[9]),note:str_(r[10]),
   meta:parseMeta_(r.length>=13?r[12]:null)};
 }).filter(Boolean);
}
function checkpoints_(c){
 // Headers: account_id | currency | at | balance (newest checkpoint per account)
 const rows=raw_(sheet(c.state,CP_SHEET)),out={};
 rows.forEach(r=>{
  const id=str_(r[0]),cur=str_(r[1]).toUpperCase(),at=ts_(r[2]),bal=num_(r[3]);
  const a=ACCOUNTS_.find(x=>x.id===id);
  if(!a||a.currency!==cur||!at||bal===null)return;
  if(!out[id]||out[id].at<at)out[id]={at,balance:bal};
 });
 return out;
}
function confirmations_(c){
 // Headers: transaction_id | from_account_id | to_account_id | updated_at
 const rows=raw_(sheet(c.state,CONF_SHEET)),out={};
 rows.forEach(r=>{const id=str_(r[0]),from=str_(r[1]),to=str_(r[2]);if(id&&from&&to)out[id]={from,to};});
 return out;
}
function loadDashboard(){
 const c=config();
 return {label:'Google Sheets',accounts:ACCOUNTS_,transactions:transactions(c),
  checkpoints:checkpoints_(c),confirmations:confirmations_(c)};
}
function assertTransfer_(t,from,to){
 if(!t||t.type!=='transfer')throw new Error('找不到可確認的轉帳');
 const norm=s=>String(s||'').toLowerCase().replace(/[\s\-_・()（）]/g,'');
 const match=raw=>ACCOUNTS_.filter(a=>a.aliases.some(x=>norm(x)===norm(raw))).find(a=>a.currency===t.currency);
 const a=match(t.account),b=match(t.merchant);
 if(!a||!b||a.id===b.id||!([a.id,b.id].includes(from)&&[a.id,b.id].includes(to))||from===to)
  throw new Error('確認方向與原交易帳戶不一致');
}
function saveConfirmation(id,from,to){
 const c=config(),t=transactions(c).find(x=>x.id===id);assertTransfer_(t,from,to);
 const lock=LockService.getScriptLock();lock.waitLock(15000);
 try{
  const s=sheet(c.state,CONF_SHEET),last=s.getLastRow();
  if(last>=2){const ids=s.getRange(2,1,last-1,1).getValues();
   const idx=ids.findIndex(row=>String(row[0])===id);
   if(idx>=0){s.getRange(idx+2,1,1,4).setValues([[id,from,to,new Date()]]);return true;}}
  s.appendRow([id,from,to,new Date()]);return true;
 }finally{lock.releaseLock();}
}
function deleteConfirmation(id){
 const c=config(),lock=LockService.getScriptLock();lock.waitLock(15000);
 try{
  const s=sheet(c.state,CONF_SHEET),last=s.getLastRow();
  if(last>=2){const ids=s.getRange(2,1,last-1,1).getValues();
   for(let i=ids.length-1;i>=0;i--)if(String(ids[i][0])===id)s.deleteRow(i+2);}
  return true;
 }finally{lock.releaseLock();}
}
/** Run ONCE after setting both IDs. Only modifies the independent state spreadsheet. */
function setupStateSheets(){
 const c=config(),ss=SpreadsheetApp.openById(c.state);
 [[CP_SHEET,['account_id','currency','at','balance']],
  [CONF_SHEET,['transaction_id','from_account_id','to_account_id','updated_at']]]
  .forEach(([name,header])=>{
   let s=ss.getSheetByName(name);
   if(!s){s=ss.insertSheet(name);s.getRange(1,1,1,header.length).setValues([header]);}
  });
}
