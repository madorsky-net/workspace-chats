'use strict';
// Generate the browser bundle at packaging time. Only pure rendering and
// token functions are bundled. The browser never runs the extension host or RPC.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const src=name=>fs.readFileSync(path.join(root,'src',name+'.js'),'utf8').replace(/\r\n/g,'\n');
const sections=JSON.parse(fs.readFileSync(path.join(root,'package.json'))).contributes.configuration;
const config=Object.assign({},...[].concat(sections).map(s=>s.properties));
function part(name,from,to='module.exports'){
 const code=src(name),start=code.indexOf(from),end=code.indexOf(to,start);
 if(start<0||end<0)throw Error('Review '+name+' before rebuilding');
 return code.slice(start,end).trimEnd()+'\n';
}
const out=[
 '// Generated locally by tools/browser-shared.cjs from Workspace Chats. Do not edit.',
 "'use strict';\nconst WC=(()=>{",
 part('catalog','const compactTokens','const validId'),
 part('catalog','function plain','function workspaceChat'),
 part('catalog','function resetCountdown'),
 part('titleEmoji','const synonyms').replace(/const defaults = require.*?;/,'const defaults = '+JSON.stringify(config['workspaceChats.titleEmojiRules'].default)+';'),
 part('usage','function escapeHtml','function usageHtml'),
 'const esc=escapeHtml;',
 part('dailyRates','const symbols','function parseQuotes'),
 part('chatUsage','const prices','async function readCodex').replace('group.calls++;','group.calls += entry.calls || 1;'),
 part('chatHover','const compactMoney'),
 part('claudeUsage','function meters','// A cursor'),
 part('usageDetails','const number').replace(/    \(credit \? '<button.*\n/,'').replaceAll('<aside>','<p class="pace">').replaceAll('</aside>','</p>'),
 // The sidebar suppresses temporary titles. The dashboard also decorates unnamed chats.
 `function dashboardEmoji(title, preview = '', rules = defaults) {
  if (title.trim() === 'New chat') return classify('', preview, parseRules(rules));
  return topicEmoji(title, preview, rules);
}`,
 'return {topicEmoji,dashboardEmoji,chatHover,summarize,detailsHtml,meters,compactTokens,conversion,costUsd,sample,count};})();',
 "if(typeof module!=='undefined')module.exports=WC;"
].join('\n');
if(/require\(|redeem-reset/.test(out))throw Error('Review generated browser code');
process.stdout.write(out);
