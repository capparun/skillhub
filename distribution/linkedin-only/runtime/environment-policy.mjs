// Local planning/reporting never starts a browser service. Orchestrators need
// readiness before their shorter child-command deadlines begin.
const orchestrators=new Set(['account-inspect','execute','task-execute','search-plan','task-resume','task-continue','task-company-people','salesnav-account-check','salesnav-filter-options','salesnav-account-search','salesnav-lead-search','salesnav-search-page','salesnav-account-read','salesnav-lead-read','salesnav-batch']);
const browserActions=new Set(['open','eval','state','scroll','click','type','fill','select','keys','back','frames','screenshot','find','get','hover','focus','dblclick','check','uncheck','upload','drag']);
export function requiresEnvironment({site,name,browser=false,args=[]}) {
 if(args.includes('--help')||args.includes('-h'))return false;
 // Recovery needs a live session inventory within the same bridge lifetime.
 if(site==='hunter-linkedin' && name==='review-account')
  return args.some(arg=>arg==='--acknowledge-interrupted-url'||arg.startsWith('--acknowledge-interrupted-url='));
 if(site==='profile')return name==='list';
 if(site==='browser')return browserActions.has(name)||(name==='tab'&&['new','select'].includes(args[args.indexOf('tab')+1]));
 return ['linkedin','hunter-linkedin'].includes(site)&&(browser===true||(site==='hunter-linkedin'&&orchestrators.has(name)));
}
