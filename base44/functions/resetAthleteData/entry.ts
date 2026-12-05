import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { resetOwnedAthleteData } from '../../shared/resetOwnedAthleteData.ts';
Deno.serve((req: Request) => resetOwnedAthleteData(createClientFromRequest(req),req));
