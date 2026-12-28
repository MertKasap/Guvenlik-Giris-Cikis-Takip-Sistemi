const commonTabs=['overview','visits','entry','qr','reports'];
const adminTabs=['archive','audit','staff'];
export function allowedDashboardTabs(role){
  return role==='admin'?[...commonTabs,...adminTabs]:commonTabs;
}
export function resolveDashboardTab(pathname,role){
  const tab=String(pathname||'/').split('/').filter(Boolean)[0]||'overview';
  return allowedDashboardTabs(role).includes(tab)?tab:'overview';
}
export function routeForTab(tab){
  return tab==='overview'?'/':'/'+tab;
}
