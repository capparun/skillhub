import {LinkedInLanding} from './landing';
export const metadata={title:'LinkedIn 人才寻访｜猎策'};
// Product introduction is independent of the release database and network.
export default function Page(){return <LinkedInLanding view="overview" release={null} releaseState="error" appUrl=""/>;}
