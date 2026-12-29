// Only the live, successfully resolved work can supply context. No draft mutation
// or paths taken from local storage, links, HTML inside the preview or URL tabs.
const current = new WeakMap<Document,{key:string;file:string;host:HTMLElement}>();
export function setWorkContext(doc:Document,key:string,file:string,host:HTMLElement) {
  current.set(doc,{key,file,host});
}
export function messageWithWork(key:string,text:string) {
  const work=typeof document==="undefined"?undefined:current.get(document);
  if (!work?.host.isConnected || work.key!==key || !work.file || !text || text.startsWith("/") || text.includes(work.file)) return text;
  return text+"\n\n（当前预览的作品文件 "+work.file.replace(/[\p{Cc}\p{Cf}]/gu," ").slice(0,500)+"）";
}
export function forgetWorkTabs(key:string) {
  if(typeof window!=="undefined") window.dispatchEvent(new CustomEvent("pinkie:forget-work-tabs",{detail:key}));
}