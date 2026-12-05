import { isRecordId } from './ownership.ts';

// Base44 AthleteProfile RLS explicitly accepts a server-verified User
// data.verified_athlete_profile_id as an alternative to created_by_id.
// Never trust a client-provided link, request body, or client auth metadata
// alone. The stored User record is read by service role on the server.
// This resolves legacy athlete profiles whose original creator identity
// differs from the current account, without granting access to arbitrary IDs.
export async function resolveAthleteIntelligenceOwner(base44:any,user:any,requestedId:string){
 if(!user?.id || !isRecordId(requestedId))return null;
 const e=base44?.asServiceRole?.entities;
 if(!e?.AthleteProfile?.get)return null;
 const rawProfile=await e.AthleteProfile.get(requestedId).catch(()=>null);
 const profile=rawProfile?.id===requestedId?rawProfile:
   rawProfile?.data?.id===requestedId?rawProfile.data:null;
 if(!profile)return null;
 if(profile.created_by_id===user.id)return profile;
 if(!e?.User?.get)return null;
 const rawUser=await e.User.get(user.id).catch(()=>null);
 const persistedUser=rawUser?.id===user.id?rawUser:
   rawUser?.data?.id===user.id?rawUser.data:null;
 if(!persistedUser)return null;
 const verified=persistedUser.data?.verified_athlete_profile_id ??
   persistedUser.verified_athlete_profile_id;
 if(verified!==requestedId)return null;
 return profile;
}
