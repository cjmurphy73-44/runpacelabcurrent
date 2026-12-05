import {createClientFromRequest} from 'npm:@base44/sdk@0.8.63';
import {handleAthleteSessionReflection} from '../../shared/athleteSessionReflection.ts';
Deno.serve((req:Request)=>handleAthleteSessionReflection(createClientFromRequest(req),req));
