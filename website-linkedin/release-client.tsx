'use client';
import {useSyncExternalStore} from 'react';
import {LinkedInLanding} from '@/app/skills/linkedin/landing';
import type {ReleaseState} from '@/lib/product-release';
type Snapshot={state:ReleaseState;release:{version:string;sha256:string}|null};
const initial:Snapshot={state:'loading',release:null};
let snapshot=initial;
let started=false;
const listeners=new Set<()=>void>();
function subscribe(listener:()=>void){
 listeners.add(listener);
 if(!started){started=true;fetch('/api/releases/latest?product=soho-sourcing',{cache:'no-store',signal:AbortSignal.timeout(15000)}).then(async response=>{
  if(!response.ok)throw new Error('release unavailable');
  const body=await response.json();const data=body.data??body;
  if(data.product?.slug!=='soho-sourcing'||data.product.isPublic!==true||!/^\d+\.\d+\.\d+$/.test(data.version)||!/^[a-f0-9]{64}$/i.test(data.sha256))throw new Error('invalid release');
  snapshot={state:'ready',release:{version:data.version,sha256:data.sha256}};
 }).catch(()=>{snapshot={state:'error',release:null};}).finally(()=>listeners.forEach(fn=>fn()));}
 return ()=>{listeners.delete(listener);};
}
export default function Install(){const current=useSyncExternalStore(subscribe,()=>snapshot,()=>initial);return <LinkedInLanding view="install" release={current.release} releaseState={current.state} appUrl="https://hunterskill.skills101.site"/>;}
