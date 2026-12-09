const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const assert = require('node:assert/strict');
const [repo, previewRoot, manifest] = process.argv.slice(2);
const real = (p) => fs.realpathSync(p);
const fixture = JSON.parse(fs.readFileSync(manifest));
const dir = real(fixture.dir);
assert.equal(path.dirname(dir), real(previewRoot));
assert.match(path.basename(dir), /^host-[\w-]+$/);
assert.equal(real(manifest), path.join(dir, 'fixture.json'));
assert.equal(real(fixture.home), path.join(dir, 'codex-home'));
assert.equal(real(fixture.folders[0]), path.join(dir, 'project'));
const samples = [
  ['Fix CI', 1500, 6],
  ['Review the sidebar layout', 38200, 33],
  ['Investigate why nightly backup notifications arrive twice on weekends', 1270000, 165],
  ['Compare dashboard rendering before and after the theme update', 540000, 1560],
];
async function seed() {
  const state = fs.readdirSync(fixture.home).find(f => /^state_\d+\.sqlite$/.test(f));
  const db = new DatabaseSync(path.join(fixture.home, state));
  const sampleIds = [];
  try {
    db.exec('PRAGMA busy_timeout=5000');
    const base = db.prepare('SELECT * FROM threads WHERE id=?').get(fixture.ids[0]);
    assert.equal(path.toNamespacedPath(real(base.cwd)).toLowerCase(), path.toNamespacedPath(real(fixture.folders[0])).toLowerCase());
    const sessions = path.join(fixture.home, 'sessions') + path.sep;
    assert.ok(real(base.rollout_path).startsWith(sessions));
    const template = fs.readFileSync(base.rollout_path, 'utf8').trim().split(/\r?\n/).map(JSON.parse);
    for (const [title, count, minutes] of samples) {
      const hash = createHash('sha256').update(fixture.ids[0]+title).digest('hex');
      const id = [hash.slice(0,8),hash.slice(8,12),'4'+hash.slice(13,16),'a'+hash.slice(17,20),hash.slice(20,32)].join('-');
      sampleIds.push(id);
      if (db.prepare('SELECT id FROM threads WHERE id=?').get(id)) continue;
      const ms = Date.now() - minutes*60000, unix = Math.floor(ms/1000), stamp = new Date(ms).toISOString();
      const day = path.join(sessions, ...stamp.slice(0,10).split('-'));
      fs.mkdirSync(day,{recursive:true});
      const file = path.join(day, 'rollout-'+stamp.slice(0,19).replace(/:/g,'-')+'-'+id+'.jsonl');
      const turn = randomUUID();
      const events = structuredClone(template);
      for (const event of events) {
        event.timestamp = stamp;
        const p = event.payload;
        if (event.type === 'session_meta') Object.assign(p,{id, timestamp:stamp});
        if (p.turn_id) p.turn_id = turn;
        if (p.started_at) p.started_at = unix;
        if (p.completed_at) p.completed_at = unix;
        if (p.type === 'user_message') p.message = title;
        if (p.role === 'user') p.content = [{type:'input_text',text:title}];
        if (p.type === 'token_count') {
          for (const usage of [p.info.total_token_usage,p.info.last_token_usage]) Object.assign(usage,{input_tokens:count-32,total_tokens:count});
        }
      }
      fs.writeFileSync(file,events.map(e=>JSON.stringify(e)).join('\n')+'\n',{flag:'wx'});
      try {
        db.prepare('INSERT INTO threads (id,rollout_path,created_at,updated_at,source,model_provider,cwd,title,sandbox_policy,approval_mode,has_user_event,first_user_message,preview,name,recency_at,recency_at_ms,created_at_ms,updated_at_ms,tokens_used) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(id,file,unix,unix,base.source,base.model_provider,base.cwd,title,base.sandbox_policy,base.approval_mode,1,title,title,title,unix,ms,ms,ms,count);
      } catch (error) { fs.unlinkSync(file); throw error; }
    }
  } finally { db.close(); }
  process.env.CODEX_HOME = fixture.home;
  const { Codex } = require(path.resolve(repo,'src/rpc'));
  const client = new Codex(fixture.official,'0.1.0');
  try {
    const chats = await client.list([fixture.folders[0]]);
    const ids = new Set(chats.map(c=>c.id));
    for(const id of sampleIds) assert.ok(ids.has(id), 'Preview chat is missing from Codex');
    assert.ok(!ids.has(fixture.ids[2]),'Neighboring project leaked into preview');
    console.log('Codex returned '+chats.length+' project chats, including '+samples.map(s=>s[0]).join(' | '));
  } finally { client.close(); }
}
seed().catch(error=>{console.error(error);process.exitCode=1;});