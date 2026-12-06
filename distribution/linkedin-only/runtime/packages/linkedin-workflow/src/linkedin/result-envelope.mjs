// Command transport success must not hide a blocked business operation.
export function resultEnvelope(data){
 const status=data?.status;
 if(status==='blocked')return {ok:false,status,completed:false,data,error:data.error??{code:'operation_blocked',message:'Operation was blocked; inspect the persisted receipt before retrying.'}};
 if(status==='partial')return {ok:true,status,completed:false,data};
 return {ok:true,...(typeof status==='string'?{status,completed:status==='completed'}:{}),data};
}
