import {cli,Strategy} from '@jackwener/opencli/registry';
import {sectionOutput} from './lib/section-read.js';
import {readEducation} from './lib/education-reader.js';

cli({
  site: 'hunter-linkedin',
  name: 'profile-education',
  description: '读取 LinkedIn 主页的 /details/education/ 锚点页，返回结构化教育经历（学校、学位、时间）',
  domain: 'www.linkedin.com',
  access: 'read',
  browser: true,
  defaultWindowMode: 'background',
  navigateBefore: false, // readEducation opens the exact education URL and verifies its identity.
  strategy: Strategy.COOKIE,
  args: [
    { name: 'wait-ms', type: 'int', default: 45000, help: 'Total page navigation and observation budget in ms (1–60000)' },
    { name: 'diagnostics', type: 'boolean', default: false, help: 'Return items, status and observation diagnostics' },
    { name: 'profile-url', type: 'string', required: true, help: 'LinkedIn /in/<handle>/ 主页 URL' },
  ],
  columns: ['rank', 'school', 'degree', 'date_range', 'start_date', 'end_date', 'description', 'raw_text', 'profile_url'],
  func: async (page, args) => {
    const profileUrl = String(args['profile-url'] ?? '');
    const result = await readEducation(page, profileUrl, {maxWaitMs:args['wait-ms']??45000,stopOnHiddenStall:args.stopOnHiddenStall===true});
    const {items,diagnostics}=result;
    // When the anchor page yields nothing, keep a local diagnostic so an empty result
    // can be told apart from a parser miss without another page load.
    const debugFile = process.env.HUNTER_ANCHOR_DEBUG_FILE;
    if (debugFile) {
      const fs = await import('node:fs');
      fs.writeFileSync(debugFile, JSON.stringify({ profile_url: profileUrl, items_count: items.length, diagnostics }, null, 2) + '\n');
    }
    return sectionOutput(result,args.diagnostics);
  },
});
