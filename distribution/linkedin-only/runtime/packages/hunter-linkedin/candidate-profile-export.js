import {cli, Strategy} from '@jackwener/opencli/registry';
import {readJsonFile} from './lib/json-file.js';
import {exportCandidateProfiles} from './lib/candidate-profile-export.js';

for (const batch of [false,true]) {
  cli({
    site:'hunter-linkedin', name:batch?'candidate-profile-export-batch':'candidate-profile-export',
    strategy:Strategy.LOCAL, browser:false, access:'read',
    description:'从已核验的本地采集回执导出 candidate-profile.v1',
    args:[
      {name:'input',type:'string',required:true,help:'profile-read-batch 生成的 profiles.json'},
      {name:'output',type:'string',required:true,help:'本地导出目录'},
      ...(!batch?[{name:'profile-url',type:'string',required:true,help:'回执中的正式主页 URL'}]:[]),
    ],
    func:async args=>{
      const all=readJsonFile(args.input);
      if(!Array.isArray(all))throw Error('invalid_profiles_receipt');
      const rows=batch?all:all.filter(row=>row.profile_url===args['profile-url']);
      if(!batch && rows.length!==1)throw Error('candidate_profile_not_unique');
      return exportCandidateProfiles(rows,args.output);
    },
  });
}
